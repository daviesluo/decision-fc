import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { COUNTRY_NAMES, CRASH, OUTLETS, loadLocale, translate, type Locale, type LocalePack } from '@bg/content';
import type { AttributeKey, Club, Position } from '@bg/engine';
import { CURRENCY_RATES, CURRENCY_SYMBOLS, useSettings, type Currency } from './settings';
import { KEYS } from './storage';

const STORAGE_KEY = KEYS.locale;

/** The countries English puts "the" in front of. */
const WITH_ARTICLE = new Set(['ned', 'usa', 'uae', 'phi', 'com', 'sol']);

export function countryInSentence(id: string, locale: Locale): string {
  const name = COUNTRY_NAMES[id]?.[locale] ?? id;
  return locale === 'en' && WITH_ARTICLE.has(id) ? `the ${name}` : name;
}

interface I18nValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: string, params?: Record<string, string | number>) => string;
  country: (id: string) => string;
  /** The same name inside a sentence: "You played for the Netherlands". */
  countryInline: (id: string) => string;
  /** Full club name in the active locale. */
  clubName: (club: Club) => string;
  /** Abbreviated club name, for tight rows. */
  clubShort: (club: Club) => string;
  /** Outlet name in the active locale. */
  outlet: (id: string) => string;
  /** Goalkeepers use the same six attribute slots under different names. */
  attributeLabel: (key: AttributeKey, position: Position) => string;
  money: (value: number) => string;
}

const I18nContext = createContext<I18nValue | null>(null);

/** Exported for the error boundary, which renders outside every provider. */
export function detectLocale(): Locale {
  // The URL wins, and it wins over a stored preference on purpose: /zh is a
  // real indexed page that search results and shared links point at, and a
  // visitor who lands on it should get the language it promised rather than
  // whatever this device chose last time.
  try {
    // …except on itch.io, where the path is itch's own and says nothing about
    // language. There the stored preference decides, and then the default.
    if (!__ITCH__ && window.location.pathname.replace(/\/+$/, '') === '/zh') return 'zh';
  } catch {
    /* no location — server render or a test environment */
  }
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'en' || stored === 'zh') return stored;
  } catch {
    /* private mode — fall through to the default */
  }
  // English until the player picks otherwise — decided on 2026-09-23.
  // It used to follow the browser, so a Chinese phone opened in Chinese; now
  // the choice is the player's, one tap away in the language switch, and /zh
  // (above) still opens in Chinese for anybody who arrived through it.
  return 'en';
}

/**
 * The first language starts downloading the moment this module evaluates —
 * before React has mounted anything — so the wait below is not the wait for a
 * request that has yet to be made. Both dictionaries used to be in the main
 * bundle; fetching only the one being read is 15.5 kB gzipped off every load.
 */
const INITIAL_LOCALE = detectLocale();
const INITIAL_PACK = loadTwice(INITIAL_LOCALE);
// The provider handles a failure below. Without this line one that arrives
// before React has mounted is reported as unhandled first.
INITIAL_PACK.catch(() => {});

/** The language last asked for, so a slow answer cannot undo a later one. */
let wanted: Locale = INITIAL_LOCALE;

/** One dropped request is ordinary on a phone. Two in a row is a problem. */
async function loadTwice(locale: Locale): Promise<LocalePack> {
  try {
    return await loadLocale(locale);
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 700));
    return loadLocale(locale);
  }
}

/**
 * Keep the address bar honest. /zh and / are separate indexed pages, so a
 * player who switches to Chinese and shares the link should be sharing the
 * Chinese one — and `detectLocale` reads the path first, so this is also what
 * makes the choice survive a reload.
 */
function showPath(locale: Locale): void {
  try {
    // Slashed: that is the URL Cloudflare serves the Chinese page at, and the
    // one its canonical claims. Writing `/zh` handed anybody who copied the
    // address bar a link that 307s.
    //
    // Not on itch.io, where the address bar is itch's: writing `/zh/` there
    // claims a path on their host that does not exist, and a reload lands on
    // a 404 instead of the game.
    const path = locale === 'zh' ? '/zh/' : '/';
    if (!__ITCH__ && window.location.pathname !== path) {
      window.history.replaceState(window.history.state, '', path + window.location.search);
    }
  } catch {
    /* history unavailable — the language still changed, which is the point */
  }
}

export function I18nProvider({ children }: { children: ReactNode }) {
  /**
   * The language and its dictionary, always changed together. They were two
   * states, and between them the country names were in one language and the
   * sentences around them in the other.
   */
  const [loaded, setLoaded] = useState<{ locale: Locale; pack: LocalePack } | null>(null);
  /** The language that would not load, while the player is being told so. */
  const [failed, setFailed] = useState<Locale | null>(null);
  const { currency } = useSettings();

  useEffect(() => {
    let gone = false;
    const settle = (locale: Locale, pack: LocalePack) => {
      if (!gone && wanted === INITIAL_LOCALE) setLoaded({ locale, pack });
    };
    INITIAL_PACK.then((pack) => settle(INITIAL_LOCALE, pack)).catch(() => {
      if (gone) return;
      setFailed(INITIAL_LOCALE);
      // A game in the other language beats no game, for a file that may be back
      // in a minute. If English is the one missing there is nothing to fall
      // back to, and the message below stands on its own.
      if (INITIAL_LOCALE !== 'en') loadTwice('en').then((pack) => settle('en', pack)).catch(() => {});
    });
    return () => {
      gone = true;
    };
  }, []);

  const setLocale = useCallback((next: Locale) => {
    wanted = next;
    setFailed(null);
    loadTwice(next).then(
      (pack) => {
        if (wanted !== next) return;
        setLoaded({ locale: next, pack });
        // Remembered only now that it is known to work. Written on the tap, a
        // language that failed to load was also the one the next visit tried.
        try {
          localStorage.setItem(STORAGE_KEY, next);
        } catch {
          /* not worth surfacing */
        }
        showPath(next);
      },
      () => {
        if (wanted === next) setFailed(next);
      },
    );
  }, []);

  const locale = loaded?.locale ?? INITIAL_LOCALE;
  const pack = loaded?.pack ?? null;

  // Closing a sheet steps back one history entry (`components/ui.tsx`), and that
  // entry was written before the language changed.
  useEffect(() => {
    if (!loaded || failed) return;
    const onPop = () => showPath(loaded.locale);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [loaded, failed]);

  // Covers the initial mount too — the static document ships lang="en", which
  // is wrong for a browser that detected Chinese.
  useEffect(() => {
    document.documentElement.lang = locale === 'zh' ? 'zh-Hans' : 'en';
    if (pack) document.title = translate(pack.dictionary, 'app.tabTitle');
  }, [locale, pack]);

  const value = useMemo<I18nValue | null>(() => {
    if (!pack) return null;
    const { dictionary, clubNames } = pack;
    const t = (key: string, params?: Record<string, string | number>) =>
      translate(dictionary, key, params);

    return {
      locale,
      setLocale,
      t,
      country: (id) => COUNTRY_NAMES[id]?.[locale] ?? id,
      countryInline: (id) => countryInSentence(id, locale),
      // Falling back to the English name is deliberate: a club added to the
      // roster before its Chinese name is written still renders, it just
      // renders in English rather than as a missing-key placeholder.
      clubName: (club) => (locale === 'zh' ? (clubNames[club.id]?.name ?? club.name) : club.name),
      clubShort: (club) =>
        locale === 'zh' ? (clubNames[club.id]?.short ?? club.shortName) : club.shortName,
      outlet: (id) => OUTLETS.find((o) => o.id === id)?.name[locale] ?? id,
      attributeLabel: (key, position) =>
        t(`${position === 'GK' ? 'attributesGk' : 'attributes'}.${key}`),
      money: (value) => formatMoney(value, locale, currency),
    };
  }, [pack, locale, setLocale, currency]);

  // Nothing rather than a half-translated frame. The document already paints
  // the app's background colour, so what a player sees is the splash they were
  // going to see anyway, for one request longer at most — unless the request
  // failed, and then he is told, with the one thing that helps.
  if (!value) return failed ? <LanguageFailed locale={failed} full /> : null;
  return (
    <I18nContext.Provider value={value}>
      {children}
      {failed ? <LanguageFailed locale={failed} onClose={() => setFailed(null)} /> : null}
    </I18nContext.Provider>
  );
}

/** A language file that would not load: the whole screen, or a line over it. */
function LanguageFailed({ locale, full = false, onClose }: { locale: Locale; full?: boolean; onClose?: () => void }) {
  const copy = CRASH[locale];
  const reload = (
    <button
      onClick={() => window.location.reload()}
      className="shrink-0 rounded-lg bg-lime-500 px-4 py-2.5 text-body font-bold text-turf-950"
    >
      {copy.reload}
    </button>
  );
  if (full) {
    return (
      <div role="alert" className="flex min-h-dvh flex-col items-center justify-center gap-4 px-7 text-center">
        <p className="max-w-[30ch] text-lead leading-relaxed text-white/75">{copy.language}</p>
        {reload}
      </div>
    );
  }
  return (
    <div
      role="alert"
      className="fixed inset-x-3 z-[60] mx-auto flex max-w-[440px] items-center gap-2 rounded-xl border border-white/15 bg-turf-850 p-3 shadow-2xl"
      style={{ top: 'calc(var(--safe-top) + 10px)' }}
    >
      <p className="min-w-0 flex-1 text-body leading-snug text-white/80">{copy.language}</p>
      {reload}
      <button onClick={onClose} aria-label={copy.close} className="h-11 w-9 shrink-0 text-lead text-white/70">
        ✕
      </button>
    </div>
  );
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  if (!value) throw new Error('useI18n must be used inside I18nProvider');
  return value;
}

/**
 * Money is shown constantly and has to stay narrow on a phone.
 *
 * Chinese groups by 万/亿 because €120,000,000 reads as noise to a Chinese
 * speaker while "1.2亿" reads instantly — and that grouping follows the
 * language, not the currency, so a Chinese player choosing pounds still gets
 * "£1.02亿".
 *
 * The engine only ever deals in euros; this converts for display.
 */
export function formatMoney(value: number, locale: Locale, currency: Currency = 'EUR'): string {
  if (!Number.isFinite(value)) return '—';
  const symbol = CURRENCY_SYMBOLS[currency];
  const v = Math.round(value * CURRENCY_RATES[currency]);

  // Smallest unit first, and up a unit when rounding fills one: 999,950 is 1M,
  // and choosing the unit before rounding printed it as 1000K.
  const units: readonly (readonly [number, string])[] =
    locale === 'zh' ? [[1, ''], [10_000, '万'], [100_000_000, '亿']] : [[1, ''], [1_000, 'K'], [1_000_000, 'M'], [1_000_000_000, 'B']];
  for (const [i, [size, suffix]] of units.entries()) {
    const next = units[i + 1];
    const shown = size === 1 ? String(v) : trim(v / size);
    if (!next || Number(shown) * size < next[0]) return `${symbol}${shown}${suffix}`;
  }
  return `${symbol}${v}`;
}

function trim(value: number): string {
  if (value >= 100) return value.toFixed(0);
  if (value >= 10) return value.toFixed(1).replace(/\.0$/, '');
  return value.toFixed(2).replace(/\.?0+$/, '');
}
