/**
 * Everything `career-submit` does, minus how it gets hold of the engine.
 *
 * There are two entry points — `index.ts` imports a locally built bundle,
 * `index.deployed.ts` fetches a hash-pinned one at cold start — and until this
 * file existed they each carried their own copy of the request validation, the
 * replay comparison, the insert and the ranking queries: about 180 lines
 * maintained twice, with nothing to stop them drifting. The only genuine
 * difference between the two is one function, so that is the only thing they
 * still hold.
 *
 * The engine is passed in as a loader rather than a value because the deployed
 * variant cannot have it before the first request.
 */

export interface Engine {
  replay: (seed: string, pace: any, identity: any, decisions: string[], world: any) => any;
  WORLD: { countries: readonly { id: string }[] };
}

/**
 * Open on purpose, and it is worth saying why rather than leaving it to look
 * like an oversight.
 *
 * An origin allowlist here would protect nothing: anyone submitting a career
 * from a script sets whatever `Origin` header they like, so the only thing it
 * constrains is a *browser* on another site — and the one browser on another
 * site that matters is the itch.io iframe, which is where a real chunk of the
 * players are. Narrowing this would cost those players their leaderboard and
 * buy no security at all. What actually limits abuse is the rate limit below
 * and the replay: a submission is only stored if the engine reproduces it.
 */
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });

/** The part of a player that changes the career the engine produces. */
interface Player {
  countryId: string;
  position: string;
  archetype: string;
}

interface Submission {
  seed: string;
  pace: 'quick' | 'standard' | 'deep';
  /**
   * What a player looks like, his name included, is not part of this. Older
   * clients still send it and are still accepted; it is not read, checked or
   * stored.
   */
  identity: Player;
  decisions: string[];
  /** `peakValue` is optional so clients that predate the board still verify. */
  claimed: { legacy: number; gross: number; fees: number; peakValue?: number };
}

/**
 * What makes two runs the same run: everything the replay reads, and nothing
 * it does not. The same seed and decisions produce a different career for a
 * different country, position or type, so those are in it. A shirt number is
 * not, because the career behind it is the same one.
 *
 * `tools/seed-boards.ts` builds its rows with this function too.
 */
export function runKey(seed: string, pace: string, player: Player, decisions: readonly string[]): string {
  return [seed, pace, player.countryId, player.position, player.archetype, decisions.join(',')].join('|');
}

async function runHash(s: Submission): Promise<string> {
  const data = new TextEncoder().encode(runKey(s.seed, s.pace, s.identity, s.decisions));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Read when it is needed, so that a test or a tool can import this file. */
const env = (name: string): string | undefined => Deno.env.get(name);

/**
 * Which rules scored this row.
 *
 * `bg_runs.engine` has existed since the table did and has held the literal
 * `'v1'` on all 566 rows, because it was a column default and nothing ever
 * wrote it. So the boards could not answer the one question that matters after
 * a balance change: *were these scores produced by the same game?*
 *
 * On 2026-09-17 they stopped being. A medal became worth the minutes behind it
 * and a season on a bench stopped paying for development, which moved the
 * random-play median legacy from 1,750 to 1,584 — every row recorded before
 * that was scored under more generous rules and outranks an identical career
 * played today.
 *
 * This does not fix that. It makes it visible, and it makes the next one
 * visible while it is happening. The fingerprint is the deployed bundle's own
 * SHA-256, which CI sets as a function secret on every deploy and which the
 * function already refuses to start without matching — so it is the server's
 * word about which engine ran, not the client's.
 *
 * What to *do* about the mixed history was a product decision, not this file's.
 * On 2026-09-23 the old-rules rows were archived and replaced by careers played
 * through the current engine (`tools/seed-boards.ts`,
 * `sql/003-a-board-played-by-the-final-engine.sql`).
 */
const engineId = () => (env('BUNDLE_SHA256') ?? 'unknown').slice(0, 12);

async function rest(path: string, init: RequestInit): Promise<Response> {
  const key = env('SUPABASE_SERVICE_ROLE_KEY')!;
  return fetch(`${env('SUPABASE_URL')}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
}

/** Every leaderboard count in one round trip. See `packages/backend/sql`. */
interface RankRow {
  total: number;
  above_legacy: number;
  above_gross: number;
  above_value: number;
  seed_total: number;
  seed_above: number;
}

async function ranks(
  legacy: number,
  gross: number,
  value: number,
  seed: string,
  pace: string,
): Promise<RankRow> {
  const response = await rest('rpc/bg_ranks', {
    method: 'POST',
    body: JSON.stringify({
      p_legacy: legacy,
      p_gross: gross,
      p_value: value,
      p_seed: seed,
      p_pace: pace,
    }),
  });
  if (!response.ok) throw new Error(`ranks failed: ${response.status}`);
  return (await response.json()) as RankRow;
}

/**
 * How many submissions one address may make per minute.
 *
 * Generous by a wide margin: finishing a career takes minutes of real play, so
 * a human cannot approach this. What it stops is a script asking the server to
 * replay four hundred decisions a thousand times over, which before this was
 * free and unlimited — the endpoint runs the game engine on demand for anyone
 * who can reach it.
 */
const SUBMITS_PER_MINUTE = 20;

/**
 * The part of an address that belongs to one customer.
 *
 * An IPv4 address is one line. An IPv6 customer is handed at least a /64, and
 * a phone changes the other half by itself several times a day, so the first
 * four groups are the caller and the rest is noise.
 */
export function network(ip: string): string {
  if (!ip.includes(':')) return ip;
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return mapped[1]!;
  const [head = '', tail] = ip.toLowerCase().split('::');
  const left = head.split(':').filter(Boolean);
  const right = tail === undefined ? [] : tail.split(':').filter(Boolean);
  const zeros = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length);
  const groups = [...left, ...Array<string>(zeros).fill('0'), ...right];
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

/**
 * The caller, as a salted hash, for the limiter's bucket.
 *
 * Never the address itself. The database is given a hash and keeps it for an
 * hour, so the limiter cannot say who did anything — only that some bucket was
 * busy, which is all it needs to know.
 */
async function callerBucket(request: Request): Promise<string> {
  /*
   * **The first hop of `x-forwarded-for` is not the caller**, and this was
   * measured rather than argued. Three requests carrying
   * `X-Forwarded-For: 10.1.1.1 / 10.2.2.2 / 10.3.3.3` produced three separate
   * buckets, each counting one: the proxy *appends*, so the first entry is
   * whatever the caller sent and the limit was bypassed by rotating a string.
   *
   * `cf-connecting-ip` is written by Cloudflare on every request and cannot be
   * forged from outside; the last hop of `x-forwarded-for` is the fallback,
   * because that is the one the nearest trusted proxy wrote.
   */
  const cloudflare = request.headers.get('cf-connecting-ip')?.trim();
  const hops = (request.headers.get('x-forwarded-for') ?? '')
    .split(',')
    .map((hop) => hop.trim())
    .filter(Boolean);
  const ip = cloudflare || hops[hops.length - 1] || 'unknown';
  /*
   * The salt is a secret once one has been set.
   *
   * A hash is only a one-way function of an address if the salt is not public,
   * and this one is in the repository. `RATE_SALT` is read first so it can be
   * set as a function secret (`supabase secrets set RATE_SALT=…`) without a
   * code change; the constant is the fallback and is honest about being one.
   * The exposure it leaves is bounded by retention: `bg_rate` keeps five
   * minutes (see `packages/backend/sql/002-…`).
   */
  const salt = env('RATE_SALT') ?? 'decision-fc-submit';
  const data = new TextEncoder().encode(`${network(ip)}|${salt}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `sub:${hex.slice(0, 32)}`;
}

/**
 * Take one slot. **Fails open.**
 *
 * If the limiter itself is unreachable the submission goes through. That is the
 * right way round: this exists to cap abuse, not to decide whether a finished
 * career counts, and a database hiccup must never be able to throw away
 * somebody's twenty-year career.
 */
async function underLimit(request: Request): Promise<boolean> {
  try {
    const response = await rest('rpc/bg_rate_take', {
      method: 'POST',
      body: JSON.stringify({
        p_bucket: await callerBucket(request),
        p_limit: SUBMITS_PER_MINUTE,
        p_window_seconds: 60,
      }),
    });
    if (!response.ok) return true;
    return (await response.json()) !== false;
  } catch {
    return true;
  }
}

/**
 * The largest body that could be a real career, with room to spare. Four
 * hundred decisions of eighty characters is 33 KB; a deep career is about 2.
 */
const MAX_BODY_BYTES = 64 * 1024;

/** The body as text, or null once it has proved too long to be a career. */
async function readBody(request: Request): Promise<string | null> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return null;
  const reader = request.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  // Counted as it arrives: the header above is the caller's word for it.
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => {});
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

const POSITIONS = ['GK', 'CB', 'LB', 'RB', 'CDM', 'CM', 'CAM', 'LM', 'RM', 'LW', 'RW', 'ST'];
const ARCHETYPES = ['pace', 'technical', 'physical'];
const PACES = ['quick', 'standard', 'deep'];

/**
 * The submission, rebuilt from the fields this knows, or null.
 *
 * Rebuilt rather than checked: a field nobody asked for cannot then be stored
 * by being forgotten about. Every field is bounded before it reaches the
 * engine, because replay cost scales with the decision list.
 */
function parse(raw: string): Submission | null {
  let body: any;
  try {
    body = JSON.parse(raw);
  } catch {
    return null;
  }
  const id = body?.identity;
  const claimed = body?.claimed;
  const ok =
    typeof body?.seed === 'string' &&
    body.seed.length > 0 &&
    body.seed.length <= 64 &&
    PACES.includes(body.pace) &&
    Array.isArray(body.decisions) &&
    body.decisions.length <= 400 &&
    body.decisions.every((d: unknown) => typeof d === 'string' && d.length > 0 && d.length <= 80) &&
    typeof id?.countryId === 'string' &&
    id.countryId.length <= 8 &&
    POSITIONS.includes(id.position) &&
    // The player type changes the career the engine produces, so a missing or
    // unknown one would replay into a different run and fail verification.
    ARCHETYPES.includes(id.archetype) &&
    [claimed?.legacy, claimed?.gross, claimed?.fees].every((n) => typeof n === 'number') &&
    // Older clients predate the peak-valuation board; they are still accepted
    // and simply do not have that number checked.
    (claimed.peakValue === undefined || typeof claimed.peakValue === 'number');
  if (!ok) return null;
  return {
    seed: body.seed,
    pace: body.pace,
    identity: { countryId: id.countryId, position: id.position, archetype: id.archetype },
    decisions: body.decisions,
    claimed: { legacy: claimed.legacy, gross: claimed.gross, fees: claimed.fees, peakValue: claimed.peakValue },
  };
}

/**
 * How far ahead of this clock a phone's may run and still be playing today's
 * challenge. The seed is the date, so without a limit tomorrow's field can be
 * filled today.
 */
const DAILY_GRACE_MS = 10 * 60_000;

function notYetPlayable(seed: string, now: number): boolean {
  const day = seed.match(/^daily-(\d{4}-\d{2}-\d{2})$/)?.[1];
  // A malformed date is NaN, and that is not a day anybody can play either.
  return day !== undefined && !(Date.parse(`${day}T00:00:00Z`) <= now + DAILY_GRACE_MS);
}

/**
 * What the status codes promise the client, which keeps a run it has not had an
 * answer for: a 4xx is about the run and asking again would not change it, a
 * 429 or a 5xx is about this moment and the run is worth sending again.
 */
export function createHandler(engine: () => Promise<Engine>) {
  return async (request: Request): Promise<Response> => {
    try {
      return await handle(request, engine);
    } catch (error) {
      // Anything unforeseen. Without this the runtime answers for itself, with
      // no CORS headers, and a browser reports that as being offline.
      console.error('career-submit', error);
      return json({ error: 'unavailable' }, 503);
    }
  };
}

async function handle(request: Request, engine: () => Promise<Engine>): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  // Before the body is even parsed, so a flood of malformed requests is
  // capped too, and well before the replay, which is the expensive part.
  if (!(await underLimit(request))) {
    return new Response(JSON.stringify({ error: 'too many submissions' }), {
      status: 429,
      headers: { ...CORS, 'Content-Type': 'application/json', 'Retry-After': '60' },
    });
  }

  const raw = await readBody(request);
  if (raw === null) return json({ error: 'too large' }, 413);
  const body = parse(raw);
  if (!body) return json({ error: 'malformed submission' }, 400);
  if (notYetPlayable(body.seed, Date.now())) return json({ error: 'that day has not started' }, 422);

  // Fetching the engine can fail on its own, and that says nothing about the
  // career, so it is not one of the refusals below.
  const { replay, WORLD } = await engine();

  // ---- the anti-cheat: replay and compare ---------------------------------
  if (!WORLD.countries.some((country) => country.id === body.identity.countryId)) {
    return json({ error: 'malformed submission' }, 400);
  }
  let final;
  try {
    // The name and the number are the replay's to fill in: it needs something
    // there and nothing it works out depends on what.
    const identity = { ...body.identity, lastName: '', shirtNumber: 10, foot: 'right' };
    final = replay(body.seed, body.pace, identity, body.decisions, WORLD);
  } catch (error) {
    return json({ error: `replay failed: ${(error as Error).message}` }, 422);
  }
  // The replay stops at retirement and ignores whatever follows, so a longer
  // list than the career would be the same career under another key.
  if (final.phase !== 'summary' || !final.retirement || final.history.length !== body.decisions.length) {
    return json({ error: 'decision list is not a finished career' }, 422);
  }

  const actual = {
    legacy: final.retirement.legacyScore,
    gross: final.totals.grossEarnings,
    fees: final.totals.transferFees,
    peakValue: final.totals.peakMarketValue,
  };
  if (
    actual.legacy !== body.claimed.legacy ||
    actual.gross !== body.claimed.gross ||
    actual.fees !== body.claimed.fees ||
    (body.claimed.peakValue !== undefined && actual.peakValue !== body.claimed.peakValue)
  ) {
    return json({ error: 'claimed scores do not reproduce', actual }, 422);
  }

  // ---- store (idempotent on run_hash) -------------------------------------
  const insert = await rest('bg_runs', {
    method: 'POST',
    headers: { Prefer: 'resolution=ignore-duplicates' },
    body: JSON.stringify({
      seed: body.seed,
      pace: body.pace,
      identity: body.identity,
      decisions: body.decisions,
      run_hash: await runHash(body),
      // Which rules scored it. See `engineId`.
      engine: engineId(),
      legacy_score: actual.legacy,
      gross_earnings: actual.gross,
      transfer_fees: actual.fees,
      peak_market_value: actual.peakValue,
      peak_overall: final.totals.peakOverall,
      ending_id: final.retirement.endingId,
      country_id: body.identity.countryId,
      seasons: final.seasons.length,
    }),
  });
  if (!insert.ok && insert.status !== 409) {
    return json({ error: `store failed: ${insert.status}` }, 503);
  }

  // ---- ranks --------------------------------------------------------------
  const counts = await ranks(actual.legacy, actual.gross, actual.peakValue, body.seed, body.pace);
  const board = (above: number, total: number) => ({
    rank: above + 1,
    total,
    percent: total > 0 ? Math.max(0.01, Number((((above + 1) / total) * 100).toFixed(2))) : 100,
  });

  // The fourth board is everybody who played *this* world: same seed, same
  // pace. On the daily challenge that is the whole field and it is the board
  // the feature exists for; on a one-off seed it is a field of one and the
  // client does not show it.
  return json({
    verified: true,
    boards: {
      legacy: board(counts.above_legacy, counts.total),
      wealth: board(counts.above_gross, counts.total),
      value: board(counts.above_value, counts.total),
      sameWorld: board(counts.seed_above, counts.seed_total),
    },
  });
}
