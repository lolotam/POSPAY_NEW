import { Button } from '@ui-sdk/react/button'
import { Field, FieldError, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { PasswordInput, PasswordInputControl, PasswordInputToggle } from '@ui-sdk/react/password-input'
import { useEffect, useState, type FormEvent } from 'react'
import type { BridgeFailure } from '../../api/bridge'
import { draftBridge, type ReviewView, type SealedHandle } from '../../api/drafts'
import { INPUT_LIMITS } from '../../api/protocol'
import { useI18n } from '../../i18n'
import type { MessageKey } from '../../i18n/messages/en'
import { accountError } from '../account/useAccountTask'
import { BootScreen } from '../shell/BootScreen'
import { EyeIcon, EyeOffIcon, LoaderCircleIcon, LockIcon } from '../shell/icons'
import { Notice } from '../shell/Notice'
import { Kwd } from './Draft'

/**
 * Supervisor review (037-C, T021): an isolated online authentication on this
 * installation — never a replacement cashier credential. Only sealed handles
 * inside the reviewer's authorized tenant/branch pairs surface, every view is
 * read-only except the explicit audited discard, and the grant ends on exit.
 */

const REVIEW_ERRORS: Partial<Record<BridgeFailure, MessageKey>> = {
  denied: 'review.denied',
  'invalid-credentials': 'failure.invalidCredentials',
}

function reviewError(failure: BridgeFailure): MessageKey {
  return REVIEW_ERRORS[failure] ?? accountError(failure)
}

function SealDate({ value }: { value: number }) {
  const { t } = useI18n()
  return <span className="pos-item-meta">{t('review.sealedAt')} <bdi dir="ltr">{new Date(value).toISOString()}</bdi></span>
}

export function DraftReview({ onBack }: { onBack: () => void }) {
  const { t } = useI18n()
  const [phase, setPhase] = useState<'auth' | 'list'>('auth')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [visible, setVisible] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<MessageKey | null>(null)
  const [handles, setHandles] = useState<SealedHandle[] | null>(null)
  const [view, setView] = useState<ReviewView | null>(null)
  const [armDiscard, setArmDiscard] = useState(false)
  const [disposed, setDisposed] = useState<MessageKey | null>(null)

  // The grant revalidates against the server on every resume; an expired or
  // out-of-scope grant drops back to the list without revealing contents.
  useEffect(() => {
    if (view === null) return
    function revalidate() {
      if (document.visibilityState !== 'visible' || view === null) return
      void draftBridge.reviewCheck(view.draftId).then((result) => {
        if (result.ok) setView(result.value)
        else {
          setView(null)
          setArmDiscard(false)
          setError('review.ended')
        }
      })
    }
    document.addEventListener('visibilitychange', revalidate)
    return () => document.removeEventListener('visibilitychange', revalidate)
  }, [view])

  function loadHandles() {
    setHandles(null)
    void draftBridge.supervisorList().then((result) => {
      if (!result.ok) {
        if (result.failure === 'session-ended') {
          setPhase('auth')
          setError('review.ended')
        } else setError(reviewError(result.failure))
        setHandles([])
        return
      }
      setHandles(result.value)
    })
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    setPending(true)
    setError(null)
    const result = await draftBridge.supervisorLogin({ email, password })
    setPending(false)
    if (!result.ok) {
      setError(reviewError(result.failure))
      return
    }
    setPhase('list')
    loadHandles()
  }

  async function openCart(draftId: string) {
    setError(null)
    setDisposed(null)
    const opened = await draftBridge.reviewOpen(draftId)
    if (!opened.ok) {
      setError(reviewError(opened.failure))
      if (opened.failure === 'session-ended') setPhase('auth')
      return
    }
    const checked = await draftBridge.reviewCheck(draftId)
    if (!checked.ok) {
      setError(reviewError(checked.failure))
      return
    }
    setView(checked.value)
    setArmDiscard(false)
  }

  function closeView() {
    if (view !== null) void draftBridge.reviewEnd(view.draftId)
    setView(null)
    setArmDiscard(false)
    loadHandles()
  }

  async function discardCart() {
    if (view === null) return
    const result = await draftBridge.reviewDiscard(view.draftId)
    if (!result.ok) {
      setError(reviewError(result.failure))
      return
    }
    setView(null)
    setArmDiscard(false)
    setDisposed('review.discardDone')
    loadHandles()
  }

  function exit() {
    if (view !== null) void draftBridge.reviewEnd(view.draftId)
    onBack()
  }

  if (phase === 'auth') {
    return (
      <section className="card auth-card">
        <span className="icon-tile icon-tile-teal"><LockIcon className="size-6" /></span>
        <h1 className="screen-title">{t('review.title')}</h1>
        <p className="text-pm-fg-soft">{t('review.entryNote')}</p>
        {error && <Notice tone="error" message={t(error)} />}
        <form className="grid gap-4" autoComplete="off" onSubmit={submit}>
          <Field name="review-email" className="form-field" disabled={pending}>
            <FieldLabel>{t('signIn.email')}</FieldLabel>
            <Input className="text-control text-ltr" type="email" autoCapitalize="none" autoComplete="off"
              spellCheck={false} enterKeyHint="next" maxLength={INPUT_LIMITS.email}
              placeholder={t('account.emailPlaceholder')} value={email} onValueChange={setEmail} required />
            <FieldError match="valueMissing">{t('signIn.emailRequired')}</FieldError>
          </Field>
          <Field name="review-password" className="form-field" disabled={pending}>
            <FieldLabel>{t('signIn.password')}</FieldLabel>
            <PasswordInput className="text-group" autoComplete="off" value={password}
              onValueChange={setPassword} visible={visible} onVisibleChange={setVisible} required>
              <PasswordInputControl className="text-control" dir="ltr" spellCheck={false}
                maxLength={INPUT_LIMITS.password} enterKeyHint="go" data-agent-secret="" />
              <PasswordInputToggle className="input-action" aria-label={t('signIn.showPassword')}>
                {(state) => state.visible ? <EyeOffIcon className="size-5" /> : <EyeIcon className="size-5" />}
              </PasswordInputToggle>
            </PasswordInput>
            <FieldError match="valueMissing">{t('signIn.passwordRequired')}</FieldError>
          </Field>
          <Button className="action action-primary mt-1" type="submit" disabled={pending}>
            {pending && <LoaderCircleIcon className="spinner size-5" />}
            {t(pending ? 'common.working' : 'review.signIn')}
          </Button>
          <Button className="action action-secondary" type="button" disabled={pending} onClick={exit}>
            {t('account.back')}
          </Button>
        </form>
      </section>
    )
  }

  if (view !== null) {
    return (
      <section className="card pos-card pos-receipt" aria-labelledby="review-view-heading">
        <div className="pos-receipt-head">
          <span className="pos-demo-tag">{t('review.viewTitle')}</span>
          <h2 id="review-view-heading" className="text-lg font-semibold">
            {t('review.revision')} <bdi dir="ltr">{view.revision}</bdi>
          </h2>
          <span className="pos-item-meta">
            {t('review.expires')} <bdi dir="ltr">{new Date(view.expiresAt).toISOString()}</bdi>
          </span>
        </div>
        <Notice tone="info" message={t('review.readonly')} />
        {disposed && <Notice tone="success" message={t(disposed)} />}
        <ul className="pos-receipt-lines">
          {view.lines.map((line) => (
            <li key={line.itemId} className="pos-line">
              <span><bdi dir="ltr">{line.itemId}</bdi> × {line.quantity}</span>
              <Kwd value={line.price} />
            </li>
          ))}
        </ul>
        {armDiscard ? (
          <div className="grid gap-3">
            <Notice tone="warning" message={t('review.discardConfirm')} />
            <div className="draft-actions">
              <Button className="action action-primary" onClick={() => void discardCart()}>
                {t('review.discardYes')}
              </Button>
              <Button className="action action-secondary" onClick={() => setArmDiscard(false)}>
                {t('common.cancel')}
              </Button>
            </div>
          </div>
        ) : (
          <div className="draft-actions">
            <Button className="action action-primary" onClick={() => setArmDiscard(true)}>
              {t('review.discard')}
            </Button>
            <Button className="action action-secondary" onClick={closeView}>{t('review.close')}</Button>
          </div>
        )}
      </section>
    )
  }

  if (handles === null) return <BootScreen message="review.checking" />

  return (
    <section className="card account-panel" aria-labelledby="review-list-heading">
      <h1 id="review-list-heading" className="screen-title">{t('review.handles')}</h1>
      {error && <Notice tone="error" message={t(error)} />}
      {handles.length === 0 ? (
        <p className="text-pm-fg-soft">{t('review.empty')}</p>
      ) : (
        <ul className="pos-rows">
          {handles.map((entry) => (
            <li key={entry.draftId} className="pos-row">
              <div className="pos-item-main">
                <p className="pos-item-name">{t('review.revision')} <bdi dir="ltr">{entry.revision}</bdi></p>
                <SealDate value={entry.sealedAt} />
              </div>
              <Button className="action action-secondary" onClick={() => void openCart(entry.draftId)}>
                {t('review.openCart')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="account-secondary-actions">
        <Button className="action action-ink" onClick={exit}>{t('account.back')}</Button>
      </div>
    </section>
  )
}
