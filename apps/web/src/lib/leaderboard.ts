/**
 * Leaderboard client.
 *
 * On career completion the finished run — seed, pace, identity and the full
 * decision list — is POSTed to the `career-submit` edge function, which replays
 * it through the same engine and only accepts the score the replay reproduces.
 * The response carries real global ranks for all three boards.
 *
 * Everything here is fail-soft: no network, a slow function, or a rejected
 * submission all fall back to the local percentile approximation in game.ts,
 * which the summary marks as an estimate, so the screen never blocks on the
 * backend.
 *
 * **A run that could not be sent is kept and sent later.** A career finished on
 * a train with no signal used to be lost to the boards for good. It waits in
 * `KEYS.unsent` and goes out when the connection returns or the game is next
 * opened, and it leaves the list only when the server has given an answer about
 * it, whichever answer that is.
 */

import { useEffect, useState } from 'react';
import type { CareerState } from '@bg/engine';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from './supabase';
import { KEYS } from './storage';

const ENDPOINT = `${SUPABASE_URL}/functions/v1/career-submit`;

export interface BoardStanding {
  rank: number;
  total: number;
  percent: number;
}

export interface LeaderboardResult {
  legacy: BoardStanding;
  wealth: BoardStanding;
  value: BoardStanding;
  /**
   * Everybody who played *this* world — the same seed at the same pace.
   *
   * This is the daily challenge's board, and it is the reason the daily exists:
   * `lib/daily.ts` says in its own header that three all-time boards are "a
   * wall, not a competition", and until now there was nothing behind that
   * sentence. The server does not decide which seed is today's, so this comes
   * back for every run; on a one-off seed it is a field of one and the summary
   * does not show it. Optional because an older deployed function does not
   * send it.
   */
  sameWorld?: BoardStanding;
}

/** One finished run, as the server is sent it. */
export type RunBody = NonNullable<ReturnType<typeof bodyOf>>;

/** A run waiting to be sent, with the rules it was played under. */
export interface UnsentRun {
  engine: string;
  body: RunBody;
}

/** Enough for a week offline. Older ones go first. */
const KEEP = 12;

export function bodyOf(state: CareerState) {
  // Old saves predate the recorded identity; skip them rather than submit a
  // career the server would rightly reject.
  if (!state.player || !state.retirement || !state.identity) return null;
  const { countryId, position, archetype } = state.identity;
  return {
    seed: state.seed,
    pace: state.pace,
    // What he looks like stays on the phone, his name first of all. The three
    // fields are there because an endpoint from before they were dropped still
    // checks for them, and they say the same thing for everybody.
    identity: { lastName: '', shirtNumber: 10, foot: 'right', countryId, position, archetype },
    decisions: state.history.map((entry) => entry.optionId),
    claimed: {
      legacy: state.retirement.legacyScore,
      gross: state.totals.grossEarnings,
      fees: state.totals.transferFees,
      // The third board ranks on the career's highest market value. Fees are
      // still submitted and stored — they are what the run produced — but they
      // are no longer what the board sorts on.
      peakValue: state.totals.peakMarketValue,
    },
  };
}

/** Two entries for the same run: same world, same pace, same choices. */
const sameRun = (a: RunBody, b: RunBody) =>
  a.seed === b.seed && a.pace === b.pace && a.decisions.join() === b.decisions.join();

/**
 * The waiting list, read defensively.
 *
 * A run played under rules that have since changed is dropped here: the server
 * would replay it to different numbers and refuse it, so sending it is a wasted
 * request with a known answer.
 */
export function readUnsent(raw: string | null, engineBuild: string): UnsentRun[] {
  try {
    const parsed = JSON.parse(raw ?? '[]') as UnsentRun[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((run) => run?.engine === engineBuild && Array.isArray(run.body?.decisions));
  } catch {
    return [];
  }
}

export function withRun(list: UnsentRun[], run: UnsentRun): UnsentRun[] {
  return [...list.filter((other) => !sameRun(other.body, run.body)), run].slice(-KEEP);
}

export function withoutRun(list: UnsentRun[], body: RunBody): UnsentRun[] {
  return list.filter((other) => !sameRun(other.body, body));
}

function load(): UnsentRun[] {
  try {
    return readUnsent(localStorage.getItem(KEYS.unsent), __ENGINE_BUILD__);
  } catch {
    return [];
  }
}

function store(list: UnsentRun[]): void {
  try {
    if (list.length === 0) localStorage.removeItem(KEYS.unsent);
    else localStorage.setItem(KEYS.unsent, JSON.stringify(list));
  } catch {
    // Storage full or off. The run is still sent now; it is only the second
    // chance that is lost.
  }
}

/**
 * What the server said. `settled` means it gave an answer about this run, yes
 * or no, and asking again would get the same one.
 */
async function post(body: RunBody): Promise<{ settled: boolean; boards: LeaderboardResult | null }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        apikey: SUPABASE_ANON_KEY,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) {
      // Refused for what it is, or put off for how busy things are.
      const later = response.status === 429 || response.status === 408 || response.status >= 500;
      return { settled: !later, boards: null };
    }
    const data = (await response.json()) as { verified?: boolean; boards?: LeaderboardResult };
    return { settled: true, boards: data.verified && data.boards ? data.boards : null };
  } catch {
    return { settled: false, boards: null };
  } finally {
    clearTimeout(timeout);
  }
}

async function send(body: RunBody): Promise<LeaderboardResult | null> {
  store(withRun(load(), { engine: __ENGINE_BUILD__, body }));
  const { settled, boards } = await post(body);
  if (settled) store(withoutRun(load(), body));
  return boards;
}

let sending = false;
/** The run on the summary screen, which sends itself and shows the answer. */
let onScreen: RunBody | null = null;

/**
 * Send whatever is waiting, one at a time and oldest first, stopping at the
 * first that gets no answer: if one cannot get through, the next will not.
 */
export async function sendUnsent(): Promise<void> {
  if (sending) return;
  sending = true;
  try {
    for (const run of load()) {
      if (onScreen && sameRun(onScreen, run.body)) continue;
      const { settled } = await post(run.body);
      if (!settled) break;
      store(withoutRun(load(), run.body));
    }
  } finally {
    sending = false;
  }
}

/** Runs held back by an earlier visit go out once this one has settled down. */
export function installUnsent(): void {
  if (typeof window === 'undefined') return;
  window.setTimeout(() => void sendUnsent(), 5000);
  window.addEventListener('online', () => void sendUnsent());
}

/**
 * Submit once when a career reaches its summary, and surface real global
 * standings when the server answers. `null` means "use the local estimate".
 */
export function useLeaderboard(state: CareerState | null): LeaderboardResult | null {
  const [result, setResult] = useState<{ seed: string; boards: LeaderboardResult } | null>(null);
  const seed = state?.phase === 'summary' && state.retirement ? state.seed : null;

  useEffect(() => {
    const body = seed && state ? bodyOf(state) : null;
    if (!body || !seed) return;

    // Resubmitting after a refresh is deliberate: the server dedupes on
    // run_hash and answers with current standings either way, so the summary
    // gets real ranks instead of falling back to the local estimate.
    let gone = false;
    let answered = false;
    const ask = () => {
      if (answered) return;
      void send(body).then((boards) => {
        if (!boards) return;
        answered = true;
        if (!gone) setResult({ seed, boards });
      });
    };
    onScreen = body;
    ask();
    // The summary is often left open. If the connection comes back while it is,
    // the estimate on it is replaced by the real thing.
    window.addEventListener('online', ask);
    return () => {
      gone = true;
      onScreen = null;
      window.removeEventListener('online', ask);
    };
    // One submission per finished career. Depending on `state` would resubmit
    // on every render of the summary screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed]);

  return result && result.seed === seed ? result.boards : null;
}
