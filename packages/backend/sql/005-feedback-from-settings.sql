-- Decision FC — somewhere for a player to write back.
--
-- Idempotent, as in 001–004. **Run it before the client that calls it goes
-- live**: until the function exists the form says it could not send and gives
-- the email address instead.
--
-- ## What it keeps
--
-- What the player wrote, which of the three kinds it is (a bug, an idea, a
-- question), the language he plays in, and when. No name, no address, no career
-- and no contact field: a player who wants an answer can put an address in the
-- message, and the form says so. Nothing links a message to a tally or to a
-- leaderboard row.
--
-- ## How it stays small
--
-- Anybody can call it, so everything about it is bounded: a thousand characters
-- a message, three messages in five minutes from one caller, thirty from
-- everybody together, five thousand rows in the table, and a year before a
-- message is deleted. A flood can waste an afternoon of reading and nothing
-- else. The five-minute window is the longest one that works here, because
-- `bg_rate_take` sweeps every window older than that.
--
-- ## Grants
--
-- New tables in this project no longer come with any (Supabase stopped granting
-- them by default), so what may touch this one is spelled out: nobody through
-- the API, except the service role. The browser reaches it through one definer
-- function that takes three strings and answers with one word.
--
-- To read it, newest first:
--
--   select created_at, kind, locale, body from public.bg_feedback order by id desc;

create table if not exists public.bg_feedback (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  kind       text        not null,
  locale     text        not null,
  body       text        not null,
  constraint bg_feedback_kind_check   check (kind in ('bug', 'idea', 'question')),
  constraint bg_feedback_locale_check check (locale in ('en', 'zh')),
  constraint bg_feedback_body_check   check (char_length(body) between 3 and 1000)
);
alter table public.bg_feedback enable row level security;
revoke all on table public.bg_feedback from public, anon, authenticated;
grant select, delete on table public.bg_feedback to service_role;

create or replace function public.bg_feedback_send(p_kind text, p_locale text, p_body text) returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  hdrs json;
  hops text[];
  ip   text;
  salt text;
  note text := btrim(coalesce(p_body, ''), E' \t\r\n');
begin
  if p_kind is null or p_kind not in ('bug', 'idea', 'question')
     or p_locale is null or p_locale not in ('en', 'zh')
     or char_length(note) not between 3 and 1000 then
    return 'invalid';
  end if;

  -- The caller, hashed with the secret salt and kept for five minutes. The same
  -- rule as `bg_event`, and the reasons for each step are in 002.
  hdrs := coalesce(nullif(current_setting('request.headers', true), '')::json, '{}'::json);
  ip := nullif(btrim(coalesce(hdrs ->> 'cf-connecting-ip', '')), '');
  if ip is null then
    hops := string_to_array(coalesce(hdrs ->> 'x-forwarded-for', ''), ',');
    if array_length(hops, 1) > 0 then
      ip := nullif(btrim(hops[array_length(hops, 1)]), '');
    end if;
  end if;
  select value into salt from public.bg_secret where id = 'rate_salt';

  if not public.bg_rate_take(
       'fb:' || encode(sha256(convert_to(coalesce(ip, 'unknown') || '|' || coalesce(salt, 'decision-fc-feedback'), 'utf8')), 'hex'),
       3, 300)
     or not public.bg_rate_take('fb:everybody', 30, 300) then
    return 'busy';
  end if;

  delete from public.bg_feedback where created_at < now() - interval '1 year';
  if (select count(*) from public.bg_feedback) >= 5000 then
    return 'busy';
  end if;

  insert into public.bg_feedback (kind, locale, body) values (p_kind, p_locale, note);
  return 'ok';
end;
$$;

-- By name, not only from PUBLIC: see the lesson in 001.
revoke all on function public.bg_feedback_send(text, text, text) from public, anon, authenticated;
grant execute on function public.bg_feedback_send(text, text, text) to anon, authenticated, service_role;

-- So that the API knows the new function at once.
notify pgrst, 'reload schema';
