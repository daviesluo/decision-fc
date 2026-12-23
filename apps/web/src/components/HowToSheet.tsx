import { useI18n } from '../lib/i18n';
import { Bullets, Button, Sheet } from './ui';

/** The rules, from the title screen and from settings in the middle of a career. */
export function HowToSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Sheet open={open} onClose={onClose} title={t('intro.howtoTitle')}>
      {/* Order matters: what you do, then what decides how it goes. */}
      <Bullets
        items={(['play', 'cards', 'seasons', 'odds', 'ability', 'tactics', 'ending'] as const).map((key) => (
          <>
            <strong className="text-chalk">{t(`intro.howto_${key}_title`)}</strong> {t(`intro.howto_${key}`)}
          </>
        ))}
      />
      <div className="mt-4">
        <Button variant="ghost" onClick={onClose}>
          {t('intro.boardsGot')}
        </Button>
      </div>
    </Sheet>
  );
}
