// FSRS-7 scheduling (src/lib/fsrs.ts): steps, graduation, lapses, determinism,
// migration of FSRS-6 cards from their history, FSRS-6 kept otherwise.
import assert from 'assert';
import { applyCardReview, createInitialFSRSRecord, daysUntilRecall, migrateCardToFSRS7, migrateCardsToFSRS7, predictAllRatings, usesFSRS7 } from '../src/lib/fsrs';
import { replayCard } from '../src/lib/sync/model';
import type { FSRSRecord, ReviewLog, ReviewRating } from '../src/types/saudade';

const DAY = 86400000;
const t0 = new Date('2026-12-01T09:00:00Z');
const at = (ms: number) => new Date(t0.getTime() + ms);
const minutes = (d: number) => Math.round(d * 1440);

// A new card: steps of 1 and 10 minutes, then a whole number of days
let c = createInitialFSRSRecord(0);
assert.ok(usesFSRS7(c));
let p = predictAllRatings(c, 0.9, t0);
assert.equal(minutes(p[1].interval), 1); assert.equal(minutes(p[2].interval), 6); assert.equal(minutes(p[3].interval), 10);
assert.ok(p[4].interval >= 1 && Number.isInteger(p[4].interval), 'Easy graduates: ' + p[4].interval);
c = applyCardReview(c, 3, t0, 0.9);
assert.equal(c.model, 7); assert.equal(c.phase, 'learning'); assert.equal(c.learningSteps, 1); assert.ok(c.stabilityFast! > 0);
c = applyCardReview(c, 3, at(10 * 60000), 0.9);
assert.equal(c.phase, 'review'); assert.ok(c.interval >= 1 && Number.isInteger(c.interval), 'graduated: ' + c.interval);

// Reviews when due: intervals grow; Hard < Good < Easy
let when = new Date(c.nextReviewDate);
for (let i = 0; i < 3; i++) {
  const q = predictAllRatings(c, 0.9, when);
  assert.ok(q[2].interval < q[3].interval && q[3].interval < q[4].interval, JSON.stringify([q[2].interval, q[3].interval, q[4].interval]));
  const before = c.interval;
  c = applyCardReview(c, 3, when, 0.9);
  assert.ok(c.interval > before, `grows: ${before} -> ${c.interval}`);
  when = new Date(c.nextReviewDate);
}
// a higher target retention gives shorter intervals
assert.ok(predictAllRatings(c, 0.97, when)[3].interval < predictAllRatings(c, 0.8, when)[3].interval);

// Forgotten: back in 10 minutes, one lapse, then a new interval
const lapsesBefore = c.lapses;
c = applyCardReview(c, 1, when, 0.9);
assert.equal(c.phase, 'relearning'); assert.equal(minutes(c.interval), 10); assert.equal(c.lapses, lapsesBefore + 1);
c = applyCardReview(c, 1, new Date(c.nextReviewDate), 0.9);
assert.equal(c.lapses, lapsesBefore + 1, 'Again while relearning is not another lapse');
c = applyCardReview(c, 3, new Date(c.nextReviewDate), 0.9);
assert.equal(c.phase, 'review'); assert.ok(c.interval >= 1);

// Same inputs, same result (the synchronisation replays reviews on each device)
const seq = (ratings: ReviewRating[]) => ratings.reduce((r, rating, i) => applyCardReview(r, rating, at(i * 3 * DAY), 0.9), createInitialFSRSRecord(0));
assert.deepEqual(seq([3, 3, 3, 2, 4, 1, 3]), seq([3, 3, 3, 2, 4, 1, 3]));
const logs = [3, 3, 3, 2].map((rating, i) => ({ id: `l${i}`, itemId: 'c', itemType: 'cloze', rating, scheduledInterval: 0, actualInterval: 0, reviewDate: at(i * 3 * DAY).toISOString(), state: 'review', retention: 0.9 }) as ReviewLog);
assert.deepEqual(replayCard({ fsrs: createInitialFSRSRecord(0), c: '2026-11-30T00:00:00.000Z|x|1' }, logs, 0.9), seq([3, 3, 3, 2]));

// An FSRS-6 card with its whole history moves to FSRS-7; its schedule stays
const old: FSRSRecord = { stability: 12.3, difficulty: 5.1, reps: 4, lapses: 0, interval: 15, lastReview: at(9 * DAY).toISOString(), nextReviewDate: at(24 * DAY).toISOString(), phase: 'review', learningSteps: 0 };
assert.ok(!usesFSRS7(old));
const moved = migrateCardToFSRS7(old, [...logs].reverse());
assert.ok(moved && moved.model === 7 && moved.stabilityFast! > 0);
assert.equal(moved!.nextReviewDate, old.nextReviewDate); assert.equal(moved!.reps, 4); assert.equal(moved!.interval, 15);
assert.notEqual(moved!.stability, old.stability, 'memory rebuilt from the reviews');
// ...not with part of it: it stays on FSRS-6, which still schedules it
assert.equal(migrateCardToFSRS7(old, logs.slice(1)), null);
const six = predictAllRatings(old, 0.9, at(24 * DAY));
assert.equal(six[3].model, 6); assert.ok(six[3].interval > 15);
const afterSix = applyCardReview(old, 3, at(24 * DAY), 0.9);
assert.equal(afterSix.model, undefined, 'stays on FSRS-6');
// the whole library
const cards = [{ id: 'c', fsrs: old }, { id: 'd', fsrs: { ...old } }];
const migrated = migrateCardsToFSRS7(cards, logs);
assert.equal(migrated[0].fsrs.model, 7); assert.equal(migrated[1].fsrs.model, undefined, 'no history: FSRS-6');
const same = migrated.slice(0, 1); assert.equal(migrateCardsToFSRS7(same, logs), same, 'nothing to do: same array');

// Days until 70 % recall: longer for a stronger memory, longer than until 90 %
assert.ok(daysUntilRecall(c, 0.7) > daysUntilRecall(c, 0.9));
assert.ok(daysUntilRecall(seq([3, 3, 3, 3, 3]), 0.7) > daysUntilRecall(seq([3, 3]), 0.7));
assert.ok(daysUntilRecall(old, 0.7) > old.stability, 'FSRS-6 curve');
console.log('fsrs-7 tests OK', seq([3, 3, 3, 3, 3]).interval, seq([1, 3, 3]).interval);
