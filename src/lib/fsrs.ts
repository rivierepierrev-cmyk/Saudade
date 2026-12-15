/**
 * Scheduling.
 * - Cloze cards (memory): FSRS-7 (ts-fsrs's FSRS7Algorithm: two memory traces, fast
 *   and slow, and fractional days), with short-term learning steps ("À revoir" brings
 *   a card back after a few minutes). Cards learned with FSRS-6 whose review history
 *   is incomplete stay on FSRS-6: FSRS-7's memory can only be rebuilt from the whole
 *   history (see migrateCardToFSRS7).
 * - Documents and extracts (reading material, "topics"): no memory model. Each time
 *   you finish a reading session the interval grows by a factor that depends on the
 *   priority: high-priority material comes back often, low-priority material drifts away.
 *
 * Everything here is deterministic (the fuzz too): the synchronisation replays the
 * reviews of a card on each device and must get the same schedule everywhere.
 */

import { fsrs, generatorParameters, createEmptyCard, Card, State, Grade, FSRS } from 'ts-fsrs';
import { FSRS7Algorithm, FSRS7_DEFAULT_WEIGHTS, FSRS7_MODEL_BOUNDS, type FSRS7State } from 'ts-fsrs/models/fsrs-7';
import { FSRSRecord, ReviewRating, CardPhase, ReviewLog } from '../types/saudade';

const DAY_MS = 86400000;
const MINUTE = 1 / 1440; // in days
const DESIRED_RETENTION = 0.9;
const MAXIMUM_INTERVAL = 36500;
// Short-term steps, in minutes: new cards, then cards forgotten (as before FSRS-7).
const LEARNING_STEPS = [1, 10];
const RELEARNING_STEPS = [10];

export interface SchedulePrediction {
  rating: ReviewRating;
  ratingLabel: 'À revoir' | 'Difficile' | 'Bon' | 'Facile';
  interval: number; // in days (fractional during learning steps)
  intervalDisplay: string;
  nextReviewDate: string; // ISO
  stability: number;
  /** FSRS-7's fast memory trace (missing for cards still on FSRS-6). */
  stabilityFast?: number;
  difficulty: number;
  phase: CardPhase;
  learningSteps: number;
  model: 6 | 7;
}

const RATING_LABELS: Record<ReviewRating, SchedulePrediction['ratingLabel']> = {
  1: 'À revoir',
  2: 'Difficile',
  3: 'Bon',
  4: 'Facile',
};

const PHASE_TO_STATE: Record<CardPhase, State> = {
  new: State.New,
  learning: State.Learning,
  review: State.Review,
  relearning: State.Relearning,
};
const STATE_TO_PHASE: Record<State, CardPhase> = {
  [State.New]: 'new',
  [State.Learning]: 'learning',
  [State.Review]: 'review',
  [State.Relearning]: 'relearning',
};

/**
 * Formate un nombre de jours en libellé lisible en français
 */
export function formatInterval(days: number): string {
  if (days <= 0) return 'Immédiat';
  if (days < 1 / 24) return `${Math.max(1, Math.round(days * 24 * 60))} min`;
  if (days < 1) return `${Math.round(days * 24)} h`;
  if (days < 1.5) return '1 j';
  if (days < 30) return `${Math.round(days)} j`;
  if (days < 365) {
    const months = (days / 30.4).toFixed(1).replace('.0', '');
    return `${months} mois`;
  }
  const years = (days / 365).toFixed(1).replace('.0', '');
  return `${years} an${parseFloat(years) > 1 ? 's' : ''}`;
}

/**
 * Creates the scheduling record of a brand new item, due after `initialIntervalDays`.
 */
export function createInitialFSRSRecord(initialIntervalDays: number = 0): FSRSRecord {
  const nextReview = new Date(Date.now() + initialIntervalDays * DAY_MS);
  return {
    stability: 0,
    difficulty: 0,
    reps: 0,
    lapses: 0,
    interval: initialIntervalDays,
    nextReviewDate: nextReview.toISOString(),
    lastReview: undefined,
    phase: 'new',
    learningSteps: 0,
  };
}

// ---- Cards: which model ----------------------------------------------------------

/** FSRS-7 for new cards and those migrated; FSRS-6 for cards learned before without a full history. */
export const usesFSRS7 = (record: FSRSRecord): boolean => record.model === 7 || record.reps === 0 || record.phase === 'new';

// ---- Cards: FSRS-7 ----------------------------------------------------------------

const fsrs7 = new FSRS7Algorithm(FSRS7_DEFAULT_WEIGHTS, FSRS7_MODEL_BOUNDS);

const memoryOf = (record: FSRSRecord): FSRS7State | null =>
  usesFSRS7(record) && record.reps > 0 && record.phase !== 'new'
    ? { stability: Math.max(FSRS7_MODEL_BOUNDS.sMin, record.stability), stabilityFast: Math.max(FSRS7_MODEL_BOUNDS.stabilityFastMin, record.stabilityFast ?? record.stability), difficulty: Math.min(10, Math.max(1, record.difficulty)) }
    : null;

/** A number in [0, 1) that only depends on `key` (FNV-1a, then Mulberry32). */
function seeded(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  let t = (h + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Whole days, spread a little (as in Anki and ts-fsrs) so cards learned together don't stay together. */
function fuzzDays(days: number, key: string, min = 1): number {
  const ivl = Math.min(MAXIMUM_INTERVAL, Math.max(min, days));
  if (ivl < 2.5) return Math.max(min, Math.round(ivl));
  let delta = 1;
  for (const [start, end, factor] of [[2.5, 7, 0.15], [7, 20, 0.1], [20, Infinity, 0.05]] as const) {
    delta += factor * Math.max(Math.min(ivl, end) - start, 0);
  }
  const high = Math.min(Math.round(ivl + delta), MAXIMUM_INTERVAL);
  const low = Math.min(Math.max(2, Math.round(ivl - delta), min), high);
  return low + Math.floor(seeded(key) * (high - low + 1));
}

/** The four outcomes of a review of an FSRS-7 card at `now`. */
function fsrs7Outcomes(record: FSRSRecord, now: Date, retention: number): Record<ReviewRating, SchedulePrediction> {
  const memory = memoryOf(record);
  const last = record.lastReview ? new Date(record.lastReview).getTime() : now.getTime();
  const elapsed = memory ? Math.max(0, (now.getTime() - last) / DAY_MS) : 0;
  const phase: CardPhase = memory ? record.phase ?? 'review' : 'new';
  const step = record.learningSteps ?? 0;
  const key = `${now.getTime()}|${record.reps}|${record.stability}|${record.difficulty}`;

  const states = {} as Record<ReviewRating, FSRS7State>;
  const modelDays = {} as Record<ReviewRating, number>;
  for (const rating of [1, 2, 3, 4] as ReviewRating[]) {
    states[rating] = fsrs7.next_state(memory, elapsed, rating);
    modelDays[rating] = fsrs7.next_interval(states[rating], retention);
  }

  // Graduated intervals (whole days, fuzzed), kept in order: Hard < Good < Easy.
  const hard = fuzzDays(modelDays[2], `${key}|2`);
  const good = fuzzDays(Math.max(modelDays[3], hard + 1), `${key}|3`, hard + 1);
  const easy = fuzzDays(Math.max(modelDays[4], good + 1), `${key}|4`, good + 1);
  const graduated: Record<2 | 3 | 4, number> = { 2: Math.min(hard, good - 1) || 1, 3: good, 4: easy };

  const outcome = (rating: ReviewRating, days: number, next: CardPhase, nextStep: number): SchedulePrediction => ({
    rating,
    ratingLabel: RATING_LABELS[rating],
    interval: days,
    intervalDisplay: formatInterval(days),
    nextReviewDate: new Date(now.getTime() + days * DAY_MS).toISOString(),
    stability: Number(states[rating].stability.toFixed(4)),
    stabilityFast: Number(states[rating].stabilityFast.toFixed(4)),
    difficulty: Number(states[rating].difficulty.toFixed(4)),
    phase: next,
    learningSteps: nextStep,
    model: 7,
  });

  const result = {} as Record<ReviewRating, SchedulePrediction>;
  if (phase === 'review') {
    result[1] = outcome(1, RELEARNING_STEPS[0] * MINUTE, 'relearning', 0);
    for (const r of [2, 3, 4] as const) result[r] = outcome(r, graduated[r], 'review', 0);
    return result;
  }
  // New, learning or relearning: the steps, then the graduation.
  const steps = phase === 'relearning' ? RELEARNING_STEPS : LEARNING_STEPS;
  const at = Math.min(step, steps.length - 1);
  const stepPhase: CardPhase = phase === 'relearning' ? 'relearning' : 'learning';
  result[1] = outcome(1, steps[0] * MINUTE, stepPhase, 0);
  const hardMinutes = at === 0 && steps.length > 1 ? (steps[0] + steps[1]) / 2 : steps.length === 1 ? steps[0] * 1.5 : steps[at];
  result[2] = outcome(2, hardMinutes * MINUTE, stepPhase, at);
  result[3] = at + 1 < steps.length ? outcome(3, steps[at + 1] * MINUTE, stepPhase, at + 1) : outcome(3, graduated[3], 'review', 0);
  result[4] = outcome(4, graduated[4], 'review', 0);
  return result;
}

/**
 * FSRS-7 memory of a card learned with FSRS-6, rebuilt from its whole review history
 * (`logs`: all its reviews, any order). The due date, counters and phase stay; null
 * when the history is incomplete (the card stays on FSRS-6).
 */
export function migrateCardToFSRS7(record: FSRSRecord, logs: Pick<ReviewLog, 'rating' | 'reviewDate'>[]): FSRSRecord | null {
  if (usesFSRS7(record)) return null;
  if (logs.length === 0 || logs.length !== record.reps) return null;
  const sorted = [...logs].sort((a, b) => (a.reviewDate < b.reviewDate ? -1 : a.reviewDate > b.reviewDate ? 1 : 0));
  let memory: FSRS7State | null = null;
  let previous = 0;
  for (const log of sorted) {
    const time = new Date(log.reviewDate).getTime();
    if (!Number.isFinite(time)) return null;
    memory = fsrs7.next_state(memory, memory ? Math.max(0, (time - previous) / DAY_MS) : 0, log.rating);
    previous = time;
  }
  if (!memory) return null;
  return {
    ...record,
    stability: Number(memory.stability.toFixed(4)),
    stabilityFast: Number(memory.stabilityFast.toFixed(4)),
    difficulty: Number(memory.difficulty.toFixed(4)),
    model: 7,
  };
}

/**
 * Cards still on FSRS-6 whose whole history is in `logs` move to FSRS-7 (memory
 * rebuilt, schedule kept). Returns `cards` itself when nothing changes.
 */
export function migrateCardsToFSRS7<T extends { id: string; fsrs: FSRSRecord }>(cards: T[], logs: Pick<ReviewLog, 'itemId' | 'itemType' | 'rating' | 'reviewDate'>[]): T[] {
  if (!cards.some((c) => !usesFSRS7(c.fsrs))) return cards;
  const byCard = new Map<string, Pick<ReviewLog, 'rating' | 'reviewDate'>[]>();
  for (const log of logs) {
    if (log.itemType !== 'cloze') continue;
    const list = byCard.get(log.itemId);
    if (list) list.push(log);
    else byCard.set(log.itemId, [log]);
  }
  let changed = false;
  const result = cards.map((card) => {
    const fsrs = migrateCardToFSRS7(card.fsrs, byCard.get(card.id) ?? []);
    if (!fsrs) return card;
    changed = true;
    return { ...card, fsrs };
  });
  return changed ? result : cards;
}

// ---- Cards: FSRS-6 (cards learned before without their whole history) -------------

const schedulers = new Map<number, FSRS>();
function scheduler(desiredRetention: number): FSRS {
  let f = schedulers.get(desiredRetention);
  if (!f) {
    f = fsrs(generatorParameters({ request_retention: desiredRetention, enable_fuzz: true, enable_short_term: true }));
    schedulers.set(desiredRetention, f);
  }
  return f;
}

/** Converts a stored record to a ts-fsrs card. Records from older versions have no phase. */
function toCard(record: FSRSRecord, now: Date): Card {
  if (record.reps === 0 || record.phase === 'new') return createEmptyCard(now);
  const lastReview = record.lastReview ? new Date(record.lastReview) : new Date(record.nextReviewDate);
  return {
    due: new Date(record.nextReviewDate),
    stability: Math.max(0.1, record.stability),
    difficulty: Math.min(10, Math.max(1, record.difficulty)),
    scheduled_days: Math.max(0, Math.round(record.interval)),
    reps: record.reps,
    lapses: record.lapses,
    learning_steps: record.learningSteps ?? 0,
    state: PHASE_TO_STATE[record.phase ?? 'review'],
    last_review: lastReview,
  };
}

function fsrs6Outcomes(record: FSRSRecord, now: Date, retention: number): Record<ReviewRating, SchedulePrediction> {
  const preview = scheduler(retention).repeat(toCard(record, now), now);
  const result = {} as Record<ReviewRating, SchedulePrediction>;
  for (const rating of [1, 2, 3, 4] as ReviewRating[]) {
    const card = preview[rating as Grade].card;
    const interval = Math.max(0, (card.due.getTime() - now.getTime()) / DAY_MS);
    result[rating] = {
      rating,
      ratingLabel: RATING_LABELS[rating],
      interval,
      intervalDisplay: formatInterval(interval),
      nextReviewDate: card.due.toISOString(),
      stability: Number(card.stability.toFixed(2)),
      difficulty: Number(card.difficulty.toFixed(2)),
      phase: STATE_TO_PHASE[card.state],
      learningSteps: card.learning_steps,
      model: 6,
    };
  }
  return result;
}

// ---- Cards: reviews ---------------------------------------------------------------

/**
 * Predict next intervals for all 4 ratings (Again, Hard, Good, Easy)
 */
export function predictAllRatings(
  currentRecord: FSRSRecord,
  desiredRetention: number = DESIRED_RETENTION,
  now: Date = new Date()
): Record<ReviewRating, SchedulePrediction> {
  const retention = Math.min(0.98, Math.max(0.7, desiredRetention));
  return usesFSRS7(currentRecord) ? fsrs7Outcomes(currentRecord, now, retention) : fsrs6Outcomes(currentRecord, now, retention);
}

/**
 * Calculate new FSRS state after a review rating
 */
export function calculateNextFSRS(
  record: FSRSRecord,
  rating: ReviewRating,
  reviewDate: Date = new Date(),
  desiredRetention: number = DESIRED_RETENTION
): SchedulePrediction {
  return predictAllRatings(record, desiredRetention, reviewDate)[rating];
}

/** New scheduling record after a card review. */
export function applyCardReview(
  record: FSRSRecord,
  rating: ReviewRating,
  now: Date,
  desiredRetention: number
): FSRSRecord {
  const p = calculateNextFSRS(record, rating, now, desiredRetention);
  const next: FSRSRecord = {
    stability: p.stability,
    difficulty: p.difficulty,
    reps: record.reps + 1,
    lapses: record.lapses + (rating === 1 && record.reps > 0 && record.phase !== 'learning' && record.phase !== 'relearning' ? 1 : 0),
    lastReview: now.toISOString(),
    nextReviewDate: p.nextReviewDate,
    interval: p.interval,
    phase: p.phase,
    learningSteps: p.learningSteps,
  };
  if (p.model === 7) {
    next.stabilityFast = p.stabilityFast;
    next.model = 7;
  }
  return next;
}

/** Days until the chance of recall falls to `recall` (e.g. 0.7), from the last review. */
export function daysUntilRecall(record: FSRSRecord, recall: number): number {
  if (!record.stability) return 0;
  const memory = memoryOf(record);
  if (!memory) {
    // FSRS-6 curve, default decay: R(t) = (1 + factor·t/S)^-decay
    const decay = 0.1542;
    const factor = Math.pow(0.9, -1 / decay) - 1;
    return (record.stability / factor) * (Math.pow(recall, -1 / decay) - 1);
  }
  let low = 0;
  let high = MAXIMUM_INTERVAL * 4;
  for (let i = 0; i < 60; i++) {
    const mid = (low + high) / 2;
    if (fsrs7.curve(mid, memory).retrievability > recall) low = mid;
    else high = mid;
  }
  return low;
}

// ---- Topics (documents and extracts) ---------------------------------------

const clampPriority = (p: number) => Math.min(100, Math.max(0, Number.isFinite(p) ? p : 50));

/** Growth factor of the reading interval: 1.2 at priority 100, 3.0 at priority 0. */
export function topicGrowthFactor(priority: number): number {
  return 1.2 + (1 - clampPriority(priority) / 100) * 1.8;
}

/** First reading interval: 1 day at priority 100, up to 7 days at priority 0. */
export function firstTopicInterval(priority: number): number {
  return Math.max(1, Math.round(1 + ((100 - clampPriority(priority)) / 100) * 6));
}

export function nextTopicInterval(record: FSRSRecord, priority: number): number {
  if (record.reps === 0 || record.interval < 1) return firstTopicInterval(priority);
  return Math.max(Math.round(record.interval) + 1, Math.round(record.interval * topicGrowthFactor(priority)));
}

/** New scheduling record after a reading session of a document or extract ("Suivant"). */
export function applyTopicReview(record: FSRSRecord, priority: number, now: Date): FSRSRecord {
  const interval = nextTopicInterval(record, priority);
  return {
    ...record,
    reps: record.reps + 1,
    interval,
    lastReview: now.toISOString(),
    nextReviewDate: new Date(now.getTime() + interval * DAY_MS).toISOString(),
  };
}
