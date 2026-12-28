import {
  emptySettings, estimate, isAutoSource, isPlanSettings, macrosFromRatios, type Answers, type BodyComposition, type PlanSettings,
} from '../planning.ts';
import { dayKey, lastDays } from '../utils/days.ts';
import { db, transaction } from './connection.ts';
import { getUserProfile, type DiaryGoals, type GoalUpdate, type MacroGoals } from './profiles.ts';

type Measurement = { day: string; weightG: number };
type Setup = 'new' | 'skipped' | 'done';
export type PlanOptions = {
  revision: number; effectiveDay: string; answers?: Answers | null; composition?: BodyComposition | null;
  initialWeightG?: number; targetG?: number | null; settings?: PlanSettings;
};
export type PlanError = 'private' | 'changed' | 'day' | 'goal';
const reviewThresholdG = 3000;

const versions = db.prepare(`
  SELECT effective_day AS day, kcal_goal AS goal, protein_goal AS protein, fat_goal AS fat,
         carbs_goal AS carbs, fiber_goal AS fiberGoal, steps_goal AS stepsGoal
  FROM goal_versions WHERE user_id = ? AND effective_day BETWEEN coalesce(
    (SELECT max(effective_day) FROM goal_versions WHERE user_id = ? AND effective_day <= ?), ?
  ) AND ? ORDER BY effective_day
`);

function activeGoals({ goal, macroGoals, fiberGoal, stepsGoal }: DiaryGoals): DiaryGoals | null {
  if ([goal, fiberGoal, stepsGoal, ...Object.values(macroGoals)].every(v => v === null)) return null;
  return { goal, macroGoals, fiberGoal, stepsGoal };
}

/** Одна выборка на весь период с учётом плана, действовавшего до его начала. Дни идут по возрастанию. */
export function goalsForDays(userId: number, days: string[], today: string, profile: DiaryGoals): (DiaryGoals | null)[] {
  if (!days.length) return [];
  type Row = { day: string } & Omit<DiaryGoals, 'macroGoals'> & DiaryGoals['macroGoals'];
  const rows = versions.all(userId, userId, days[0], days[0], days[days.length - 1]) as Row[];
  let index = 0;
  let current: DiaryGoals | null = null;
  return days.map(day => {
    // После поездки на запад сегодня может быть раньше даты последней сохранённой версии.
    // Для текущего дня действует актуальный профиль, даты прошлых дней оставляем без изменений.
    if (day === today) return activeGoals(profile);
    while (index < rows.length && rows[index].day <= day) {
      const { goal, protein, fat, carbs, fiberGoal, stepsGoal } = rows[index++];
      current = activeGoals({ goal, macroGoals: { protein, fat, carbs }, fiberGoal, stepsGoal });
    }
    return current;
  });
}

const summary = db.prepare(`
  SELECT p.goal_setup AS setup, p.plan_revision AS revision, p.target_g AS targetG, p.plan_settings AS settings,
    p.goal_answers IS NOT NULL AS hasAnswers, json_extract(p.goal_answers, '$.weight') AS weightKg,
    p.kcal_goal AS goal, s.day AS startDay, s.weight_g AS startG, d.weight_g AS dismissedG,
    w.weight_g AS weightG
  FROM user_profiles p
  LEFT JOIN weight_entries s ON s.user_id = p.user_id AND s.day = p.start_day AND s.day <= ?
  LEFT JOIN weight_entries d ON d.user_id = p.user_id AND d.day = p.dismissed_weight_day
  LEFT JOIN weight_entries w ON w.user_id = p.user_id AND w.day = ?
  WHERE p.user_id = ?
`);
const latestWeight = db.prepare(`
  SELECT day, weight_g AS weightG FROM weight_entries WHERE user_id = ? AND day <= ? ORDER BY day DESC LIMIT 1
`);
const weights = db.prepare(`
  SELECT day, weight_g AS weightG FROM weight_entries WHERE user_id = ? AND day BETWEEN ? AND ? ORDER BY day
`);
const readAnswers = db.prepare('SELECT goal_answers FROM user_profiles WHERE user_id = ?');

function parseSettings(raw: string | null): PlanSettings {
  if (raw === null) return emptySettings;
  const settings: unknown = JSON.parse(raw);
  if (!isPlanSettings(settings)) throw new Error('Повреждены настройки плана');
  return settings;
}

export function getPlan(userId: number, day: string, today: string) {
  const row = summary.get(today, day, userId) as {
    settings: string | null;
    setup: Setup; revision: number; targetG: number | null; hasAnswers: number; weightKg: number | null;
    goal: number | null; startDay: string | null; startG: number | null; dismissedG: number | null; weightG: number | null;
  };
  const latest = (latestWeight.get(userId, today) as Measurement | undefined) ?? null;
  const { setup, revision, targetG, weightG, startDay, startG, weightKg, dismissedG } = row;
  const suggestReview = latest !== null && row.goal !== null && weightKg !== null &&
    Math.abs(latest.weightG - Math.round(weightKg * 1000)) >= reviewThresholdG &&
    (dismissedG === null || Math.abs(latest.weightG - dismissedG) >= reviewThresholdG);
  return {
    setup, revision, latest, targetG, weightG, hasAnswers: !!row.hasAnswers, suggestReview,
    settings: parseSettings(row.settings),
    start: startDay && startG !== null ? { day: startDay, weightG: startG } : null,
  };
}

export function getAnswers(userId: number): { answers: Answers | null; composition?: BodyComposition } {
  const saved = readAnswers.get(userId)?.goal_answers;
  if (typeof saved !== 'string') return { answers: null };
  const { composition, ...answers } = JSON.parse(saved) as Answers & { composition?: BodyComposition };
  return composition ? { answers, composition } : { answers };
}

export function recentWeights(userId: number, today: string) {
  return weights.all(userId, lastDays(90, today)[0], today) as Measurement[];
}

const revisionQuery = db.prepare('SELECT time_zone, plan_revision, plan_settings FROM user_profiles WHERE user_id = ?');
const advance = db.prepare('UPDATE user_profiles SET plan_revision = plan_revision + 1 WHERE user_id = ?');

/** План, анкета и измерения используют одну ревизию, в том числе при работе с двух устройств. */
function change(userId: number, revision: number | undefined,
  write: (today: string, settings: PlanSettings) => PlanError | undefined) {
  return transaction((): PlanError | undefined => {
    const row = revisionQuery.get(userId);
    if (!row) return 'private';
    if (revision !== undefined && revision !== row.plan_revision) return 'changed';
    const error = write(dayKey(new Date(), String(row.time_zone)), parseSettings(row.plan_settings as string | null));
    if (error) return error;
    advance.run(userId);
  });
}

const writeWeight = db.prepare(`
  INSERT INTO weight_entries(user_id, day, weight_g) VALUES (?, ?, ?)
  ON CONFLICT(user_id, day) DO UPDATE SET weight_g = excluded.weight_g
`);
const clearWeight = db.prepare('DELETE FROM weight_entries WHERE user_id = ? AND day = ?');
const clearDismissal = db.prepare(`
  UPDATE user_profiles SET dismissed_weight_day = NULL
  WHERE user_id = ? AND dismissed_weight_day = ? AND (? IS NULL OR abs(? - (
    SELECT weight_g FROM weight_entries WHERE user_id = ? AND day = ?
  )) >= ?)
`);
const setFirstDay = db.prepare(`
  UPDATE user_profiles SET start_day = ? WHERE user_id = ? AND target_g IS NOT NULL AND start_day IS NULL
`);
const replaceFirstDay = db.prepare(`
  UPDATE user_profiles SET start_day = (SELECT min(day) FROM weight_entries WHERE user_id = ? AND day > ?)
  WHERE user_id = ? AND start_day = ?
`);
const target = db.prepare(`
  UPDATE user_profiles SET target_g = ?, start_day = ? WHERE user_id = ? AND target_g IS NOT ?
`);

function recordWeight(userId: number, day: string, weightG: number | null) {
  // Ссылки на даты сохраняют возможность исправить вес без второй копии измерения.
  clearDismissal.run(userId, day, weightG, weightG, userId, day, reviewThresholdG);
  if (weightG === null) {
    clearWeight.run(userId, day);
    replaceFirstDay.run(userId, day, userId, day);
  } else {
    writeWeight.run(userId, day, weightG);
    setFirstDay.run(day, userId);
  }
}

function recordTarget(userId: number, today: string, targetG: number | null) {
  const start = targetG === null ? null : latestWeight.get(userId, today)?.day ?? null;
  target.run(targetG, start, userId, targetG);
}

export function saveWeight(userId: number, revision: number, day: string, weightG: number | null) {
  return change(userId, revision, today => {
    if (day > today) return 'day';
    recordWeight(userId, day, weightG);
  });
}

export function saveTarget(userId: number, revision: number, targetG: number | null) {
  return change(userId, revision, today => {
    recordTarget(userId, today, targetG);
    return undefined;
  });
}

const skip = db.prepare("UPDATE user_profiles SET goal_setup = 'skipped' WHERE user_id = ? AND goal_setup = 'new'");
const setAnswers = db.prepare('UPDATE user_profiles SET goal_answers = ?, dismissed_weight_day = NULL WHERE user_id = ?');
const dismiss = db.prepare('UPDATE user_profiles SET dismissed_weight_day = ? WHERE user_id = ?');

export function changeSetup(userId: number, revision: number, action: 'skip' | 'forget' | 'dismiss') {
  return change(userId, revision, today => {
    if (action === 'skip') skip.run(userId);
    else if (action === 'forget') setAnswers.run(null, userId);
    else {
      const plan = getPlan(userId, today, today);
      if (!plan.suggestReview || !plan.latest) return 'changed';
      dismiss.run(plan.latest.day, userId);
    }
  });
}

const writeGoals = db.prepare(`
  UPDATE user_profiles SET kcal_goal = ?, protein_goal = ?, fat_goal = ?, carbs_goal = ?, fiber_goal = ?, steps_goal = ?,
    goal_setup = 'done', plan_settings = ? WHERE user_id = ?
`);
const snapshot = db.prepare(`
  INSERT INTO goal_versions(user_id, effective_day, kcal_goal, protein_goal, fat_goal, carbs_goal, fiber_goal, steps_goal)
  SELECT user_id, ?, kcal_goal, protein_goal, fat_goal, carbs_goal, fiber_goal, steps_goal FROM user_profiles WHERE user_id = ?
  ON CONFLICT(user_id, effective_day) DO UPDATE SET
    kcal_goal = excluded.kcal_goal, protein_goal = excluded.protein_goal, fat_goal = excluded.fat_goal,
    carbs_goal = excluded.carbs_goal, fiber_goal = excluded.fiber_goal, steps_goal = excluded.steps_goal
`);

function sameMacros(left: MacroGoals, right: MacroGoals) {
  return left.protein === right.protein && left.fat === right.fat && left.carbs === right.carbs;
}

function checkSettings(previous: PlanSettings, profile: DiaryGoals, next: DiaryGoals, options?: PlanOptions): PlanError | undefined {
  const settings = options?.settings;
  if (!settings) {
    // Устаревший редактор не знает о процентах и источнике расчёта. Разрешаем менять независимые поля.
    if (previous.ratios && !sameMacros(profile.macroGoals, next.macroGoals)) return 'changed';
    if ((previous.calorieSource || previous.ratios) && next.goal !== profile.goal) return 'changed';
    if (isAutoSource(previous.calorieSource) && options?.answers) return 'changed';
    return;
  }
  const { mode, calorieSource, ratios } = settings;
  if (next.goal === null) return calorieSource || ratios ? 'goal' : undefined;
  // Неизвестный источник допустим только при сохранении прежней нормы старого профиля.
  if (!calorieSource && (next.goal !== profile.goal || previous.calorieSource)) return 'goal';
  if (ratios && !sameMacros(macrosFromRatios(next.goal, ratios), next.macroGoals)) return 'goal';
  if (isAutoSource(calorieSource)) {
    if (!mode) return 'goal';
    const { answers, composition } = options;
    if (!answers) return;
    if (mode !== answers.intent) return 'goal';
    // Без согласия на хранение замера проверяем ограничения анкеты, но точную норму сверить нельзя.
    const byComposition = calorieSource === 'dri2023-fm-v1';
    const result = estimate(answers, byComposition ? composition ?? undefined : undefined);
    if ('error' in result || ((!byComposition || composition) && result.goal !== next.goal)) return 'goal';
  }
}

export function saveGoals(userId: number, update: GoalUpdate, options?: PlanOptions) {
  return change(userId, options?.revision, (today, previous) => {
    if (options && options.effectiveDay !== today) return 'changed';
    if (options?.composition && options.composition.day > today) return 'day';
    // Старый клиент при замене анкеты не знает, что вместе с её весом сохранён замер.
    // Новая анкета должна явно заменить замер или удалить его через composition: null.
    if (options?.answers && options.composition === undefined && getAnswers(userId).composition) return 'changed';
    const profile = getUserProfile(userId);
    if (!profile) return 'private';
    // У старых клиентов нет части полей. Снимок хранит все цели, включая очистку через null.
    const next = { ...profile, ...update };
    const error = checkSettings(previous, profile, next, options);
    if (error) return error;
    const { goal, macroGoals, fiberGoal, stepsGoal } = next;
    writeGoals.run(goal, macroGoals.protein, macroGoals.fat, macroGoals.carbs, fiberGoal, stepsGoal,
      JSON.stringify(options?.settings ?? previous), userId);
    snapshot.run(today, userId);
    if (options?.answers !== undefined) {
      const { answers, composition } = options;
      const saved = answers && composition ? { ...answers, composition } : answers;
      setAnswers.run(saved ? JSON.stringify(saved) : null, userId);
    }
    if (options?.initialWeightG !== undefined) recordWeight(userId, today, options.initialWeightG);
    if (options?.targetG !== undefined) recordTarget(userId, today, options.targetG);
  });
}
