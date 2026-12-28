import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { dayKey } from '../utils/days.ts';
import { MIGRATIONS, migrateVersion } from './migrations.ts';

test('перенос со схемы 16 не угадывает режим из анкеты и оставляет данные дневника без изменений', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const migration of MIGRATIONS.slice(0, 16)) db.exec(migration);
  db.exec(`
    INSERT INTO user_profiles (user_id, time_zone, kcal_goal, protein_goal, fat_goal, carbs_goal, fiber_goal,
      steps_goal, plan_revision, goal_setup, target_g, start_day, goal_answers) VALUES
      (1,'Asia/Barnaul',2050,90,60,225,24,8000,7,'done',70000,'2026-12-27',
       '{"sex":"f","age":31,"height":171.5,"weight":75.25,"level":2,"intent":"keep"}');
    INSERT INTO user_profiles (user_id, time_zone, goal_setup) VALUES (2,'UTC','skipped');
    INSERT INTO goal_versions VALUES (1,'2026-12-27',1800,90,60,225,24,8000),(1,'2026-12-28',2050,90,60,225,24,8000);
    INSERT INTO daily_steps VALUES (1,'2026-12-27',7310);
    INSERT INTO weight_entries VALUES (1,'2026-12-27',75250);
    INSERT INTO entries VALUES (12,1,'2026-12-27','2026-12-27T03:04:05.000Z','чай','Asia/Barnaul');
    INSERT INTO food VALUES (24,12,'чай','200 мл',5,NULL,0,1,NULL,NULL);
  `);
  const before = db.prepare('SELECT * FROM user_profiles ORDER BY user_id').all();
  const history = () => ['goal_versions', 'daily_steps', 'weight_entries', 'entries', 'food']
    .map(name => db.prepare('SELECT * FROM ' + name).all());
  const records = history();
  migrateVersion(db, 17, () => assert.fail('В версии 17 история не должна зависеть от даты обновления'));
  const profiles = db.prepare('SELECT * FROM user_profiles ORDER BY user_id').all();
  assert.deepEqual(profiles.map(row => ({ ...row })), before.map(row => ({ ...row, plan_settings: null })));
  assert.deepEqual(history(), records);
  assert.throws(() => db.exec("UPDATE user_profiles SET plan_settings = '[]'"), /CHECK/);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
});

test('перенос целей со схемы 15 начинает историю с местной даты перехода, прежним участникам вес скрыт', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const migration of MIGRATIONS.slice(0, 15)) db.exec(migration);
  db.exec(`
    INSERT INTO user_profiles (user_id,time_zone,kcal_goal,protein_goal,fiber_goal,steps_goal,show_fat) VALUES
      (1,'Asia/Barnaul',2000,110,28,7500,0), (2,'Europe/Moscow',NULL,120,NULL,NULL,1), (3,'UTC',NULL,NULL,NULL,NULL,1);
    INSERT INTO daily_steps VALUES (1,'2026-12-28',1234);
  `);
  const now = new Date('2026-12-27T18:00:00Z');
  migrateVersion(db, 16, zone => dayKey(now, zone));
  db.exec("INSERT INTO user_profiles (user_id, time_zone) VALUES (4, 'UTC')");
  const rows = db.prepare('SELECT * FROM goal_versions ORDER BY user_id').all();
  assert.deepEqual(rows.map(row => Object.values(row)), [
    [1, '2026-12-28', 2000, 110, null, null, 28, 7500], [2, '2026-12-27', null, 120, null, null, null, null],
  ]);
  const settings = db.prepare('SELECT goal_setup, show_weight, show_fat FROM user_profiles ORDER BY user_id').all();
  assert.deepEqual(settings.map(row => Object.values(row)), [
    ['done', 0, 0], ['done', 0, 1], ['skipped', 0, 1], ['new', 1, 1],
  ]);
  assert.equal(db.prepare('SELECT steps FROM daily_steps').get()?.steps, 1234);
  assert.equal(db.prepare('SELECT count(*) n FROM weight_entries').get()?.n, 0);
  assert.throws(() => db.exec("INSERT INTO weight_entries VALUES(1,'2026-02-29',75000)"), /CHECK/);
  assert.throws(() => db.exec("INSERT INTO weight_entries VALUES(1,'2026-02-28',75001)"), /CHECK/);
  db.exec("INSERT INTO weight_entries VALUES(1,'2026-02-28',75000); DELETE FROM user_profiles WHERE user_id = 1");
  assert.equal(db.prepare('SELECT count(*) n FROM weight_entries').get()?.n, 0);
  assert.equal(db.prepare('SELECT count(*) n FROM goal_versions').get()?.n, 1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
});

test('обновление со схемы 14 сохраняет дневник и цели, новые показатели остаются неизвестными', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const migration of MIGRATIONS.slice(0, 14)) db.exec(migration);
  db.exec(`
    INSERT INTO user_profiles VALUES (1, 'Asia/Barnaul', 2100, 120, NULL, 200);
    INSERT INTO entries VALUES (12, 1, '2026-01-02', '2026-01-02T03:04:05.000Z', 'чай', 'Asia/Barnaul');
    INSERT INTO food VALUES (24, 12, 'чай', '200 мл', 5, NULL, 0, 1, NULL);
    INSERT INTO products (barcode, name, kcal100, origin, fetched_at) VALUES ('1', 'А', 50, 'off', '2026-01-02');
  `);
  db.exec(MIGRATIONS[14]);
  const profile = db.prepare('SELECT * FROM user_profiles WHERE user_id = 1').get();
  assert.deepEqual({ ...profile }, {
    user_id: 1, time_zone: 'Asia/Barnaul', kcal_goal: 2100, protein_goal: 120, fat_goal: null, carbs_goal: 200,
    fiber_goal: null, steps_goal: null, show_kcal: 1, show_protein: 1, show_fat: 1, show_carbs: 1, show_fiber: 1, show_steps: 1,
  });
  assert.deepEqual({ ...db.prepare('SELECT kcal, fiber FROM food').get() }, { kcal: 5, fiber: null });
  assert.deepEqual({ ...db.prepare('SELECT kcal100, fiber100 FROM products').get() }, { kcal100: 50, fiber100: null });
  assert.throws(() => db.exec('UPDATE user_profiles SET fiber_goal = 10000'), /CHECK/);
  assert.throws(() => db.exec('UPDATE user_profiles SET steps_goal = 1000000'), /CHECK/);
  assert.throws(() => db.exec('UPDATE user_profiles SET show_steps = 2'), /CHECK/);
  const insert = db.prepare('INSERT INTO daily_steps VALUES (1, ?, ?)');
  assert.throws(() => insert.run('2026-02-29', 1), /CHECK/);
  for (const value of [-1, 0.5, 1_000_000]) assert.throws(() => insert.run('2026-01-02', value), /CHECK/);
  insert.run('2026-01-02', 0);
  assert.throws(() => insert.run('2026-01-02', 10), /UNIQUE/);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('обновление со схемы 13 сохраняет калории и не задаёт цели БЖУ', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const migration of MIGRATIONS.slice(0, 13)) db.exec(migration);
  db.exec("INSERT INTO user_profiles VALUES (1, 'Asia/Barnaul', 2150)");
  db.exec(MIGRATIONS[13]);
  const profile = db.prepare('SELECT * FROM user_profiles WHERE user_id = 1').get();
  assert.equal(profile?.time_zone, 'Asia/Barnaul');
  assert.equal(profile?.kcal_goal, 2150);
  for (const column of ['protein_goal', 'fat_goal', 'carbs_goal']) {
    assert.equal(profile?.[column], null);
    const update = db.prepare(`UPDATE user_profiles SET ${column} = ? WHERE user_id = 1`);
    for (const value of [0, -1, 50.5, 10000]) assert.throws(() => update.run(value), /CHECK/);
    for (const value of [1, 9999, null]) assert.equal(update.run(value).changes, 1);
  }
});

test('обновление со схемы 12 сохраняет пояс и оставляет цель пустой', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const migration of MIGRATIONS.slice(0, 12)) db.exec(migration);
  db.exec("INSERT INTO user_profiles VALUES (1, 'Asia/Barnaul')");
  db.exec(MIGRATIONS[12]);
  const profile = db.prepare('SELECT time_zone, kcal_goal FROM user_profiles WHERE user_id = 1').get();
  assert.equal(profile?.time_zone, 'Asia/Barnaul');
  assert.equal(profile?.kcal_goal, null);
  const update = db.prepare('UPDATE user_profiles SET kcal_goal = ? WHERE user_id = 1');
  for (const value of [0, -1, 1500.5, 100000]) assert.throws(() => update.run(value), /CHECK/);
  for (const value of [1, 99999, null]) assert.equal(update.run(value).changes, 1);
});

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
