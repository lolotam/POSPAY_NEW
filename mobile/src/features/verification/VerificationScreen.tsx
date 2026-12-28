import { Button } from '@ui-sdk/react/button'
import { useI18n } from '../../i18n'
import { useSession } from '../../session'
import { CircleCheckIcon, LogOutIcon, RotateCwIcon } from '../shell/icons'
import { BranchCheck } from './BranchCheck'
import { DeviceCheck } from './DeviceCheck'

export function VerificationScreen() {
  const { t } = useI18n()
  const { controller, snapshot: { inactive, busy, revision } } = useSession()
  const ready = !inactive && busy === null

  return (
    <div className="verification-layout">
      <section className="verification-hero">
        <div className="min-w-0">
          <p className="eyebrow text-pm-ink-orange">{t('verification.eyebrow')}</p>
          <h1 className="screen-title mt-2">{t(ready ? 'verification.title' : 'verification.checking')}</h1>
          {ready ? (
            <>
              <p className="mt-3 max-w-prose text-pm-ink-muted">{t('verification.intro')}</p>
              <span className="session-badge mt-5">
                <CircleCheckIcon className="size-5 shrink-0" />{t('verification.badge')}
              </span>
            </>
          ) : (
            <p className="mt-3 text-pm-ink-muted" role="status">{t('verification.rechecking')}</p>
          )}
        </div>
        <div className="verification-actions">
          <Button className="action action-ink" onClick={() => controller.revalidate()} disabled={!ready} focusableWhenDisabled>
            <RotateCwIcon className="size-5 shrink-0" />{t('verification.recheck')}
          </Button>
          <Button className="action action-ink" onClick={() => controller.signOut()} data-agent-confirm={t('session.signOut')}>
            <LogOutIcon className="size-5 shrink-0 rtl:-scale-x-100" />{t('session.signOut')}
          </Button>
        </div>
      </section>
      {ready && (
        <div className="verification-grid" key={revision}>
          <BranchCheck />
          <DeviceCheck />
        </div>
      )}
    </div>
  )
}
