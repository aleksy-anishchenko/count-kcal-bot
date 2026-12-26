import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { MIGRATIONS } from './migrations.ts';

test('обновление со схемы 6 сохраняет дневник и сбрасывает потенциально неверные оценки товаров', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const migration of MIGRATIONS.slice(0, 6)) db.exec(migration);
  db.exec(`
    INSERT INTO entries VALUES (12, 1, '2026-01-02', '2026-01-02T03:04:05.000Z', 'чай');
    INSERT INTO food VALUES (24, 12, 'чай', '200 мл', 5, NULL, 0, 1);
    INSERT INTO products (barcode, name, kcal100, origin, fetched_at, nutrition_estimated) VALUES
      ('1', 'А', 50, 'off', '2026-01-02', 0),
      ('2', 'Б', 55, 'off', '2026-01-02', 1),
      ('3', 'В', 60, 'rskrf', '2026-01-02', 0);
  `);
  for (const migration of MIGRATIONS.slice(6)) db.exec(migration);
  const food = db.prepare('SELECT * FROM entries JOIN food ON entries.id = food.entry_id').get();
  assert.equal(food?.entry_id, 12);
  assert.equal(food?.kcal, 5);
  assert.equal(food?.protein, null);
  assert.equal(food?.source_details, null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM menu_cache').get()?.n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM menu_drafts').get()?.n, 0);
  const products = db.prepare('SELECT kcal100, nutrition_estimated FROM products ORDER BY barcode').all();
  assert.deepEqual(products.map(p => [p.kcal100, p.nutrition_estimated]), [[50, 0], [null, 0], [null, 0]]);
  assert.equal(db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('обновление со схемы 10 сохраняет старые записи и оставляет первый вход обязательным', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const migration of MIGRATIONS.slice(0, 10)) db.exec(migration);
  db.exec(`
    INSERT INTO entries VALUES (12, 1, '2026-01-02', '2026-01-01T22:04:05.000Z', 'чай');
    INSERT INTO food VALUES (24, 12, 'чай', '200 мл', 5, NULL, 0, 1, NULL);
    INSERT INTO menu_drafts VALUES (3, 1, 'pending', 2, 5678, '{"lines":[]}');
    INSERT INTO clear_requests VALUES (2, 1, '2026-01-02', 12);
  `);
  db.exec(MIGRATIONS[10]);
  const entry = db.prepare('SELECT * FROM entries JOIN food ON entries.id = food.entry_id').get();
  assert.equal(entry?.day, '2026-01-02');
  assert.equal(entry?.time_zone, null);
  assert.equal(entry?.kcal, 5);
  assert.equal(db.prepare('SELECT revision FROM menu_drafts').get()?.revision, 2);
  assert.equal(db.prepare('SELECT last_id FROM clear_requests').get()?.last_id, 12);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM user_profiles').get()?.n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM app_invites').get()?.n, 0);
  assert.equal(db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('обновление со схемы 9 сохраняет дневник и черновики, сбрасывает только числа из разбора Роскачества', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const migration of MIGRATIONS.slice(0, 9)) db.exec(migration);
  db.exec(`
    INSERT INTO entries VALUES (12, 1, '2026-01-02', '2026-01-02T03:04:05.000Z', 'чай');
    INSERT INTO food VALUES (24, 12, 'чай', '200 мл', 5, NULL, 0, 1, '{"kind":"estimate"}');
    INSERT INTO processed_actions VALUES (1, 'saved');
    INSERT INTO menu_cache VALUES ('index', '{"items":[]}', 1234);
    INSERT INTO menu_drafts VALUES (3, 1, 'pending', 2, 5678, '{"lines":[]}');
    INSERT INTO products (barcode, name, kcal100, protein100, fat100, carbs100, basis_unit,
                          origin, fetched_at, nutrition_estimated) VALUES
      ('1', 'А', 50, 1, 2, 7, 'g', 'off', '2026-01-02', 0),
      ('2', 'Б', 55, 2, 3, 5, 'g', 'rskrf', '2026-01-02', 0),
      ('3', 'В', 60, 2, 4, 4, 'g', 'rskrf', '2026-01-02', 1);
  `);
  db.exec(MIGRATIONS[9]);
  const meal = db.prepare('SELECT * FROM entries JOIN food ON entries.id = food.entry_id').get();
  assert.equal(meal?.user_id, 1);
  assert.equal(meal?.kcal, 5);
  assert.equal(meal?.source_details, '{"kind":"estimate"}');
  assert.equal(db.prepare('SELECT action_key FROM processed_actions').get()?.action_key, 'saved');
  assert.equal(db.prepare('SELECT payload FROM menu_cache').get()?.payload, '{"items":[]}');
  const draft = db.prepare('SELECT * FROM menu_drafts WHERE user_id = 1 AND id = 3').get();
  assert.equal(draft?.revision, 2);
  assert.equal(draft?.payload, '{"lines":[]}');
  const products = db.prepare('SELECT * FROM products ORDER BY barcode').all();
  assert.deepEqual(products.map(p => [
    p.kcal100, p.protein100, p.fat100, p.carbs100, p.basis_unit, p.serving_size, p.fetched_at,
  ]), [
    [50, 1, 2, 7, 'g', null, '2026-01-02'],
    [null, null, null, null, null, null, '1970-01-01T00:00:00.000Z'],
    [60, 2, 4, 4, 'g', null, '2026-01-02'],
  ]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM clear_requests').get()?.n, 0);
  assert.deepEqual(db.prepare("PRAGMA index_info('entries_user_time')").all().map(row => row.name),
    ['user_id', 'created_at']);
  assert.equal(db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
