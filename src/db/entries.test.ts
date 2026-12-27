// База в памяти: у каждого файла тестов свой процесс и своя пустая база. Тесты делят её, поэтому разные userId.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FoodItem } from '../recognition/types.ts';
import { closeDb } from './connection.ts';
import { saveUserTimeZone } from './profiles.ts';
import {
  addEntry as save, deleteDayEntries, deleteEntryById, deleteLastEntry, findDuplicateEntry, getDayFood, isProcessed,
  getDayEntries, getDaySummaries, getDaySummary, getLastEntryIdOfDay, registerLatePhotos, requestDayClear, resolveDayClear,
} from './entries.ts';

after(() => closeDb());

function addEntry(userId: number, text: string, food: FoodItem[], sentAt: Date) {
  const entry = save(userId, text, food, sentAt, `seed:${text}`);
  assert.ok(entry);
  return entry;
}

const item = (name: string, kcal: number | null, extra: Partial<FoodItem> = {}): FoodItem =>
  ({ name, amount: null, kcal, protein: 1, fat: 1, carbs: 1, ...extra });

test('addEntry + getDayFood + getDaySummary', () => {
  const userId = 1;
  const { day } = addEntry(userId, 'овсянка и банан', [item('овсянка', 260), item('банан', 90)], new Date('2026-10-20T08:00:00Z'));
  assert.equal(day, '2026-10-20');

  const food = getDayFood(userId, day);
  assert.deepEqual(food.map((f) => f.name), ['овсянка', 'банан']);

  const summary = getDaySummary(userId, day);
  assert.equal(summary.kcal, 350);
  assert.equal(summary.foodCount, 2);
});

test('дата и часовой пояс записи сохраняются при последующих изменениях профиля', () => {
  const sentAt = new Date('2026-12-26T17:30:00Z');
  saveUserTimeZone(17, 'Asia/Barnaul');
  const first = addEntry(17, 'чай', [item('чай', 0)], sentAt);
  saveUserTimeZone(17, 'Europe/Moscow');
  const second = addEntry(17, 'банан', [item('банан', 90)], sentAt);
  assert.equal(first.day, '2026-12-27');
  assert.equal(second.day, '2026-12-26');
  assert.equal(deleteEntryById(17, first.id)?.timeZone, 'Asia/Barnaul');
  assert.equal(deleteEntryById(17, second.id)?.timeZone, 'Europe/Moscow');
});

test('клетчатка: нули, неизвестные и частичные значения различаются в блюдах и итогах', () => {
  const userId = 71;
  addEntry(userId, 'обед', [
    item('каша', 200, { fiber: 2.75 }), item('кофе', 3, { fiber: 0 }), item('банан', 90),
  ], new Date('2026-10-19T08:00:00Z'));
  addEntry(userId, 'ужин', [item('суп', 240, { fiber: null })], new Date('2026-10-20T08:00:00Z'));
  const days = getDaySummaries(userId, ['2026-10-18', '2026-10-19', '2026-10-20']);
  assert.deepEqual(days.map(d => [d.fiber, d.fiberKnown, d.foodCount]), [
    [0, 0, 0], [2.75, 2, 3], [null, 0, 1],
  ]);
  const [{ food }] = getDayEntries(userId, '2026-10-19');
  assert.deepEqual(food.map(f => f.fiber), [2.75, 0, undefined]);
  assert.deepEqual(getDayFood(userId, '2026-10-19'), food);
});

test('getDaySummary: известна лишь часть значений жиров', () => {
  const userId = 2;
  const { day } = addEntry(userId, 'x', [item('а', 100), item('б', 50, { fat: null })], new Date('2026-10-20T08:00:00Z'));
  const summary = getDaySummary(userId, day);
  assert.deepEqual([summary.kcal, summary.fat, summary.foodCount], [150, 1, 2]);
  assert.deepEqual([summary.proteinKnown, summary.fatKnown, summary.carbsKnown], [2, 1, 2]);
});

test('getDaySummaries: дни без записей возвращаются с нулями', () => {
  const userId = 3;
  addEntry(userId, 'x', [item('а', 100)], new Date('2026-10-19T08:00:00Z'));
  const summaries = getDaySummaries(userId, ['2026-10-18', '2026-10-19', '2026-10-20']);
  assert.deepEqual(summaries.map((s) => [s.day, s.foodCount, s.kcal]), [
    ['2026-10-18', 0, 0],
    ['2026-10-19', 1, 100],
    ['2026-10-20', 0, 0],
  ]);
});

test('deleteLastEntry удаляет последнюю запись и её продукты каскадом', () => {
  const userId = 4;
  const sentAt = new Date('2026-10-20T08:00:00Z');
  addEntry(userId, 'первая', [item('а', 100)], sentAt);
  addEntry(userId, 'вторая', [item('б', 200)], sentAt);

  const removed = deleteLastEntry(userId, 'undo:1');
  assert.equal(removed?.text, 'вторая');
  assert.equal(removed?.createdAt, '2026-10-20T08:00:00.000Z');
  assert.deepEqual(getDayFood(userId, '2026-10-20').map((f) => f.name), ['а']);

  assert.equal(deleteLastEntry(userId, 'undo:1'), undefined);
  assert.equal(deleteLastEntry(userId, 'undo:2')?.text, 'первая');
  assert.equal(deleteLastEntry(userId, 'undo:3'), null);
});

test('deleteEntryById: чужой userId не удаляет, повторное удаление даёт null', () => {
  const userId = 5;
  const { id } = addEntry(userId, 'x', [item('а', 100)], new Date('2026-10-20T08:00:00Z'));
  assert.equal(deleteEntryById(999, id), null);
  assert.equal(deleteEntryById(userId, id)?.id, id);
  assert.equal(deleteEntryById(userId, id), null);
});

test('deleteDayEntries не трогает записи, добавленные после вопроса', () => {
  const userId = 6;
  const sentAt = new Date('2026-10-20T08:00:00Z');
  addEntry(userId, 'а', [item('а', 100)], sentAt);
  const { day } = addEntry(userId, 'б', [item('б', 100)], sentAt);
  const upToId = getLastEntryIdOfDay(userId, day);
  assert.ok(upToId !== null);
  addEntry(userId, 'в', [item('в', 100)], sentAt);

  assert.equal(deleteDayEntries(userId, day, upToId), 2);
  assert.deepEqual(getDayFood(userId, day).map((f) => f.name), ['в']);
});

test('getLastEntryIdOfDay без записей — null', () => {
  assert.equal(getLastEntryIdOfDay(7, '2026-10-20'), null);
});

test('/clear: вопрос относится к владельцу, исходному дню и записям до команды', () => {
  const date = new Date('2026-10-20T08:00:00Z');
  const { day: yesterday } = addEntry(15, 'чай', [item('чай', 5)], new Date('2026-10-19T08:00:00Z'));
  addEntry(16, 'кофе', [item('кофе', 20)], date);
  const { day } = addEntry(15, 'обед', [item('обед', 200)], date);
  const question = requestDayClear(15, day, 'command');
  assert.ok(question);
  assert.equal(question.summary.kcal, 200);
  addEntry(15, 'ужин', [item('ужин', 400)], date);
  assert.equal(requestDayClear(15, day, 'command'), undefined);
  assert.equal(resolveDayClear(16, question.id, true), null);
  assert.equal(resolveDayClear(16, question.id, false), null);
  assert.deepEqual(resolveDayClear(15, question.id, true), { day, removedCount: 1 });
  assert.equal(getDaySummary(15, yesterday).kcal, 5);
  assert.equal(getDaySummary(15, day).kcal, 400);
  assert.equal(getDaySummary(16, day).kcal, 20);
});

test('findDuplicateEntry: тот же текст в окне, вне окна и другой текст', () => {
  const userId = 8;
  const until = new Date('2026-10-20T10:15:00Z');
  addEntry(userId, 'кофе', [item('кофе', 5)], new Date('2026-10-20T10:00:00Z'));
  assert.equal(findDuplicateEntry(userId, 'кофе', new Date('2026-10-20T09:50:00Z'), until)?.createdAt, '2026-10-20T10:00:00.000Z');
  assert.equal(findDuplicateEntry(userId, 'кофе', new Date('2026-10-20T10:01:00Z'), until), null);
  assert.equal(findDuplicateEntry(userId, 'чай', new Date('2026-10-20T09:50:00Z'), until), null);
  assert.equal(findDuplicateEntry(userId, 'кофе', new Date('2026-10-20T09:50:00Z'), new Date('2026-10-20T09:59:00Z')), null);
});

test('откат при ошибке второго блюда освобождает ключ и не оставляет частичную запись', () => {
  const date = new Date('2026-10-20T08:00:00Z');
  assert.throws(() => save(9, 'тест', [item('а', 100), item('б', null)], date, 'm1'), /калорийность/);
  assert.equal(isProcessed(9, 'm1'), false);
  assert.equal(getLastEntryIdOfDay(9, '2026-10-20'), null);
  assert.ok(save(9, 'тест', [item('а', 100), item('б', 10)], date, 'm1'));
  assert.equal(getDaySummary(9, '2026-10-20').kcal, 110);
});

test('после отмены старая доставка не создаёт запись заново, ключи разных пользователей независимы', () => {
  const date = new Date('2026-10-20T08:00:00Z');
  const create = (userId: number) => save(userId, 'чай', [item('чай', 0)], date, 'm1');
  const first = create(10);
  assert.ok(first);
  assert.ok(deleteEntryById(10, first.id));
  assert.equal(create(10), undefined);
  assert.equal(getLastEntryIdOfDay(10, first.day), null);
  assert.ok(create(11));
});

test('повтор /undo из пустого дневника не удаляет позже добавленную запись', () => {
  assert.equal(deleteLastEntry(12, 'undo'), null);
  const entry = addEntry(12, 'чай', [item('чай', 0)], new Date('2026-10-20T08:00:00Z'));
  assert.equal(deleteLastEntry(12, 'undo'), undefined);
  assert.equal(getLastEntryIdOfDay(12, entry.day), entry.id);
});

test('запоздавший снимок отличается от повторной доставки альбома', () => {
  const date = new Date('2026-10-20T08:00:00Z');
  assert.ok(save(14, 'альбом', [item('суп', 160)], date, 'a', { memberKeys: ['p1', 'p2'] }));
  assert.equal(registerLatePhotos(14, ['p1', 'p2']), false);
  assert.equal(registerLatePhotos(14, ['p2', 'p3', 'p4']), true);
  assert.equal(registerLatePhotos(14, ['p3', 'p4']), false);
  assert.equal(getDaySummary(14, '2026-10-20').foodCount, 1);
});

test('итог сохраняет неизвестное БЖУ и явный ноль, округление не накапливается', () => {
  const fish = item('рыба', 76.5, { protein: null, fat: 0 });
  const { day } = addEntry(13, 'рыба', [fish, fish], new Date('2026-10-20T08:00:00Z'));
  const summary = getDaySummary(13, day);
  assert.deepEqual([summary.kcal, summary.protein, summary.fat, summary.fatKnown], [153, null, 0, 2]);
});
