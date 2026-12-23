import { useEffect, useRef, type ReactNode } from 'react';
import { useI18n } from '../lib/i18n';

/**
 * Primitives.
 *
 * `Screen` is the important one: it is a fixed-height flex column that never
 * scrolls. Anything that will not fit belongs in a sheet, not further down the
 * page — the player should never have to scroll to find the question they are
 * being asked.
 */

export function Screen({
  top,
  middle,
  bottom,
  side,
  whole = false,
}: {
  top?: ReactNode;
  middle?: ReactNode;
  bottom: ReactNode;
  /**
   * The second column, on a computer only.
   *
   * A phone has one column and always will: status, what happened, the
   * decision under the thumb. A computer has width, and a game that ignores it
   * reads as a phone screenshot — so on a wide window the career table moves
   * out of the middle slot and stands beside the decision, which is how anyone
   * actually reads a career: the question on the left, the record on the right.
   *
   * Passed as a slot rather than rendered twice: the phone puts the same node
   * in the middle column, so there is one career table in the document at any
   * size and no chance of the two drifting apart.
   */
  side?: ReactNode;
  /**
   * The middle is never cut: when the three bands need more than the window,
   * the screen scrolls. For the career, where the middle holds the sentence
   * that says what the last answer did, and a long card on a short phone sliced
   * it through the letters.
   */
  whole?: boolean;
}) {
  const column = (
    <div
      data-screen
      className={`flex h-full w-full max-w-[480px] flex-col short:block short:overflow-y-auto ${
        whole ? 'overflow-x-hidden overflow-y-auto' : 'overflow-hidden'
      }`}
    >
      {top ? (
        <div className="shrink-0 px-4" style={{ paddingTop: 'calc(var(--safe-top) + 10px)' }}>
          {top}
        </div>
      ) : null}

      {/* Takes the slack, and clips rather than scrolls.

          When there is no top slot, the middle one is the top of the screen
          and has to keep clear of the status bar itself. The intro is the
          screen with no top slot, and it did not: its title is centred in
          this box, so the day iOS 26 shortened the window by a status bar's
          height the centre moved up and the title slid under the clock. The
          safe area is now reserved whatever the height turns out to be. */}
      {middle !== undefined ? (
        <div
          className={`flex-1 px-4 pt-3 short:overflow-visible ${whole ? 'min-h-fit' : 'min-h-0 overflow-hidden'}`}
          style={top ? undefined : { paddingTop: 'calc(var(--safe-top) + 12px)' }}
        >
          {middle}
        </div>
      ) : null}

      <div
        className="shrink-0 px-4 pt-3"
        style={{ paddingBottom: 'calc(var(--safe-bottom) + 12px)' }}
      >
        {bottom}
      </div>
    </div>
  );

  /**
   * Only a screen that *has* a second column widens the frame.
   *
   * The intro, the identity picker and the summary are composed for one
   * column; widening the frame for them leaves the content in a 420px band
   * with 340px of nothing beside it, which is the exact fault the framed
   * layout was built to fix. The flag lives on the document element so the
   * frame — which is two components up — can read it without either of them
   * having to know about the other.
   */
  useEffect(() => {
    if (!side) return;
    document.documentElement.dataset.twoCol = 'true';
    return () => {
      delete document.documentElement.dataset.twoCol;
    };
  }, [side]);

  if (!side) return <div className="mx-auto flex h-full w-full max-w-[480px] flex-col overflow-hidden">{column}</div>;

  return (
    <div className="mx-auto flex h-full w-full justify-center overflow-hidden wide:gap-0">
      {column}
      {/* The record. Its own scroll region, because a twenty-season career is
          longer than a window and clipping it here would hide the thing the
          column exists to show. */}
      <aside data-record-column className="hidden min-h-0 w-[460px] shrink-0 flex-col overflow-hidden border-l border-white/10 pr-4 pl-4 wide:flex"
        style={{ paddingTop: 'calc(var(--safe-top) + 10px)', paddingBottom: 'calc(var(--safe-bottom) + 12px)' }}
      >
        {side}
      </aside>
    </div>
  );
}

export function Button({
  children,
  onClick,
  variant = 'primary',
  size = 'md',
  disabled,
  className = '',
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: 'primary' | 'ghost' | 'quiet' | 'danger';
  /**
   * `sm` is for two buttons sharing a row. It is a prop rather than a
   * `text-[…]` in `className` because both would be arbitrary-value utilities
   * and which one wins depends on stylesheet order, not on the order they are
   * written — which is how "View summary" ended up three pixels too wide.
   */
  size?: 'md' | 'sm';
  disabled?: boolean;
  className?: string;
}) {
  const base =
    size === 'sm'
      ? 'display w-full min-h-[50px] rounded-xl px-2 text-lead font-bold uppercase tracking-wide transition-all duration-150 active:scale-[0.985] disabled:opacity-40'
      : 'display w-full min-h-[52px] rounded-xl px-5 text-title font-bold uppercase tracking-wide transition-all duration-150 active:scale-[0.985] disabled:opacity-40';
  // `hover:` is already `@media (hover: hover)` in Tailwind, so none of this
  // latches on a phone after a tap — which is the whole reason these were
  // missing rather than an oversight. With a mouse, a button that does not
  // answer the pointer reads as disabled.
  const styles = {
    primary:
      'bg-lime-500 text-turf-950 shadow-[0_8px_24px_-8px_rgb(155_238_22/0.6)] active:bg-lime-400 hover:bg-lime-400 hover:shadow-[0_10px_30px_-8px_rgb(155_238_22/0.75)]',
    ghost: 'bg-white/[0.07] text-chalk border border-white/12 hover:bg-white/[0.12] hover:border-white/25',
    quiet: 'text-white/55 hover:text-white/80',
    danger: 'bg-loss text-turf-950 active:bg-loss/85 hover:bg-loss/85',
  }[variant];
  return (
    <button className={`${base} ${styles} ${className}`} onClick={onClick} disabled={disabled}>
      {children}
    </button>
  );
}

export function Pill({
  children,
  tone = 'neutral',
}: {
  children: ReactNode;
  tone?: 'neutral' | 'positive' | 'negative' | 'gold';
}) {
  const tones = {
    neutral: 'bg-white/[0.08] text-white/70',
    positive: 'bg-gain/15 text-gain',
    negative: 'bg-loss/15 text-loss',
    gold: 'bg-gold/15 text-gold',
  }[tone];
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-[3px] text-note font-semibold leading-none ${tones}`}>
      {children}
    </span>
  );
}

export function Meter({
  value,
  max = 100,
  tone = 'lime',
  height = 4,
}: {
  value: number;
  max?: number;
  tone?: 'lime' | 'gold' | 'loss' | 'dim';
  height?: number;
}) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  const colors = { lime: 'bg-lime-500', gold: 'bg-gold', loss: 'bg-loss', dim: 'bg-white/40' }[tone];
  return (
    <div className="w-full overflow-hidden rounded-full bg-white/[0.09]" style={{ height }}>
      <div className={`h-full rounded-full ${colors} transition-[width] duration-500`} style={{ width: `${pct}%` }} />
    </div>
  );
}

/** Scoreboard-style figure: condensed number over a small caps label. */
export function StatCell({
  label,
  value,
  tone = 'default',
}: {
  label: string;
  value: ReactNode;
  tone?: 'default' | 'accent' | 'gold';
}) {
  const color = { default: 'text-chalk', accent: 'text-lime-400', gold: 'text-gold' }[tone];
  return (
    <div className="min-w-0 text-center">
      <div className={`num text-title font-bold leading-none ${color}`}>{value}</div>
      <div className="mt-1 truncate text-micro font-semibold uppercase tracking-[0.1em] text-white/55">
        {label}
      </div>
    </div>
  );
}

export function SectionLabel({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-2 flex items-center gap-2">
      <span className="display shrink-0 text-note font-bold uppercase tracking-[0.18em] text-white/55">
        {children}
      </span>
      <span className="rule flex-1" />
      {right}
    </div>
  );
}

export function Delta({ value }: { value: number }) {
  if (value === 0) return <span className="num text-white/55">—</span>;
  const up = value > 0;
  return (
    <span className={`num text-body font-bold ${up ? 'text-gain' : 'text-loss'}`}>
      {up ? '▲' : '▼'}
      {Math.abs(value)}
    </span>
  );
}

/**
 * The phone's Back button closes a sheet.
 *
 * Opening one adds an entry to the browser's history and closing it takes that
 * entry away again, whichever way it was closed. Without this, Back pressed over
 * an open sheet left the game, which is not what anybody pressing it meant.
 *
 * One listener and one list for the whole app, because sheets stack: the guide
 * opens on top of settings, and Back has to close the guide.
 */
const openSheets: { close: () => void }[] = [];
let ownSteps = 0;

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    if (ownSteps > 0) {
      ownSteps -= 1;
      return;
    }
    openSheets.pop()?.close();
  });
}

function useBackCloses(open: boolean, onClose: () => void): void {
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const entry = { close: () => close.current() };
    openSheets.push(entry);
    window.history.pushState({ sheet: openSheets.length }, '');
    return () => {
      const at = openSheets.indexOf(entry);
      if (at === -1) return; // Closed by Back, which has used the entry up.
      openSheets.splice(at, 1);
      ownSteps += 1;
      window.history.back();
    };
  }, [open]);
}

/**
 * Bottom sheet for anything that does not fit the one-screen rule.
 *
 * `fixed` here means "the frame" on a desktop and "the window" on a phone,
 * without this component knowing either: `.app-frame` is a containing block for
 * fixed positioning on wide screens. So the sheet slides up from the bottom of
 * the game on both, rather than docking to the bottom of a 1080px browser
 * window a long way from the thing it belongs to. See `styles/app.css`.
 *
 * `data-sheet` is not decoration — the keyboard handler on the career screen
 * looks for it, so a number key pressed with a sheet open does not pick an
 * option hidden behind it.
 */
export function Sheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const sheet = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useBackCloses(open, onClose);

  /**
   * The focus goes into the sheet, stays there while it is open, and goes back
   * to what opened it. A sheet covers the page for the eye; without this it did
   * not for a keyboard or a screen reader, which went on reading the card
   * underneath.
   */
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement;
    panel.current?.focus({ preventScroll: true });
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, [open]);

  // Escape closes it. Costs nothing on a phone, and is the first thing anybody
  // on a keyboard tries. Only the sheet on top answers: with the guide open over
  // settings, one press used to close both.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if ([...document.querySelectorAll('[data-sheet]')].at(-1) !== sheet.current) return;
      if (event.key === 'Escape') onClose();
      if (event.key !== 'Tab' || !panel.current) return;
      const stops = [...panel.current.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), input, textarea')];
      const first = stops[0];
      const last = stops.at(-1);
      const at = document.activeElement;
      if (!first || !last) return;
      if (event.shiftKey ? at === first || at === panel.current : at === last) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div ref={sheet} data-sheet className="fixed inset-0 z-50 flex flex-col justify-end">
      {/* For a finger or a mouse. The labelled button inside is the one a
          keyboard reaches. */}
      <div aria-hidden className="absolute inset-0 bg-black/65 backdrop-blur-[2px]" onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="animate-rise relative mx-auto w-full max-w-[480px] overflow-y-auto rounded-t-2xl border-t border-white/12 bg-turf-900 px-4 pt-4 outline-none"
        style={{
          paddingBottom: 'calc(var(--safe-bottom) + 16px)',
          // Never taller than the space below the status bar, whatever height
          // the device reports for the window.
          maxHeight: 'min(86%, calc(100% - var(--safe-top) - 12px))',
        }}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="display text-title font-bold uppercase tracking-wide">{title}</h2>
          <button
            data-sheet-close
            onClick={onClose}
            aria-label={t('common.close')}
            className="-my-1.5 flex h-11 w-11 items-center justify-center rounded-lg bg-white/10 text-body font-semibold transition-colors hover:bg-white/20"
          >
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/**
 * A short list, not a paragraph.
 *
 * The three explainer sheets each opened with a block of four or five
 * sentences, and a block of four or five sentences on a phone is a block
 * nobody finishes. One idea per line, the name of the thing in white, the rest
 * in grey — the same shape the "How to play" sheet already used and the only
 * one of the three anybody read.
 */
export function Bullets({ items }: { items: React.ReactNode[] }) {
  return (
    <ul className="space-y-2.5 text-body leading-snug text-white/60">
      {items.map((item, i) => (
        <li key={i} className="flex gap-2">
          <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-lime-500" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}
