import { useState } from 'react';
import { FEEDBACK_KINDS, FEEDBACK_MAX, FEEDBACK_MIN, sendFeedback, type FeedbackKind } from '../lib/feedback';
import { useI18n } from '../lib/i18n';
import { Button, Sheet } from './ui';

/**
 * Write to me, from inside the game.
 *
 * Three kinds, one box and a button. It asks for no name and no address: a
 * player who wants an answer is told he can put his address in the message,
 * which is his to decide.
 *
 * The words stay in the box until they have arrived. Closing the sheet, a
 * connection that fails and a full inbox all leave them where they were.
 */
export function FeedbackSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, locale } = useI18n();
  const [kind, setKind] = useState<FeedbackKind>('bug');
  const [text, setText] = useState('');
  const [state, setState] = useState<'writing' | 'sending' | 'sent' | 'busy' | 'failed'>('writing');

  const send = async () => {
    setState('sending');
    const answer = await sendFeedback(kind, locale, text);
    if (answer === 'sent') setText('');
    setState(answer);
  };
  const close = () => {
    // Open again after a message has gone and it is an empty form, not the
    // thank-you for the last one.
    if (state !== 'sending') setState('writing');
    onClose();
  };

  return (
    <Sheet open={open} onClose={close} title={t('settings.feedback')}>
      {state === 'sent' ? (
        <p role="status" data-feedback="sent" className="py-6 text-center text-lead leading-relaxed text-white/80">
          {t('settings.fb_sent')}
        </p>
      ) : (
        <>
          <div role="radiogroup" aria-label={t('settings.feedbackHint')} className="grid grid-cols-3 gap-2">
            {FEEDBACK_KINDS.map((id) => (
              <button
                key={id}
                role="radio"
                aria-checked={kind === id}
                onClick={() => setKind(id)}
                className={`h-[46px] rounded-xl border text-body font-bold transition-colors ${
                  kind === id
                    ? 'border-lime-500 bg-lime-500/[0.14] text-lime-400'
                    : 'border-white/10 bg-white/[0.03] text-white/65'
                }`}
              >
                {t(`settings.fb_${id}`)}
              </button>
            ))}
          </div>
          <textarea
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              if (state !== 'sending') setState('writing');
            }}
            rows={5}
            maxLength={FEEDBACK_MAX}
            aria-label={t('settings.fb_message')}
            placeholder={t(`settings.fb_ask_${kind}`)}
            className="mt-3 block w-full resize-none rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2.5 leading-snug outline-none placeholder:text-white/40 focus:border-lime-500/50"
          />
          <p className="mt-2 text-note leading-snug text-white/55">{t('settings.fb_note')}</p>
          {state === 'busy' || state === 'failed' ? (
            <p role="alert" data-feedback={state} className="mt-2 text-note leading-snug text-loss">
              {t(`settings.fb_${state}`)}
            </p>
          ) : null}
        </>
      )}
      <div className="mt-4">
        {state === 'sent' ? (
          <Button variant="ghost" onClick={close}>
            {t('intro.boardsGot')}
          </Button>
        ) : (
          <Button onClick={() => void send()} disabled={state === 'sending' || text.trim().length < FEEDBACK_MIN}>
            {t(state === 'sending' ? 'settings.fb_sending' : 'settings.fb_send')}
          </Button>
        )}
      </div>
    </Sheet>
  );
}
