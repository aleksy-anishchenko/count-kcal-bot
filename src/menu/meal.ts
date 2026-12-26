import { portionAmount, type Portion } from '../nutrition/portion.ts';
import { scale } from '../nutrition/scale.ts';
import type { FoodItem } from '../recognition/types.ts';
import type { DiaryDate } from '../utils/days.ts';
import { getCard } from './cache.ts';
import { labeledSize, type MealPart, soldByWeight } from './match.ts';
import type { MenuCard, MenuItem } from './types.ts';

export type MealLine = MealPart & {
  /** undefined — ждём решения, [] — явно пропущено. */
  food?: FoodItem[];
  issue?: string;
};

export type MenuMeal = {
  text: string;
  sentAt: string;
  /** У черновиков, созданных до появления личных зон, этого поля нет. */
  localDate?: DiaryDate;
  from: string;
  to: string;
  stale: boolean;
  explicit: boolean;
  lines: MealLine[];
};

export const mealFood = (meal: MenuMeal) => meal.lines.flatMap(line => line.food ?? []);
export const unanswered = (meal: MenuMeal) => meal.lines.find(line => !line.food);

/** Обычный кофе или домашний ужин не должны превращаться в обед из столовой. */
export function looksLikeMenu(lines: MealLine[]): boolean {
  const matches = lines.filter(line => line.candidates.length > 0);
  const mains = ['Салаты', 'Супы', 'Горячие блюда', 'Гарниры'];
  if (matches.length >= 2 && matches.some(line => line.candidates.some(item => mains.includes(item.category)))) {
    return true;
  }
  return matches.some(line => {
    const name = line.fragment.toLowerCase();
    if (/минта[йяю]|цезар[ьяю]|пюре|т[ао]лчен|т[ао]лчён/.test(name)) return true;
    // Короткое название вроде «борщ» можно предложить даже без префикса.
    // Только подтверждение пользователем превращает такое совпадение в запись.
    if (line.candidates.length === 1 && mains.includes(line.candidates[0].category)) return true;
    return line.confident && /[а-яё]{3,}[^а-яё]+[а-яё]{3,}/i.test(name)
      && !['Кофе', 'Чай', 'Напитки', 'Разное', 'Пиво', 'Хлеб'].includes(line.candidates[0].category);
  });
}

function issues(card: MenuCard): string | undefined {
  const { kcal, protein, fat, carbs } = card;
  if (protein === null || fat === null || carbs === null) return 'На сайте указаны не все БЖУ.';
  // Сигнал для проверки. Калории из карточки не заменяем расчётными.
  const check = 4 * (protein + carbs) + 9 * fat;
  if (Math.abs(kcal - check) > Math.max(10, kcal * 0.2)) {
    const basis = card.unit === 'g' ? 'г' : 'мл';
    return `На сайте ${kcal} ккал на 100 ${basis}, по БЖУ около ${Math.round(check)}. Взял калории с сайта.`;
  }
}

const decimal = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 });

export function calculateDish(card: MenuCard, quantity: Portion, meal: Pick<MenuMeal, 'from' | 'to' | 'stale'>): FoodItem | null {
  const { unit, portion } = card;
  // «кг» в названии — продажа на вес. 100 г в такой карточке не являются порцией.
  const base = portion && !soldByWeight(card) ? { value: portion, unit } : undefined;
  // Число порций безопасно умножать только при согласованной массе в карточке и заголовке.
  const labelSize = quantity.kind === 'servings' && labeledSize(card.name);
  if (labelSize && (labelSize.unit !== unit || labelSize.value !== portion)) return null;
  // В одной порции может быть несколько штук. Масса одной штуки в меню не указана.
  const amount = portionAmount(quantity, base);
  if (!amount || amount.unit !== unit || amount.value > 100_000) return null;
  const size = amount.value;
  const label = unit === 'g' ? 'г' : 'мл';
  const single = quantity.kind === 'each' ? quantity.each : base;
  const multiple = quantity.kind !== 'amount' && quantity.count !== 1 && single
    ? `${decimal.format(quantity.count)} × ${decimal.format(single.value)} ${label} = ` : '';
  return {
    name: card.name, amount: `${multiple}${decimal.format(size)} ${label}`,
    kcal: scale(card.kcal, size), protein: scale(card.protein, size),
    fat: scale(card.fat, size), carbs: scale(card.carbs, size),
    details: {
      kind: 'vilka', city: 'Барнаул', from: meal.from, to: meal.to, stale: meal.stale, amount: size, card,
    },
  };
}

export async function chooseDish(meal: MenuMeal, line: MealLine, item: MenuItem): Promise<void> {
  const { quantity } = line;
  if (!quantity) return;
  let result;
  try {
    result = await getCard(item);
  } catch {
    // Варианты остаются, чтобы можно было повторить выбор без потери остального обеда.
    line.issue = `Не удалось проверить «${item.name}». Можно повторить выбор.`;
    return;
  }
  line.candidates = [];
  const { card, stale } = result;
  const food = calculateDish(card, quantity, { ...meal, stale: meal.stale || stale });
  if (!food) {
    line.quantity = null;
    line.issue = `Укажи ${card.unit === 'g' ? 'вес в граммах' : 'объём в миллилитрах'} для «${item.name}».`;
    return;
  }
  line.food = [food];
  line.issue = [stale && 'Карточку не удалось обновить, использую сохранённые данные.', issues(card)]
    .filter(Boolean).join(' ');
}

export async function fillKnownDishes(meal: MenuMeal): Promise<void> {
  await Promise.all(meal.lines.map(async line => {
    if (!line.quantity) {
      line.issue = line.candidates.length && line.candidates.every(soldByWeight)
        ? 'Укажи вес в граммах, например «150 г», в новом сообщении.'
        : 'Уточни количество и единицы в новом сообщении.';
      line.candidates = [];
    } else if (line.quantity.kind === 'servings' && line.quantity.unit === 'piece' && line.candidates.length) {
      line.candidates = [];
      line.quantity = null;
      line.issue = 'В одной порции может быть несколько штук. Укажи общий вес или число порций.';
    } else if (line.confident && line.candidates.length === 1) {
      await chooseDish(meal, line, line.candidates[0]);
    } else if (!line.candidates.length) {
      line.issue = 'В этом меню не нашёл.';
    }
  }));
}
