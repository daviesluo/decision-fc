import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WORLD } from '@bg/content';
import { createCareer, decide, selectIdentity, type CareerState, type Pace } from '@bg/engine';
import { bodyOf, readUnsent, withoutRun, withRun, type RunBody, type UnsentRun } from './leaderboard';
import { formatMoney } from './i18n';
import { DAILY_PACE, countsForRanking, markDailyDone, nextChallengeAt, playedToday } from './daily';

function finished(seed: string, pace: Pace = 'quick', pick: 'first' | 'last' = 'first'): CareerState {
  let state = selectIdentity(
    createCareer(seed, pace),
    { lastName: 'READER', shirtNumber: 7, foot: 'right', countryId: 'eng', position: 'ST', archetype: 'pace' },
    WORLD,
  );
  while (state.pending) state = decide(state, state.pending.options.at(pick === 'first' ? 0 : -1)!.id, WORLD);
  return state;
}

/**
 * A career finished on the underground has to reach the rankings later, once.
 */
describe('runs the server has not answered for', () => {
  const body = bodyOf(finished('unsent-a')) as RunBody;
  const other = bodyOf(finished('unsent-b')) as RunBody;
  const run = (b: RunBody): UnsentRun => ({ engine: 'now', body: b });

  it('survive being written to storage and read back', () => {
    const raw = JSON.stringify(withRun([], run(body)));
    expect(readUnsent(raw, 'now')).toEqual([run(body)]);
  });

  it('are kept once each, however often the same summary is opened', () => {
    const list = withRun(withRun(withRun([], run(body)), run(other)), run(body));
    expect(list).toHaveLength(2);
    expect(withoutRun(list, body)).toEqual([run(other)]);
  });

  it('are dropped when the rules have moved on, because the replay would not match', () => {
    expect(readUnsent(JSON.stringify([run(body)]), 'later')).toEqual([]);
  });

  it('never grow without end, and lose the oldest first', () => {
    let list: UnsentRun[] = [];
    for (let i = 0; i < 30; i += 1) list = withRun(list, run({ ...body, seed: `s${i}` }));
    expect(list).toHaveLength(12);
    expect(list.at(-1)!.body.seed).toBe('s29');
  });

  it('are an empty list when storage holds something else', () => {
    for (const raw of [null, '', '{', '{}', '[null]', '[{"engine":"now"}]']) expect(readUnsent(raw, 'now')).toEqual([]);
  });

  it('do not include a career that is still being played', () => {
    expect(bodyOf(createCareer('unsent-c', 'quick'))).toBeNull();
  });
});

/** The unit is chosen after rounding, or £999,999 comes out as "£1000K". */
describe('money on the screen', () => {
  it('never prints a thousand of a unit that has a next one', () => {
    for (const value of [999, 999.6, 9_996, 999_400, 999_999, 999_999_999, 9_999, 99_995_000, 99_999_999]) {
      expect(formatMoney(value, 'en'), String(value)).not.toMatch(/\d{4,}(\.\d+)?[KM]/);
      expect(formatMoney(value, 'zh'), String(value)).not.toMatch(/\d{5,}(\.\d+)?万/);
    }
  });
});

describe('the daily challenge', () => {
  it('opens the next one at midnight UTC, across a month end', () => {
    expect(nextChallengeAt(new Date('2026-12-31T23:59:00Z')).toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });

  const first = finished('daily-2026-12-22', DAILY_PACE);
  const second = finished('daily-2026-12-22', DAILY_PACE, 'last');

  it('does not throw where storage is refused, and ranks what it cannot remember', () => {
    expect(() => markDailyDone(first)).not.toThrow();
    expect(countsForRanking(first)).toBe(true);
  });

  describe('is ranked once a day on one device', () => {
    beforeEach(() => {
      const kept = new Map<string, string>();
      vi.stubGlobal('localStorage', {
        getItem: (key: string) => kept.get(key) ?? null,
        setItem: (key: string, value: string) => void kept.set(key, value),
      });
    });
    afterEach(() => vi.unstubAllGlobals());

    it('takes the first finish, however often its summary is opened, and not the second', () => {
      expect(countsForRanking(first)).toBe(true);
      markDailyDone(first);
      expect(playedToday(new Date('2026-12-22T20:00:00Z'))).toBe(true);
      expect(countsForRanking(first)).toBe(true);
      expect(countsForRanking(second)).toBe(false);
      markDailyDone(second);
      expect(countsForRanking(first)).toBe(true);
      expect(countsForRanking(second)).toBe(false);
    });

    it('starts again with the next day, and never touches another career', () => {
      markDailyDone(first);
      expect(countsForRanking(finished('daily-2026-12-23', DAILY_PACE))).toBe(true);
      expect(countsForRanking(finished('unsent-a'))).toBe(true);
    });

    it('ranks a day that was stored before the rule existed', () => {
      localStorage.setItem('fc:daily', '2026-12-22');
      expect(countsForRanking(second)).toBe(true);
    });
  });
});
