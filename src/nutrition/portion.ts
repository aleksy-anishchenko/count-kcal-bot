export type Quantity = { value: number; unit: 'g' | 'ml' };
export type Portion =
  | { kind: 'amount'; amount: Quantity }
  | { kind: 'each'; count: number; each: Quantity }
  | { kind: 'servings'; count: number; unit: 'pack' | 'piece' | 'serving' };

// В Unicode ½ и 1½ — одна вторая и полторы. Разбираем их до выделения чисел и слов.
export function normalizeFractions(text: string): string {
  return text.replace(/(?<![\d/¼½¾⅐-⅞]|\d[.,])(?:(\d+)\s*)?([¼½¾⅐-⅞])(?![\d/¼½¾⅐-⅞])/gu,
    (_, whole: string | undefined, symbol: string) => {
      const [n, d] = symbol.normalize('NFKC').split('⁄').map(Number);
      return String(Number(whole ?? 0) + n / d);
    });
}

const clean = (s: string) => normalizeFractions(s).trim().toLowerCase().replaceAll('ё', 'е').replace(/\s+/g, ' ').replace(/\.$/, '');
const positive = (n: number) => Number.isFinite(n) && n > 0 && n <= Number.MAX_SAFE_INTEGER;
const decimal = (n: string) => Number(n.replace(',', '.'));

const units = /^(?:(\d+(?:[.,]\d+)?)|(\d+)\/(\d+))\s*(кг|kg|грамм(?:ов|а)?|гр|г|g|мл|ml|л|l|литр(?:а|ов)?)$/;

/** Только одна величина. «100 г + 50 г» нельзя принять за первые 100 г. */
export function parseMeasure(text: string | null | undefined): Quantity | null {
  const match = units.exec(clean(text ?? ''));
  if (!match) return null;
  const value = match[1] ? decimal(match[1]) : Number(match[2]) / Number(match[3]);
  const unit = match[4];
  const large = /^(?:кг|kg|л|l|литр(?:а|ов)?)$/.test(unit);
  const volume = /^(?:мл|ml|л|l|литр(?:а|ов)?)$/.test(unit);
  const amount = large ? value * 1000 : value;
  return positive(amount) ? { value: amount, unit: volume ? 'ml' : 'g' } : null;
}

function multiple(count: number, raw: string): Portion | null {
  const each = parseMeasure(raw);
  return each && positive(count) ? { kind: 'each', count, each } : null;
}

function fraction(token: string): number {
  if (token.startsWith('пол')) return 0.5;
  if (token === 'четверть') return 0.25;
  if (token === 'треть') return 1 / 3;
  if (token.includes('/')) {
    const [n, d] = token.split('/');
    return Number(n) / Number(d);
  }
  return /^\d/.test(token) ? decimal(token) : 1;
}

// Выражение разбирается целиком. При неизвестной порции вызывающий код попросит уточнение.
export function parsePortion(text: string): Portion | null {
  const s = clean(text).replace(/^(?:я )?(?:съел[аи]?|выпил[аи]?|это|вес|было) /, '');
  if (/[¼½¾⅐-⅞]/u.test(s)) return null; // конфликт чисел вроде «1/2½ г»
  const direct = parseMeasure(s);
  if (direct) return { kind: 'amount', amount: direct };

  // «2 шт по 125 г», «2×125 г», «125 г x 2».
  const before = /^(\d+(?:[.,]\d+)?) *(?:(?:шт\.?|штуки|порции|порций|упаковки|упаковок) )?(?:по(?= |\d)|[xх×*]) *(.+)$/.exec(s);
  if (before) return multiple(decimal(before[1]), before[2]);
  const after = /^(.+?) *[xх×*] *(\d+)$/.exec(s);
  if (after) return multiple(decimal(after[2]), after[1]);

  // Доля относится к указанной массе или к одной известной порции.
  const part = /^(половинк?[ау]|пол|четверть|треть|вся|всю|все|целиком|\d+\/\d+|\d+(?:[,.]\d+)?)(.*)$/.exec(s);
  if (!part) return null;
  const count = fraction(part[1]);
  if (!positive(count)) return null;
  const rest = part[2].trim();
  const label = /^(упаков(?:к[аиу]|ок)|пач(?:к[аиу]|ек)|банк[аиу]|банок|бутылк[аиу]|бутылок|порци[яиюй]|шт\.?|штук[иа]?)(?: |$)/.exec(rest);
  // «2» без единицы и «2 125 г» неоднозначны.
  if (/^\d/.test(part[1]) && !label && !part[1].includes('/') && !/[¼½¾⅐-⅞]/u.test(text)) return null;
  const explicit = rest.slice(label?.[0].length ?? 0).replace(/^от /, '');
  if (!explicit) {
    const word = label?.[1] ?? '';
    const unit = word.startsWith('шт') ? 'piece' : word.startsWith('порци') ? 'serving' : 'pack';
    return { kind: 'servings', count, unit };
  }
  // «2 упаковки 250 г» требует уточнить, общий ли вес, а «половина упаковки 250 г» однозначна.
  return count <= 1 ? multiple(count, explicit) : null;
}

/** Размер выбранной единицы (порции или пачки) и отдельной штуки внутри неё. */
export function portionAmount(portion: Portion, size?: Quantity | null, piece?: Quantity): Quantity | null {
  if (portion.kind === 'amount') return portion.amount;
  const base = portion.kind === 'each' ? portion.each : portion.unit === 'piece' ? piece : size;
  if (!base) return null;
  const value = base.value * portion.count;
  return positive(value) ? { value, unit: base.unit } : null;
}
