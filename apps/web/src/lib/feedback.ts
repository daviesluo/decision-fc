/**
 * A message from the player, sent because he pressed Send and for no other
 * reason.
 *
 * It goes through one database function that takes three strings and answers
 * with one word (`packages/backend/sql/005-feedback-from-settings.sql`), and
 * nothing goes with it: no name, no career, no device. The form says so on the
 * screen, so anything added here has to be added there and in the privacy
 * policy in the same change.
 */
import type { Locale } from '@bg/content';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from './supabase';

/** The kinds the table accepts. `schema.test.ts` holds the two lists together. */
export const FEEDBACK_KINDS = ['bug', 'idea', 'question'] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

/** Both ends of what the table accepts, in characters. */
export const FEEDBACK_MIN = 3;
export const FEEDBACK_MAX = 1000;

const ENDPOINT = `${SUPABASE_URL}/rest/v1/rpc/bg_feedback_send`;

/** Long enough for a slow phone, short enough that nobody wonders. */
const PATIENCE_MS = 12_000;

/**
 * `busy` is the rate limit, and the player can do something about it by
 * waiting. Everything else that is not `sent` is `failed`, and the words he
 * wrote stay in the box either way.
 */
export type FeedbackAnswer = 'sent' | 'busy' | 'failed';

export async function sendFeedback(kind: FeedbackKind, locale: Locale, body: string): Promise<FeedbackAnswer> {
  try {
    const response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      },
      body: JSON.stringify({ p_kind: kind, p_locale: locale, p_body: body.trim() }),
      signal: AbortSignal.timeout(PATIENCE_MS),
    });
    if (!response.ok) return 'failed';
    const answer: unknown = await response.json();
    return answer === 'ok' ? 'sent' : answer === 'busy' ? 'busy' : 'failed';
  } catch {
    return 'failed';
  }
}
