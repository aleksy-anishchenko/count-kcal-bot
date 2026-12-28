/** Общий формат анкеты. Этот модуль используется и в Mini App, и на сервере. */
export type Answers = {
  sex: 'm' | 'f';
  age: number;
  height: number; // см
  weight: number; // кг
  level: 0 | 1 | 2 | 3;
  intent: 'lose' | 'keep' | 'gain';
};

type Macros = { protein: number; fat: number; carbs: number };
/** Доли энергии в тысячных. Например, 20,5% белка записывается как 205. */
export type MacroRatios = Macros;
export type PlanSettings = {
  mode: Answers['intent'] | null;
  calorieSource: 'manual' | 'dri2023-v1' | null;
  ratios: MacroRatios | null; // null означает независимые цели в граммах
};
export const defaultRatios: MacroRatios = { protein: 200, fat: 300, carbs: 500 };
export const emptySettings: PlanSettings = { mode: null, calorieSource: null, ratios: null };

export function isRatios(value: unknown): value is MacroRatios {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 3) return false;
  const { protein, fat, carbs } = value as MacroRatios;
  return [protein, fat, carbs].every(v => Number.isInteger(v) && v > 0) && protein + fat + carbs === 1000;
}

export function isPlanSettings(value: unknown): value is PlanSettings {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 3) return false;
  const { mode, calorieSource, ratios } = value as PlanSettings;
  return (mode === null || mode === 'lose' || mode === 'keep' || mode === 'gain') &&
    (calorieSource === null || calorieSource === 'manual' || (calorieSource === 'dri2023-v1' && mode !== null)) &&
    (ratios === null || isRatios(ratios));
}

export function macroEnergy({ protein, fat, carbs }: Macros): number {
  return 4 * protein + 9 * fat + 4 * carbs;
}

/** После округления белка и жиров остаток энергии отдаём углеводам. Погрешность до 2 ккал. */
export function macrosFromRatios(kcal: number, ratios: MacroRatios): Macros {
  const protein = Math.round(kcal * ratios.protein / 4000);
  const fat = Math.round(kcal * ratios.fat / 9000);
  const carbs = Math.round((kcal - protein * 4 - fat * 9) / 4);
  return { protein, fat, carbs };
}

function inRange(value: unknown, min: number, max: number, precision = 1): value is number {
  return typeof value === 'number' && value >= min && value <= max
    && Math.round(value * precision) / precision === value;
}

export function isAnswers(value: unknown): value is Answers {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 6) return false;
  const { sex, age, height, weight, level, intent } = value as Record<string, unknown>;
  return (sex === 'f' || sex === 'm') && inRange(age, 19, 105)
    && inRange(height, 120, 230, 10) && inRange(weight, 35, 250, 100)
    && inRange(level, 0, 3) && (intent === 'lose' || intent === 'keep' || intent === 'gain');
}

// DRI 2023, оценка поддержания веса с 19 лет. Для каждого уровня активности
// заданы свободный член, коэффициенты возраста, роста в см и веса в кг.
// https://www.canada.ca/en/health-canada/services/food-nutrition/healthy-eating/dietary-reference-intakes/tables/equations-estimate-energy-requirement.html
const coefficients = {
  m: [
    [753.07, 10.83, 6.50, 14.10],
    [581.47, 10.83, 8.30, 14.94],
    [1004.82, 10.83, 6.52, 15.91],
    [-517.88, 10.83, 15.61, 19.11],
  ],
  f: [
    [584.90, 7.01, 5.72, 11.71],
    [575.77, 7.01, 6.60, 12.14],
    [710.25, 7.01, 6.54, 12.34],
    [511.83, 7.01, 9.07, 12.56],
  ],
} as const;

type Estimate = { error: string } | {
  maintenance: number;
  shift: number;
  goal: number;
  macroGoals: Macros;
};

function dailyMaintenance({ sex, level, age, height, weight }: Answers) {
  const [base, years, cm, kg] = coefficients[sex][level];
  return Math.round((base - years * age + cm * height + kg * weight) / 10) * 10;
}

// Это поправка дневника. Формулы DRI оценивают только поддержание.
function dailyAdjustment(maintenance: number, intent: Answers['intent']) {
  const adjustment = Math.min(300, Math.round(maintenance / 100) * 10);
  return intent === 'keep' ? 0 : intent === 'lose' ? -adjustment : adjustment;
}

export function estimate(input: Answers): Estimate {
  if (!isAnswers(input)) {
    return { error: 'Проверьте пол, возраст (19–105 лет), рост (120–230 см), вес (35–250 кг) и активность.' };
  }
  const { height, weight, intent } = input;
  const maintenance = dailyMaintenance(input);
  const shift = dailyAdjustment(maintenance, intent);
  const goal = maintenance + shift;
  const bmi = weight / ((height / 100) ** 2);
  if (intent === 'lose' && (bmi < 25 || goal < 1600)) {
    return { error: 'Для этих параметров дневник не предлагает снижение калорийности. Выберите поддержание веса или обсудите цели со специалистом.' };
  }
  if (bmi < 18.5 || bmi >= 40 || goal < 1300) {
    return { error: 'Для этих параметров лучше подобрать цели со специалистом и указать их вручную.' };
  }
  return { goal, maintenance, shift, macroGoals: macrosFromRatios(goal, defaultRatios) };
}
