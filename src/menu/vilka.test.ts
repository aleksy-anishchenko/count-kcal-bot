import assert from 'node:assert/strict';
import { channel } from 'node:diagnostics_channel';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { withDeadline } from '../utils/deadline.ts';
import { fetchCard, fetchIndex, parseCard, parseCatalog, parseSection } from './vilka.ts';

const site = 'https://vilka-lozhka.ru';
const hot = '/catalog/goryachie-blyuda-202609/';
const salads = '/catalog/salaty-2026/';
const fish = '/catalog/detail/file-mintaya-nezhnoe-2521-32051/';
const item = { name: 'Филе минтая «Нежное»', url: site + fish, category: 'Горячие блюда' };

// Сокращённая разметка каталога. У рекомендаций есть такие же ссылки на блюда.
const header = (path: string) => `
  <link rel="canonical" href="${site}${path}">
  <button data-vl-city-open><span>Барнаул</span></button>`;
const link = (path: string) => `<div class="menu__link"><a href="${path}"></a></div>`;
const catalog = `${header('/catalog/')}
  <div class="menu__wrap">
    <div class="menu__card">${link(hot)}</div>
    <div class="menu__card">${link(salads)}</div>
  </div>
  <section class="similar">${link('/catalog/detail/ignore/')}</section>`;
const section = `${header(hot)}
  <div class="catalog__title"><h1>Горячие блюда</h1></div>
  <div class="catalog__week__head"><data>23.12.26 - 29.12.26</data></div>
  <div class="catalog__cafe__head"><p>Выбор кафе</p></div>
  <div class="catalog__inner">
    <div class="catalog__inner__block"><h3>Филе&nbsp;минтая «Нежное»</h3>${link(fish)}</div>
  </div>
  <section class="similar">${link('/catalog/detail/ignore/')}</section>`;
const page = (current: number) => `<nav class="pagination">
  ${[1, 2].map(n => `<a href="${hot}?PAGEN_1=${n}" ${n === current ? 'aria-current="page"' : ''}>${n}</a>`).join('')}
</nav>`;
const card = `${header(fish)}
  <section class="dish">
    <h1>Филе минтая «Нежное»</h1>
    <div class="dish__info"><p><span>85 г</span></p><p>Описание 200 г</p></div>
    <div class="dish__nutritional">
      <p><strong>Пищевая ценность на 100 гр продукта</strong></p>
      <div class="dish__nutritional__block"><h3>90</h3><p>ккал</p></div>
      <div class="dish__nutritional__block"><h3>1,2</h3><p>жиры</p></div>
      <div class="dish__nutritional__block"><h3>22.5</h3><p>белки</p></div>
      <div class="dish__nutritional__block"><h3>3.2</h3><p>углеводы</p></div>
    </div>
  </section>`;

const response = (html: string) => new Response(html, { headers: { 'Content-Type': 'text/html; charset=UTF-8' } });

test('загрузка обходит все разделы и страницы по разу, не ходит за рекомендациями и карточками', async t => {
  const salad = section.replace(hot, salads).replace('Горячие блюда', 'Салаты')
    .replace(fish, '/catalog/detail/salat/').replace('Филе&nbsp;минтая «Нежное»', 'Салат');
  const pages = new Map([
    [site + '/catalog/', catalog], [site + hot, section + page(1)], [site + salads, salad],
    [site + hot + '?PAGEN_1=2', section + page(2)], // повтор блюда
  ]);
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get('cookie'), 'vl_city=barnaul');
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal instanceof AbortSignal);
    calls.push(url);
    const body = pages.get(url);
    assert.ok(body);
    return response(body);
  });
  assert.deepEqual(await fetchIndex(), {
    from: '2026-12-23', to: '2026-12-29',
    items: [item, { name: 'Салат', url: site + '/catalog/detail/salat/', category: 'Салаты' }],
  });
  assert.deepEqual(calls, [...pages.keys()]);
});

test('не склеивает разные недели в одно меню', async t => {
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url === site + hot) return response(section);
    if (url === site + salads) return response(section.replace(hot, salads).replace('23.12.26 - 29.12.26', '30.12.26 - 05.01.27'));
    return response(catalog);
  });
  await assert.rejects(fetchIndex(), /разные недели/);
});

test('при ошибке в одном разделе не загружает следующие страницы', async t => {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    calls.push(url);
    if (url === site + '/catalog/') return response(catalog);
    if (url === site + hot) return response(section + page(1));
    return new Response('Нет связи', { status: 503 });
  });
  await assert.rejects(fetchIndex(), /503/);
  assert.deepEqual(calls, [site + '/catalog/', site + hot, site + salads]);
});

test('отклоняет чужой город, филиал, неверные даты, пустые страницы и подмену номера', () => {
  assert.throws(() => parseCatalog(catalog.replace('Барнаул', 'Омск')));
  assert.throws(() => parseCatalog(header('/catalog/')));
  for (const html of [
    section.replace('Выбор кафе', 'г. Барнаул, пр. Ленина, 24'),
    section.replace('23.12.26 - 29.12.26', '31.02.26 - 09.03.26'),
    section.replace('29.12', '28.12'), section.replace('catalog__inner__block', 'similar__card'),
    section + page(2),
  ]) assert.throws(() => parseSection(html, site + hot));
});

test('отклоняет посторонние ссылки до сетевого запроса', async t => {
  const request = t.mock.method(globalThis, 'fetch', () => response(card));
  assert.throws(() => parseCatalog(catalog.replace(hot, '//example.org' + hot)));
  assert.throws(() => parseSection(section + page(1).replace(hot + '?PAGEN_1=2', salads + '?PAGEN_1=2'), site + hot));
  for (const url of ['https://example.org' + fish, site + hot, site + '/admin/', site + fish + '?cafe=1095']) {
    assert.throws(() => parseSection(section.replace(fish, url), site + hot));
    await assert.rejects(fetchCard({ ...item, url }));
  }
  assert.equal(request.mock.callCount(), 0);
});

test('карточка возвращает данные сайта на 100 г по подписям, порцию хранит отдельно', () => {
  assert.deepEqual(parseCard(card, item), {
    name: item.name, url: item.url, portion: 85, unit: 'g', kcal: 90, protein: 22.5, fat: 1.2, carbs: 3.2,
  });
  const drink = card.replace('85 г', '0,25 л').replace('100 гр', '100 мл').replace('1,2', '0').replace('22.5', '—');
  assert.deepEqual(parseCard(drink, item), {
    name: item.name, url: item.url, portion: 250, unit: 'ml', kcal: 90, protein: null, fat: 0, carbs: 3.2,
  });
  for (const unknown of ['', '85 мл', '150/50 г']) assert.equal(parseCard(card.replace('85 г', unknown), item).portion, null);
});

test('не использует чужую карточку, данные на порцию или неопределённые калории', () => {
  for (const html of [
    card.replace(fish, '/catalog/detail/drugoe/'), card.replace(item.name, 'Другое'),
    card.replace('100 гр', 'порцию'), card.replace('90', '80–90'), card.replace('белки', 'ккал'),
  ]) assert.throws(() => parseCard(html, item));
});

test('карточки соблюдают общий срок обработки сообщения и ограничение в два запроса', async t => {
  let busy = 0, max = 0;
  const request = t.mock.method(globalThis, 'fetch', async () => {
    max = Math.max(max, ++busy);
    await Promise.resolve();
    busy--;
    return response(card);
  });
  await assert.rejects(withDeadline(AbortSignal.abort(), () => fetchCard(item)));
  assert.equal(request.mock.callCount(), 0);
  await Promise.all([fetchCard(item), fetchCard(item), fetchCard(item)]);
  assert.equal(max, 2);
});

test('11 карточек по 4 секунды укладываются в минуту, ожидание не тратит 10 секунд загрузки', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  t.mock.method(performance, 'now', () => Date.now());
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    const timer = new AbortController();
    setTimeout(() => timer.abort(), ms);
    return timer.signal;
  });
  const timings: unknown[] = [];
  const record = (data: unknown) => { timings.push(data); };
  const events = channel('menu.load');
  events.subscribe(record);
  t.after(() => { events.unsubscribe(record); });
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    await new Promise(resolve => setTimeout(resolve, 4000));
    init.signal?.throwIfAborted();
    return response(card);
  });
  const batch = withDeadline(AbortSignal.timeout(60_000), () =>
    Promise.allSettled(Array.from({ length: 11 }, () => fetchCard(item))));
  for (let i = 0; i < 6; i++) {
    t.mock.timers.tick(4000);
    await setImmediate();
  }
  assert.equal((await batch).filter(result => result.status === 'fulfilled').length, 11);
  assert.deepEqual(timings.at(-1), { kind: 'card', queueMs: 20_000, requestMs: 4000 });
});

test('истёкший запрос покидает очередь, а карточка обеда опережает ожидающий каталог', async t => {
  const gate = Promise.withResolvers<void>();
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    calls.push(url);
    await gate.promise;
    if (url === item.url) return response(card);
    if (url === site + '/catalog/') return response(catalog);
    return response(section.replace(hot, url.slice(site.length)));
  });
  const busy = [fetchCard(item), fetchCard(item)];
  const background = fetchIndex();
  const stop = new AbortController();
  const cancelled = withDeadline(stop.signal, () => fetchCard(item));
  const lunch = fetchCard(item);
  stop.abort();
  await assert.rejects(Promise.race([cancelled, setImmediate()]), { name: 'AbortError' });
  assert.deepEqual(calls, [item.url, item.url]);
  gate.resolve();
  await Promise.all([...busy, background, lunch]);
  assert.deepEqual(calls, [item.url, item.url, item.url, site + '/catalog/', site + hot, site + salads]);
});
