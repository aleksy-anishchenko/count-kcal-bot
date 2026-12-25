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
