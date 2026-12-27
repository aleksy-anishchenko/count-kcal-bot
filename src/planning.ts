/** Общий формат анкеты. Этот модуль используется и в Mini App, и на сервере. */
export type Answers = {
  sex: 'm' | 'f';
  age: number;
  height: number; // см
  weight: number; // кг
  level: 0 | 1 | 2 | 3;
  intent: 'lose' | 'keep' | 'gain';
};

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
  macroGoals: { protein: number; fat: number; carbs: number };
};

export function estimate(input: Answers): Estimate {
  if (!isAnswers(input)) {
    return { error: 'Проверьте пол, возраст (19–105 лет), рост (120–230 см), вес (35–250 кг) и активность.' };
  }
  const { sex, age, height, weight, level, intent } = input;
  const [base, years, cm, kg] = coefficients[sex][level];
  const maintenance = Math.round((base - years * age + cm * height + kg * weight) / 10) * 10;

  // Поправка и распределение энергии — стартовые настройки дневника.
  // DRI оценивает только поддержание. Оценка не учитывает специальные диеты.
  const adjustment = Math.min(300, Math.round(maintenance / 100) * 10);
  const shift = intent === 'keep' ? 0 : intent === 'lose' ? -adjustment : adjustment;
  const goal = maintenance + shift;
  const bmi = weight / ((height / 100) ** 2);
  if (intent === 'lose' && (bmi < 25 || goal < 1600)) {
    return { error: 'Для этих параметров дневник не предлагает снижение калорийности. Выберите поддержание веса или обсудите цели со специалистом.' };
  }
  if (bmi < 18.5 || bmi >= 40 || goal < 1300) {
    return { error: 'Для этих параметров лучше подобрать цели со специалистом и указать их вручную.' };
  }
  const protein = Math.round(goal * 0.20 / 4);
  const fat = Math.round(goal * 0.30 / 9);
  // Округление граммов даёт расхождение с целевой энергией не более 2 ккал.
  const carbs = Math.round((goal - protein * 4 - fat * 9) / 4);
  return { goal, maintenance, shift, macroGoals: { protein, fat, carbs } };
}
