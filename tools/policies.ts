/**
 * How a player can decide, written as code — shared by `pnpm skill`, which
 * measures how much deciding matters, and `pnpm seed:boards`, which fills the
 * leaderboards with careers that were played rather than coin-flipped.
 */
import { WORLD } from '../packages/content/src/index.js';
import { indexWorld, roleRank, type CareerState } from '../packages/engine/src/index.js';

export const indexFor = (state: CareerState) => indexWorld(WORLD, state.leagueMoves, state.managerChanges);

/**
 * How attractive an option looks, on the axes a player can actually read off
 * the card: the club's standing, the division, and the squad role promised.
 * Deliberately the same information the screen shows — a policy that read
 * hidden state would measure the engine's omniscience, not a player's skill.
 */
export function appeal(state: CareerState, optionIndex: number): number {
  const option = state.pending!.options[optionIndex]!;
  if (!option.clubId) return -Infinity;
  const index = indexFor(state);
  let club;
  try {
    club = index.club(option.clubId);
  } catch {
    return -Infinity;
  }
  const league = index.leagueOfClub(club.id);
  const role = option.offer ? roleRank(option.offer.promisedRole) : 0;
  return club.reputation + league.strength * 25 + role * 4;
}

/**
 * What a card says an option is worth, read off the lines printed on it.
 *
 * The weights are the measured ones in `tools/deck.ts`, rounded to what a player
 * would carry in his head: ability is what matters, a rung is small, training
 * hard matters while he is young and hardly at all once he has peaked. The rest
 * is noise beside those, and money is another board.
 */
export function printedWorth(state: CareerState, optionIndex: number): number {
  const young = state.player!.age <= 27;
  let total = 0;
  for (const outcome of state.pending!.options[optionIndex]!.outcomes) {
    let points = 0;
    let rest = 0;
    for (const { key, params } of outcome.effects ?? []) {
      const value = Number(params?.value ?? 0);
      if (key === 'effects.ovr_up' || key === 'effects.ovr_back') points += value;
      else if (key === 'effects.ovr_down') points -= value;
      else if (key === 'effects.growth_up') rest += young ? 40 : 5;
      else if (key === 'effects.growth_down') rest -= 40;
      else if (/^effects\.(role|minutes)_up/.test(key)) rest += 10;
      else if (/^effects\.(role|minutes)_down/.test(key)) rest -= 25;
      else if (key === 'effects.suspended') rest -= 800;
    }
    total += (outcome.odds ?? 1) * (rest + (points > 0 ? 190 * points - 40 : 120 * points));
  }
  return total;
}

export type Policy = (state: CareerState, rng: () => number) => string;

export const POLICIES: { name: string; play: Policy }[] = [
  {
    // Chase the level. Always the biggest club and the best role on offer.
    name: 'ambitious',
    play: (state) => {
      const options = state.pending!.options;
      let best = 0;
      for (let i = 1; i < options.length; i += 1) {
        if (appeal(state, i) > appeal(state, best)) best = i;
      }
      return options[best]!.id;
    },
  },
  {
    /**
     * The one that knows what the game is about: go as high as you can *and
     * still play*. Among options that promise a starting place it takes the
     * biggest club; only when none does will it take the best on offer.
     *
     * If this beats `ambitious`, then the skill in this game is not "click the
     * famous badge" — it is reading a squad role against your own ability,
     * which is the decision the whole squad ladder was built to pose.
     *
     * Between windows it reads the odds and the numbers on the card and takes
     * the option that pays more on average, gamble or not.
     */
    name: 'shrewd',
    play: (state) => {
      const options = state.pending!.options;
      if (options.every((option) => !option.clubId)) {
        let best = 0;
        for (let i = 1; i < options.length; i += 1) {
          if (printedWorth(state, i) > printedWorth(state, best)) best = i;
        }
        return options[best]!.id;
      }
      const starting = options
        .map((option, i) => ({ option, i }))
        .filter(({ option }) => option.offer && roleRank(option.offer.promisedRole) >= roleRank('regular'));
      const pool = starting.length > 0 ? starting.map((x) => x.i) : options.map((_, i) => i);
      let best = pool[0]!;
      for (const i of pool) if (appeal(state, i) > appeal(state, best)) best = i;
      return options[best]!.id;
    },
  },
  {
    // Stay put wherever staying is on the table; otherwise the smallest step.
    name: 'loyal',
    play: (state) => {
      const options = state.pending!.options;
      const stay = options.find((o) => o.id.startsWith('stay:'));
      if (stay) return stay.id;
      let worst = 0;
      for (let i = 1; i < options.length; i += 1) {
        if (appeal(state, i) < appeal(state, worst)) worst = i;
      }
      return options[worst]!.id;
    },
  },
  {
    // Never take a step up. The floor of what deliberate play can produce.
    name: 'unambitious',
    play: (state) => {
      const options = state.pending!.options;
      let worst = 0;
      for (let i = 1; i < options.length; i += 1) {
        if (appeal(state, i) < appeal(state, worst)) worst = i;
      }
      return options[worst]!.id;
    },
  },
  { name: 'random', play: (state, rng) => {
      const options = state.pending!.options;
      return options[Math.floor(rng() * options.length)]!.id;
    },
  },
];
