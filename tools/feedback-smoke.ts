/**
 * Is the function behind the feedback form there, and may a player call it?
 *
 *   npx tsx tools/feedback-smoke.ts
 *
 * It sends a kind the form does not have. The function reads that, answers
 * `invalid` and stores nothing, so the inbox stays a list of things players
 * wrote. Any other answer means that `packages/backend/sql/005` has not been
 * run, that its grant has gone or that the key the site carries is dead, and in
 * all three the form is telling players their message could not be sent.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Read out of the site's own source, so this asks with the key players use.
const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../apps/web/src/lib/supabase.ts'), 'utf8');
const url = /'(https:\/\/[a-z0-9]+\.supabase\.co)'/.exec(source)?.[1];
const key = /VITE_SUPABASE_ANON_KEY[^']*'([^']+)'/.exec(source)?.[1];

async function main() {
  if (!url || !key) throw new Error('apps/web/src/lib/supabase.ts no longer states the address and the key this way');
  const response = await fetch(`${url}/rest/v1/rpc/bg_feedback_send`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: key,
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({ p_kind: 'smoke', p_locale: 'en', p_body: 'Is anybody there?' }),
  });
  const answer = await response.text();
  const ok = response.status === 200 && answer === '"invalid"';
  console.log(`  ${ok ? '✓' : '✗'} the feedback function answers: HTTP ${response.status} ${answer.slice(0, 200)}`);
  process.exitCode = ok ? 0 : 1;
}

void main();
