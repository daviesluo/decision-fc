import { currentRole, type CareerState, type Club } from '@bg/engine';
import { WORLD } from '@bg/content';
import { useState } from 'react';
import { useI18n } from '../lib/i18n';
import { isDailyRun } from '../lib/daily';
import { indexFor, nameOf } from '../lib/game';
import { Crest } from './Crest';
import { DailyIcon, SettingsIcon } from './IntroIcons';
import { SettingsSheet } from './SettingsSheet';
import { Pill } from './ui';

/**
 * The status band. Everything the player needs to know about himself lives
 * here, labelled and always visible: age, rating, wage, net worth, the six
 * attributes and the contract. There is no detail page behind it — a stat
 * you have to tap through to reach is a stat that stops mattering.
 */
export function PlayerHeader({
  state,
  club: contracted,
  onQuit,
}: {
  state: CareerState;
  /** The club his contract is with. */
  club: Club | null;
  onQuit?: () => void;
}) {
  const { t, money, locale } = useI18n();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const player = state.player;
  if (!player) return null;

  const role = currentRole(state, WORLD);
  // On loan the badge and the football are the club he is playing for. The
  // header went on showing the club that had sent him away, so the season's
  // role stood beside the wrong manager's tactics.
  const club = state.loan ? indexFor(state).club(state.loan.clubId) : contracted;
  const name = nameOf(player, t);

  return (
    <div className="card px-3 py-2">
      {/* Row 1 — who he is: name, number, position and player type, with the
          rating badge. The club is the crest beside it, not a name — a badge a
          player already recognises does not need spelling out. */}
      <div className="flex items-center gap-2.5">
        {club ? <Crest club={club} size={30} /> : null}
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-baseline gap-1.5">
            {/* The name yields size, never letters: a long surname used to
                truncate against the phrase beside it. It is also the heading of
                this screen, which had none. */}
            <h1
              className={`display truncate font-bold uppercase leading-none ${
                // Measured with a crest on the bar and "Technical CDM", the
                // longest phrase, beside it: the condensed face prints eleven
                // letters at 15px, and fourteen, the most the field takes, at 13.
                name.length >= 11 ? 'text-body' : 'text-lead'
              }`}
            >
              {name}
            </h1>
            <span className="num shrink-0 text-note text-white/55">#{player.shirtNumber}</span>
            {/* Player type and position, said as one thing the way a fan would
                — "技术型中锋", "Pace Winger". The archetype (which decides how
                his attributes grow and which systems suit him) leads; Chinese
                runs the two together, English keeps the space. */}
            {/* 10px, measured, not taste: with a crest on the row this phrase
                at 11.5px left a nine-letter surname 64px of space against the
                92px it needs. The name is the headline; the phrase is a tag. */}
            <span className="shrink-0 text-micro font-semibold leading-none text-lime-400">
              {t(`archetypes.${player.archetype}.name`)}
              {locale === 'zh' ? '' : ' '}
              {t(`positions.${player.position}`)}
            </span>
          </div>
          {/* Row 2 — how the manager plays, then his standing in that dressing
              room. The tactics decide whether he starts; the squad role is where
              that has left him. The club's name is the crest above; the club's
              league position is not shown here. A free agent has neither. */}
          {club ? (
            <div
              className={`display mt-1 flex min-w-0 items-center leading-none text-white/55 ${
                // A loan adds a word to the row, so the row takes the smaller size:
                // "Counter-attack · Important Player" and the pill fit from 360 up.
                state.loan ? 'gap-1 text-note' : 'gap-1.5 text-body max-[359px]:gap-1 max-[359px]:text-note'
              }`}
            >
              {/* The one thing on this row allowed to lose characters. Everything
                  beside it is a fact you cannot half-say: a role, or whether he
                  is on loan. The row used to truncate as a whole, which sliced
                  the loan pill down the middle and printed "On l" against the
                  OVR badge — visible in the first batch of store screenshots. */}
              <span className="min-w-0 truncate font-semibold text-white/60">{t(`managerStyles.${club.managerStyle}`)}</span>
              {role ? (
                <>
                  <span className="shrink-0 text-white/55">·</span>
                  <span className="shrink-0 font-semibold text-white/75">{t(`roles.${role}`)}</span>
                </>
              ) : null}
              {/* On the situation line, not the name line: the pill was what
                  pushed an 11-character surname into "LEWAND…" every loan
                  season. Tactics · role · loan status are one kind of fact —
                  where he stands this season — and they share a line. */}
              {state.loan ? (
                <span className="shrink-0">
                  <Pill tone="gold">{t('career.onLoan')}</Pill>
                </span>
              ) : null}
            </div>
          ) : (
            <div className="display mt-1 truncate text-body leading-none text-white/55">{t('career.freeAgent')}</div>
          )}
        </div>
        <OvrBadge value={player.overall} label={t('career.overall')} />
        <div className="flex shrink-0 flex-col items-center justify-between self-stretch">
          <button
            onClick={() => setSettingsOpen(true)}
            aria-label={t('settings.open')}
            className="hit rounded-md p-0.5 leading-none text-white/55"
          >
            <SettingsIcon size={14} />
          </button>
          {/* The daily challenge looked like any other career from here on. */}
          {isDailyRun(state.seed, state.pace) ? (
            <span role="img" aria-label={t('intro.daily')} title={t('intro.daily')} className="p-0.5 leading-none text-gold">
              <DailyIcon size={14} />
            </span>
          ) : null}
        </div>
      </div>

      {/* Row 2 — the labelled numbers that drive every decision.

          Market value earns its place here because it is one of the three
          boards a career is scored on, and it was the only one the player could
          not see while playing. That is different from showing a running
          leaderboard *rank*, which is deliberately kept off-screen: this is a
          stat about the player, the same kind of thing as his rating. */}
      {/* Columns as wide as what is in them. Five equal fifths cut "£1.02万/周"
          to "£1.02…" on a 320px screen, and a wage without its unit is a
          different wage, while the age beside it used a third of its fifth. */}
      <div className="mt-2 grid grid-cols-[repeat(5,auto)] justify-between gap-1 border-t border-white/8 pt-2">
        {/* Age and value get the colour. Age is the clock the whole career is
            run against, and value is one of the three things it is scored on
            at the end — the two numbers on this row a player should feel. */}
        <Fact label={t('career.age')} value={String(player.age)} tone="lime" />
        <Fact label={t('career.marketValue')} value={money(player.marketValue)} tone="gold" />
        {/* A wage with no period on it is a number nobody can size up. */}
        <Fact
          label={t('career.wage')}
          value={state.contract ? money(state.contract.wage) : '—'}
          suffix={state.contract ? t('career.perWeek') : undefined}
        />
        <Fact label={t('career.cash')} value={money(state.cash)} />
        <Fact
          label={t('career.contract')}
          value={
            // "Free agent" overflows a fifth-of-the-bar cell, and the row
            // under the name already says it in full when he has no club.
            !state.contract
              ? '—'
              : state.contract.yearsRemaining <= 0
                ? t('career.contractEnded')
                : state.contract.yearsRemaining === 1
                  ? t('career.contractFinal')
                  : t('career.contractYears', { years: state.contract.yearsRemaining })
          }
        />
      </div>

      {/* The six per-attribute values used to sit here as a third row. They
          were the densest thing on the bar and the least often needed mid-
          decision — the overall rating already says where he can play — so the
          bar drops them to breathe. They still drive everything under the hood. */}

      <SettingsSheet open={settingsOpen} onClose={() => setSettingsOpen(false)} onQuit={onQuit} />
    </div>
  );
}

function Fact({
  label,
  value,
  tone,
  suffix,
}: {
  label: string;
  value: string;
  tone?: 'gold' | 'lime';
  suffix?: string;
}) {
  return (
    // The name first and the number second, the order it is read aloud in. The
    // eye gets them the other way up.
    <div className="flex min-w-0 flex-col-reverse text-center">
      <div className="mt-0.5 truncate text-micro font-semibold uppercase tracking-wide text-white/55">{label}</div>
      <div
        className={`num truncate text-body font-bold leading-none ${
          tone === 'gold' ? 'text-gold' : tone === 'lime' ? 'text-lime-400' : ''
        }`}
      >
        {value}
        {suffix ? <span className="text-micro font-semibold text-white/55">{suffix}</span> : null}
      </div>
    </div>
  );
}

/**
 * The rating badge, tiered like a collectible card: bronze, silver, gold,
 * ice, purple — the ladder itself is something to climb.
 */
export function OvrBadge({ value, label, size = 'md' }: { value: number; label: string; size?: 'md' | 'sm' }) {
  const tier =
    value >= 95
      ? 'bg-gradient-to-b from-fuchsia-500/40 to-purple-700/40 text-fuchsia-200 ring-fuchsia-400/50'
      : value >= 90
        ? 'bg-gradient-to-b from-sky-300/30 to-sky-600/30 text-sky-100 ring-sky-300/50'
        : value >= 80
          ? 'bg-gradient-to-b from-yellow-300/25 to-amber-600/25 text-yellow-200 ring-yellow-400/40'
          : value >= 70
            ? 'bg-gradient-to-b from-slate-200/20 to-slate-500/20 text-slate-100 ring-slate-300/30'
            : 'bg-gradient-to-b from-orange-800/30 to-amber-950/40 text-orange-200 ring-orange-700/40';

  return (
    <div
      className={`flex shrink-0 flex-col items-center justify-center rounded-lg ring-1 ${tier} ${
        size === 'md' ? 'h-[40px] w-[40px]' : 'h-[34px] w-[34px]'
      }`}
    >
      <span className={`num font-bold leading-none ${size === 'md' ? 'text-title' : 'text-lead'}`}>{value}</span>
      <span className="mt-0.5 text-micro font-bold uppercase tracking-wider opacity-70">{label}</span>
    </div>
  );
}
