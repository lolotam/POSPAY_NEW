import { Button } from '@ui-sdk/react/button'
import { useI18n } from '../../i18n'
import type { MessageKey } from '../../i18n/messages/en'
import { useSession } from '../../session'
import type { SetupReason } from '../../session/SessionController'
import { RotateCwIcon, WrenchIcon } from '../shell/icons'
import { Notice } from '../shell/Notice'

const MESSAGES: Record<SetupReason, MessageKey> = {
  'not-configured': 'setup.notConfigured',
  'bridge-unavailable': 'setup.bridgeUnavailable',
  'invalid-response': 'setup.invalidResponse',
}

export function SetupScreen({ reasonOverride }: { reasonOverride?: SetupReason }) {
  const { t } = useI18n()
  const { controller, snapshot: { setupReason } } = useSession()
  return (
    <section className="card auth-card">
      <span className="icon-tile icon-tile-orange"><WrenchIcon className="size-6" /></span>
      <h1 className="screen-title">{t('setup.title')}</h1>
      <p className="text-pm-fg-soft">{t(MESSAGES[reasonOverride ?? setupReason ?? 'invalid-response'])}</p>
      <Notice tone="info" message={t('setup.noSignIn')} />
      <Button className="action action-secondary self-start" onClick={() => controller.start()}>
        <RotateCwIcon className="size-5" />{t('common.checkAgain')}
      </Button>
    </section>
  )
}
