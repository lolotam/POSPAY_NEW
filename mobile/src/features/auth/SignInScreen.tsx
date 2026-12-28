import { Button } from '@ui-sdk/react/button'
import { Field, FieldError, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { PasswordInput, PasswordInputControl, PasswordInputToggle } from '@ui-sdk/react/password-input'
import { useState, type FormEvent } from 'react'
import type { BridgeFailure } from '../../api/bridge'
import { INPUT_LIMITS } from '../../api/protocol'
import { useI18n } from '../../i18n'
import type { MessageKey } from '../../i18n/messages/en'
import { useSession } from '../../session'
import type { SessionNotice } from '../../session/SessionController'
import { EyeIcon, EyeOffIcon, LoaderCircleIcon, LockIcon } from '../shell/icons'
import { Notice } from '../shell/Notice'

const SESSION_NOTICES: Record<SessionNotice, MessageKey> = {
  'status-unavailable': 'notice.statusUnavailable',
  'session-ended': 'notice.sessionEnded',
  'logout-unconfirmed': 'notice.logoutUnconfirmed',
}

const SIGN_IN_ERRORS: Partial<Record<BridgeFailure, MessageKey>> = {
  'invalid-credentials': 'failure.invalidCredentials',
  'throttled': 'failure.throttled',
  'denied': 'failure.denied',
  'unsupported-version': 'failure.unsupportedVersion',
  'bad-request': 'failure.badRequest',
  'invalid-response': 'failure.invalidResponse',
}

export function SignInScreen({ onRegister, onForgot, onSignedIn, success }: {
  onRegister?: () => void
  onForgot?: () => void
  onSignedIn?: () => void
  success?: MessageKey | null
}) {
  const { t } = useI18n()
  const { controller, snapshot: { busy, notice } } = useSession()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [visible, setVisible] = useState(false)
  const [error, setError] = useState<MessageKey | null>(null)
  const pending = busy === 'login'

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const current = controller.getSnapshot()
    if (current.phase !== 'signedOut' || current.inactive || current.busy !== null) return
    const input = { email, password }
    setEmail('')
    setPassword('')
    setVisible(false)
    setError(null)
    const failure = await controller.signIn(input)
    if (failure) setError(SIGN_IN_ERRORS[failure] ?? 'failure.unreachable')
    else if (controller.getSnapshot().phase === 'authenticated') onSignedIn?.()
  }

  return (
    <section className="card auth-card">
      <span className="icon-tile icon-tile-teal"><LockIcon className="size-6" /></span>
      <h1 className="screen-title">{t('signIn.title')}</h1>
      <p className="text-pm-fg-soft">{t('signIn.note')}</p>
      {success && <Notice tone="success" message={t(success)} />}
      {notice && <Notice tone="warning" message={t(SESSION_NOTICES[notice])} />}
      {error && <Notice tone="error" message={t(error)} />}
      <form className="grid gap-4" autoComplete="off" onSubmit={submit}>
        <Field name="email" className="form-field" disabled={pending}>
          <FieldLabel>{t('signIn.email')}</FieldLabel>
          <Input
            className="text-control text-ltr"
            type="email"
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="next"
            maxLength={INPUT_LIMITS.email}
            placeholder={t('account.emailPlaceholder')}
            value={email}
            onValueChange={setEmail}
            required
          />
          <FieldError match="valueMissing">{t('signIn.emailRequired')}</FieldError>
          <FieldError match="typeMismatch">{t('signIn.emailInvalid')}</FieldError>
        </Field>
        <Field name="password" className="form-field" disabled={pending}>
          <FieldLabel>{t('signIn.password')}</FieldLabel>
          <PasswordInput
            className="text-group"
            autoComplete="off"
            value={password}
            onValueChange={setPassword}
            visible={visible}
            onVisibleChange={setVisible}
            required
          >
            <PasswordInputControl
              className="text-control"
              dir="ltr"
              spellCheck={false}
              maxLength={INPUT_LIMITS.password}
              enterKeyHint="go"
              data-agent-secret=""
            />
            <PasswordInputToggle className="input-action" aria-label={t('signIn.showPassword')}>
              {(state) => state.visible ? <EyeOffIcon className="size-5" /> : <EyeIcon className="size-5" />}
            </PasswordInputToggle>
          </PasswordInput>
          <FieldError match="valueMissing">{t('signIn.passwordRequired')}</FieldError>
        </Field>
        <Button className="action action-primary mt-1" type="submit" disabled={pending}>
          {pending && <LoaderCircleIcon className="spinner size-5" />}
          {t(pending ? 'common.working' : 'signIn.submit')}
        </Button>
      </form>
      {(onRegister || onForgot) && (
        <div className="account-secondary-actions">
          {onRegister && <Button className="action action-secondary" disabled={pending} onClick={onRegister}>{t('account.register')}</Button>}
          {onForgot && <Button className="action action-secondary" disabled={pending} onClick={onForgot}>{t('account.forgot')}</Button>}
        </div>
      )}
    </section>
  )
}
