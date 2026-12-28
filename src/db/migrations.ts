import type { DatabaseSync } from 'node:sqlite';

// Номер применённого шага база хранит в PRAGMA user_version; connection.ts применяет недостающие.
// Выпущенные миграции НЕ редактируем — новую дописываем в конец массива.

export const MIGRATIONS: string[] = [
  // 1. IF NOT EXISTS: у баз, созданных до появления миграций, таблицы уже есть при user_version 0.
  `
  -- Две таблицы: сообщение целиком (entries) и продукты из него (food).
  -- ON DELETE CASCADE: удалил запись из entries — её продукты удалятся сами (для /undo).
  CREATE TABLE IF NOT EXISTS entries (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER NOT NULL,
    day        TEXT    NOT NULL,   -- 'YYYY-MM-DD' в таймзоне TZ
    created_at TEXT    NOT NULL,   -- ISO-строка в UTC, момент отправки сообщения
    text       TEXT    NOT NULL    -- исходное сообщение, показываем в /undo
  );
  CREATE INDEX IF NOT EXISTS entries_user_day ON entries (user_id, day);

  CREATE TABLE IF NOT EXISTS food (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
    name     TEXT    NOT NULL,
    amount   TEXT,
    kcal     REAL,
    protein  REAL,
    fat      REAL,
    carbs    REAL
  );
  -- Без индекса JOIN с entries и каскадное удаление в /undo перебирают всю таблицу food.
  CREATE INDEX IF NOT EXISTS food_entry ON food (entry_id);

  -- Осталась от ранней версии с тренировками.
  DROP TABLE IF EXISTS workout;
  `,

  // 2. Кэш товаров Open Food Facts (их условие: один запрос = одно реальное сканирование).
  `
  CREATE TABLE products (
    barcode    TEXT PRIMARY KEY,  -- EAN-13 (UPC-A дополнен нулём слева)
    name       TEXT NOT NULL,
    quantity   TEXT,              -- вес упаковки как в базе: «250 г», «400 g e»
    kcal100    REAL NOT NULL,     -- всё на 100 г
    protein100 REAL,
    fat100     REAL,
    carbs100   REAL,
    fetched_at TEXT NOT NULL      -- когда скачали: пригодится, если захотим обновлять устаревшие
  );
  `,

  // 3. Роскачество: калорий может не быть. SQLite не снимает NOT NULL через ALTER — пересоздаём таблицу.
  `
  CREATE TABLE products_new (
    barcode     TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    quantity    TEXT,
    composition TEXT,
    kcal100     REAL,               -- NULL: в базе нет чисел, калории оценивает нейросеть по названию
    protein100  REAL,
    fat100      REAL,
    carbs100    REAL,
    origin      TEXT NOT NULL,      -- 'off' | 'rskrf'
    link        TEXT,
    fetched_at  TEXT NOT NULL
  );
  INSERT INTO products_new (barcode, name, quantity, kcal100, protein100, fat100, carbs100, origin, fetched_at)
    SELECT barcode, name, quantity, kcal100, protein100, fat100, carbs100, 'off', fetched_at FROM products;
  DROP TABLE products;
  ALTER TABLE products_new RENAME TO products;
  `,

  // 4. Оценка нейросети на 100 г для товаров без калорий хранится в тех же kcal100…carbs100.
  `
  ALTER TABLE products ADD COLUMN nutrition_estimated INTEGER NOT NULL DEFAULT 0;  -- 1: числа оценила нейросеть
  `,

  // 5. Расход токенов DeepSeek по дням, для /stats.
  `
  CREATE TABLE ai_usage (
    day                  TEXT PRIMARY KEY,   -- 'YYYY-MM-DD' в таймзоне TZ
    requests             INTEGER NOT NULL,
    prompt_tokens        INTEGER NOT NULL,   -- на входе: промпт, текст, картинки
    cached_prompt_tokens INTEGER NOT NULL,   -- из них попали в кэш DeepSeek (дешевле)
    completion_tokens    INTEGER NOT NULL    -- на выходе: ответ модели
  );
  `,

  // 6. /stats убран: расход токенов виден на platform.deepseek.com.
  `
  DROP TABLE ai_usage;
  `,

  // 7. Повторно доставленное сообщение не должно изменить дневник, даже после /undo.
  // Ключ живёт отдельно от entries, без текста сообщений и фотографий.
  `
  CREATE TABLE processed_actions (
    user_id    INTEGER NOT NULL,
    action_key TEXT NOT NULL,
    PRIMARY KEY (user_id, action_key)
  ) WITHOUT ROWID;

  ALTER TABLE products ADD COLUMN basis_unit TEXT CHECK (basis_unit IN ('g', 'ml'));
  -- Старые оценки и карточки Роскачества могли содержать данные за порцию вместо 100 г.
  -- Не используем такие числа даже при недоступности источника. Историю еды не трогаем.
  UPDATE products SET kcal100 = NULL, protein100 = NULL, fat100 = NULL, carbs100 = NULL,
    nutrition_estimated = 0, fetched_at = '1970-01-01T00:00:00.000Z'
  WHERE nutrition_estimated = 1 OR origin = 'rskrf';
  `,

  // 8. Меню «Вилки-Ложки» в Барнауле. Список блюд со сроком действия заменяем целиком.
  `
  CREATE TABLE menu_cache (
    cache_key  TEXT PRIMARY KEY,  -- 'index' или абсолютный URL карточки
    payload    TEXT NOT NULL,     -- JSON
    fetched_at INTEGER NOT NULL   -- миллисекунды с начала эпохи Unix
  ) WITHOUT ROWID;
  `,

  // 9. У записи своя копия исходных чисел. Обновление сайта не меняет дневник.
  `
  ALTER TABLE food ADD COLUMN source_details TEXT;
  CREATE TABLE menu_drafts (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER NOT NULL,
    action_key TEXT NOT NULL,
    revision   INTEGER NOT NULL DEFAULT 1,
    expires_at INTEGER NOT NULL,
    payload    TEXT NOT NULL,
    UNIQUE (user_id, action_key)
  );
  CREATE INDEX menu_drafts_expiry ON menu_drafts(expires_at);
  `,

  // 10. У двух кнопок /clear общий номер. Вопрос хранит границы удаления до первого решения.
  `
  CREATE TABLE clear_requests (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER NOT NULL,
    day        TEXT NOT NULL,
    last_id    INTEGER NOT NULL
  );

  -- Проверка повторного сообщения за последние 30 минут не должна читать весь дневник.
  CREATE INDEX entries_user_time ON entries(user_id, created_at);

  -- Размер порции из Open Food Facts может отличаться от массы упаковки.
  ALTER TABLE products ADD COLUMN serving_size TEXT;
  -- Старый разбор Роскачества мог принять калории упаковки за данные на 100 г.
  -- Сбрасываем только результат разбора в кэше. Записи дневника и оценки модели сохраняем.
  UPDATE products SET kcal100 = NULL, protein100 = NULL, fat100 = NULL, carbs100 = NULL,
    basis_unit = NULL, fetched_at = '1970-01-01T00:00:00.000Z'
  WHERE origin = 'rskrf' AND nutrition_estimated = 0;
  `,

  // 11. Зону устройства обновляем на входе в Mini App. Прошлые дни не меняем.
  `
  ALTER TABLE entries ADD COLUMN time_zone TEXT;
  CREATE TABLE user_profiles (
    user_id   INTEGER PRIMARY KEY,
    time_zone TEXT NOT NULL
  );
  CREATE TABLE app_invites (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    code_hash   TEXT NOT NULL UNIQUE,
    owner_id    INTEGER NOT NULL,
    created_at  INTEGER NOT NULL,
    expires_at  INTEGER NOT NULL,
    used_by     INTEGER,
    revoked_at  INTEGER
  );
  CREATE UNIQUE INDEX active_invite_per_user ON app_invites(owner_id, used_by)
    WHERE used_by IS NOT NULL AND revoked_at IS NULL;
  CREATE TABLE app_logins (
    digest     TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL
  ) WITHOUT ROWID;
  `,

  // 12. /start связывает Telegram ID с приглашением до подтверждения в Mini App.
  `
  CREATE TABLE pending_app_invites (
    user_id   INTEGER PRIMARY KEY,
    invite_id INTEGER NOT NULL REFERENCES app_invites(id) ON DELETE CASCADE
  );
  CREATE INDEX pending_by_invite ON pending_app_invites(invite_id);
  CREATE TRIGGER clear_pending_invite AFTER UPDATE OF used_by, revoked_at ON app_invites
  WHEN NEW.used_by IS NOT NULL OR NEW.revoked_at IS NOT NULL
  BEGIN
    DELETE FROM pending_app_invites WHERE invite_id = NEW.id OR user_id = NEW.used_by;
  END;
  `,

  // 13. Цель на день задаёт сам пользователь. Без цели оставляем NULL.
  `
  ALTER TABLE user_profiles ADD COLUMN kcal_goal INTEGER
    CHECK (kcal_goal IS NULL OR (typeof(kcal_goal) = 'integer' AND kcal_goal BETWEEN 1 AND 99999));
  `,

  // 14. Независимые цели по белкам, жирам и углеводам в граммах за день.
  `
  ALTER TABLE user_profiles ADD COLUMN protein_goal INTEGER
    CHECK (protein_goal IS NULL OR (typeof(protein_goal) = 'integer' AND protein_goal BETWEEN 1 AND 9999));
  ALTER TABLE user_profiles ADD COLUMN fat_goal INTEGER
    CHECK (fat_goal IS NULL OR (typeof(fat_goal) = 'integer' AND fat_goal BETWEEN 1 AND 9999));
  ALTER TABLE user_profiles ADD COLUMN carbs_goal INTEGER
    CHECK (carbs_goal IS NULL OR (typeof(carbs_goal) = 'integer' AND carbs_goal BETWEEN 1 AND 9999));
  `,

  // 15. Прежние записи не содержат сведений о клетчатке. Видимость не меняет цели и историю.
  `
  ALTER TABLE food ADD COLUMN fiber REAL;
  ALTER TABLE products ADD COLUMN fiber100 REAL;

  ALTER TABLE user_profiles ADD COLUMN fiber_goal INTEGER
    CHECK (fiber_goal IS NULL OR (typeof(fiber_goal) = 'integer' AND fiber_goal BETWEEN 1 AND 9999));
  ALTER TABLE user_profiles ADD COLUMN steps_goal INTEGER
    CHECK (steps_goal IS NULL OR (typeof(steps_goal) = 'integer' AND steps_goal BETWEEN 1 AND 999999));
  ALTER TABLE user_profiles ADD COLUMN show_kcal INTEGER NOT NULL DEFAULT 1 CHECK (show_kcal IN (0, 1));
  ALTER TABLE user_profiles ADD COLUMN show_protein INTEGER NOT NULL DEFAULT 1 CHECK (show_protein IN (0, 1));
  ALTER TABLE user_profiles ADD COLUMN show_fat INTEGER NOT NULL DEFAULT 1 CHECK (show_fat IN (0, 1));
  ALTER TABLE user_profiles ADD COLUMN show_carbs INTEGER NOT NULL DEFAULT 1 CHECK (show_carbs IN (0, 1));
  ALTER TABLE user_profiles ADD COLUMN show_fiber INTEGER NOT NULL DEFAULT 1 CHECK (show_fiber IN (0, 1));
  ALTER TABLE user_profiles ADD COLUMN show_steps INTEGER NOT NULL DEFAULT 1 CHECK (show_steps IN (0, 1));

  CREATE TABLE daily_steps (
    user_id INTEGER NOT NULL REFERENCES user_profiles(user_id) ON DELETE CASCADE,
    day     TEXT NOT NULL CHECK (day >= '0001-01-01' AND date(day, '+0 days') IS day),
    steps   INTEGER NOT NULL CHECK (typeof(steps) = 'integer' AND steps BETWEEN 0 AND 999999),
    PRIMARY KEY (user_id, day)
  ) WITHOUT ROWID;
  `,

  // 16. История целей и взвешивания независимы. В анкете остаются только данные последнего расчёта.
  `
  ALTER TABLE user_profiles ADD COLUMN goal_setup TEXT NOT NULL DEFAULT 'new'
    CHECK (goal_setup IN ('new', 'skipped', 'done'));
  ALTER TABLE user_profiles ADD COLUMN plan_revision INTEGER NOT NULL DEFAULT 0 CHECK (plan_revision >= 0);
  ALTER TABLE user_profiles ADD COLUMN goal_answers TEXT CHECK (goal_answers IS NULL OR json_valid(goal_answers));
  ALTER TABLE user_profiles ADD COLUMN show_weight INTEGER NOT NULL DEFAULT 1 CHECK (show_weight IN (0, 1));
  ALTER TABLE user_profiles ADD COLUMN target_g INTEGER
    CHECK (target_g IS NULL OR (typeof(target_g) = 'integer' AND target_g BETWEEN 1000 AND 999990 AND target_g % 10 = 0));
  ALTER TABLE user_profiles ADD COLUMN start_day TEXT
    CHECK (start_day IS NULL OR (start_day >= '0001-01-01' AND date(start_day, '+0 days') IS start_day));
  ALTER TABLE user_profiles ADD COLUMN dismissed_weight_day TEXT;

  UPDATE user_profiles SET show_weight = 0, goal_setup =
    CASE WHEN coalesce(kcal_goal, protein_goal, fat_goal, carbs_goal, fiber_goal, steps_goal) IS NULL
      THEN 'skipped' ELSE 'done' END;

  CREATE TABLE goal_versions (
    user_id INTEGER NOT NULL REFERENCES user_profiles(user_id) ON DELETE CASCADE,
    effective_day TEXT NOT NULL CHECK (effective_day >= '0001-01-01' AND date(effective_day, '+0 days') IS effective_day),
    kcal_goal INTEGER CHECK (kcal_goal BETWEEN 1 AND 99999),
    protein_goal INTEGER CHECK (protein_goal BETWEEN 1 AND 9999),
    fat_goal INTEGER CHECK (fat_goal BETWEEN 1 AND 9999),
    carbs_goal INTEGER CHECK (carbs_goal BETWEEN 1 AND 9999),
    fiber_goal INTEGER CHECK (fiber_goal BETWEEN 1 AND 9999),
    steps_goal INTEGER CHECK (steps_goal BETWEEN 1 AND 999999),
    PRIMARY KEY (user_id, effective_day)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE weight_entries (
    user_id INTEGER NOT NULL REFERENCES user_profiles(user_id) ON DELETE CASCADE,
    day TEXT NOT NULL CHECK (day >= '0001-01-01' AND date(day, '+0 days') IS day),
    weight_g INTEGER NOT NULL CHECK (weight_g BETWEEN 1000 AND 999990 AND weight_g % 10 = 0),
    PRIMARY KEY (user_id, day)
  ) STRICT, WITHOUT ROWID;
  `,

  // 17. Режим и исходные доли БЖУ живут отдельно от анкеты. Старые граммы оставляем как есть.
  `
  ALTER TABLE user_profiles ADD COLUMN plan_settings TEXT
    CHECK (plan_settings IS NULL OR (json_valid(plan_settings) AND json_type(plan_settings) = 'object'));
  `,
];

/** У прежних целей нет даты начала. Фиксируем их только со дня обновления в зоне пользователя. */
export function migrateVersion(db: DatabaseSync, version: number, localDay: (zone: string) => string) {
  db.exec(MIGRATIONS[version - 1]);
  if (version !== 16) return;
  const seed = db.prepare(`
    INSERT INTO goal_versions
    SELECT user_id, ?, kcal_goal, protein_goal, fat_goal, carbs_goal, fiber_goal, steps_goal
    FROM user_profiles WHERE time_zone = ? AND goal_setup = 'done'
  `);
  const zones = db.prepare("SELECT DISTINCT time_zone FROM user_profiles WHERE goal_setup = 'done'").all();
  for (const { time_zone } of zones) seed.run(localDay(String(time_zone)), time_zone);
}
