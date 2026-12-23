/**
 * Is every card worth reading?
 *
 * `pnpm fairness` already holds the floor: a card must have two or three
 * options, an option must not print an outcome the engine cannot produce, and
 * the odds shown must be the odds rolled. All three are about *honesty*. None
 * of them asks the question a player asks, which is **would anybody ever pick
 * the other one**.
 *
 * That question needs the options in one currency, so this converts every
 * effect a card can carry into a single number and compares them. The exchange
 * rates are in `WORTH`, with how they were measured.
 *
 * It reports four shapes:
 *
 *   DOMINATED   one option beats another so heavily that picking the loser is
 *               a mistake, and a card with a mistake on it is not a decision.
 *               Two options pulling the same way by a little add up over a
 *               career; `pnpm skill` is the gate that plays that out.
 *   FLAT        every option lands in the same place and none of them is a
 *               gamble. A card nobody can play wrong is a tap.
 *   FREE LUNCH  an option that cannot cost anything and that nothing else on
 *               the card can beat, not even a gamble that comes off.
 *   FREE ROLL   a gamble whose worst branch is no worse than the safe option.
 *               There is nothing to weigh.
 *   NO PREMIUM  a gamble that pays no more than the safe option even when it
 *               comes off. Risk without a reason.
 *
 * None of these is automatically a bug — `mysterious_substance` is *meant* to
 * be a temptation with a terrible tail, and `decisive_penalty` is *meant* to be
 * a coin flip because that is what a penalty is. So this prints rather than
 * fails, and the argument goes in the commit message.
 *
 *   npx tsx tools/deck.ts
 */
import { EVENTS } from '../packages/engine/src/career/events.js';
import type { Effect } from '../packages/engine/src/career/effects.js';

/**
 * What one of each thing is worth, in tenths of a legacy point.
 *
 * Measured, not argued: the same careers were played twice, once with the
 * effect applied on one card in five and once without, and the difference in
 * legacy was divided by the number of applications (1,600 careers an effect).
 * A permanent point of ability is worth about 150 legacy points, a lost one
 * costs about 120, and almost everything else on a card is small beside it. The
 * older table was a guess, and it guessed a rung of squad standing at more than
 * half a point of ability when it is a tenth of one. That is how a gamble whose
 * bad branch cost a rung came to look fair.
 *
 * Money is the exception. It buys very little legacy and has a board of its own,
 * so a week of wages and a tenth on the wage keep prices set by hand.
 */
const WORTH = {
  /** Permanent ability gained: the first point, and each one after it. */
  gainFirst: 15,
  gainNext: 19,
  /** A permanent point of ability lost. */
  loss: 12,
  /** A point for one season only, either way. */
  temporary: 0.2,
  /** One rung of squad standing, for one season. */
  rungUp: 1.1,
  rungDown: 2.5,
  /** One week of the current wage. */
  week: 0.35,
  /** A season at ×1.1 development, and at ×0.9. */
  growthTenth: 2,
  slowTenth: 2.4,
  /** A season at ×1.1 injury risk. */
  injuryTenth: 0.1,
  /** A ten-per-cent change to the wage the contract carries forward. */
  wageTenth: 6,
  /** A doping ban: the season, and everything it costs afterwards. */
  dopingBan: 84,
  /** A trophy multiplier moved by 0.5, in the league and in a cup. */
  leagueHalf: 0.6,
  cupHalf: 0.25,
  /** Winning the silverware the pre-simulation flagged, or losing it. */
  pendingTrophy: 14,
  /** A tournament he would have missed, and one he might have been picked for. */
  callUp: 3,
  missedCall: 0.5,
  /** What a new position costs him at once: the average of the one to four
      points a card may ask, which the card itself prints. */
  newPosition: 2.5,
} as const;

const ability = (points: number): number =>
  points > 0
    ? Math.min(points, 1) * WORTH.gainFirst + Math.max(0, points - 1) * WORTH.gainNext
    : points * WORTH.loss;

function worth(effect: Effect): number {
  // Taken together, because a card that costs three now and hands four back is
  // a card worth one point, not a loss and a separate gain. A new position is
  // part of the sum: it is a cost, and the card pays it back or does not.
  let total = ability(
    (effect.overall ?? 0) + (effect.deferredOverall ?? 0) - (effect.changePosition ? WORTH.newPosition : 0),
  );
  total += (effect.temporary ?? 0) * WORTH.temporary;
  const rungs = effect.roleShift ?? (effect.role ? 1 : 0);
  total += rungs * (rungs > 0 ? WORTH.rungUp : WORTH.rungDown);
  total += (effect.cashWeeks ?? 0) * WORTH.week;
  // A flat euro figure is priced at a mid-career wage, which is the only way to
  // compare it with the cards that are written in weeks.
  total += ((effect.cash ?? 0) / 60_000) * WORTH.week;
  if (effect.growthMultiplier) {
    const tenths = (effect.growthMultiplier - 1) * 10;
    total += tenths * (tenths > 0 ? WORTH.growthTenth : WORTH.slowTenth);
  }
  if (effect.injuryRiskMultiplier) total -= (effect.injuryRiskMultiplier - 1) * 10 * WORTH.injuryTenth;
  if (effect.wageMultiplier) total += (effect.wageMultiplier - 1) * 10 * WORTH.wageTenth;
  if (effect.dopingBan) total -= WORTH.dopingBan;
  if (effect.leagueTrophyMultiplier) total += (effect.leagueTrophyMultiplier - 1) * 2 * WORTH.leagueHalf;
  for (const multiplier of [effect.cupTrophyMultiplier, effect.continentalTrophyMultiplier]) {
    if (multiplier !== undefined) total += (multiplier - 1) * 2 * WORTH.cupHalf;
  }
  if (effect.forcePendingTrophy) total += WORTH.pendingTrophy;
  if (effect.skipPendingTrophy) total -= WORTH.pendingTrophy;
  if (effect.forceCallUp) total += WORTH.callUp;
  if (effect.skipCallUp) total -= WORTH.missedCall;
  return total;
}

/** How far apart two options may be before picking the lesser one is a mistake. */
const DOMINATED_AT = 9;

interface Judged {
  id: string;
  /** Expected value across the option's branches. */
  expected: number;
  /** The worst branch, which is what a cautious player is really weighing. */
  worst: number;
  best: number;
  gamble: boolean;
}

const judge = (event: (typeof EVENTS)[number]): Judged[] =>
  event.options.map((option) => {
    const branches = option.outcomes.map((outcome) => ({
      value: worth(outcome.effect),
      odds: outcome.odds ?? 1,
    }));
    const expected =
      branches.length === 2
        ? branches[0]!.value * branches[0]!.odds + branches[1]!.value * (1 - branches[0]!.odds)
        : branches[0]!.value;
    return {
      id: option.id,
      expected,
      worst: Math.min(...branches.map((b) => b.value)),
      best: Math.max(...branches.map((b) => b.value)),
      gamble: branches.length === 2,
    };
  });

/** A card that moves a club is priced by the offer on it, not by this table. */
const CARRIES_AN_OFFER = (event: (typeof EVENTS)[number]) =>
  event.options.some((o) => o.outcomes.some((x) => x.effect.joinClub));

/**
 * Cards whose value this table cannot see, and why.
 *
 * Each is a real decision whose worth depends on something outside the effect:
 * which competition *this* club could actually win, which of two national sides
 * would actually pick him, and how far *his* country goes in the tournament. Scoring them at zero and calling them flat
 * would be the tool being wrong out loud, which is worse than the tool being
 * quiet.
 */
const PRICED_ELSEWHERE = new Set(['club_priority', 'foreign_grandfather', 'national_team_conflict']);

/**
 * Which kinds of thing an option moves.
 *
 * Two options that land on the same number are only a non-decision if they get
 * there the same way. Standing against development, money against fitness, a
 * fortnight of the close season against a summer of rest — those are trades,
 * and a player weighing them is doing exactly what the card wants. Comparing
 * only the totals called five of the best cards in the deck flat.
 */
function kinds(option: ReturnType<typeof judgeRaw>): string {
  return [...option].sort().join('/');
}

function judgeRaw(effects: Effect[]): Set<string> {
  const out = new Set<string>();
  for (const effect of effects) {
    if (effect.overall || effect.deferredOverall || effect.temporary) out.add('ability');
    if (effect.role || effect.roleShift) out.add('standing');
    if (effect.cash || effect.cashWeeks) out.add('money');
    if (effect.wageMultiplier) out.add('wage');
    if (effect.growthMultiplier) out.add('growth');
    if (effect.injuryRiskMultiplier) out.add('fitness');
    if (effect.suspended || effect.dopingBan) out.add('ban');
    if (
      effect.leagueTrophyMultiplier ||
      effect.cupTrophyMultiplier ||
      effect.continentalTrophyMultiplier ||
      effect.forcePendingTrophy ||
      effect.skipPendingTrophy
    ) {
      out.add('silverware');
    }
    if (effect.forceCallUp || effect.skipCallUp || effect.switchNation) out.add('country');
    if (effect.forceTransfer || effect.changePosition) out.add('career');
  }
  return out;
}

const rows: string[] = [];
const counts = { dominated: 0, flat: 0, freeLunch: 0, freeRoll: 0, noPremium: 0, fine: 0 };

for (const event of EVENTS) {
  if (CARRIES_AN_OFFER(event) || PRICED_ELSEWHERE.has(event.id)) continue;
  const options = judge(event);
  const shapes = event.options.map((option) => kinds(judgeRaw(option.outcomes.map((o) => o.effect))));
  const best = options.reduce((a, b) => (b.expected > a.expected ? b : a));
  const worstOption = options.reduce((a, b) => (b.expected < a.expected ? b : a));
  const spread = best.expected - worstOption.expected;
  const anyGamble = options.some((o) => o.gamble);

  const line = (kind: string, note: string) => {
    rows.push(
      `  ${kind.padEnd(11)} ${event.id.padEnd(24)} ${note}\n` +
        options
          .map(
            (o) =>
              `${' '.repeat(14)}${o.id.padEnd(22)} ev ${o.expected.toFixed(1).padStart(6)}` +
              (o.gamble ? `  [${o.worst.toFixed(0)} … ${o.best.toFixed(0)}]` : ''),
          )
          .join('\n'),
    );
  };

  /*
   * The rule: **the best thing on the card has to leave something on the
   * table.** Either it can hurt, or it is the certain option and the gamble
   * beside it could have paid more. If neither is true the card has a right
   * answer and is not a decision, however small the gap.
   *
   * A softer version was tried that exempted cards whose alternative was worth
   * something rather than nothing. It passed "fly the family out" — money and
   * faster development, against an option that only loses — and one playthrough
   * found it.
   */
  const freeLunch = options.find(
    (o) =>
      o.worst >= 0 &&
      options.every((other) => other === o || (other.expected < o.expected && other.best <= o.expected)),
  );

  // A safe option nobody would take against a gamble that cannot lose to it.
  const freeRoll = options.find(
    (o) => o.gamble && options.some((other) => other !== o && !other.gamble && o.worst >= other.expected),
  );
  const noPremium = options.find(
    (o) =>
      o.gamble &&
      options.some(
        (other) => other !== o && !other.gamble && o.worst < other.expected && o.best <= other.expected,
      ),
  );

  if (spread >= DOMINATED_AT) {
    counts.dominated += 1;
    line('DOMINATED', `${best.id} is ${spread.toFixed(0)} points clear of ${worstOption.id}`);
  } else if (!anyGamble && spread < 4 && new Set(shapes).size === 1) {
    counts.flat += 1;
    line('FLAT', `every option lands within ${spread.toFixed(1)} points, the same way, and nothing is a gamble`);
  } else if (freeLunch) {
    counts.freeLunch += 1;
    line('FREE LUNCH', `${freeLunch.id} is the best option and cannot cost anything`);
  } else if (freeRoll) {
    counts.freeRoll += 1;
    line('FREE ROLL', `${freeRoll.id} cannot do worse than the safe option`);
  } else if (noPremium) {
    counts.noPremium += 1;
    line('NO PREMIUM', `${noPremium.id} risks ${(noPremium.expected - noPremium.worst).toFixed(0)} points for nothing`);
  } else {
    counts.fine += 1;
  }
}

console.log('\n  IS EVERY CARD WORTH READING?\n');
console.log(rows.join('\n\n'));
console.log(
  `\n  ${counts.fine} cards are a real weighing-up · ${counts.dominated} dominated · ` +
    `${counts.flat} flat · ${counts.freeLunch} free lunch · ${counts.freeRoll} free roll · ` +
    `${counts.noPremium} no premium\n`,
);
