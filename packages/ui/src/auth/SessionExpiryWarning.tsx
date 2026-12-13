import { useTranslation } from 'react-i18next';

import { Button } from '../components/Button.js';
import { Dialog } from '../components/Dialog.js';

/**
 * BL-326 (WCAG 2.2.1 Timing Adjustable): warns before an idle session ends,
 * with a single action to extend it. The dialog does not navigate, so
 * anything typed on the page behind it stays there. When the session is at
 * its absolute limit it cannot be extended, and the warning says so.
 */
export function SessionExpiryWarning({ open, canExtend, minutes, onStay, onSignOut }: {
  open:      boolean;
  canExtend: boolean;
  minutes:   number;
  onStay:    () => void;
  onSignOut: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog
      open={open}
      // Escape or the overlay: the user is here, which is what staying means.
      onOpenChange={(next) => { if (!next) onStay(); }}
      title={t('auth.sessionEndingTitle')}
      description={canExtend ? t('auth.sessionEndingDetail', { minutes }) : t('auth.sessionLimitDetail', { minutes })}
    >
      <div className="flex justify-end gap-3">
        <Button variant="secondary" onClick={onSignOut}>{t('auth.signOut')}</Button>
        {/* Focus starts on staying, so a stray Enter or Space while typing keeps the session (BL-713). */}
        <Button data-autofocus onClick={onStay}>{canExtend ? t('auth.staySignedIn') : t('auth.understood')}</Button>
      </div>
    </Dialog>
  );
}
