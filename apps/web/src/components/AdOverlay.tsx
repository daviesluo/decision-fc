import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../lib/i18n';
import { getAdProvider, type AdPlan } from '../lib/ads';
import { Button } from './ui';

/**
 * How long to wait for the network to come up with something.
 *
 * Long enough for a preloaded video on a slow phone and short enough that an ad
 * blocker, which answers nothing at all, costs a player four seconds and not a
 * minute.
 */
const START_WITHIN_MS = 4000;

/**
 * A video that has started and never reports back. Ads run to a minute at most,
 * so past this the button returns and the replay is there to take.
 */
const GIVE_UP_AFTER_MS = 75_000;

/**
 * The screen under a rewarded ad.
 *
 * One job, and one guarantee: it always ends in the replay. The network's video
 * owns the screen once it starts, with its own clock and its own close button,
 * so all this has to cover is the moment before, when nothing has come up yet,
 * and the case where nothing ever does.
 *
 * It opens only where there is a network (`App.tsx`). It used to play the game's
 * own promotion against a countdown everywhere else, which made a player on
 * itch.io wait half a minute for nobody's benefit.
 *
 * On a computer this fills the game's frame and not the window: `fixed inset-0`
 * resolves against `.app-frame` there. What the network's own video covers is
 * the network's decision.
 */
export function AdOverlay({ plan, onDone }: { plan: AdPlan; onDone: () => void }) {
  const { t } = useI18n();
  const [started, setStarted] = useState(false);
  const [stuck, setStuck] = useState(false);
  const done = useRef(false);

  // Whichever of the video, the time limit and the button comes first ends it,
  // and only the first one counts: two of them in one tick must not start two
  // careers.
  const finish = useRef(() => {});
  useEffect(() => {
    finish.current = () => {
      if (done.current) return;
      done.current = true;
      onDone();
    };
  });

  useEffect(() => {
    const provider = getAdProvider();
    if (!provider) {
      finish.current();
      return;
    }
    const end = () => finish.current();
    provider.show(plan, () => setStarted(true)).then(end, end);
    // One ad per opening of this screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const id = started
      ? window.setTimeout(() => setStuck(true), GIVE_UP_AFTER_MS)
      : window.setTimeout(() => finish.current(), START_WITHIN_MS);
    return () => window.clearTimeout(id);
  }, [started]);

  return (
    <div data-ad className="fixed inset-0 z-50 flex flex-col bg-[#070a09]">
      <div className="px-4 pt-[max(12px,env(safe-area-inset-top))]">
        <span className="display text-micro font-bold uppercase tracking-[0.18em] text-white/55">{t('ads.label')}</span>
      </div>

      <div role="status" className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 text-center">
        <p className="display text-title font-bold text-chalk">{t('ads.holdOn')}</p>
        <p className="mt-3 max-w-[32ch] text-body leading-relaxed text-balance text-white/60">{t('ads.why')}</p>
      </div>

      <div className="px-4 pb-[max(16px,env(safe-area-inset-bottom))]">
        {started && !stuck ? (
          <div className="h-[52px]" />
        ) : (
          <Button variant="ghost" onClick={() => finish.current()}>
            {t('ads.skip')}
          </Button>
        )}
      </div>
    </div>
  );
}
