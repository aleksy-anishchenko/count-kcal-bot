/** Пересчёт в одной единице (г или мл). Округление только при выводе. */
export function scale(value: number, amount: number, basis?: number): number;
export function scale(value: number | null, amount: number, basis?: number): number | null;
export function scale(value: number | null, amount: number, basis = 100): number | null {
  if (!Number.isFinite(amount) || !Number.isFinite(basis) || amount <= 0 || basis <= 0) {
    throw new RangeError('Количество и основа расчёта должны быть положительными');
  }
  if (value === null) return null;
  const result = value * amount / basis;
  if (value < 0 || !Number.isFinite(result)) throw new RangeError('Недопустимое значение пищевой ценности');
  return result;
}
