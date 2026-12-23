/**
 * What a card says is what happens.
 *
 * Every rule here was broken once in a career somebody played: ability that was
 * promised for later and never arrived, a new position whose price was not on
 * the card, a rung printed for a player the season would not give it to, a cup
 * won from the penalty spot and missing from the record. None of it threw and
 * no type was wrong, so the check is the only thing that would have said so.
 *
 * Most of it is one walk over a few hundred careers, with every rule asked of
 * every card on the way.
 */
import { describe, expect, it } from 'vitest';
import { WORLD } from '@bg/content';
import {
  appearanceRange,
  createCareer,
  decide,
  indexWorld,
  mulberry32,
  promisableRole,
  resolveEnding,
  rngFor,
  roleRank,
  selectIdentity,
  simulateSeason,
  transferFee,
  PLAYABLE_POSITIONS,
  type CareerState,
  type Pace,
  type Player,
  type Position,
  type SeasonRecord,
} from './index.js';
import { MONTHS, type Month } from './types.js';
import { EVENTS } from './career/events.js';
import type { Effect } from './career/effects.js';
import { applyEffect, progress, seasonRole } from './career/machine.js';
import { nudgeOverall } from './career/ability.js';
import { developPlayer } from './model/growth.js';

const start = (seed: string, pace: Pace, i: number): CareerState =>
  selectIdentity(
    createCareer(seed, pace),
    {
      lastName: 'Tester',
      shirtNumber: 10,
      foot: 'right',
      countryId: WORLD.countries[i % WORLD.countries.length]!.id,
      position: PLAYABLE_POSITIONS[i % PLAYABLE_POSITIONS.length] as Position,
      archetype: (['pace', 'technical', 'physical'] as const)[i % 3]!,
    },
    WORLD,
  );

/** The careers every rule below is asked of, with each step kept. */
interface Step {
  before: CareerState;
  after: CareerState;
  optionId: string;
}
const steps: Step[] = [];
const finished: CareerState[] = [];
for (let i = 0; i < 240; i += 1) {
  const rng = mulberry32(i * 40503 + 5);
  let state = start(`cards-${i}`, (['standard', 'deep', 'quick'] as const)[i % 3]!, i);
  let guard = 0;
  while (state.pending && guard < 600) {
    const options = state.pending.options;
    const optionId = options[Math.floor(rng() * options.length)]!.id;
    const after = decide(state, optionId, WORLD);
    steps.push({ before: state, after, optionId });
    state = after;
    guard += 1;
  }
  finished.push(state);
}

const events = steps.filter((s) => s.before.pending!.kind === 'career_event');
/** The branch that landed, found by the sentence the career was left with. */
const landed = ({ before, after, optionId }: Step) =>
  before.pending!.options.find((o) => o.id === optionId)!.outcomes.find((o) => o.labelKey === after.lastResult?.key);
/** The first season played after this answer, if one was. */
const nextSeason = ({ before, after }: Step): SeasonRecord | undefined => after.seasons[before.seasons.length];
const line = (step: Step, ...keys: string[]) => landed(step)?.effects?.find((e) => keys.includes(e.key));

describe('a card states what it does', () => {
  it('moves his ability by exactly the number printed', () => {
    const wrong: string[] = [];
    let checked = 0;
    for (const step of events) {
      const outcome = landed(step);
      if (!outcome) continue;
      const up = line(step, 'effects.ovr_up');
      const down = line(step, 'effects.ovr_down', 'effects.ovr_temp');
      const printed = Number(up?.params?.value ?? 0) - Number(down?.params?.value ?? 0);
      const landedOn = nextSeason(step)?.overallStart ?? step.after.player!.overall;
      checked += 1;
      if (landedOn - step.before.player!.overall !== printed) {
        wrong.push(`${step.optionId}: printed ${printed}, moved ${landedOn - step.before.player!.overall}`);
      }
    }
    expect(checked).toBeGreaterThan(1500);
    expect(wrong).toEqual([]);
  });

  it('prints a change of role only when the season then has one', () => {
    const wrong: string[] = [];
    let changes = 0;
    for (const step of events) {
      const season = nextSeason(step);
      const outcome = landed(step);
      if (!season || !outcome || season.suspended || step.optionId.includes(':join:')) continue;
      // A window or a second card can stand between this answer and the season.
      if (step.before.cardsRemaining > 0 || season.clubId !== (step.before.loan?.clubId ?? step.before.contract!.clubId)) {
        continue;
      }
      const expected = seasonRole(step.before, WORLD);
      const named = line(step, 'effects.role_up', 'effects.role_down');
      const more = line(step, 'effects.minutes_up', 'effects.minutes_up_after');
      const fewer = line(step, 'effects.minutes_down', 'effects.minutes_down_after');
      const moved = roleRank(season.role) - roleRank(expected);
      if (named || more || fewer) changes += 1;
      if (named && season.role !== named.params!.role) wrong.push(`${step.optionId}: said ${named.params!.role}, was ${season.role}`);
      if (more && moved <= 0) wrong.push(`${step.optionId}: said more minutes, ${expected} → ${season.role}`);
      if (fewer && moved >= 0) wrong.push(`${step.optionId}: said fewer minutes, ${expected} → ${season.role}`);
    }
    expect(changes).toBeGreaterThan(200);
    expect(wrong).toEqual([]);
  });

  it('names a club on every option that moves him', () => {
    const nowhere = new Set<string>();
    for (const { before } of events) {
      const event = EVENTS.find((e) => e.id === before.pending!.id.split('|')[0])!;
      for (const option of before.pending!.options) {
        const written = event.options.find((o) => option.id === `${event.id}:${o.id}`);
        if (written?.outcomes[0]?.effect.joinClub && !option.clubId) nowhere.add(option.id);
      }
    }
    expect([...nowhere]).toEqual([]);
  });

  it('plays the season on the role he signed for, at a new club or the same one', () => {
    const wrong: string[] = [];
    let renewals = 0;
    let held = 0;
    for (const step of steps) {
      const option = step.before.pending!.options.find((o) => o.id === step.optionId)!;
      if (!option.offer || !option.clubId || !['transfer', 'loan_return'].includes(step.before.pending!.kind)) continue;
      // Straight from the signature to the season, or to its first card.
      const season = nextSeason(step);
      const role = season?.role ?? (step.after.pending?.kind === 'career_event' ? seasonRole(step.after, WORLD) : null);
      if (role === null || season?.suspended) continue;
      if (option.clubId === step.before.contract?.clubId) renewals += 1;
      if (roleRank(role) < roleRank(option.offer.promisedRole)) {
        wrong.push(`${step.optionId}: signed as ${option.offer.promisedRole}, played as ${role}`);
      }
      // And the promise carries him through a point lost to that first card, as
      // far as ability lets it, at a club he already played for too.
      if (!season && step.optionId.startsWith('stay:') && step.after.contract) {
        const dropped = { ...step.after, player: nudgeOverall(step.after.player!, -1) };
        const unsigned = { ...dropped, contract: { ...step.after.contract, promisedRole: 'fringe' as const } };
        if (roleRank(seasonRole(dropped, WORLD)) > roleRank(seasonRole(unsigned, WORLD))) held += 1;
      }
    }
    expect(held).toBeGreaterThan(5);
    expect(renewals).toBeGreaterThan(200);
    expect(wrong).toEqual([]);
  });

  it('never makes him choose between a pay cut and the door while his deal runs', () => {
    const forced: string[] = [];
    let checked = 0;
    for (const { before } of steps) {
      const card = before.pending!;
      const contract = before.contract;
      if (card.kind !== 'transfer' || !contract || contract.yearsRemaining <= 0 || before.modifiers.forcedTransfer) continue;
      checked += 1;
      const keepsHisPay = card.options.some(
        (o) => o.clubId === contract.clubId && (!o.offer || o.offer.wage >= contract.wage),
      );
      if (!keepsHisPay) forced.push(card.options.map((o) => o.id).join(' | '));
    }
    expect(checked).toBeGreaterThan(200);
    expect(forced).toEqual([]);
  });

  it('changes nothing about his contract when he signs nothing', () => {
    const wrong: string[] = [];
    let stayed = 0;
    for (const { before, after, optionId } of steps) {
      const option = before.pending!.options.find((o) => o.id === optionId)!;
      if (before.pending!.kind !== 'transfer' || !/^(stay|runout):/.test(optionId) || option.offer) continue;
      const was = before.contract!;
      const played = after.seasons.length - before.seasons.length;
      const left = Math.max(0, Math.max(1, was.yearsRemaining) - played);
      stayed += 1;
      if (after.contract!.wage !== was.wage || after.contract!.yearsRemaining !== left) {
        wrong.push(`${optionId}: ${was.yearsRemaining} years at ${was.wage}, then ${after.contract!.yearsRemaining} at ${after.contract!.wage}`);
      }
    }
    expect(stayed).toBeGreaterThan(100);
    expect(wrong).toEqual([]);
  });

  it('says which role he keeps by signing nothing, and gives him that one', () => {
    const wrong: string[] = [];
    let checked = 0;
    for (const step of steps) {
      const option = step.before.pending!.options.find((o) => o.id === step.optionId)!;
      if (step.before.pending!.kind !== 'transfer' || !/^(stay|runout):/.test(step.optionId) || option.offer) continue;
      const season = nextSeason(step);
      const role = season?.role ?? (step.after.pending?.kind === 'career_event' ? seasonRole(step.after, WORLD) : null);
      if (role === null || season?.suspended) continue;
      checked += 1;
      if (role !== option.promisedRole) wrong.push(`${step.optionId}: ${option.promisedRole}, then ${role}`);
    }
    expect(checked).toBeGreaterThan(80);
    expect(wrong).toEqual([]);
  });

  it('says so when an answer changes nothing, and only then', () => {
    let empty = 0;
    for (const { before } of events) {
      const card = before.pending!;
      const event = EVENTS.find((e) => e.id === card.id.split('|')[0])!;
      for (const option of card.options) {
        const written = event.options.find((o) => option.id === `${event.id}:${o.id}`);
        written?.outcomes.forEach((o, j) => {
          const nothing = Object.keys(o.effect).every((k) => k.startsWith('result'));
          const said = (option.outcomes[j]!.effects ?? []).some((e) => e.key === 'effects.none');
          if (nothing) empty += 1;
          expect(said, option.id).toBe(nothing);
        });
      }
    }
    expect(empty).toBeGreaterThan(50);
  });

  it('moves a small wage by the rise it prints', () => {
    const career = steps.find((s) => s.after.contract)!.after;
    const paid = { ...career, contract: { ...career.contract!, wage: 1200 } };
    const after = applyEffect(paid, { wageMultiplier: 1.04, resultKey: 'none', resultTone: 'positive' }, WORLD, 'none');
    expect(after.contract!.wage).toBe(1250);
  });

  it('gives the end of his minutes as the reason only to a man who had lost them', () => {
    const wrong = finished.filter((s) => {
      const last = s.seasons.at(-1);
      return s.lastResult?.key === 'retirement.decline' && last !== undefined && roleRank(last.role) >= roleRank('regular');
    });
    expect(wrong.map((s) => s.seed)).toEqual([]);
  });

  it('never deals an outcome that does something and says nothing', () => {
    const silent = new Set<string>();
    for (const { before } of events) {
      const card = before.pending!;
      const event = EVENTS.find((e) => e.id === card.id.split('|')[0])!;
      for (const option of card.options) {
        const written = event.options.find((o) => option.id === `${event.id}:${o.id}`);
        written?.outcomes.forEach((o, j) => {
          const does = Object.keys(o.effect).some((k) => !['resultKey', 'resultTone', 'joinClub'].includes(k));
          if (does && (option.outcomes[j]!.effects ?? []).length === 0) silent.add(option.id);
        });
      }
    }
    expect([...silent]).toEqual([]);
  });

  it('names a position close to the one he plays, and moves him to that one', () => {
    const moves = events.filter((s) => s.before.pending!.params?.newPosition !== undefined);
    expect(moves.length).toBeGreaterThan(20);
    let switched = 0;
    for (const step of moves) {
      const cost = step.before.pending!.options
        .flatMap((o) => o.outcomes)
        .flatMap((o) => o.effects ?? [])
        .filter((e) => e.key === 'effects.ovr_down' || e.key === 'effects.ovr_temp');
      expect(cost.length).toBeGreaterThan(0);
      if (!line(step, 'effects.new_position')) continue;
      switched += 1;
      expect(step.after.player!.position).toBe(step.before.pending!.params!.newPosition);
    }
    expect(switched).toBeGreaterThan(8);
  });

  it('records the final he won, and keeps his club up', () => {
    const finals = events.filter((s) => line(s, 'effects.trophy_won'));
    expect(finals.length).toBeGreaterThan(20);
    for (const step of finals) {
      const season = nextSeason(step)!;
      expect(season.trophies).toContain(step.before.pendingTrophy);
      expect(season.relegated).toBe(false);
      expect(season.stats.appearances).toBeGreaterThan(0);
    }
  });

  it('stamps a card with a month its words fit, and never runs a season backwards', () => {
    const order = (m: Month) => MONTHS.indexOf(m);
    let previous = { career: '', season: -1, month: 'jun' as Month };
    let pairs = 0;
    for (const { before } of events) {
      const card = before.pending!;
      const event = EVENTS.find((e) => e.id === card.id.split('|')[0])!;
      const month = card.params!.month as Month;
      if (event.months) expect(event.months, event.id).toContain(month);
      if (card.options.some((o) => o.id.includes(':join:'))) expect(['jun', 'jul', 'aug', 'jan'], event.id).toContain(month);
      if (previous.career === before.seed && previous.season === before.seasons.length) {
        pairs += 1;
        expect(order(month), `${previous.month} then ${month}`).toBeGreaterThan(order(previous.month));
      }
      previous = { career: before.seed, season: before.seasons.length, month };
    }
    expect(pairs).toBeGreaterThan(200);
  });

  it('charges a fee for a player who is under contract', () => {
    const joins = events.flatMap((s) => s.before.pending!.options.filter((o) => o.id.includes(':join:')));
    expect(joins.length).toBeGreaterThan(100);
    for (const option of joins) expect(option.offer!.fee, option.id).toBeGreaterThan(0);
  });
});

/**
 * One field of one effect at a time, against the same career without it.
 *
 * `deferredOverall` was declared, priced by a tool, printed on four cards and
 * read by nothing. The list is typed against `Effect`, so a new number cannot
 * be added to the vocabulary without being asked the question here.
 */
describe('every number in the vocabulary reaches the career', () => {
  type NumericField = {
    [K in keyof Effect]-?: NonNullable<Effect[K]> extends number ? K : never;
  }[keyof Effect];
  const SAMPLES: Record<NumericField, number> = {
    overall: 2,
    deferredOverall: 2,
    temporary: -3,
    roleShift: -2,
    leagueTrophyMultiplier: 6,
    cupTrophyMultiplier: 6,
    continentalTrophyMultiplier: 12,
    growthMultiplier: 1.5,
    injuryRiskMultiplier: 6,
    wageMultiplier: 1.5,
    cash: 500_000,
    // Turned into `cash` before the effect is applied; see `resolveEffect`.
    cashWeeks: 0,
  };

  const all = steps
    .filter((s) => s.before.seasons.length >= 5 && s.before.seasons.length <= 9 && !s.before.loan)
    .map((s) => ({ ...s.before, pending: null, cardsRemaining: 0 }));
  const mid = all.filter((_, i) => i % 4 === 0).slice(0, 160);
  const outcome = (state: CareerState, effect: Partial<Effect>) => {
    const applied = applyEffect(state, { ...effect, resultKey: 'x', resultTone: 'neutral' }, WORLD, 'x');
    const end = progress(applied, WORLD);
    return JSON.stringify([end.seasons.at(-1), end.player, end.cash, end.contract, end.totals]);
  };

  for (const [field, value] of Object.entries(SAMPLES)) {
    if (field === 'cashWeeks') continue;
    it(`${field} changes something`, () => {
      // The first career it changes is enough. A multiplier on a European trophy
      // needs one of the few players whose club could win one.
      expect(all.some((s) => outcome(s, { [field]: value }) !== outcome(s, {}))).toBe(true);
    });
  }

  it('hands back exactly the ability a card promised for next season', () => {
    let exact = 0;
    for (const state of mid) {
      const plain = progress({ ...state }, WORLD).seasons[state.seasons.length]!;
      const promised = progress({ ...state, deferredOverall: 2 }, WORLD).seasons[state.seasons.length]!;
      expect(promised.overallStart).toBe(plain.overallStart);
      if (promised.overallEnd === plain.overallEnd + 2) exact += 1;
    }
    expect(exact / mid.length).toBeGreaterThan(0.95);
  });
});

describe('ability', () => {
  const player = (overall: number, high = 0): Player => ({
    ...finished[0]!.player!,
    position: 'ST',
    attributes: { pace: overall, shooting: overall + high, passing: overall, dribbling: overall, defending: overall, physical: overall },
    overall,
  });

  it('moves a rating by the whole amount, near the top as well', () => {
    const plain = nudgeOverall(player(60), 3);
    expect(plain.overall).toBe(63);
    const capped = nudgeOverall(nudgeOverall(player(88, 11), 0), 0);
    const from = nudgeOverall(capped, 1).overall;
    expect(nudgeOverall(nudgeOverall(capped, 1), 4).overall).toBe(from + 4);
  });

  it('carries the part of a point a season could not show', () => {
    const total = (multiplier: number) => {
      let sum = 0;
      for (let i = 0; i < 300; i += 1) {
        let p: Player = { ...player(55), age: 17 };
        let cycle;
        for (let year = 0; year < 7; year += 1) {
          const grown = developPlayer(rngFor(`carry-${i}`, `y${year}`), p, {
            role: 'regular', focus: null, cycle, suspended: false, multiplier,
          } as Parameters<typeof developPlayer>[2]);
          sum += grown.delta;
          cycle = grown.cycle;
          p = { ...p, age: p.age + 1, attributes: grown.attributes, overall: grown.overall };
        }
      }
      return sum;
    };
    const ratio = total(1.1) / total(1);
    expect(ratio).toBeGreaterThan(1.07);
    expect(ratio).toBeLessThan(1.13);
  });
});

describe('the boards count what he saw', () => {
  it('pays a signing bonus into the career, and not only into the bank', () => {
    const signed = steps.filter((s) => {
      const option = s.before.pending!.options.find((o) => o.id === s.optionId)!;
      return ['transfer', 'loan_return'].includes(s.before.pending!.kind) && (option.offer?.signingBonus ?? 0) > 0;
    });
    expect(signed.length).toBeGreaterThan(100);
    // The deal he signs on coming back from a loan printed one and never paid it.
    expect(signed.filter((s) => s.optionId.startsWith('renew:')).length).toBeGreaterThan(3);
    for (const { before, after, optionId } of signed) {
      const bonus = before.pending!.options.find((o) => o.id === optionId)!.offer!.signingBonus;
      const wages = after.seasons.slice(before.seasons.length).reduce((n, s) => n + s.earnings, 0);
      expect(after.totals.grossEarnings - before.totals.grossEarnings).toBe(bonus + wages);
    }
  });

  it('never records a peak lower than one he was shown', () => {
    for (const { after } of steps) {
      if (!after.player) continue;
      expect(after.totals.peakOverall).toBeGreaterThanOrEqual(after.player.overall);
      expect(after.totals.peakMarketValue).toBeGreaterThanOrEqual(after.player.marketValue);
    }
  });

  it('taxes him where he plays, and not at all in Monaco or Saudi Arabia', () => {
    const index = indexWorld(WORLD);
    const net = (clubId: string) => {
      const base = steps.find((s) => s.before.seasons.length === 8 && !s.before.loan)!.before;
      const state = { ...base, pending: null, cardsRemaining: 0, leagueMoves: undefined, contract: { ...base.contract!, clubId, yearsRemaining: 5 } };
      const after = progress(state, WORLD);
      return (after.totals.netEarnings - state.totals.netEarnings) / (after.totals.grossEarnings - state.totals.grossEarnings);
    };
    const saudi = WORLD.clubs.find((c) => index.leagueOfClub(c.id).countryId === 'ksa')!;
    expect(net(saudi.id)).toBeCloseTo(1, 5);
    expect(net('monaco')).toBeCloseTo(1, 5);
    // Endorsements are paid net, so the whole is taxed less than the wage is.
    expect(net('marseille')).toBeLessThan(0.95);
  });
});

describe('the world a card describes', () => {
  const offered = steps.flatMap((s) =>
    s.before.pending!.options.filter((o) => o.clubId).map((option) => ({ option, state: s.before })),
  );

  it('keeps Athletic Club to Spanish players', () => {
    const wrong = offered.filter(({ option, state }) => option.clubId === 'athletic' && state.player!.countryId !== 'esp');
    expect(wrong.map(({ option }) => option.id)).toEqual([]);
  });

  it('pays no more to sign than half a year of wages for each year signed', () => {
    // Printed to two figures, so it may round up by as much as a twentieth.
    const wrong = offered.filter(
      ({ option }) => option.offer && option.offer.signingBonus > option.offer.wage * 26 * option.offer.years * 1.05,
    );
    expect(wrong.map(({ option }) => `${option.id} ${option.offer!.wage} ${option.offer!.years} ${option.offer!.signingBonus}`)).toEqual([]);
  });

  it('floors the role in a money league for an arrival, and for nobody else', () => {
    const index = indexWorld(WORLD);
    const club = WORLD.clubs.find((c) => index.leagueOfClub(c.id).market === 'spinoff')!;
    const league = index.leagueOfClub(club.id);
    const modest: Player = { ...finished[0]!.player!, overall: 58 };
    expect(roleRank(promisableRole(modest, club, league, 0))).toBeGreaterThanOrEqual(roleRank('important'));
    expect(roleRank(promisableRole(modest, club, league, 2))).toBeLessThan(roleRank('important'));
  });

  it('caps nobody who did not play all season, unless he told a card he was going', () => {
    const idle = finished.flatMap((s) => s.seasons).filter((s) => s.stats.appearances === 0 && !s.suspended);
    const capped = idle.filter((s) => (s.nationalStats?.appearances ?? 0) > 0);
    expect(capped.length).toBeLessThanOrEqual(1);
  });

  it('gives a goalkeeper sent to play a season with games in it', () => {
    expect(appearanceRange('squad', true)[0]).toBeGreaterThan(15);
    expect(appearanceRange('impact_sub', true)[1]).toBeLessThan(appearanceRange('squad', true)[0]);
  });

  it('scores a substitute by the minutes he gets', () => {
    const index = indexWorld(WORLD);
    const club = index.club('brighton');
    const player: Player = { ...finished[0]!.player!, position: 'ST', overall: 78, attributes: { pace: 78, shooting: 78, passing: 78, dribbling: 78, defending: 78, physical: 78 } };
    const perGame = (role: 'regular' | 'impact_sub') => {
      let goals = 0;
      let games = 0;
      for (let i = 0; i < 400; i += 1) {
        const stats = simulateSeason(rngFor('subs', `${role}-${i}`), {
          player, club, league: index.leagueOfClub(club.id), role, injuryWeeks: 0, continentalRounds: 0,
          temporaryDelta: 0, playedAFinal: false, firstSeason: false,
        });
        goals += stats.goals;
        games += stats.appearances;
      }
      return goals / games;
    };
    expect(perGame('impact_sub')).toBeLessThan(perGame('regular') * 0.7);
  });

  it('never pays more than he is worth because a clause says so', () => {
    const player: Player = { ...finished[0]!.player!, marketValue: 1_000_000 };
    const buyer = indexWorld(WORLD).club('brighton');
    expect(transferFee(rngFor('clause', 'a'), player, 3, buyer, 'normal', 80_000_000)).toBeLessThan(3_300_000);
    expect(transferFee(rngFor('clause', 'a'), player, 3, buyer, 'normal', 200_000)).toBe(200_000);
  });
});

describe('endings say what happened', () => {
  const season = (over: Partial<SeasonRecord>): SeasonRecord => ({ ...finished[0]!.seasons[3]!, trophies: [], awards: [], injuryLasting: 0, ...over });
  const career = (seasons: SeasonRecord[]): CareerState => ({ ...finished[0]!, seasons, totals: { ...finished[0]!.totals, goals: 0, cleanSheets: 0, grossEarnings: 0 } });

  it('crowns a King of Europe for Champions Leagues and for nothing further away', () => {
    const twice = (leagueId: string) =>
      career([season({ leagueId, trophies: ['continental_elite'] }), season({ leagueId, trophies: ['continental_elite'] })]);
    const saudi = WORLD.leagues.find((l) => l.countryId === 'ksa')!.id;
    expect(resolveEnding(twice('eng.1'), 0, WORLD, 'x')).toBe('continental_king');
    expect(resolveEnding(twice(saudi), 0, WORLD, 'x')).not.toBe('continental_king');
  });

  it('calls it a comeback only when he was better after the injury than before it', () => {
    const before = career([season({ overallEnd: 85 }), season({ overallEnd: 78, injuryLasting: 4 }), season({ overallEnd: 80 })]);
    const after = career([season({ overallEnd: 80, injuryLasting: 4 }), season({ overallEnd: 79 }), season({ overallEnd: 85 })]);
    expect(resolveEnding(before, 0, WORLD, 'x')).not.toBe('comeback');
    expect(resolveEnding(after, 0, WORLD, 'x')).toBe('comeback');
  });
});
