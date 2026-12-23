/**
 * Turning an effect into something the player can actually read.
 *
 * A card prints the mechanical consequence on the option itself — "70% +3 OVR
 * / 30% −2 OVR" — rather than a sentence about how it feels. That is the right
 * way round: prose belongs in the *result*, once the dice have landed. Before
 * choosing, the player needs numbers.
 *
 * Everything here is derived from the `Effect` object, so a card can never
 * advertise a consequence the engine will not deliver, and a newly written
 * event gets accurate labels without anyone writing copy for them.
 */

import type { Position, SquadRole } from '../types.js';
import { roleRank } from '../model/role.js';
import type { Effect } from './effects.js';

export interface ConsequenceLabel {
  key: string;
  params?: Record<string, string | number>;
}

/**
 * Spell out what an option's outcome does, in words rather than arithmetic.
 * Order matters: the biggest, most career-shaping consequence first.
 */
export function describeEffect(
  effect: Effect,
  context: {
    /** The rung the coming season holds for him as things stand. */
    role: SquadRole;
    /**
     * The rung it holds with this effect applied, from the same function the
     * season will use. A star cannot be promoted, a debut season is a fringe
     * season whatever a card says, and long service has already spent the rung
     * of headroom a good spell buys, so a promise read off the effect alone was
     * sometimes a promise of nothing.
     */
    roleAfter: SquadRole;
    /** What his rating really moves by, a new position's re-rating included. */
    abilityChange: number;
    /** Where a change of position sends him. */
    newPosition: Position | null;
    /**
     * Is the development curve still adding to him?
     *
     * A growth multiplier means two different things depending on where he is
     * on that curve, and the line said the first one to everybody: a
     * thirty-three-year-old taking his coaching badges was told he would
     * "develop faster this season". Past the peak the same multiplier buys a
     * slower decline, and that is what it says.
     */
    improving: boolean;
  },
): ConsequenceLabel[] {
  const out: ConsequenceLabel[] = [];

  if (effect.joinClub) out.push({ key: 'effects.transfer' });
  if (effect.suspended) out.push({ key: 'effects.suspended' });

  if (effect.changePosition && context.newPosition) {
    out.push({ key: 'effects.new_position', params: { newPosition: context.newPosition } });
  }

  // A cost that is handed back later reads as one idea — "ability down this
  // season" — not as two lines of bookkeeping that cancel out.
  const change = context.abilityChange;
  const temporaryLoss = change < 0 && effect.deferredOverall !== undefined && effect.deferredOverall === -change;

  if (temporaryLoss) {
    out.push({ key: 'effects.ovr_temp', params: { value: Math.abs(change) } });
  } else {
    if (change !== 0) {
      out.push({ key: change > 0 ? 'effects.ovr_up' : 'effects.ovr_down', params: { value: Math.abs(change) } });
    }
    if (effect.deferredOverall) {
      out.push({ key: 'effects.ovr_back', params: { value: Math.abs(effect.deferredOverall) } });
    }
  }
  if (effect.temporary) {
    out.push({
      // Form, not ability: it moves this season's matches and his rating, and
      // the ability number on the header never changes with it.
      key: effect.temporary > 0 ? 'effects.season_form_up' : 'effects.season_form_down',
      params: { value: Math.abs(effect.temporary) },
    });
  }

  // Playing time in plain words: what you become, not a percentage. Nothing at
  // all when the rung does not move, because then nothing happens. A ban says
  // it in one line of its own.
  const rungs = roleRank(context.roleAfter) - roleRank(context.role);
  if (rungs !== 0 && !effect.suspended && !effect.joinClub) {
    if (effect.role) {
      out.push({
        key: rungs > 0 ? 'effects.role_up' : 'effects.role_down',
        params: { role: context.roleAfter },
      });
    } else if (effect.roleShift) {
      out.push({ key: rungs > 0 ? 'effects.minutes_up' : 'effects.minutes_down' });
    }
  }

  // Every competition the option touches, named. Collapsing them into one
  // line printed only the first: the "what do you play for this year" card
  // showed "much better chance of silverware" against "worse chance of
  // silverware", which is not a choice anybody would agonise over — the
  // second option was in fact trading the league away for Europe, and said so
  // nowhere.
  const competitions: [number | undefined, string][] = [
    [effect.leagueTrophyMultiplier, 'league'],
    [effect.cupTrophyMultiplier, 'cup'],
    [effect.continentalTrophyMultiplier, 'continental'],
  ];
  const moved = competitions.filter(([m]) => m !== undefined && m !== 1);
  const allUp = moved.every(([m]) => m! > 1);
  const allDown = moved.every(([m]) => m! < 1);
  if (moved.length > 0 && (allUp || allDown)) {
    /*
     * Every competition moving the same way is one idea, so it gets one line.
     * Naming all three read as a list of trophies rather than as a
     * consequence, and the list is the same three every time.
     *
     * The line is now about the *season*, not about the title, whoever he plays
     * for. It used to split on whether the club was a contender and say "a
     * better chance of silverware" for those — which reads as nonsense over a
     * mid-table or relegation-threatened side, and even over a promotion-chasing
     * one, since they are not fighting for a trophy. "A better season" is true
     * of every club in every division, hence the ruling: the general
     * wording, not the title wording, everywhere.
     */
    out.push({ key: allUp ? 'effects.form_up' : 'effects.form_down' });
  } else {
    /*
     * Different directions is the one case where the competitions have to be
     * named: the option is trading one for another, and that trade is the
     * whole decision. Collapsing it printed only the first, so a card offering
     * the league in exchange for Europe read as a straight gain.
     */
    for (const [multiplier, competition] of moved) {
      out.push({
        key: multiplier! > 1 ? 'effects.odds_up_named' : 'effects.odds_down_named',
        params: { competition },
      });
    }
  }

  if (effect.forcePendingTrophy) out.push({ key: 'effects.trophy_won' });
  if (effect.skipPendingTrophy) out.push({ key: 'effects.trophy_lost' });
  if (effect.forceCallUp) out.push({ key: 'effects.call_up' });
  if (effect.skipCallUp) out.push({ key: 'effects.no_call_up' });
  if (effect.forceTransfer) out.push({ key: 'effects.must_move' });
  /* The card's body names the country; the consequence line never said that
     choosing it is what ties him to it for good. */
  if (effect.switchNation) out.push({ key: 'effects.switch_nation' });

  /*
   * Money, development, fitness and the wage — the four things a card could
   * change without ever saying so.
   *
   * `Effect` opens with "everything here is something the player can *see*
   * happen … there is deliberately no invisible meter", and four of its fields
   * were breaking that promise. Playing the game found them: the charity match
   * read as "risk an injury" against "do nothing", because the €150K the
   * second option costs was nowhere on the card; the sports-science programme
   * read as a free +2, because its €300K and its lower injury risk were both
   * silent; the boot deal's whole point — the money — never appeared. Ten
   * cards moved cash invisibly, four changed how fast the player developed,
   * two changed his wage.
   *
   * `{cash}` is a number in euros and stays one: the engine has no currency,
   * and the screen formats it in whatever the player has chosen.
   */
  if (effect.cash) {
    out.push({
      key: effect.cash > 0 ? 'effects.cash_up' : 'effects.cash_down',
      params: { cash: Math.abs(effect.cash) },
    });
  }
  if (effect.wageMultiplier && effect.wageMultiplier !== 1) {
    out.push({
      key: effect.wageMultiplier > 1 ? 'effects.wage_up' : 'effects.wage_down',
      params: { value: Math.round(Math.abs(effect.wageMultiplier - 1) * 100) },
    });
  }
  if (effect.growthMultiplier && effect.growthMultiplier !== 1) {
    const better = effect.growthMultiplier > 1;
    // Past the peak a multiplier above one softens the decline, and one below it
    // does nothing: `developPlayer` lets nothing but the curve make a player
    // worse. So there is no fourth line, and a card that wants to cost an older
    // player something has to charge him in ability.
    if (context.improving) out.push({ key: better ? 'effects.growth_up' : 'effects.growth_down' });
    else if (better) out.push({ key: 'effects.decline_slower' });
  }
  if (effect.injuryRiskMultiplier && effect.injuryRiskMultiplier !== 1) {
    out.push({
      key: effect.injuryRiskMultiplier > 1 ? 'effects.injury_risk_up' : 'effects.injury_risk_down',
      params: { value: Math.round(Math.abs(effect.injuryRiskMultiplier - 1) * 100) },
    });
  }
  if (effect.dopingBan) out.push({ key: 'effects.doping_ban' });

  // Nothing mechanical to report: the caller falls back to the written line,
  // which says more than "nothing changes" ever could.
  return out;
}
