import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WORLD } from '@bg/content';
import { createCareer, decide, replay, selectIdentity, type CareerState } from '@bg/engine';
import { createHandler, network, runKey } from './handler';

/**
 * The endpoint with the real engine behind it and a stand-in for the database.
 *
 * It is the only thing between a request anybody can write and a table every
 * player is ranked against, and until this file it was checked only after it
 * had been deployed.
 */

const IDENTITY = { countryId: 'eng', position: 'ST', archetype: 'technical' } as const;
const OLD_LOOKS = { lastName: 'READER', shirtNumber: 9, foot: 'left' } as const;

function career(seed: string): CareerState {
  let state = selectIdentity(createCareer(seed, 'quick'), { ...OLD_LOOKS, ...IDENTITY }, WORLD);
  while (state.pending) state = decide(state, state.pending.options[0]!.id, WORLD);
  return state;
}

function submission(state: CareerState) {
  return {
    seed: state.seed,
    pace: state.pace as string,
    identity: { ...IDENTITY } as Record<string, unknown>,
    decisions: state.history.map((entry) => entry.optionId),
    claimed: {
      legacy: state.retirement!.legacyScore,
      gross: state.totals.grossEarnings,
      fees: state.totals.transferFees,
      peakValue: state.totals.peakMarketValue,
    } as Record<string, unknown>,
  };
}

const finished = career('endpoint');
let rows: Record<string, unknown>[] = [];
/** What each database call answers; a test changes the one it is about. */
let answers: Record<string, () => Response>;

beforeEach(() => {
  rows = [];
  answers = {
    'rpc/bg_rate_take': () => Response.json(true),
    bg_runs: () => new Response(null, { status: 201 }),
    'rpc/bg_ranks': () =>
      Response.json({ total: 10, above_legacy: 0, above_gross: 4, above_value: 9, seed_total: 1, seed_above: 0 }),
  };
  vi.stubGlobal('Deno', { env: { get: (name: string) => (name === 'SUPABASE_URL' ? 'https://db.test' : 'x'.repeat(20)) } });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const path = url.replace('https://db.test/rest/v1/', '');
    if (path === 'bg_runs') rows.push(JSON.parse(String(init.body)));
    return answers[path]!();
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const handler = createHandler(async () => ({ replay, WORLD }));
const post = (body: unknown, using = handler) =>
  using(new Request('https://fn.test', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }));

describe('submitting a career', () => {
  it('stores a real one once and answers with its places', async () => {
    const response = await post(submission(finished));
    expect(response.status).toBe(200);
    const { boards } = (await response.json()) as any;
    expect(boards.legacy).toEqual({ rank: 1, total: 10, percent: 10 });
    expect(boards.sameWorld).toEqual({ rank: 1, total: 1, percent: 100 });
    expect(rows).toHaveLength(1);
  });

  it('takes one from a client that still sends a name, and stores no name', async () => {
    const body = submission(finished);
    body.identity = { ...OLD_LOOKS, ...IDENTITY, note: 'anything' };
    expect((await post(body)).status).toBe(200);
    expect(rows[0]!.identity).toEqual(IDENTITY);
    expect(JSON.stringify(rows[0])).not.toContain('READER');
  });

  it('gives the same career the same key whatever the shirt says', async () => {
    const body = submission(finished);
    await post(body);
    await post({ ...body, identity: { ...IDENTITY, lastName: 'OTHER', shirtNumber: 4 } });
    expect(rows[0]!.run_hash).toBe(rows[1]!.run_hash);
    const other = runKey('a', 'quick', { ...IDENTITY, position: 'GK' }, ['x']);
    expect(runKey('a', 'quick', IDENTITY, ['x'])).not.toBe(other);
  });

  it('refuses a score the engine does not produce', async () => {
    for (const key of ['legacy', 'gross', 'fees', 'peakValue']) {
      const body = submission(finished);
      body.claimed[key] = (body.claimed[key] as number) + 1;
      expect((await post(body)).status, key).toBe(422);
    }
    expect(rows).toHaveLength(0);
  });

  it('refuses a career that is not finished, and one with more decisions than it has', async () => {
    const short = submission(finished);
    short.decisions = short.decisions.slice(0, -3);
    expect((await post(short)).status).toBe(422);
    const long = submission(finished);
    long.decisions = [...long.decisions, 'anything'];
    expect((await post(long)).status).toBe(422);
    expect(rows).toHaveLength(0);
  });

  it('refuses tomorrow’s challenge, and today’s is fine', async () => {
    const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    expect((await post(submission(career(`daily-${day(0)}`)))).status).toBe(200);
    expect((await post(submission(career(`daily-${day(2)}`)))).status).toBe(422);
    expect((await post(submission(career('daily-2026-99-99')))).status).toBe(422);
    expect(rows).toHaveLength(1);
  });

  it('refuses what is not a submission without asking the engine', async () => {
    const never = createHandler(async () => {
      throw new Error('the engine was asked');
    });
    const good = submission(finished);
    for (const body of [
      '{', '', 'null', '[]', {}, { ...good, pace: 'blitz' }, { ...good, seed: '' }, { ...good, seed: 'x'.repeat(65) },
      { ...good, decisions: 'x' }, { ...good, decisions: Array(401).fill('x') }, { ...good, decisions: [''] },
      { ...good, identity: null }, { ...good, identity: { ...IDENTITY, position: 'XX' } }, { ...good, claimed: null },
      { ...good, claimed: { ...good.claimed, peakValue: 'much' } },
    ]) {
      expect((await post(body, never)).status, JSON.stringify(body).slice(0, 60)).toBe(400);
    }
    const nowhere = { ...good, identity: { ...IDENTITY, countryId: 'zzz' } };
    expect((await post(nowhere)).status).toBe(400);
  });

  it('stops reading a body that is too long, whatever its header says', async () => {
    const stream = new ReadableStream({
      pull(controller) {
        controller.enqueue(new Uint8Array(20_000).fill(32));
      },
    });
    const request = new Request('https://fn.test', { method: 'POST', body: stream, duplex: 'half' } as RequestInit);
    expect((await handler(request)).status).toBe(413);
    expect((await post(' '.repeat(70_000))).status).toBe(413);
  });
});

/**
 * The client keeps a run it has had no answer for and sends it again after a
 * 429 or a 5xx, so a failure on this side must never come back as a 4xx, and
 * must always carry the headers a browser needs to read it.
 */
describe('when something behind it is down', () => {
  const expectLater = async (response: Response) => {
    expect(response.status).toBeGreaterThanOrEqual(500);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(await response.json()).toHaveProperty('error');
  };

  it('says later when the engine cannot be fetched', async () => {
    await expectLater(await post(submission(finished), createHandler(async () => Promise.reject(new Error('no bundle')))));
  });
  it('says later when the row cannot be stored', async () => {
    answers['bg_runs'] = () => new Response('no', { status: 500 });
    await expectLater(await post(submission(finished)));
  });
  it('says later when the ranking fails after the row is in', async () => {
    answers['rpc/bg_ranks'] = () => new Response('no', { status: 500 });
    await expectLater(await post(submission(finished)));
    expect(rows).toHaveLength(1);
  });
  it('still accepts a career when the limiter is what is down', async () => {
    answers['rpc/bg_rate_take'] = () => new Response('no', { status: 500 });
    expect((await post(submission(finished))).status).toBe(200);
  });
  it('turns away a caller who is over the limit', async () => {
    answers['rpc/bg_rate_take'] = () => Response.json(false);
    expect((await post(submission(finished))).status).toBe(429);
  });
});

describe('who counts as one caller', () => {
  it('is an IPv4 address, or the network half of an IPv6 one', () => {
    expect(network('203.0.113.9')).toBe('203.0.113.9');
    expect(network('::ffff:203.0.113.9')).toBe('203.0.113.9');
    expect(network('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe(network('2001:0DB8:0001:2::1'));
    expect(network('2001:db8:1:2::1')).not.toBe(network('2001:db8:1:3::1'));
    expect(network('2001:db8::1')).toBe(network('2001:db8:0:0:5::1'));
  });
});
