import { normalizeFractions, parseMeasure, parsePortion, type Portion } from '../nutrition/portion.ts';
import type { MenuItem } from './types.ts';

export type MealPart = {
  fragment: string;
  quantity: Portion | null;
  candidates: MenuItem[];
  confident: boolean;
};

const normalize = (s: string) => s.toLowerCase().replaceAll('ё', 'е').replace(/\s+/g, ' ')
  .replace(/,\s*кг\.?(?=\s|$)/g, ', кг')
  .replace(/\d(?=[а-яa-z])|[а-яa-z](?=\d)/g, '$& ');
const exclusion = /(?:^|\s)(?:не|без|кроме|вместо)(?:\s|$)/i;
export const soldByWeight = (item: Pick<MenuItem, 'name'>) => /,\s*кг\.?$/i.test(item.name);
export const labeledSize = (name: string) => parseMeasure(name.match(/\d+(?:[.,]\d+)?\s*(?:г|гр|мл|л)\.?$/i)?.[0]);
const numbers = new Map(Object.entries({
  один: 1, одна: 1, одно: 1, одну: 1, полторы: 1.5, полтора: 1.5,
  два: 2, две: 2, три: 3, четыре: 4, пять: 5, шесть: 6, семь: 7, восемь: 8, девять: 9, десять: 10,
}));
const portionWord = /^(?:порци[яиюй]|шт|штук[аиу]?|полпорции|пол|половинк?[ау]|четверть|треть|по|[xх×*])$/;
const measureWord = /^(?:к?г|гр|грамм(?:ов|а)?|м?л|литр(?:а|ов)?|k?g|m?l)$/;
const unknownPortion = /^(?:несколько|немного|кусоч[а-я]+|лож[а-я]+|стакан[а-я]*|чаш[а-я]+|тарел[а-я]+)$/;

const amountWords = (s: string) => s ? s.split(' ').map(w => w.replace(/\.$/, '')) : [];
const isAmount = (w: string) => /\p{N}/u.test(w) || numbers.has(w) || portionWord.test(w)
  || measureWord.test(w) || unknownPortion.test(w);

function parseAmount(before: string[], after: string[]): Portion | null {
  // В «100 ножка кг» число и единица разделены названием, это не 100 кг.
  if (before.length && after.length && measureWord.test(after[0])) return null;
  const tokens = [...before, ...after];
  let amount = tokens.map(w => numbers.get(w) ?? w).join(' ');
  if (!tokens.length || /^порци[яю]$/.test(amount)) return { kind: 'servings', count: 1, unit: 'serving' };
  // «Пюре 200» может означать граммы. Для чисел от 10 нужна единица.
  if (/^\d+(?:[.,]\d+)?$/.test(amount)) {
    if (Number(amount.replace(',', '.')) >= 10) return null;
    amount += ' порции';
  }
  const parsed = parsePortion(amount);
  // «Половина» или «1/2» в меню относятся к порции.
  return parsed?.kind === 'servings' && parsed.unit === 'pack' ? { ...parsed, unit: 'serving' } : parsed;
}

// Количество может обрамлять название («два филе минтая по 85 г»).
// Сохраняем обе части, чтобы «2 филе 85 г» не превратилось молча в «85 г».
function extractPortion(text: string) {
  // В сокращённом названии «ножка, кг» единица продажи тоже не часть веса.
  const tokens = amountWords(text.replace(/, кг(?= |$)/g, ''));
  const isName = (w: string) => !isAmount(w);
  const start = tokens.findIndex(isName);
  const end = tokens.findLastIndex(isName) + 1;
  if (start < 0) return { name: '', quantity: null };

  const name = tokens.slice(start, end).join(' ');
  return { name, quantity: parseAmount(tokens.slice(0, start), tokens.slice(end)) };
}

function canonical(word: string) {
  if (/^карто(?:шк[аиу]|фел[ьяю]|фелем|фельн[а-я]+)$/.test(word)) return 'картофель';
  if (/^(?:т[ао]лчен+[а-я]+|пюрешк[аиу])$/.test(word)) return 'пюре';
  if (/^кури(?:н[а-я]*|ц[а-я]+)$/.test(word)) return 'курица';
  if (/^чесно(?:к|ком|чный|чного)$/.test(word)) return 'чеснок';
  if (/^кунжут(?:н|ов)(?:ый|ого|ому|ым|ом)$/.test(word)) return 'кунжутный';
  if (word === 'копчения') return 'копч';
  if (/^минта[йяю]$/.test(word)) return 'минтай';
  if (/^цезар[ьяю]$/.test(word)) return 'цезарь';
  if (/^салат(?:а|ы|ов|ом)?$/.test(word)) return 'салат';
  if (/^соус(?:а|ы|ов|е|ом)?$/.test(word)) return 'соус';
  if (/^котлет(?:а|ы|у)?$/.test(word)) return 'котлета';
  return word;
}

function words(s: string) {
  return (s.match(/[а-яa-z]+/g) ?? []).filter(w => !/^(?:в|с|со|из|на|под|по|и)$/.test(w)).map(canonical);
}

const key = (tokens: string[]) => tokens.toSorted().join(' ');
// Укороченные названия привязаны к конкретным карточкам. Любой другой
// «Цезарь» или ещё один вид филе минтая требуют выбора.
const aliases = new Map(Object.entries({
  'филе минтая нежное': ['филе минтая'],
  'салат цезарь с курицей домашнего копч.': ['цезарь', 'салат цезарь', 'цезарь с курицей', 'салат цезарь с курицей'],
  'картофельное пюре со сливочным маслом': ['пюре', 'картофельное пюре'],
}).map(([title, forms]) => [key(words(title)), forms.map(s => key(words(s)))]));

// Одна вставка, удаление, замена или перестановка соседних букв.
// По одной опечатке можно предложить вариант, но нельзя подтвердить его автоматически.
function typo(a: string, b: string): boolean {
  if (a.length < b.length) return typo(b, a);
  if (a.length < 5 || a.length - b.length > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length !== b.length) return a.slice(i + 1) === b.slice(i);
  return a.slice(i + 1) === b.slice(i + 1)
    || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

function indexItem(item: MenuItem) {
  const raw = normalize(item.name);
  const title = raw.replace(/(?:,\s*кг|\s+\d+(?:[.,]\d+)?\s*(?:г|гр|мл|шт)\.?)$/, '');
  const tokens = words(title);
  // «Соус» не должен выдавать тефтели в соусе, «Цезарь» — салат-ролл.
  const main = tokens.includes('ролл') ? ['ролл'] : words(title.split(/\s(?:в|с|со|на|под|из)\s/)[0]);
  return { item, raw, tokens, main, key: key(tokens) };
}

type Entry = ReturnType<typeof indexItem>;
function contains(query: string[], { tokens, main }: Entry, allowTypo = false) {
  if (query.length > tokens.length) return false;
  const remaining = [...tokens];
  let mainMatched = false;
  for (const word of query) {
    let i = remaining.indexOf(word);
    if (i < 0 && allowTypo) {
      i = remaining.findIndex(t => typo(word, t));
      allowTypo = false;
    }
    if (i < 0) return false;
    mainMatched ||= main.includes(remaining[i]);
    remaining.splice(i, 1);
  }
  return mainMatched;
}

// «Американо 300 мл» длиннее «Американо». Сначала определяем вариант,
// потом читаем только количество за пределами названия.
function fullTitle(text: string, index: Entry[]) {
  const padded = ' ' + text + ' ';
  let title = '';
  let quantity: Portion | null = null;
  for (const { raw } of index) {
    if (raw.length <= title.length) continue;
    const start = padded.indexOf(' ' + raw + ' ');
    if (start < 0) continue;
    const before = amountWords(text.slice(0, start).trim());
    const after = amountWords(text.slice(start + raw.length).trim());
    if (!before.every(isAmount) || !after.every(isAmount)) continue;
    title = raw;
    const size = labeledSize(title);
    // В «2 × Картофель фри 100 гр» вес уже внутри названия. Оставляем
    // число порций, чтобы при расчёте сверить маркировку с карточкой.
    if (size && !before.length && !after.length) quantity = { kind: 'amount', amount: size };
    else if (size && !after.length && before.length === 2 && /^(?:[xх×*]|по)$/.test(before[1])) {
      quantity = parseAmount([before[0]], []);
    } else if (size && !before.length && after.length === 2 && /^[xх×*]$/.test(after[0])) {
      quantity = parseAmount([], [after[1]]);
    } else quantity = parseAmount(before, after);
  }
  if (!title) return;
  const candidates = index.filter(entry => entry.raw === title);
  return { candidates, quantity };
}

function quantityFor(candidates: Entry[], parsed: Portion | null): Portion | null {
  if (!parsed || !candidates.length || !candidates.every(c => soldByWeight(c.item))) return parsed;
  if (parsed.kind === 'servings') return null;
  return (parsed.kind === 'amount' ? parsed.amount : parsed.each).unit === 'g' ? parsed : null;
}

function matchPart(fragment: string, index: Entry[], exactOnly = false): MealPart {
  const text = normalize(normalizeFractions(fragment).replace(/[×*]/g, ' $& ').trim())
    .replace(/^(?:я )?(?:съел[аи]?|выпил[аи]?|взял[аи]?|заказал[аи]?)\s+/, '');
  const literal = fullTitle(text, index);
  if (literal) {
    const quantity = quantityFor(literal.candidates, literal.quantity);
    const candidates = literal.candidates.map(c => c.item);
    return { fragment, quantity, candidates, confident: !!quantity && candidates.length === 1 };
  }
  if (exclusion.test(text) || /(?:^|\s)[-−]\s*\d/.test(text)) {
    return { fragment, quantity: null, candidates: [], confident: false };
  }
  const { name, quantity: parsed } = extractPortion(text);
  const query = words(name);
  if (!query.length || /\d/.test(name)) return { fragment, quantity: null, candidates: [], confident: false };

  // Все слова должны найтись в одной карточке. Одного «филе» или «соус»
  // недостаточно, если вид рыбы или вкус соуса не совпал.
  const search = key(query);
  const exact = index.filter(entry => entry.key === search);
  const matches = exact.length || exactOnly ? exact : index.filter(entry => contains(query, entry));
  const candidates = matches.length || exactOnly ? matches : index.filter(entry => contains(query, entry, true));
  const quantity = quantityFor(candidates, parsed);
  const confident = !!quantity && matches.length === 1
    && (exact.length === 1 || !!aliases.get(matches[0].key)?.includes(search));
  return { fragment, quantity, candidates: candidates.map(c => c.item), confident };
}

export function matchMeal(text: string, items: MenuItem[]): MealPart[] {
  const index = items.map(indexItem);
  const joined = index.filter(c => c.raw.includes(' и '));
  const parts: MealPart[] = [];
  for (const raw of text.split(/[;+\n]|(?<!\d),(?!\s*(?:кг|бут\.))|(?<=\d),(?!\d)/i)) {
    const fragment = raw.trim();
    if (!fragment) continue;
    // В «пюре, 200 г» масса уточняет предыдущее блюдо. Два количества
    // разбираем вместе, чтобы при конфликте запросить уточнение.
    const previous = parts.at(-1);
    if (previous && (parsePortion(fragment) || /^\d+(?:[.,]\d+)?$/.test(fragment))) {
      parts[parts.length - 1] = matchPart(`${previous.fragment} ${fragment}`, index);
      continue;
    }
    const chunks = fragment.split(/\s+и\s+/i);
    for (let i = 0; i < chunks.length; i++) {
      // Не записываем второе блюдо из «не ел пюре и салат».
      if (exclusion.test(chunks[i]) && !matchPart(chunks[i], index).candidates.length) {
        parts.push(matchPart(chunks.slice(i).join(' и '), index));
        break;
      }
      // «Салат и соус» — два блюда. Объединяем только полное название,
      // включая падежи и проверенные варианты «кунжутным / кунжутовым».
      if (i + 1 < chunks.length) {
        const pair = matchPart(chunks[i] + ' и ' + chunks[i + 1], joined, true);
        if (pair.candidates.length) {
          parts.push(pair);
          i++;
          continue;
        }
      }
      parts.push(matchPart(chunks[i], index));
    }
  }
  return parts;
}
