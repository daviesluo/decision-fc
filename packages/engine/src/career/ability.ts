/**
 * What a card does to a player's ability, in one place.
 *
 * Two callers need the same answer: the card, which prints the number before
 * the choice, and the resolver, which applies it afterwards. They used to
 * disagree in two ways. A new position re-rates the same six attributes, and
 * the card never mentioned it; and "+3" near the top of the scale gave less
 * than three, because an attribute at 99 swallowed its share. Both now come
 * from `applyAbility`, so the number on the card is the number that lands.
 */

import { ATTRIBUTE_KEYS, type Player, type Position } from '../types.js';
import { clamp } from '../rng.js';
import { computeOverall, overallAt } from '../model/attributes.js';
import type { Effect } from './effects.js';

/** The band `computeOverall` reports in. */
const LOWEST = 40;
const HIGHEST = 99;

/**
 * Move the rating by exactly `delta`, or as close as 40 and 99 allow.
 *
 * Every attribute shifts by the same amount, which keeps the player's profile.
 * An attribute that is already at its limit cannot take its share, so the rest
 * are topped up a point at a time until the rating arrives. One point on every
 * attribute moves the weighted sum by at most one, so the loop cannot overshoot.
 */
export function nudgeOverall(player: Player, delta: number): Player {
  if (delta === 0) return player;
  const target = clamp(player.overall + delta, LOWEST, HIGHEST);
  const attributes = { ...player.attributes };
  for (const key of ATTRIBUTE_KEYS) attributes[key] = clamp(attributes[key] + delta, 1, 99);

  const step = Math.sign(delta);
  let overall = computeOverall(attributes, player.position);
  for (let guard = 0; guard < 99 && (target - overall) * step > 0; guard += 1) {
    for (const key of ATTRIBUTE_KEYS) attributes[key] = clamp(attributes[key] + step, 1, 99);
    overall = computeOverall(attributes, player.position);
  }
  return { ...player, attributes, overall };
}

/**
 * The ability half of an effect: the straight nudge, any single attribute, and
 * a new position, in that order.
 */
export function applyAbility(player: Player, effect: Effect, newPosition: Position | null): Player {
  let next = effect.overall ? nudgeOverall(player, effect.overall) : player;
  if (effect.attributes) {
    const attributes = { ...next.attributes };
    for (const key of ATTRIBUTE_KEYS) {
      attributes[key] = clamp(attributes[key] + (effect.attributes[key] ?? 0), 1, 99);
    }
    next = { ...next, attributes, overall: computeOverall(attributes, next.position) };
  }
  if (effect.changePosition && newPosition) {
    next = { ...next, position: newPosition, overall: overallAt(next.attributes, newPosition) };
  }
  return next;
}
