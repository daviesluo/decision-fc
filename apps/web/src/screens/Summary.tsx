import { useCallback, useEffect, useMemo, useState } from 'react';
import { positionGroup, type CareerState } from '@bg/engine';
import { useI18n } from '../lib/i18n';
import { bestSeasonOf, hasName, INDEX, nameOf, percentileFor, trophyName, type BoardKey, turningPoints } from '../lib/game';
import { flagLabel } from '../lib/flags';
import { renderShareCard } from '../lib/shareCard';
import { useCountUp } from '../lib/countUp';
import { useSettings } from '../lib/settings';
import { useLeaderboard, type BoardStanding } from '../lib/leaderboard';
import { countsForRanking, isDailyRun } from '../lib/daily';
import { track } from '../lib/telemetry';
import { Crest } from '../components/Crest';
import { HomeIcon } from '../components/IntroIcons';
import { AWARD_ART, AwardMedal, trophyArt } from '../components/Trophy';
import { CareerList } from '../components/CareerList';
import { RatingChip } from '../components/rating';
import { Button, Meter, Screen, Sheet } from '../components/ui';
import { asset } from '../lib/assets';

/**
 * The retirement screen.
 *
 * Top: who you ended up being — peak rating, flag, number and position, the
 * last club, and how old you were. Middle: the whole career table, exactly as
 * it looked while you played it, then the closing panel with the four career
 * numbers, the silverware laid out, and the three global ranks. Bottom: two
 * buttons and nothing else — see the card, or go again.
 *
 * The score breakdown moved behind a tap on the legacy rank. It is for the
 * player who wants it, and this screen is for the screenshot.
 */
export function SummaryScreen({
  state,
  rankable,
  onReplay,
  onHome,
}: {
  state: CareerState;
  /** False when the game updated mid-career — see `SaveFile` in lib/game.ts. */
  rankable: boolean;
  onReplay: () => void;
  /** To the title screen, without starting anything. */
  onHome: () => void;
}) {
  const { t, money, clubShort, country: countryName, countryInline } = useI18n();
  const [shareOpen, setShareOpen] = useState(false);
  const [turning, setTurning] = useState(false);
  const [shelfOpen, setShelfOpen] = useState(false);
  const points = useMemo(() => turningPoints(state), [state]);
  /** Which board's explainer is open, if any. */
  const [explain, setExplain] = useState<BoardKey | null>(null);
  /** A second go at today's challenge is practice: it is not sent, and says so. */
  const practice = !countsForRanking(state);
  const live = useLeaderboard(rankable && !practice ? state : null);
  const report = state.retirement;
  const player = state.player;
  const countryId = player?.countryId ?? null;

  /** Every trophy and award won, most prestigious first, with its own art. */
  const honours = useMemo(() => {
    const rank: Record<string, number> = {
      world_cup: 0, continental_elite: 1, continental_nations: 2, league: 3,
      club_world_cup: 4, domestic_cup: 5, continental_secondary: 6,
    };
    const out = new Map<string, { art: string | null; label: string; count: number; sort: number }>();
    for (const season of state.seasons) {
      for (const trophy of season.trophies) {
        // The division as well as the club: a club that has gone up or down
        // wins the trophy of the league it was in that season.
        const context = { clubId: season.clubId, countryId, leagueId: season.leagueId };
        const label = trophyName(trophy, t, context);
        const existing = out.get(label);
        if (existing) existing.count += 1;
        else out.set(label, { art: trophyArt(trophy, context), label, count: 1, sort: rank[trophy] ?? 8 });
      }
      for (const award of season.awards) {
        const label = t(`awards.${award}`);
        const existing = out.get(label);
        if (existing) existing.count += 1;
        // Team of the Season is the one award with no image of its own; it
        // gets the drawn medal rather than a stand-in trophy shape.
        else out.set(label, { art: AWARD_ART[award] ?? null, label, count: 1, sort: award === 'ballon_dor' ? 9 : 10 });
      }
    }
    return [...out.values()].sort((a, b) => a.sort - b.sort);
  }, [state.seasons, countryId, t]);

  /**
   * The whole gallery stays on one row, so it tightens as the cabinet fills
   * rather than wrapping and pushing the rank cards off a one-screen page.
   */
  const honourSize =
    honours.length <= 6 ? 42 : honours.length <= 8 ? 34 : honours.length <= 10 ? 28 : honours.length <= 13 ? 22 : 18;

  /**
   * Career average match rating, weighted by appearances — the number a
   * playing career is actually judged on. A twelve-game 7.4 does not outweigh a
   * forty-game 6.8, and weighting is the only way to say that.
   */
  const careerRating = useMemo(() => {
    let apps = 0;
    let weighted = 0;
    for (const season of state.seasons) {
      apps += season.stats.appearances;
      weighted += season.stats.rating * season.stats.appearances;
    }
    return apps > 0 ? weighted / apps : 0;
  }, [state.seasons]);

  const totalTrophies = useMemo(
    () => state.seasons.reduce((sum, season) => sum + season.trophies.length, 0),
    [state.seasons],
  );
  // Goals conceded and tackles are headline numbers for a keeper and a defender
  // but are not carried on CareerTotals, so they are summed here rather than
  // added to the engine.
  const [conceded, tackles] = useMemo(
    () => [
      state.seasons.reduce((sum, season) => sum + season.stats.goalsConceded, 0),
      state.seasons.reduce((sum, season) => sum + season.stats.tackles, 0),
    ],
    [state.seasons],
  );

  const { capsTotal, nationalGoals, nationalAssists, nationalCleanSheets } = useMemo(() => {
    let caps = 0;
    let goals = 0;
    let assists = 0;
    let cleanSheets = 0;
    for (const season of state.seasons) {
      if (!season.nationalStats) continue;
      caps += season.nationalStats.appearances;
      goals += season.nationalStats.goals;
      assists += season.nationalStats.assists;
      cleanSheets += season.nationalStats.cleanSheets;
    }
    return { capsTotal: caps, nationalGoals: goals, nationalAssists: assists, nationalCleanSheets: cleanSheets };
  }, [state.seasons]);

  const boards = useMemo(() => {
    if (!report) return [];
    const rows: { key: BoardKey; label: string; raw: number; display: string; live: BoardStanding | null }[] = [
      { key: 'legacy', label: t('summary.boards.legacy'), raw: report.legacyScore, display: String(report.legacyScore), live: live?.legacy ?? null },
      { key: 'wealth', label: t('summary.boards.wealth'), raw: state.totals.grossEarnings, display: money(state.totals.grossEarnings), live: live?.wealth ?? null },
      { key: 'value', label: t('summary.boards.value'), raw: state.totals.peakMarketValue, display: money(state.totals.peakMarketValue), live: live?.value ?? null },
    ];
    return rows.map((row) => {
      const estimate = percentileFor(row.key, row.raw);
      const percent = row.live?.percent ?? estimate.percent;
      return {
        ...row,
        percent,
        // Neither is a number he watched while he played: the header shows cash
        // after tax and this summer's value, and these are every wage before it
        // and the best of any summer. Unlabelled, both looked like a mistake.
        tile:
          row.key === 'wealth'
            ? t('summary.tiles.wealth')
            : row.key === 'value' && state.totals.peakMarketAge !== undefined
              ? t('summary.tiles.value', { age: state.totals.peakMarketAge })
              : row.label,
        // Said to be an estimate until the server has answered. The two were
        // drawn the same, so a career nobody had ranked claimed a rank.
        standing:
          percent > 50
            ? t(row.live ? 'summary.percentileLow' : 'summary.percentileLowEstimate', {
                percent: Number((100 - percent).toFixed(1)),
              })
            : t(row.live ? 'summary.percentile' : 'summary.percentileEstimate', { percent }),
      };
    });
  }, [report, state.totals, live, t, money]);

  /**
   * The daily challenge's standing, when this career was one.
   *
   * The server returns a same-seed board for every run — it has no opinion
   * about which seed today's is — so the decision about whether the player
   * earned a *challenge* board is made here, where the seed's shape and the
   * pace are both known. On a one-off seed this is a field of one and stays
   * hidden; on the daily it is the only board in the game where nobody can
   * blame the draw.
   */
  const daily = isDailyRun(state.seed, state.pace);
  const dailyStanding = daily ? live?.sameWorld ?? null : null;

  if (!report || !player) return null;

  /**
   * The two numbers this career is summed up in, for the page and the picture.
   *
   * A back four spends a career on clean sheets and tackles and was then summed
   * up in goals and assists, neither of which its table had ever shown.
   */
  const role = positionGroup(player.position);
  const headline =
    role === 'GK'
      ? {
          keys: ['cleanSheets', 'goalsConceded'] as const,
          totals: [state.totals.cleanSheets, conceded] as const,
          national: nationalCleanSheets,
          nationalSecond: null,
          cols: [t('career.cols.cleanSheets'), t('summary.cols.conceded')] as const,
        }
      : role === 'DEF'
        ? {
            keys: ['cleanSheets', 'tackles'] as const,
            totals: [state.totals.cleanSheets, tackles] as const,
            national: nationalCleanSheets,
          nationalSecond: null,
            cols: [t('career.cols.cleanSheets'), t('career.cols.tackles')] as const,
          }
        : {
            keys: ['goals', 'assists'] as const,
            totals: [state.totals.goals, state.totals.assists] as const,
            national: nationalGoals,
            nationalSecond: nationalAssists,
            cols: [t('career.cols.goals'), t('career.cols.assists')] as const,
          };
  const finalSeason = state.seasons[state.seasons.length - 1] ?? null;
  const lastClubId = finalSeason?.clubId ?? null;
  const lastClub = lastClubId ? INDEX.club(lastClubId) : null;
  const nation = (() => {
    try {
      return countryId ? INDEX.country(countryId) : null;
    } catch {
      return null;
    }
  })();

  /**
   * The season the career is remembered for. The definition lives in
   * `bestSeasonOf` so this header and the Turning points sheet can never name
   * two different years again — which they did, on the same screen.
   */
  const bestSeason = bestSeasonOf(state);
  const bestClub = bestSeason ? INDEX.club(bestSeason.clubId) : null;

  return (
    <>
      <Screen
        top={
          <div className="animate-rise flex items-center gap-3">
            {/* The highest he ever reached, not the number he retired on —
                which is usually a decade lower. Both were labelled "OVR", so
                the summary appeared to disagree with the last row of its own
                career table. */}
            <RatingChip overall={state.totals.peakOverall} size="lg" label={t('career.peakOverall')} />
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="shrink-0 text-body leading-none">
                  {nation ? flagLabel(nation.iso, nation.id) : '—'}
                </span>
                <span className="num shrink-0 rounded-full bg-white/10 px-1.5 py-0.5 text-micro font-bold">
                  #{player.shirtNumber}
                </span>
                <span className="display shrink-0 rounded-full bg-lime-500/15 px-1.5 py-0.5 text-micro font-bold text-lime-400">
                  {t(`positions.${player.position}`)}
                </span>
                <span className="min-w-0 flex-1 truncate text-note text-white/55">{nameOf(player, t)}</span>
                {/* Out without playing again. The only way off this screen was a
                    replay, which counts towards the day's ads and is counted as
                    one in the numbers. */}
                <button
                  type="button"
                  data-home
                  onClick={onHome}
                  aria-label={t('summary.home')}
                  className="hit shrink-0 rounded-md p-0.5 text-white/55"
                >
                  <HomeIcon size={15} />
                </button>
              </div>
              <h1 className="display mt-0.5 truncate text-hero font-bold uppercase leading-none text-lime-400">
                {t(`endings.${report.endingId}.title`)}
              </h1>
              <div className="mt-1 flex items-center gap-1.5 text-note leading-none text-white/55">
                {lastClub ? <Crest club={lastClub} size={14} /> : null}
                <span className="truncate">{lastClub ? clubShort(lastClub) : '—'}</span>
                <span className="shrink-0 text-white/55">·</span>
                <span className="num shrink-0">
                  {/* The age of the final row of the career table, not the
                      retirement age one year past it — so the club, the age and
                      the value on this line are the same end-of-career point,
                      and match the last row the player just read. */}
                  {t('career.age')} {finalSeason?.age ?? player.age}
                </span>
                <span className="shrink-0 text-white/55">·</span>
                {/* His value at the end, beside his final club and age — not the
                    career-high, which is celebrated (and labelled) on the
                    "highest valuation" board below. A peak figure sitting
                    unlabelled next to current facts read as a live valuation
                    that disagreed with everything around it. */}
                <span className="num shrink-0">{money(player.marketValue)}</span>
              </div>
              {bestSeason ? (
                <div className="mt-1 flex items-center gap-1 truncate text-note leading-none text-white/55">
                  <span className="shrink-0 text-gold">★</span>
                  <span className="truncate">
                    {/* Age, never a year. A career is read in ages here and
                        in the record table, and a calendar year would be the
                        one place the game dated itself. */}
                    {t('summary.bestSeason', {
                      club: bestClub ? clubShort(bestClub) : '—',
                      age: bestSeason.age,
                    })}
                  </span>
                </div>
              ) : null}
            </div>
          </div>
        }
        middle={
          <div className="flex h-full min-h-0 flex-col gap-2">
            {/* The career table keeps its own scrollbar so the closing panel
                below it is always on screen — the whole point of this page is
                that it is one screenshot, not a scroll. */}
            <div className="min-h-[86px] flex-1 overflow-hidden">
              <CareerList state={state} />
            </div>

            <div className="shrink-0 rounded-2xl border border-white/10 bg-white/[0.03] p-2.5">
              {/* The ending had a name and nothing else, which read as a
                  slogan rather than a judgement. Labelled and quoted, it is
                  obvious what it is and who is saying it. */}
              <div className="text-center">
                <div className="display text-micro font-bold uppercase tracking-[0.16em] text-white/55">
                  {t('summary.verdict')}
                </div>
                <p className="mt-1 text-note italic leading-snug text-white/70">
                  “{t(`endings.${report.endingId}.body`)}”
                </p>
              </div>

              {/* How it happened, behind a tap. A twenty-season career is thirty
                  cards and listing them back is a log, not a story; this is the
                  three or four moments a player would name themselves. In a
                  sheet because this page is one screenshot and must not grow. */}
              {points.length > 1 ? (
                <button
                  onClick={() => setTurning(true)}
                  className="mt-2 flex w-full items-center justify-center gap-1 rounded-lg border border-white/10 bg-white/[0.03] py-1 text-note font-semibold text-white/55"
                >
                  {t('summary.turningPoints')}
                  <span className="text-white/55">›</span>
                </button>
              ) : null}

              <div className="mt-2 grid grid-cols-5 gap-1 border-y border-white/8 py-2">
                <Total label={t('stats.appearances')} value={state.totals.appearances} />
                <Total label={t(`stats.${headline.keys[0]}`)} value={headline.totals[0]} />
                <Total label={t(`stats.${headline.keys[1]}`)} value={headline.totals[1]} />
                <Total label={t('career.trophies')} value={totalTrophies} />
                <Total label={t('summary.avgRating')} value={careerRating} decimals={2} />
              </div>

              {honours.length > 0 ? (
                <button
                  type="button"
                  data-honours
                  aria-label={t('career.honours')}
                  onClick={() => setShelfOpen(true)}
                  className="mt-2 flex w-full flex-nowrap items-end justify-center gap-x-1 overflow-hidden"
                >
                  {honours.map((honour) => (
                    <span key={honour.label} className="relative shrink-0" title={honour.label}>
                      {honour.art ? (
                        <img
                          src={asset(`trophies/${honour.art}`)}
                          alt={honour.label}
                          style={{ height: honourSize, width: honourSize }}
                          className="select-none object-contain drop-shadow-[0_3px_4px_rgba(0,0,0,0.35)]"
                        />
                      ) : (
                        <AwardMedal size={honourSize} title={honour.label} />
                      )}
                      {honour.count > 1 ? (
                        <span className="num absolute -bottom-0.5 -right-1 flex min-w-[15px] items-center justify-center rounded-full border border-white/30 bg-black/80 px-0.5 text-micro font-bold leading-[14px]">
                          ×{honour.count}
                        </span>
                      ) : null}
                    </span>
                  ))}
                </button>
              ) : (
                <div className="mt-2 text-center text-note text-white/55">{t('career.noTrophies')}</div>
              )}

              {/* Only the achievements board carries an (i). It is a score
                  assembled from eight weighted parts and is unreadable without
                  the rule; wealth and highest valuation are one number each,
                  already named by the label above them, and an explainer on
                  them was three icons where one was needed. */}
              {/* The daily board is a line of its own rather than a fourth
                  tile: the grid is three columns, and a fourth cell would sit
                  alone on a second row looking like a layout bug. It also is
                  not the same kind of number — the three tiles rank a career
                  against every career ever played, this one ranks it against
                  the people who were handed the identical world today. */}
              {/* Says it was the challenge whether or not the server has answered. */}
              {daily ? (
                <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-gold/35 bg-gold/[0.08] px-2.5 py-[7px]">
                  <span className="display text-micro font-bold uppercase leading-none tracking-[0.1em] text-gold/75">
                    {t('summary.dailyBoard.label')}
                  </span>
                  <span className="num text-body font-bold leading-none text-gold">
                    {practice
                      ? t('summary.dailyBoard.practice')
                      : !dailyStanding
                      ? t('summary.dailyBoard.pending')
                      : dailyStanding.total > 1
                      ? t('summary.dailyBoard.standing', {
                          rank: dailyStanding.rank,
                          total: dailyStanding.total,
                        })
                      : t('summary.dailyBoard.alone')}
                  </span>
                </div>
              ) : null}

              <div className="mt-2.5 grid grid-cols-3 gap-1.5">
                {boards.map((board) => {
                  const explained = board.key === 'legacy';
                  // Only the one that opens something is a button: the other two
                  // took the focus and the pointer and did nothing.
                  const Tile = explained ? 'button' : 'div';
                  return (
                  <Tile
                    key={board.key}
                    {...(explained ? { onClick: () => setExplain(board.key) } : {})}
                    className={`relative rounded-xl border px-1.5 py-1.5 text-center ${
                      board.percent <= 5 ? 'border-gold/35 bg-gold/[0.08]' : 'border-white/10 bg-white/[0.03]'
                    }`}
                  >
                    {explained ? (
                      <span
                        aria-hidden
                        className="absolute right-1 top-1 flex h-[13px] w-[13px] items-center justify-center rounded-full border border-white/25 text-micro font-bold italic leading-none text-white/55"
                      >
                        i
                      </span>
                    ) : null}
                    {/* Two lines, not an ellipsis: "Highest valuation" is the
                        whole point of the card and cannot be cut to "Highest
                        valuati…". */}
                    <div
                      className={`display line-clamp-2 h-[18px] text-micro font-bold uppercase leading-[1.15] tracking-[0.1em] text-white/55 ${
                        explained ? 'pr-3' : ''
                      }`}
                    >
                      {board.tile}
                    </div>
                    <div
                      className={`num mt-0.5 truncate text-lead font-bold leading-none ${
                        board.percent <= 5 ? 'text-gold' : ''
                      }`}
                    >
                      {board.display}
                    </div>
                    <div className="num mt-0.5 text-micro leading-none text-white/55">{board.standing}</div>
                  </Tile>
                  );
                })}
              </div>

              {/* The career still counted — it just cannot be verified, because
                  the rules moved while it was being played and the server's
                  replay of it would no longer reproduce these numbers. Saying so
                  is the whole point: silently posting nothing looks like the
                  leaderboard is broken. */}
              {rankable ? null : (
                <div className="mt-2 text-center text-micro leading-tight text-white/55">
                  {t('summary.unrankable')}
                </div>
              )}
            </div>
          </div>
        }
        bottom={
          <div className="grid grid-cols-2 gap-2">
            <Button variant="ghost" size="sm" className="whitespace-nowrap" onClick={() => setShareOpen(true)}>
              {t('summary.viewSummary')}
            </Button>
            <Button size="sm" className="whitespace-nowrap" onClick={onReplay}>
              {t('summary.replay')}
            </Button>
          </div>
        }
      />

      <Sheet
        open={explain !== null}
        onClose={() => setExplain(null)}
        title={explain ? boards.find((b) => b.key === explain)?.label ?? '' : ''}
      >
        <p className="text-body leading-relaxed text-white/60">
          {explain ? t(`summary.boardHints.${explain}`) : ''}
        </p>
        {/* Only the achievements score is a sum of parts worth itemising; the
            other two are one number each and the sentence above is all of it. */}
        <div className={`mt-3 space-y-2 ${explain === 'legacy' ? '' : 'hidden'}`}>
          {report.breakdown
            .filter((entry) => entry.value !== 0)
            .map((entry) => (
              <div key={entry.key}>
                <div className="mb-1 flex items-baseline justify-between">
                  <span className="text-note text-white/55">{t(`summary.legacyKeys.${entry.key}`)}</span>
                  <span className={`num text-body font-bold ${entry.value < 0 ? 'text-loss' : ''}`}>
                    {entry.value > 0 ? '+' : ''}
                    {entry.value}
                  </span>
                </div>
                <Meter
                  value={Math.abs(entry.value)}
                  max={Math.max(...report.breakdown.map((e) => Math.abs(e.value)), 1)}
                  height={4}
                  tone={entry.value < 0 ? 'loss' : 'lime'}
                />
              </div>
            ))}
        </div>
      </Sheet>

      {/* What each of them is called. A pictured trophy names itself only under a
          mouse, and this is a phone game. */}
      <Sheet open={shelfOpen} onClose={() => setShelfOpen(false)} title={t('career.honours')}>
        <ul className="space-y-2">
          {honours.map((honour) => (
            <li key={honour.label} className="flex items-center gap-3 text-body leading-snug text-white/80">
              <span className="flex w-8 shrink-0 justify-center">
                {honour.art ? (
                  <img src={asset(`trophies/${honour.art}`)} alt="" className="h-8 w-8 object-contain" />
                ) : (
                  <AwardMedal size={26} />
                )}
              </span>
              <span className="min-w-0 flex-1">{honour.label}</span>
              <span className="num shrink-0 font-bold text-gold">×{honour.count}</span>
            </li>
          ))}
        </ul>
      </Sheet>

      <Sheet open={turning} onClose={() => setTurning(false)} title={t('summary.turningPoints')}>
        <div className="space-y-2">
          {points.map((point, i) => {
            const pointClub = point.clubId ? safeClubOf(point.clubId) : null;
            return (
              <div key={`${point.kind}-${i}`} className="flex items-start gap-2.5">
                <span className="num mt-0.5 w-7 shrink-0 rounded bg-white/10 text-center text-note font-bold leading-[18px]">
                  {point.age}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="display text-note font-bold uppercase tracking-wide text-white/80">
                    {t(`summary.turning.${point.kind}`)}
                  </div>
                  <p className="mt-0.5 text-note leading-snug text-white/55">
                    {t(
                      // A move that won nothing is still the move that changed
                      // the career, but saying "won 0 trophies there" is worse
                      // than saying nothing about silverware at all.
                      point.kind === 'move' && !point.detail.trophies
                        ? 'summary.turning.moveBodyNone'
                        : point.kind === 'injury' && point.detail.before === undefined
                          ? 'summary.turning.injuryBodyHealed'
                          : `summary.turning.${point.kind}Body`,
                      {
                        club: pointClub ? clubShort(pointClub) : '',
                        from: point.detail.from ? clubShort(safeClubOf(point.detail.from)!) : '',
                        rating: point.detail.rating?.toFixed(2) ?? '',
                        country: countryId ? countryInline(countryId) : '',
                        injury: point.detail.injuryId ? t(`injuries.${point.detail.injuryId}`) : '',
                        weeks: String(point.detail.weeks ?? 0),
                        before: String(point.detail.before ?? 0),
                        after: String(point.detail.after ?? 0),
                        years: String(point.detail.years ?? 0),
                        trophies: String(point.detail.trophies ?? 0),
                      },
                    )}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </Sheet>

      {shareOpen ? (
        <ShareSheet
          onClose={() => setShareOpen(false)}
          build={(showName) =>
            renderShareCard({
              endingTitle: t(`endings.${report.endingId}.title`),
              lastName: showName && hasName(player) ? player.lastName : '',
              shirtNumber: player.shirtNumber,
              position: t(`positions.${player.position}`),
              countryName: countryId ? countryName(countryId) : '',
              flag: nation ? flagLabel(nation.iso, nation.id) : '',
              peakOverall: state.totals.peakOverall,
              seasons: t('summary.seasonsPlayed', { count: state.seasons.length }),
              // Two people comparing pictures have to know it was the same world.
              daily: daily ? `${t('intro.daily')} ${state.seed.replace('daily-', '')}` : null,
              clubName: lastClub ? clubShort(lastClub) : null,
              clubCrestUrl: lastClub ? asset(`crests/${lastClub.id}.png`) : null,
              totals: {
                apps: state.totals.appearances,
                goals: headline.totals[0],
                assists: headline.totals[1],
                trophies: totalTrophies,
              },
              totalsLabels: {
                apps: t('stats.appearances'),
                goals: t(`stats.${headline.keys[0]}`),
                assists: t(`stats.${headline.keys[1]}`),
                trophies: t('career.trophies'),
              },
              boards: boards.map((board) => ({
                label: board.label,
                value: board.display,
                percentile: board.standing,
              })),
              art: honours
                .map((honour) => ({
                  src: honour.art ? asset(`trophies/${honour.art}`) : null,
                  count: honour.count,
                })),
              national:
                capsTotal > 0 && nation
                  ? {
                      flag: flagLabel(nation.iso, nation.id),
                      name: countryName(nation.id),
                      caps: capsTotal,
                      goals: headline.national,
                      assists: headline.nationalSecond,
                    }
                  : null,
              rows: state.seasons.map((season) => {
                const club = INDEX.club(season.clubId);
                return {
                  age: season.age,
                  club: clubShort(club),
                  onLoan: season.onLoanFrom !== null,
                  crestUrl: asset(`crests/${club.id}.png`),
                  accent: club.colors[0],
                  overall: season.overallEnd,
                  apps: season.stats.appearances,
                  // The same two, in the same order, as the totals below them.
                  goals: season.stats[headline.keys[0]],
                  assists: season.stats[headline.keys[1]],
                };
              }),
              rowLabels: {
                age: t('career.age'),
                club: t('career.club'),
                overall: t('career.overall'),
                apps: t('summary.cols.apps'),
                goals: headline.cols[0],
                assists: headline.cols[1],
              },
              footer: t('app.title'),
            })
          }
          alt={t('summary.cardAlt', { ending: t(`endings.${report.endingId}.title`), overall: state.totals.peakOverall })}
          // No name in it: the name is his to switch off, and the file is what
          // gets sent.
          fileName={`decision-fc-${state.totals.peakOverall}.png`}
          message={t('summary.shareText', { ending: t(`endings.${report.endingId}.title`) })}
        />
      ) : null}
    </>
  );
}

function Total({ label, value, decimals = 0 }: { label: string; value: number; decimals?: number }) {
  const { reducedMotion } = useSettings();
  const shown = useCountUp(value, !reducedMotion, 900, 0, decimals);
  return (
    <div className="flex min-w-0 flex-col items-center">
      {/* The condensed face, because "Clean sheets" has a fifth of a phone to
          fit in and half a word is worse than a narrow one. */}
      <span className="display w-full text-center text-micro font-semibold whitespace-nowrap uppercase leading-[18px] text-white/55">
        {label}
      </span>
      <span className="num mt-0.5 text-title font-bold leading-none">{shown.toFixed(decimals)}</span>
    </div>
  );
}

/** WeChat's in-app browser, on both phones. */
function inWeChat(): boolean {
  return /MicroMessenger/i.test(navigator.userAgent);
}

function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * The card itself: rendered once when the sheet opens, then saved, shared or
 * copied. Every path degrades — a browser with no `navigator.share` still gets
 * a download, and one with no clipboard image support still gets both.
 */
function ShareSheet({
  onClose,
  build,
  alt,
  fileName,
  message,
}: {
  onClose: () => void;
  build: (showName: boolean) => Promise<Blob | null>;
  /** What the picture shows, for anybody who cannot see it. */
  alt: string;
  fileName: string;
  /** Goes with the picture, and carries the address. */
  message: string;
}) {
  const { t } = useI18n();
  /**
   * The rendered card, and which version of it this is. The picture on the
   * screen and the file that is sent are one value, so they cannot differ: they
   * were two, and switching the name off and tapping Share at once sent the old
   * picture with the name on it.
   *
   * `forName` is what removed a synchronous `setUrl(null)` from the effect
   * below. Clearing the old card that way worked, but it is a state update
   * inside an effect body — one extra render every time, and `react-hooks`
   * 7 rightly flags it. Carrying the toggle's value alongside the URL says the
   * same thing without a render: a card whose `forName` is not the current
   * toggle is the *previous* card, which is the definition of not ready.
   */
  const [card, setCard] = useState<{ url: string; blob: Blob; forName: boolean } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  /** The drawing did not come out. Bumping `attempt` tries again. */
  const [failed, setFailed] = useState(false);
  const [large, setLarge] = useState(false);
  const [attempt, setAttempt] = useState(0);
  /**
   * The card is made to be posted, so whether a real name goes out on it is the
   * user's call and not ours. On by default — people type a surname because they
   * want to see it on the shirt — but one tap removes it, and the card is rebuilt
   * rather than covered up, so what is downloaded is what is shown.
   */
  const [showName, setShowName] = useState(true);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    const draw = async () => {
      const result = await build(showName);
      if (cancelled) return;
      if (!result) throw new Error('no picture');
      if (inWeChat()) {
        // WeChat's browser will not offer "save image" or "send to friend" on a
        // `blob:` source, and that long-press menu is how a card gets shared in
        // China — there is no `navigator.share` there either. A data URL costs
        // a base64 copy of the PNG in memory and is worth it.
        const data = await toDataUrl(result);
        if (cancelled) return;
        setCard({ url: data, blob: result, forName: showName });
        return;
      }
      objectUrl = URL.createObjectURL(result);
      setCard({ url: objectUrl, blob: result, forName: showName });
    };
    draw().catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // Rebuilt only when the name toggle flips: the career is finished, so
    // nothing else about the card can change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showName, attempt]);

  /**
   * The button beside "Save image" says what this browser will do. "Share" put
   * the picture on the clipboard wherever there is no share sheet, which is most
   * desktops, and did nothing at all where there is neither.
   */
  const second =
    typeof navigator.share === 'function' && typeof navigator.canShare === 'function'
      ? 'summary.shareImage'
      : typeof ClipboardItem === 'function' && typeof navigator.clipboard?.write === 'function'
        ? 'summary.copyImage'
        : null;

  /** The card for the toggle as it stands now; anything else is the old one. */
  const ready = card && card.forName === showName ? card : null;

  const download = useCallback(() => {
    if (!ready) return;
    const link = document.createElement('a');
    link.href = ready.url;
    link.download = fileName;
    link.click();
  }, [ready, fileName]);

  const share = useCallback(async () => {
    if (!ready) return;
    const { blob } = ready;
    // Counted on the attempt rather than the outcome: a share sheet that the
    // player opens and closes is still the player wanting to show somebody,
    // and the browser does not reliably say which of the two happened.
    track('share');
    const file = new File([blob], fileName, { type: 'image/png' });
    try {
      // The line of text is a bonus. An app that takes only a picture still
      // gets the picture, and the address is drawn on that as well.
      const withText = { files: [file], text: message };
      if (navigator.canShare?.(withText)) {
        await navigator.share(withText);
        return;
      }
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] });
        return;
      }
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setNote(t('summary.copied'));
    } catch (error) {
      // Changing his mind is not a failure, and the browser reports both the
      // same way.
      if (error instanceof Error && error.name === 'AbortError') return;
      setNote(t('summary.shareFailed'));
    }
  }, [ready, fileName, message, t]);

  return (
    <Sheet open onClose={onClose} title={t('summary.share')}>
      <div className="flex min-h-[280px] items-center justify-center rounded-xl bg-black/40 p-2">
        {ready ? (
          /* Whole at first, and then at a size its small print can be read at.
             Twenty seasons in a third of a screen is a picture of a table. */
          <button type="button" aria-pressed={large} onClick={() => setLarge((on) => !on)}>
            <img
              src={ready.url}
              alt={alt}
              className={`rounded-lg ${large ? 'h-auto w-full' : 'max-h-[46vh] w-auto'}`}
              // Long-press to save is how this is used on a phone.
              style={{ touchAction: 'manipulation' }}
            />
          </button>
        ) : failed ? (
          <div role="alert" className="flex flex-col items-center gap-3 px-6 text-center">
            <p className="text-body leading-snug text-white/70">{t('summary.cardFailed')}</p>
            <button
              onClick={() => {
                setFailed(false);
                setAttempt((n) => n + 1);
              }}
              className="min-h-11 rounded-lg bg-white/10 px-4 text-body font-semibold"
            >
              {t('summary.tryAgain')}
            </button>
          </div>
        ) : (
          <span className="animate-pulse text-body text-white/60">{t('summary.rendering')}</span>
        )}
      </div>

      <button
        role="switch"
        aria-checked={showName}
        onClick={() => {
          setFailed(false);
          setNote(null);
          setShowName((on) => !on);
        }}
        className="mt-2 flex w-full items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-left"
      >
        <span className="text-body text-white/70">{t('summary.showName')}</span>
        <span
          className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors ${
            showName ? 'bg-lime-500' : 'bg-white/15'
          }`}
        >
          <span
            className={`absolute top-[3px] h-4 w-4 rounded-full bg-white transition-all ${
              showName ? 'left-[19px]' : 'left-[3px]'
            }`}
          />
        </span>
      </button>

      <div role="status" className="text-center text-note text-white/65">
        {note ? <p className="mt-2">{note}</p> : null}
      </div>

      <div className={`mt-3 grid gap-2 ${second ? 'grid-cols-2' : ''}`}>
        <Button variant={second ? 'ghost' : 'primary'} onClick={download} disabled={!ready}>
          {t('summary.download')}
        </Button>
        {second ? (
          <Button onClick={share} disabled={!ready}>
            {t(second)}
          </Button>
        ) : null}
      </div>
      {/* Not where there is a mouse: nobody holds one down on a picture. */}
      <p className="mt-2 text-center text-note leading-snug text-white/55 kbd:hidden">
        {t('summary.longPress')}
      </p>
    </Sheet>
  );
}


function safeClubOf(id: string) {
  try {
    return INDEX.club(id);
  } catch {
    return null;
  }
}
