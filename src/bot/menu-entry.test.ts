import assert from 'node:assert/strict';
import { after, beforeEach, mock, test } from 'node:test';
import { closeDb, db } from '../db/connection.ts';
import { clearExpiredDrafts, readDraft } from '../db/drafts.ts';
import { getDayFood, getDaySummary } from '../db/entries.ts';
import { readIndex, storeCard, storeIndex } from '../menu/cache.ts';
import { installStarterMenu } from '../menu/starter.ts';
import { dayKey } from '../utils/days.ts';
import { createBot } from './create-bot.ts';
import {
  type ApiCall, buttonData, callbackAnswers, connectFakeTelegram, editedTexts, sentText,
} from './fake-telegram.ts';

const lunch = '2 филе минтая, 1 салат цезарь, картошка талченная и соус чесночный';
const start = Date.parse('2026-12-25T20:59:30Z');
const requests: string[] = [];
let aiError = false;
let tg: ReturnType<typeof connectFakeTelegram>;
const today = () => getDayFood(1, dayKey());
const button = (calls: ApiCall[], action: string) => {
  const data = buttonData(calls).find(key => key.endsWith(':' + action));
  assert.ok(data, `Нет кнопки ${action}, доступны ${buttonData(calls).join(', ')}`);
  return data;
};

mock.timers.enable({ apis: ['Date'], now: start });
mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
  if (!url.startsWith('https://api.deepseek.com/')) {
    requests.push(url);
    return new Response('Нет данных', { status: 404 });
  }
  assert.equal(typeof init?.body, 'string');
  const input = JSON.parse(init?.body as string) as { messages: { content: string }[] };
  const name = input.messages[1].content;
  requests.push(name);
  if (aiError) return new Response('', { status: 400 });
  const food = [{ name, amount: '25 г', kcal: 75, protein: 1, fat: 7, carbs: 2 }];
  return Response.json({ choices: [{ message: { content: JSON.stringify({ food }) } }] });
});
beforeEach(() => {
  mock.timers.setTime(start);
  db.exec('DELETE FROM entries; DELETE FROM processed_actions; DELETE FROM menu_drafts; DELETE FROM menu_cache');
  tg = connectFakeTelegram(createBot('test'));
  requests.length = 0;
  aiError = false;
  installStarterMenu();
  storeIndex(readIndex()!.index);
});
after(() => closeDb());

test('обед из сообщения, пропуск соуса, повтор кнопки и отмена целого обеда', async () => {
  const question = await tg.sendText(lunch);
  assert.match(sentText(question), /2 × 85 г = 170 г — 153 ккал/);
  assert.match(sentText(question), /90 ккал на 100 г, по БЖУ около 114/);
  assert.match(JSON.stringify(question), /https:\/\/vilka-lozhka\.ru\/catalog\/detail\/file-mintaya/);
  assert.match(sentText(question), /924 ккал · Б 61 \/ Ж 46 \/ У 78/);
  assert.match(sentText(question), /соус чесночный.*не нашёл/);
  assert.deepEqual(buttonData(await tg.redeliver()), buttonData(question));
  assert.deepEqual(today(), []);
  const skip = button(question, 'skip');
  const forgedSave = skip.replace(/skip$/, 'save');
  await tg.pressButton(forgedSave);
  assert.equal(today().length, 0);
  const review = await tg.pressButton(skip);
  assert.match(editedTexts(review)[0], /Пропущено: соус чесночный/);
  const save = button(review, 'save');
  assert.match(callbackAnswers(await tg.pressButton(skip))[0], /устарел/);
  const saved = await tg.pressButton(save);
  assert.match(sentText(saved), /Записал/);
  assert.match(sentText(saved), /Пропустил.*соус/);
  await tg.pressButton(save);
  const totals = getDaySummary(1, dayKey());
  assert.equal(totals.foodCount, 3);
  assert.equal(totals.kcal, 924);
  assert.equal(totals.protein, 61.3);
  assert.equal(totals.fat, 45.84);
  assert.ok(Math.abs(totals.carbs! - 78.24) < 1e-8);
  assert.match(sentText(await tg.sendText('/today')), /Вилка-Ложка/);
  await tg.sendText('/undo');
  await tg.pressButton(save);
  assert.deepEqual(today(), []);
  assert.deepEqual(requests, []);
});

test('минтай, птитим и салат с кунжутовым соусом сохраняются тремя позициями по меню', async () => {
  const index = readIndex()!.index;
  const pasta = {
    name: 'Макароны «Птитим»', category: 'Гарниры',
    url: 'https://vilka-lozhka.ru/catalog/detail/makarony-ptitim-20355-36614/',
  };
  const salad = {
    name: 'Салат с курицей и кунжутным соусом', category: 'Салаты',
    url: 'https://vilka-lozhka.ru/catalog/detail/salat-s-kuritsey-i-kunzhutnym-sousom-6079-35983/',
  };
  storeIndex({ ...index, items: [...index.items, pasta, salad] });
  storeCard({ ...pasta, portion: 150, unit: 'g', kcal: 262.5, protein: 6.9, fat: 7.3, carbs: 41.5 });
  storeCard({ ...salad, portion: 135, unit: 'g', kcal: 90, protein: 6.5, fat: 3.5, carbs: 8 });

  const review = await tg.sendText('2 филе минтая нежное, макароны птитим, салат с курицей и кунжутовым соусом');
  assert.doesNotMatch(sentText(review), /❔|Что делать с/);
  assert.match(sentText(review), /Салат с курицей и кунжутным соусом — 135 г — 122 ккал/);
  assert.match(sentText(review), /668 ккал · Б 57 \/ Ж 18 \/ У 78/);
  assert.deepEqual(today(), []);
  const save = button(review, 'save');
  await tg.pressButton(save);
  await tg.pressButton(save);
  await tg.pressButton(button(review, 'save'));
  assert.deepEqual(today().map(f => [f.name, f.kcal]), [
    ['Филе минтая «Нежное»', 153], [pasta.name, 393.75], [salad.name, 121.5],
  ]);
  assert.deepEqual(requests, []);
});

test('оценка уходит в модель только за соусом. Черновик переживает смену экземпляра бота и полночь', async () => {
  const oldDay = dayKey();
  const question = await tg.sendText(lunch);
  const estimate = button(question, 'estimate');
  const [, id, revision] = estimate.split(':').map(Number);
  assert.equal(readDraft(2, { id, revision }), null);
  const review = await tg.pressButton(estimate);
  assert.deepEqual(requests, ['соус чесночный']);
  assert.match(editedTexts(review)[0], /соус чесночный · оценка/);
  assert.deepEqual(today(), []);
  mock.timers.tick(60_000);
  assert.notEqual(dayKey(), oldDay);
  const restarted = connectFakeTelegram(createBot('test'));
  await restarted.pressButton(button(review, 'save'));
  assert.equal(today().length, 0);
  const food = getDayFood(1, oldDay);
  assert.equal(food[0].details?.kind, 'vilka');
  assert.equal(food[3].details?.kind, 'estimate');
  assert.equal(getDaySummary(1, oldDay).kcal, 999);
});

test('неоднозначный минтай, выбор, закрытие черновика и истечение срока', async () => {
  const question = await tg.sendText('минтай');
  assert.equal(buttonData(question).filter(k => /:\d$/.test(k)).length, 3);
  const review = await tg.pressButton(button(question, '1'));
  assert.match(editedTexts(review)[0], /запеченный с грибами/);
  const save = button(review, 'save');
  await tg.pressButton(button(review, 'cancel'));
  await tg.pressButton(save);
  const later = await tg.sendText('пюре');
  mock.timers.tick(30 * 60_000);
  assert.match(callbackAnswers(await tg.pressButton(button(later, 'save')))[0], /устарел/);
  assert.equal(getDaySummary(1, '2026-12-25').foodCount, 0);
  assert.deepEqual(requests, []);
});

test('явное меню, дробная порция и граммы, источник сохранён независимо от обновлений', async () => {
  assert.match(sentText(await tg.sendText('/vl')), /Барнаул/);
  await tg.sendText('/vl полпорции пюре');
  await tg.redeliver();
  await tg.sendText('Вилка-ложка, пюре 100 г');
  const food = today();
  assert.deepEqual(food.map(f => f.kcal), [210, 280]);
  const details = food[0].details;
  assert.ok(details?.kind === 'vilka');
  assert.equal(details.amount, 75);
  assert.equal(details.card.portion, 150);
  storeCard({ ...details.card, kcal: 1 });
  assert.deepEqual(today(), food);
  assert.deepEqual(requests, []);
});

test('домашняя еда и посторонний текст идут обычным путём и не отвечают на вопрос о соусе', async () => {
  const ask = await tg.sendText(lunch);
  await tg.sendText('Дома, пюре 100 г');
  await tg.sendText('банан');
  await tg.pressButton(button(ask, 'cancel'));
  const mash = await tg.sendText('пюре');
  await tg.pressButton(button(mash, 'home'));
  assert.deepEqual(requests, ['пюре 100 г', 'банан', 'пюре']);
  assert.equal(today().length, 3);
});

test('неактуальный список требует подтверждения даже с явным указанием кафе', async () => {
  storeIndex(readIndex()!.index, 0);
  const question = await tg.sendText('/vl цезарь');
  assert.match(sentText(question), /устаревшими/);
  assert.deepEqual(today(), []);
  await tg.pressButton(button(question, 'save'));
  const source = today()[0].details;
  assert.ok(source?.kind === 'vilka' && source.stale);
  assert.deepEqual(requests, []);
});

test('ошибка оценки не теряет обед, повторное нажатие позволяет закончить', async () => {
  const ask = await tg.sendText(lunch);
  aiError = true;
  const failure = await tg.pressButton(button(ask, 'estimate'));
  assert.match(sentText(failure), /не удалось|ошибк/i);
  assert.deepEqual(today(), []);
  aiError = false;
  const review = await tg.pressButton(button(ask, 'estimate'));
  await tg.pressButton(button(review, 'save'));
  assert.equal(today().length, 4);
});

test('ввод как в разговоре, вес через запятую и неизвестная масса одной штуки', async () => {
  const q = await tg.sendText('На обед я съел 2 филе минтая и пюре, 200 г');
  assert.match(sentText(q), /713 ккал/);
  await tg.pressButton(button(q, 'cancel'));
  await tg.sendText('Сегодня в Вилке-Ложке взял пюре, 100 г');
  const issue = await tg.sendText('/vl 2 шт пюре');
  assert.match(sentText(issue), /вес или число порций/);
  assert.deepEqual(today().map(item => item.kcal), [280]);
  assert.deepEqual(requests, []);
});

test('при отказе Telegram изменить вопрос новые кнопки придут отдельным сообщением', async () => {
  const q = await tg.sendText(lunch);
  tg.failNext('editMessageText', 'message to edit not found');
  const review = await tg.pressButton(button(q, 'skip'));
  const save = button(review, 'save');
  tg.failNext('sendMessage', 'timeout');
  const result = await tg.pressButton(save);
  assert.match(sentText(result), /уже сохранена/);
  await tg.pressButton(save);
  assert.equal(today().length, 3);
});

test('если обновить и отправить кнопки не удалось, старая кнопка возвращает текущий обед', async () => {
  const pick = button(await tg.sendText('минтай'), '0');
  tg.failNext('editMessageText', 'message to edit not found');
  tg.failNext('sendMessage', 'timeout');
  await tg.pressButton(pick);
  assert.deepEqual(today(), []);
  const restarted = connectFakeTelegram(createBot('test'));
  const review = await restarted.pressButton(pick);
  const save = button(review, 'save');
  assert.deepEqual(today(), []);
  await restarted.pressButton(save);
  await restarted.pressButton(save);
  assert.deepEqual(today().map(f => f.name), ['Филе минтая «Нежное»']);
  assert.deepEqual(requests, []);
});

test('устаревшая кнопка не повторяет оценку и не отменяет более новую версию обеда', async () => {
  const question = await tg.sendText(lunch);
  const estimate = button(question, 'estimate');
  const save = button(await tg.pressButton(estimate), 'save');
  assert.equal(button(await tg.pressButton(estimate), 'save'), save);
  assert.equal(button(await tg.pressButton(button(question, 'cancel')), 'save'), save);
  assert.deepEqual(requests, ['соус чесночный']);
  assert.deepEqual(today(), []);
  await tg.pressButton(save);
  assert.equal(today().length, 4);
});

for (const cleanup of [false, true]) {
  test('повтор после истечения черновика не записывает обед ' + (cleanup ? 'после очистки' : 'до очистки'), async () => {
    const index = readIndex()!.index;
    const day = dayKey();
    storeIndex(index, 0);
    const save = button(await tg.sendText('/vl пюре 100 г'), 'save');
    assert.deepEqual(today(), []);
    mock.timers.tick(31 * 60_000);
    if (cleanup) clearExpiredDrafts();
    storeIndex(index);
    await tg.redeliver();
    await tg.pressButton(save);
    assert.deepEqual(getDayFood(1, day), []);
    assert.deepEqual(today(), []);
    assert.deepEqual(requests, []);
    await tg.sendText('/vl пюре 100 г');
    assert.deepEqual(getDayFood(1, day).map(f => f.kcal), [280]);
  });
}

test('сбой загрузки карточки не превращает выбранное блюдо в оценку нейросети', async () => {
  db.exec("DELETE FROM menu_cache WHERE cache_key <> 'index'");
  const q = await tg.sendText('минтай');
  const review = await tg.pressButton(button(q, '0'));
  assert.match(editedTexts(review)[0], /Не удалось проверить.*Филе минтая/);
  assert.ok(button(review, '0'));
  assert.ok(!buttonData(review).some(key => key.endsWith(':estimate')));
  assert.equal(requests.length, 1);
  assert.match(requests[0], /^https:\/\/vilka-lozhka\.ru\//);
  assert.deepEqual(today(), []);
});

test('если транзакцию нельзя завершить, откатываются и подтверждение, и еда', async () => {
  const question = await tg.sendText('пюре');
  const save = button(question, 'save');
  db.exec("CREATE TRIGGER reject_menu BEFORE INSERT ON food BEGIN SELECT RAISE(ABORT, 'test'); END");
  try {
    await tg.pressButton(save);
    assert.deepEqual(today(), []);
  } finally {
    db.exec('DROP TRIGGER reject_menu');
  }
  await tg.pressButton(save);
  assert.equal(today().length, 1);
});
