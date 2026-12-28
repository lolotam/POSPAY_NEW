import { Button } from '@ui-sdk/react/button'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { accountBridge, supportsAccount, type LinkKind } from './api/account'
import type { BridgeResult } from './api/bridge'
import { AccountHome } from './features/account/AccountHome'
import { PublicAccountScreen, type PublicScreen } from './features/account/PublicAccountScreen'
import { accountError } from './features/account/useAccountTask'
import { AuthHero } from './features/auth/AuthHero'
import { SetupScreen } from './features/auth/SetupScreen'
import { SignInScreen } from './features/auth/SignInScreen'
import { BootScreen } from './features/shell/BootScreen'
import { Brand, BrandStripe } from './features/shell/Brand'
import { DisplayControls } from './features/shell/DisplayControls'
import { Notice } from './features/shell/Notice'
import { I18nProvider, useI18n } from './i18n'
import type { Locale } from './i18n/locale'
import type { MessageKey } from './i18n/messages/en'
import { SessionProvider, useSession } from './session'
import { ThemeProvider } from './theme/ThemeProvider'

function ConfiguredScreen({ dismissed, dismiss, success, onSuccess, preferencePending }: {
  dismissed: boolean
  dismiss: () => void
  success: MessageKey | null
  onSuccess: (message: MessageKey | null) => void
  preferencePending: boolean
}) {
  const { t } = useI18n()
  const { controller, snapshot: { phase } } = useSession()
  const [form, setForm] = useState<PublicScreen | null>(null)
  const [link, setLink] = useState<BridgeResult<LinkKind> | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let current = true
    if (!dismissed) void accountBridge.pendingLink().then((result) => { if (current) setLink(result) })
    return () => { current = false }
  }, [attempt, dismissed])

  if (!dismissed && !link) return <BootScreen message="boot.status" />
  if (!dismissed && link && !link.ok) return (
    <div className="card account-panel">
      <Notice tone="error" message={t(accountError(link.failure))} />
      <Button className="action action-primary justify-self-start" onClick={() => {
        setLink(null)
        setAttempt((next) => next + 1)
      }}>{t('common.checkAgain')}</Button>
    </div>
  )

  const kind = !dismissed && link?.ok && link.value !== 'none' ? link.value : null
  const authenticated = phase === 'authenticated'
  if (authenticated && !kind) return <AccountHome preferencePending={preferencePending} />
  const screen = kind ?? form
  return (
    <div className="auth-layout">
      <AuthHero />
      {screen ? (
        <PublicAccountScreen key={screen} screen={screen} onBack={() => {
          setForm(null)
          if (kind) dismiss()
        }} onDone={(message) => {
          setForm(null)
          onSuccess(message)
          if (kind) dismiss()
          if (authenticated) void controller.signOut()
        }} />
      ) : <SignInScreen success={success} onSignedIn={() => onSuccess(null)} onRegister={() => { onSuccess(null); setForm('register') }}
        onForgot={() => { onSuccess(null); setForm('forgot') }} />}
    </div>
  )
}

function MobileShell() {
  const { t, locale, setLocale } = useI18n()
  const { controller, snapshot } = useSession()
  const { inactive, phase, busy } = snapshot
  const waiting = inactive || phase === 'booting' || busy === 'status' || busy === 'logout'
  const ready = !waiting && (phase === 'signedOut' || phase === 'authenticated')
  const configured = ready && supportsAccount()
  const screen = waiting ? 'progress' : configured ? phase : 'setup'
  const previousScreen = useRef(screen)
  const mainRef = useRef<HTMLElement>(null)
  const publicLocale = useRef(locale)
  const preferenceWrite = useRef(false)
  const [preferencePending, setPreferencePending] = useState(false)
  const [preferenceError, setPreferenceError] = useState(false)
  const [linkRevision, setLinkRevision] = useState(0)
  const [dismissed, setDismissed] = useState(false)
  const [success, setSuccess] = useState<MessageKey | null>(null)

  useLayoutEffect(() => {
    if (previousScreen.current === screen) return
    previousScreen.current = screen
    if (screen !== 'progress' && document.activeElement === document.body) mainRef.current?.focus()
  }, [screen])

  useLayoutEffect(() => {
    if (phase === 'signedOut') setLocale(publicLocale.current)
  }, [phase, setLocale])

  useEffect(() => {
    function onLink() {
      setSuccess(null)
      setDismissed(false)
      setLinkRevision((revision) => revision + 1)
    }
    document.addEventListener('pospay-link-change', onLink)
    return () => document.removeEventListener('pospay-link-change', onLink)
  }, [])

  async function changeLanguage(next: Locale) {
    if (phase !== 'authenticated') {
      publicLocale.current = next
      setLocale(next)
      return
    }
    if (!configured || preferenceWrite.current) return
    const capture = controller.capture()
    if (!capture()) return
    preferenceWrite.current = true
    setPreferencePending(true)
    setPreferenceError(false)
    const result = await accountBridge.run({ action: 'preferences', input: { language: next } })
    preferenceWrite.current = false
    setPreferencePending(false)
    if (!capture()) return
    if (result.ok) setLocale(next)
    else if (result.failure === 'session-ended') void controller.revalidate()
    else setPreferenceError(true)
  }

  return (
    <div className="app-shell">
      <a href="#main" className="skip-link">{t('common.skip')}</a>
      <header className="app-header">
        <div className="header-inner safe-inline">
          <Brand />
          <DisplayControls onLocaleChange={(next) => void changeLanguage(next)} localeDisabled={preferencePending || (phase === 'authenticated' && !configured)} />
        </div>
        <BrandStripe />
      </header>
      <main className="app-main safe-inline" id="main" tabIndex={-1} ref={mainRef}>
        {configured && (
          <aside className="demo-banner" aria-label={t('demo.title')}>
            <strong>{t('demo.title')}</strong><span>{t('demo.warning')}</span>
          </aside>
        )}
        {configured && phase === 'authenticated' && preferenceError && (
          <Notice tone="error" className="mb-4" message={t('workspace.languageFailed')} />
        )}
        {waiting ? (
          <BootScreen message={busy === 'logout' ? 'session.signingOut' : phase === 'booting' ? 'boot.status' : 'verification.checking'} />
        ) : configured ? (
          <ConfiguredScreen key={linkRevision} dismissed={dismissed} dismiss={() => setDismissed(true)}
            success={success} onSuccess={setSuccess} preferencePending={preferencePending} />
        ) : (
          <div className="auth-layout">
            <AuthHero compact />
            <SetupScreen reasonOverride={ready ? 'bridge-unavailable' : undefined} />
          </div>
        )}
      </main>
      <footer className="app-footer safe-inline">
        <span><bdi dir="ltr">PosPay</bdi></span>
        {configured && <span>{t('demo.title')}</span>}
      </footer>
    </div>
  )
}

export default function App() {
  return (
    <I18nProvider>
      <ThemeProvider>
        <SessionProvider>
          <MobileShell />
        </SessionProvider>
      </ThemeProvider>
    </I18nProvider>
  )
}
