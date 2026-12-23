import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CARD_SLOTS,
  decide as engineDecide,
  type AwardId,
  type CareerState,
  type Club,
  type TrophyId,
} from '@bg/engine';
import { WORLD } from '@bg/content';
import { useI18n } from '../lib/i18n';
import { useSettings } from '../lib/settings';
import { canSave, localizeParams, seasonNote } from '../lib/game';
import { DecisionPanel, type RevealState } from '../components/DecisionPanel';
import { PlayerHeader } from '../components/PlayerHeader';
import { CareerList } from '../components/CareerList';
import { HonoursShelf } from '../components/HonoursShelf';
import { CelebrationOverlay, RelegationOverlay } from '../components/CelebrationOverlay';
import { Button, Screen } from '../components/ui';

/**
 * The main loop, laid out as three fixed bands that always fit one screen:
 *
 *   top     who you are right now
 *   middle  what happened + the whole career so far, by age
 *   bottom  the decision, under the thumb
 *
 * No choice resolves instantly on screen. A gamble runs a short roulette
 * across its two outcomes and locks the real one in; everything else simply
 * lights the chosen row for a beat. Either way the engine already knows the
 * answer — the UI is the one holding its breath.
 */
/** How long the screen sits on a choice before the result lands, in ms. */
const SETTLE_MS = 800;
/**
 * The beat a decision gets when a whole season is played behind it.
 *
 * Answering a card and having a season's appearances, goals, trophies and
 * injuries appear in the same instant reads as a spreadsheet updating, not as
 * a year of football happening. The engine has the answer immediately — the
 * wait is for the player, and it is the only thing that makes the numbers feel
 * earned rather than fetched.
 *
 * Only for the decisions that actually advance a season. A card that is just a
 * card keeps the short beat: nothing was simulated, so pausing would be
 * pretending.
 */
const SEASON_MS = 1400;
const ROULETTE_MS = 1000;
const LOCK_MS = 2300;
/**
 * How long a new card takes no answer, in ms.
 *
 * Its options arrive under the finger that has just answered the last one, and
 * they used to be live from the first frame, still invisible: a second tap sold
 * a player to a club he had never been shown. The last of them is fully drawn
 * at 460. A celebration closing over the card starts the same wait again, since
 * the tap that closes it lands on whatever is underneath.
 */
const READY_MS = 480;
/** The one answer that ends the career, so it is the one asked twice. */
const ENDS_IT = 'retire:now';
export function CareerScreen({
  state,
  club,
  onDecide,
  onSettled,
  onFinished,
  onQuit,
}: {
  state: CareerState;
  club: Club | null;
  onDecide: (optionId: string) => void;
  /** The career as it will stand once the reveal is over, to be saved now. */
  onSettled: (next: CareerState) => void;
  /** On to the summary, from the last card's result. */
  onFinished: () => void;
  onQuit: () => void;
}) {
  const { t, clubName, countryInline } = useI18n();
  const { reducedMotion } = useSettings();
  const [reveal, setReveal] = useState<RevealState | null>(null);
  const timers = useRef<number[]>([]);
  const [saving] = useState(canSave);
  const result = state.lastResult;
  const note = seasonNote(state);

  useEffect(
    () => () => {
      for (const id of timers.current) window.clearTimeout(id);
    },
    [],
  );

  /** The decision whose options may be answered, by its number in the career. */
  const [ready, setReady] = useState<number | null>(null);
  const [armedAt, setArmedAt] = useState<number | null>(null);
  const turn = state.history.length;
  const answerable = ready === turn;
  const armed = armedAt === turn;

  const handleChoose = useCallback(
    (optionId: string) => {
      if (reveal || !answerable) return;
      const pending = state.pending;
      const option = pending?.options.find((o) => o.id === optionId);
      if (!pending || !option) return;
      if (optionId === ENDS_IT && !armed) {
        setArmedAt(turn);
        return;
      }

      if (reducedMotion) {
        onDecide(optionId);
        return;
      }

      const commit = () => {
        setReveal(null);
        onDecide(optionId);
      };

      // The engine is pure: previewing the outcome now and committing the same
      // decision later produces the identical state. Done for every decision
      // rather than only for gambles, because the length of the beat depends on
      // whether a season was played, and only the next state knows that.
      const next = engineDecide(state, optionId, WORLD);
      onSettled(next);
      const playedASeason = next.seasons.length > state.seasons.length;

      // Only a genuine gamble — two visible probabilities — earns the roulette.
      const isGamble = option.outcomes.filter((o) => o.probability !== undefined).length >= 2;
      if (!isGamble) {
        setReveal({ optionId, tone: 'neutral', phase: 'settle' });
        timers.current.push(window.setTimeout(commit, playedASeason ? SEASON_MS : SETTLE_MS));
        return;
      }

      const tone = next.lastResult?.tone ?? 'neutral';
      setReveal({ optionId, tone, phase: 'roulette' });
      timers.current.push(window.setTimeout(() => setReveal((r) => (r ? { ...r, phase: 'lock' } : r)), ROULETTE_MS));
      timers.current.push(window.setTimeout(commit, LOCK_MS));
    },
    [reveal, answerable, armed, turn, state, reducedMotion, onDecide, onSettled],
  );

  // Celebrate silverware the moment its season lands. The club it was won at
  // travels with it, because that is what gives the cup its real name.
  const [celebrate, setCelebrate] = useState<{
    trophies: TrophyId[];
    awards: AwardId[];
    clubId: string | null;
    leagueId: string | null;
  } | null>(null);
  /**
   * Going down gets its own moment, and it queues *behind* any silverware from
   * the same batch — a season that won a cup and was relegated (rare, but Wigan
   * did it) should show both, in that order, rather than one silently winning.
   */
  const [relegation, setRelegation] = useState<{ clubId: string | null } | null>(null);
  const covered = celebrate !== null || relegation !== null;
  useEffect(() => {
    if (covered) return;
    const id = window.setTimeout(() => setReady(turn), READY_MS);
    return () => window.clearTimeout(id);
  }, [turn, covered]);

  const seasonCount = state.seasons.length;
  const prevCount = useRef(seasonCount);
  useEffect(() => {
    if (seasonCount > prevCount.current) {
      const fresh = state.seasons.slice(prevCount.current);
      const won = fresh.flatMap((s) => s.trophies);
      // An individual award is as big a night as a trophy — the Ballon d'Or
      // used to land as a small star in a table row and nothing else.
      const awards = fresh.flatMap((s) => s.awards);
      // Shown whatever the motion setting says. Reduced motion changes how the
      // overlay behaves — no particles, no timer, tap to dismiss — inside the
      // component; it is not a reason to delete the moment a career turned on.
      if (won.length > 0 || awards.length > 0) {
        const where = fresh.find((s) => s.trophies.length > 0 || s.awards.length > 0);
        setCelebrate({ trophies: won, awards, clubId: where?.clubId ?? null, leagueId: where?.leagueId ?? null });
      }
      const dropped = fresh.find((s) => s.relegated);
      if (dropped) setRelegation({ clubId: dropped.clubId });
    }
    prevCount.current = seasonCount;
  }, [seasonCount, state.seasons]);

  /**
   * Play the career from the number keys.
   *
   * The one interaction a desktop player expects that a phone player has no use
   * for, and the difference between clicking through twenty-five cards and
   * playing a career. The badge on each row (`DecisionPanel`) is what advertises
   * it, and it counts the same slots in the same order — the two have to be read
   * together.
   *
   * Deliberately narrow about when it listens. A key must not resolve a decision
   * that is already resolving, must not fire behind a celebration or a sheet
   * covering the options, and must not steal a digit from somebody typing a
   * surname on the identity screen — hence the input check, even though that
   * screen is not this one.
   */
  useEffect(() => {
    const pending = state.pending;
    if (reveal) return;
    const options = pending?.options.slice(0, CARD_SLOTS) ?? [];
    const overlay = celebrate !== null || relegation !== null;

    const onKey = (event: KeyboardEvent) => {
      // A key held down repeats thirty times a second. With reduced motion on
      // there is no reveal to stop it, and one long press played a career.
      if (event.repeat) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable) return;
      // A sheet renders over the decision, so its options are not on screen to
      // be chosen. Read from the DOM rather than threading state through three
      // components: any sheet, opened from anywhere, closes the keyboard.
      if (document.querySelector('[data-sheet]')) return;

      /**
       * A celebration is a tap-to-dismiss card sitting over the decision, so
       * from the keyboard any key dismisses it and the *next* key chooses —
       * which is what pressing a key at a screen that is waiting for you means.
       *
       * Not merely for symmetry with the tap. With reduced motion the overlay
       * carries no timer on purpose (a still card that vanishes on its own is
       * easy to miss), so before this there was no way at all to get past a
       * trophy from the keyboard. Relegation is dismissed first because it
       * queues behind silverware and is therefore the one on top.
       */
      if (overlay) {
        event.preventDefault();
        if (celebrate) setCelebrate(null);
        else setRelegation(null);
        return;
      }

      const slot = Number(event.key);
      if (!Number.isInteger(slot) || slot < 1 || slot > options.length) return;
      event.preventDefault();
      handleChoose(options[slot - 1]!.id);
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [state.pending, reveal, celebrate, relegation, handleChoose]);

  return (
    <>
      <Screen
        whole
        top={<PlayerHeader state={state} club={club} onQuit={onQuit} />}
        middle={
          /* Pinned to the top of the middle: the result line and the season
             detail hold a fixed place at the top rather than floating up and
             down as the decision and the table below them change height, which
             is what a player asked for. The career table takes the space that
             is left and scrolls inside itself, so nothing is clipped. */
          <div className="flex h-full flex-col justify-start gap-1.5 overflow-hidden short:h-auto">
            {saving ? null : (
              <p className="shrink-0 rounded-lg border-l-2 border-l-gold bg-gold/[0.07] py-1 pl-2.5 text-note leading-snug text-gold">
                {t('career.notSaved')}
              </p>
            )}
            <div role="status" className="shrink-0 space-y-1">
              {result ? (
                <div
                  /* Named so a playtest can read what the game just said. The
                     result line is the game's prose, and prose is the one thing
                     a property check cannot judge — it has to be captured and
                     read. See `tools/playtest.mjs`. */
                  data-result
                  className={`animate-rise shrink-0 rounded-lg border-l-2 px-2.5 py-1 text-note leading-snug ${
                    result.tone === 'positive'
                      ? 'border-l-gain bg-gain/[0.07] text-gain'
                      : result.tone === 'negative'
                        ? 'border-l-loss bg-loss/[0.07] text-loss'
                        : 'border-l-white/25 bg-white/[0.04] text-white/70'
                  }`}
                >
                  {t(result.key, {
                    ...(club ? { club: clubName(club) } : {}),
                    ...localizeParams(result.params, clubName, t, {
                      clubId: club?.id ?? null,
                      countryId: state.player?.countryId ?? null,
                    }),
                  })}
                </div>
              ) : null}
              {/* What the season did, when it did something. The line above is
                  written before a ball is kicked, so a card could say he was
                  the fittest man at the club over a year lost to a broken leg,
                  and the leg was a red cross in the table. */}
              {note ? (
                <div
                  data-season-note
                  className={`animate-rise rounded-lg px-2.5 text-note leading-snug ${
                    note.tone === 'negative' ? 'text-loss' : 'text-gain'
                  }`}
                >
                  {t(`career.note.${note.key}`, {
                    age: note.age,
                    club: clubName(note.club),
                    country: state.player ? countryInline(state.player.countryId) : '',
                    injury: note.injuryId ? t(`injuries.${note.injuryId}`) : '',
                    weeks: note.weeks,
                    from: note.from,
                    to: note.to,
                    games: note.games,
                  })}
                </div>
              ) : null}
            </div>

            {/* The per-season detail block used to sit here, above the table.
                It repeated what the table's newest row already says, and a
                player asked for the screen to carry less — so it is gone, and
                the career table has the middle to itself. */}

            {/* On a wide window this same table stands in the right-hand
                column instead — see the `side` slot below. One instance, moved
                by CSS, so the two can never disagree. */}
            <div className="career-slot min-h-0 flex-1 overflow-hidden wide:hidden short:h-[104px] short:flex-none">
              <CareerList state={state} />
            </div>
          </div>
        }
        side={
          <>
            <div className="mb-2 shrink-0 text-note tracking-[0.14em] text-white/55 uppercase">
              {t('career.record')}
            </div>
            <div className="min-h-0 flex-1 overflow-hidden">
              <CareerList state={state} />
            </div>
            {/* The shelf only exists where there is room for it, under the
                seasons that filled it. */}
            <div className="shrink-0 pt-3 short:hidden">
              <HonoursShelf state={state} />
            </div>
          </>
        }
        bottom={
          state.pending ? (
            <DecisionPanel
              state={state}
              decision={state.pending}
              currentClub={club}
              countryId={state.player?.countryId ?? null}
              onChoose={handleChoose}
              reveal={reveal}
              ready={answerable}
              armedId={armed ? ENDS_IT : null}
            />
          ) : (
            <div className="space-y-2.5">
              {/* Why it is over. Most careers end without the player asking for
                  it, and the next thing on screen was a button. */}
              {state.retirement ? (
                <p data-retired className="text-center text-body leading-snug text-white/80">
                  {t(state.retirement.reasonKey)}
                </p>
              ) : null}
              {/* Under the same finger as the last answer, so it waits too. */}
              <Button onClick={onFinished} disabled={!answerable} className="disabled:!opacity-100">
                <span data-finish>{t('career.finish')}</span>
              </Button>
            </div>
          )
        }
      />

      {!celebrate && relegation ? (
        <RelegationOverlay clubId={relegation.clubId} onDone={() => setRelegation(null)} />
      ) : null}

      {celebrate ? (
        <CelebrationOverlay
          trophies={celebrate.trophies}
          awards={celebrate.awards}
          clubId={celebrate.clubId}
          leagueId={celebrate.leagueId}
          countryId={state.player?.countryId ?? null}
          onDone={() => setCelebrate(null)}
        />
      ) : null}
    </>
  );
}
