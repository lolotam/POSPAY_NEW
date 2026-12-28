import { Button } from '@ui-sdk/react/button'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { SegmentedControl, SegmentedControlItem } from '@ui-sdk/react/segmented-control'
import { useState, type FormEvent } from 'react'
import { accountBridge, type AccountRequest } from '../../api/account'
import { useI18n } from '../../i18n'
import type { MessageKey } from '../../i18n/messages/en'
import { LockIcon } from '../shell/icons'
import { Notice } from '../shell/Notice'
import { CountryField, EmailField, SecretField, SubmitAction, TermsField, TextField, readText } from './AccountFields'
import { useAccountTask, useNativeBack } from './useAccountTask'

export type PublicScreen = 'register' | 'forgot' | 'invite' | 'reset'

type PublicRequest = AccountRequest<'register' | 'accept-invite' | 'reset-password'>

const COPY = {
  register: { title: 'account.register', note: 'account.registerNote', submit: 'account.register', done: 'account.registered' },
  reset: { title: 'account.reset', note: 'account.resetNote', submit: 'account.reset', done: 'account.resetDone' },
  invite: { title: 'account.accept', note: 'account.acceptNote', submit: 'account.accept', done: 'account.accepted' },
} as const

export function PublicAccountScreen({ screen, onBack, onDone }: {
  screen: PublicScreen
  onBack: () => void
  onDone: (message: MessageKey) => void
}) {
  const { t } = useI18n()
  const [invitee, setInvitee] = useState<'existing' | 'new'>('existing')
  const [country, setCountry] = useState<string | null>(null)
  const [accepted, setAccepted] = useState(false)
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [secretRevision, setSecretRevision] = useState(0)
  const { run, pending, error, setError } = useAccountTask()
  const newInvitee = screen === 'invite' && invitee === 'new'
  const newPassword = screen === 'register' || screen === 'reset' || newInvitee
  const copy = screen === 'forgot' ? null : COPY[screen]

  function clearSecrets() {
    setPassword('')
    setConfirmation('')
    setSecretRevision((revision) => revision + 1)
  }

  useNativeBack(true, () => { if (!pending) onBack() })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!copy || screen === 'forgot' || pending) return
    const form = new FormData(event.currentTarget)
    if (newPassword && (password.length < 8 || new TextEncoder().encode(password).length > 72 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password))) {
      setError('account.passwordRules')
      return
    }
    if (newPassword && password !== confirmation) {
      setError('account.passwordMismatch')
      return
    }
    let request: PublicRequest
    switch (screen) {
      case 'register': {
        if (!country) return setError('account.chooseCountry')
        if (!accepted) return setError('account.termsRequired')
        request = { action: 'register', input: {
          fullName: readText(form, 'fullName'), email: readText(form, 'email'), password,
          country, tosAcceptedAt: new Date().toISOString(),
        } }
        break
      }
      case 'reset': request = { action: 'reset-password', input: { newPassword: password } }; break
      case 'invite': request = { action: 'accept-invite', input: newInvitee
        ? { password, fullName: readText(form, 'fullName'), confirmPassword: confirmation } : { password } }; break
    }
    clearSecrets()
    void run(() => accountBridge.run(request), () => onDone(copy.done))
  }

  return (
    <section className="card auth-card">
      <span className="icon-tile icon-tile-teal"><LockIcon className="size-6" /></span>
      <h1 className="screen-title" tabIndex={-1} ref={(node) => { if (node && document.activeElement === document.body) node.focus() }}>
        {t(copy?.title ?? 'account.forgotTitle')}
      </h1>
      <p className="text-pm-fg-soft">{t(copy?.note ?? 'account.forgotNote')}</p>
      {error && <Notice tone="error" message={t(error)} />}
      {copy && error !== 'account.linkInvalid' && <form className="grid min-w-0 gap-4" autoComplete="off" onSubmit={submit}>
        {screen === 'invite' && (
          <Field className="form-field">
            <FieldLabel>{t('account.inviteeType')}</FieldLabel>
            <SegmentedControl className="account-segments" value={invitee} disabled={pending} onValueChange={(next) => {
              if (next !== 'new' && next !== 'existing') return
              clearSecrets()
              setError(null)
              setInvitee(next)
            }}>
              <SegmentedControlItem value="existing">{t('account.existing')}</SegmentedControlItem>
              <SegmentedControlItem value="new">{t('account.new')}</SegmentedControlItem>
            </SegmentedControl>
          </Field>
        )}
        {(screen === 'register' || newInvitee) && (
          <TextField name="fullName" label={t('account.name')} maxLength={255} dir="auto" required disabled={pending} />
        )}
        {screen === 'register' && <EmailField disabled={pending} />}
        <div className="grid gap-4" key={secretRevision}>
            <SecretField name="password" label={t('signIn.password')} value={password}
              onChange={setPassword} disabled={pending} hint={newPassword ? t('account.passwordRules') : undefined} />
            {newPassword && <SecretField name="confirmPassword" label={t('account.confirmPassword')} value={confirmation}
              onChange={setConfirmation} disabled={pending} />}
        </div>
        {screen === 'register' && <>
          <CountryField value={country} onChange={setCountry} disabled={pending} />
          <TermsField accepted={accepted} onChange={setAccepted} disabled={pending} />
        </>}
        <SubmitAction pending={pending} confirm={t(copy.submit)}>{t(copy.submit)}</SubmitAction>
      </form>}
      <Button className="action action-secondary" disabled={pending} onClick={onBack}>{t('account.back')}</Button>
    </section>
  )
}
