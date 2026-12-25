const valid = (n: number) => n >= 0 && n <= Number.MAX_SAFE_INTEGER;

// Значение в поле может содержать единицу измерения. Чужую единицу, диапазон
// или приписку вроде «за две порции» нельзя молча обрезать через parseFloat.
export function nutrientValue(value: unknown, unit: 'kcal' | 'g'): number | null {
  if (typeof value === 'number') return valid(value) ? value : null;
  if (typeof value !== 'string') return null;

  const suffix = unit === 'kcal' ? /(?:ккал|kcal)\.?$/i : /(?:грамм(?:ов|а)?|гр|г|g)\.?$/i;
  const digits = value.trim().replace(suffix, '').trimEnd();
  if (!/^(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[.,]\d+)?$/.test(digits)) return null;
  // «1,200» может означать как 1200, так и 1.2. «0,125» — всегда дробь.
  if (/^[1-9]\d{0,2},\d{3}$/.test(digits)) return null;
  const result = Number(digits.replace(/\s/g, '').replace(',', '.'));
  return valid(result) ? result : null;
}
