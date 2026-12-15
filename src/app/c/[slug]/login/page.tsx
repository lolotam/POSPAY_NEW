'use client'

import { useState, useEffect, useRef, Suspense, use } from 'react'
import { useTranslations } from 'next-intl'
import { LanguageSwitch } from '@/components/i18n/LanguageSwitch'
import { signIn } from 'next-auth/react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useCallback } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { Mail, Lock, Loader2, CheckCircle, Eye, EyeOff, LogIn } from 'lucide-react'
import { STAFF_REMINDER_DESTINATION } from '@/lib/staff-documents/notification-copy'
import { Logo } from '@/components/ui/logo'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Label } from '@ui-sdk/react/label'
import { InstallPromptPopup } from '@/components/ui/install-prompt-popup'
import { broadcastAuthEvent } from '@/lib/auth/events'

// Browser theme colour for the login page: PosPay ink
const THEME_COLOR = '#182033'

// Company logo display — shows uploaded logo or initials fallback
function CompanyLogo({
  logoUrl,
  name,
  size = 80,
  variant = 'dark',
}: {
  logoUrl: string | null
  name: string
  size?: number
  variant?: 'dark' | 'light'
}) {
  if (logoUrl) {
    return (
      <Image
        src={logoUrl}
        alt={`${name} logo`}
        width={size}
        height={size}
        className="rounded-2xl object-contain"
        // A logo saved before the CDN move may sit on another host; the image
        // optimizer would refuse it and break the login page.
        unoptimized
      />
    )
  }

  const initials = name
    .split(/\s+/)
    .map(w => w[0])
    .join('')
    .toUpperCase()
    .slice(0, 2)

  const bgClass = variant === 'dark'
    ? 'dark bg-pp-fg/10 border-pp-fg/20 text-pp-fg'
    : 'bg-pp-surface-2 border-pp-border text-pp-fg'

  return (
    <div
      className={`rounded-2xl backdrop-blur-sm border flex items-center justify-center font-bold ${bgClass}`}
      style={{ width: size, height: size, fontSize: size * 0.35 }}
    >
      {initials || 'CO'}
    </div>
  )
}

function CompanyLoginForm({ slug }: { slug: string }) {
  const t = useTranslations('auth')
  const router = useRouter()
  const searchParams = useSearchParams()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [checkingSession, setCheckingSession] = useState(true)
  const [companyName, setCompanyName] = useState<string>('')
  const [companyLogo, setCompanyLogo] = useState<string | null>(null)
  const [businessType, setBusinessType] = useState<string>('retail')
  const [accountUser, setAccountUser] = useState<{ name: string; email: string } | null>(null)
  const [transferring, setTransferring] = useState(false)
  const transferHandled = useRef(false)

  // A reminder of the staff file sends the person to the protected entry of
  // the file of the company. The destination is accepted only when it is the
  // fixed one, and the company it names is verified against the session
  // before the screen of the file opens.
  const staffDestination =
    searchParams.get('destination') === STAFF_REMINDER_DESTINATION
      ? searchParams.get('company')
      : null

  // Station 4.13, P2-10: EVERY way into the company decides the destination
  // the same way: a session that is already open, a transfer from the
  // account and the login with the password all end at the file of the
  // staff when the link of the reminder asked for it.
  const destinationAfterLogin = useCallback(async (): Promise<string> => {
    const dashboard = `/c/${slug}/dashboard`
    if (!staffDestination) return dashboard

    try {
      const response = await fetch('/api/auth/session')
      const session = response.ok ? await response.json() : null
      const tenantId = session?.user?.tenantId
      if (typeof tenantId === 'string' && tenantId === staffDestination) {
        return `/c/${slug}/hr/staff-documents`
      }
    } catch {
      // The screen of the company is the answer when the session cannot be read.
    }

    return dashboard
  }, [slug, staffDestination])

  useEffect(() => {
    // Fetch company info (public endpoint)
    fetch(`/api/c/${slug}/public-info`)
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (data?.name) setCompanyName(data.name)
        if (data?.logoUrl) setCompanyLogo(data.logoUrl)
        if (data?.businessType) setBusinessType(data.businessType)
      })
      .catch(() => {})

    // Check for transfer token in the URL fragment (from account portal "Open Company").
    // The fragment is never sent to servers or logged; the token is single use, so scrub it
    // from the address bar first and guard against a strict-mode double effect run.
    const transfer = new URLSearchParams(window.location.hash.slice(1)).get('transfer')
    // A strict-mode re-run sees the scrubbed URL: stop here instead of starting another flow.
    if (transferHandled.current) return
    if (transfer) {
      transferHandled.current = true
      window.history.replaceState(null, '', window.location.pathname + window.location.search)
      setCheckingSession(true)
      signIn('transfer', { transferToken: transfer, redirect: false })
        .then(result => {
          if (result?.error) {
            setError(t('companyLogin.transferFailed'))
            setCheckingSession(false)
          } else {
            broadcastAuthEvent('login', 'company')
            // Full page navigation ensures server layout runs with fresh session
            window.location.href = `/c/${slug}/dashboard`
          }
        })
        .catch(() => {
          setError(t('companyLogin.transferFailed'))
          setCheckingSession(false)
        })
      return
    }

    // Check if already logged into this company
    const isExplicitLogout = searchParams.get('logout') === 'true' || searchParams.get('offline') === '1'
    // A session the server ended (a revoke, a deactivation, a password change) is
    // not a logout the person asked for: the page must not open a new company
    // session from the account session by itself. The person signs in again.
    const isRevoked = searchParams.get('reason') === 'revoked'

    fetch('/api/auth/session')
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        // A session the server ended answers with a user whose id is empty,
        // whatever the address says: the page must not open a new company
        // session from the account session by itself in that case.
        const endedByServer = Boolean(data?.user) && !data.user.id
        if (data?.user?.tenantSlug === slug && !isExplicitLogout && !endedByServer) {
          // Station 4.13, P2-10: the session that is already open ends at
          // the same destination as the login with the password.
          destinationAfterLogin().then((destination) => router.push(destination))
        } else {
          // Skip auto-transfer if user explicitly logged out or the session was revoked
          if (isExplicitLogout || isRevoked || endedByServer) {
            setCheckingSession(false)
            return
          }

          // Check if user has an account session — auto-transfer to avoid extra click
          fetch('/api/account-auth/session')
            .then(res => res.ok ? res.json() : null)
            .then(async (accountData) => {
              if (accountData?.user?.id) {
                // Auto-transfer: seamlessly create company session
                try {
                  const transferRes = await fetch('/api/account-auth/transfer', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ tenantSlug: slug }),
                  })
                  if (transferRes.ok) {
                    const { transferToken } = await transferRes.json()
                    const result = await signIn('transfer', { transferToken, redirect: false })
                    if (!result?.error) {
                      broadcastAuthEvent('login', 'company')
                      // Station 4.13, P2-10: the transfer from the account
                      // ends at the same destination as the login with the
                      // password.
                      window.location.href = searchParams.get('offline') === '1' ? `/c/${slug}/pos` : await destinationAfterLogin()
                      return
                    }
                  }
                } catch { /* fall through to manual login */ }

                // Auto-transfer failed — show "Continue as" button as fallback
                setAccountUser({
                  name: accountData.user.name || accountData.user.email,
                  email: accountData.user.email,
                })
              }
              setCheckingSession(false)
            })
            .catch(() => setCheckingSession(false))
        }
      })
      .catch(() => setCheckingSession(false))
  }, [router, slug, searchParams, t, destinationAfterLogin])

  // Inject PWA manifest + theme-color + service worker
  useEffect(() => {
    // Manifest link
    let manifestLink = document.querySelector('link[rel="manifest"]') as HTMLLinkElement | null
    if (!manifestLink) {
      manifestLink = document.createElement('link')
      manifestLink.rel = 'manifest'
      document.head.appendChild(manifestLink)
    }
    manifestLink.href = `/api/c/${slug}/manifest.json`

    // Theme color
    let themeMeta = document.querySelector('meta[name="theme-color"]') as HTMLMetaElement | null
    if (!themeMeta) {
      themeMeta = document.createElement('meta')
      themeMeta.name = 'theme-color'
      document.head.appendChild(themeMeta)
    }
    themeMeta.content = THEME_COLOR

    // Service worker
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => {})
    }

    return () => {
      manifestLink?.remove()
      themeMeta?.remove()
    }
  }, [slug, businessType])

  const registered = searchParams.get('registered') === 'true'
  const invited = searchParams.get('invited') === 'true'


  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setLoading(true)
    setError('')

    try {
      const result = await signIn('credentials', {
        ...(searchParams.get('offline') === '1' ? { offlineDeviceId: localStorage.getItem('pospay-register:' + slug) ?? '' } : {}),
        email,
        password,
        tenantSlug: slug,
        redirect: false,
      })

      if (result?.error) {
        // Every refusal of the provider reads the same: a missing account, a
        // wrong password, an inactive staff row and an account without access
        // to this company are the same answer.
        setError(t('companyLogin.invalidCredentials'))
        setLoading(false)
      } else {
        broadcastAuthEvent('login', 'company')
        // Full page navigation ensures server layout runs with fresh session
        window.location.href = searchParams.get('offline') === '1' ? `/c/${slug}/pos` : await destinationAfterLogin()
      }
    } catch {
      setError(t('common.genericError'))
      setLoading(false)
    }
  }

  if (checkingSession) {
    return <LoginFallback />
  }

  const displayName = companyName || slug
  const businessLabel = businessType.replace('_', ' ')

  return (
    <div className="min-h-dvh flex flex-col lg:flex-row bg-pp-bg text-pp-fg">
      {/* Brand panel (desktop): ink band with the PosPay mark and the company */}
      <aside className="hidden lg:flex lg:w-[46%] xl:w-1/2 relative overflow-hidden dark bg-[#182033] text-pp-fg">
        <div
          aria-hidden="true"
          className="absolute inset-0 opacity-[0.06]"
          style={{ backgroundImage: 'radial-gradient(circle at 1px 1px, white 1px, transparent 0)', backgroundSize: '28px 28px' }}
        />
        <div aria-hidden="true" className="absolute -bottom-40 -end-40 w-[28rem] h-[28rem] rounded-full bg-pp-accent opacity-20 blur-3xl" />

        <div className="relative z-10 flex flex-col justify-between p-10 xl:p-14 w-full">
          <div className="animate-auth-slide-left">
            <Logo variant="full" size={36} onDark subtitle={t('common.businessPortal')} />
          </div>

          <div className="flex flex-col items-start animate-auth-fade-in max-w-md">
            <CompanyLogo logoUrl={companyLogo} name={displayName} size={88} variant="dark" />
            <h1 className="text-pp-2xl xl:text-pp-3xl font-bold mt-6 leading-tight">{displayName}</h1>
            <p className="text-pp-md mt-2 text-pp-fg-soft">{t('common.businessPortal')}</p>
            <span className="mt-5 inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-pp-fg/10 border border-pp-fg/20 text-pp-fg text-pp-sm">
              <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-pp-accent" />
              <span className="capitalize">{businessLabel}</span>
            </span>
          </div>

          <p className="text-pp-fg-muted text-pp-sm animate-auth-fade-in">
            {t('companyLogin.needAccess')}
          </p>
        </div>
      </aside>

      {/* Form panel */}
      <main className="flex-1 flex flex-col items-center justify-center px-4 py-8 sm:px-8 sm:py-12">
        {/* A signed-out visitor picks the language here; it is kept in a cookie. */}
        <div className="mb-4 flex w-full max-w-[420px] justify-end">
          <LanguageSwitch />
        </div>
        <div className="w-full max-w-[420px] animate-auth-fade-in">
          {/* Phone and tablet header: PosPay mark, then the company */}
          <div className="lg:hidden flex flex-col items-center gap-5 mb-6">
            <Logo variant="full" size={32} subtitle={t('common.businessPortal')} />
            <div className="flex items-center gap-3">
              <CompanyLogo logoUrl={companyLogo} name={displayName} size={48} variant="light" />
              <div className="text-start">
                <p className="text-pp-lg font-bold text-pp-fg leading-tight">{displayName}</p>
                <p className="text-pp-sm text-pp-fg-muted capitalize">{businessLabel}</p>
              </div>
            </div>
          </div>

          <div className="glass-card p-6 sm:p-8">
            <div className="mb-6">
              <h2 className="text-pp-xl font-bold text-pp-fg">{t('companyLogin.title')}</h2>
              <p className="hidden lg:block text-pp-sm text-pp-fg-muted mt-1">{displayName}</p>
            </div>

            {invited && (
              <div role="status" className="mb-5 p-4 bg-pp-info-soft border border-pp-info/30 rounded-pp-md flex items-start gap-3 animate-message-in">
                <CheckCircle className="text-pp-info flex-shrink-0 mt-0.5" size={20} />
                <div>
                  <p className="text-pp-fg font-medium">{t('companyLogin.invitedTitle')}</p>
                  <p className="text-pp-fg-soft text-pp-sm">{t('companyLogin.invitedBody')}</p>
                </div>
              </div>
            )}

            {registered && (
              <div role="status" className="mb-5 p-4 bg-pp-success-soft border border-pp-success/30 rounded-pp-md flex items-start gap-3 animate-message-in">
                <CheckCircle className="text-pp-success flex-shrink-0 mt-0.5" size={20} />
                <div>
                  <p className="text-pp-fg font-medium">{t('companyLogin.registeredTitle')}</p>
                  <p className="text-pp-fg-soft text-pp-sm">{t('companyLogin.registeredBody')}</p>
                </div>
              </div>
            )}

            {error && (
              <div role="alert" className="mb-5 p-4 bg-pp-danger-soft border border-pp-danger/30 rounded-pp-md animate-message-in">
                <p className="text-pp-danger text-pp-sm">{error}</p>
              </div>
            )}

            {/* Quick login via account session */}
            {accountUser && (
              <div className="mb-6">
                <Button
                  type="button"
                  data-variant="secondary"
                  disabled={transferring}
                  onClick={async () => {
                    setTransferring(true)
                    setError('')
                    try {
                      const transferRes = await fetch('/api/account-auth/transfer', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ tenantSlug: slug }),
                      })

                      if (!transferRes.ok) {
                        // The transfer failed. The reason stays in the console
                        // and the screen reads one sentence.
                        const err = await transferRes.json()
                        console.error('Transfer failed:', err?.error)
                        throw new Error('transfer failed')
                      }

                      const { transferToken } = await transferRes.json()
                      const result = await signIn('transfer', { transferToken, redirect: false })

                      if (result?.error) {
                        throw new Error('sign in failed')
                      }

                      broadcastAuthEvent('login', 'company')
                      // Full page navigation ensures server layout runs with fresh session
                      window.location.href = `/c/${slug}/dashboard`
                    } catch {
                      setError(t('companyLogin.transferFailed'))
                      setTransferring(false)
                    }
                  }}
                  className="w-full h-auto min-h-[48px] gap-3 text-pp-md font-medium shadow-sm bg-pp-accent-soft text-pp-accent-soft-fg border border-pp-accent/40 hover:bg-pp-accent-soft hover:brightness-95 hover:border-pp-accent active:bg-pp-accent-soft"
                >
                  {transferring ? (
                    <>
                      <Loader2 size={18} className="animate-spin" />
                      {t('companyLogin.signingIn')}
                    </>
                  ) : (
                    <>
                      <LogIn size={18} className="rtl:-scale-x-100" />
                      {t('companyLogin.continueAs', { name: accountUser.name })}
                    </>
                  )}
                </Button>
                <div className="relative my-5">
                  <div className="absolute inset-0 flex items-center">
                    <div className="w-full border-t border-pp-border" />
                  </div>
                  <div className="relative flex justify-center text-pp-sm">
                    <span className="px-3 bg-pp-surface text-pp-fg-muted">{t('companyLogin.orSignInWithEmail')}</span>
                  </div>
                </div>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-5">
              <div>
                <Label htmlFor="email" className="block text-pp-sm font-medium text-pp-fg-soft mb-2">
                  {t('common.emailAddress')}
                </Label>
                <div className="relative">
                  <Mail className="absolute start-3 top-1/2 -translate-y-1/2 text-pp-fg-muted pointer-events-none" size={18} />
                  <Input
                    id="email"
                    name="email"
                    type="email"
                    placeholder={t('companyLogin.emailPlaceholder')}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    autoComplete="email"
                    className="auth-input"
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="password" className="block text-pp-sm font-medium text-pp-fg-soft mb-2">
                  {t('common.password')}
                </Label>
                <div className="relative">
                  <Lock className="absolute start-3 top-1/2 -translate-y-1/2 text-pp-fg-muted pointer-events-none" size={18} />
                  <Input
                    id="password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    placeholder={t('companyLogin.passwordPlaceholder')}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    autoComplete="current-password"
                    className="auth-input"
                    style={{ paddingInlineEnd: '3rem' }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? t('common.hidePassword') : t('common.showPassword')}
                    className="absolute end-0.5 top-1/2 -translate-y-1/2 w-[44px] h-[44px] flex items-center justify-center rounded-pp-md text-pp-fg-muted hover:text-pp-fg focus-visible:outline-2 focus-visible:outline-pp-ring transition-colors"
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>

              <div className="flex justify-end">
                <Link
                  href={`/c/${slug}/forgot-password`}
                  className="inline-flex items-center min-h-[44px] xl:min-h-0 text-pp-sm font-medium text-pp-accent hover:text-pp-accent-hover hover:underline"
                >
                  {t('companyLogin.forgotPassword')}
                </Link>
              </div>

              <Button
                type="submit"
                disabled={loading}
                data-variant="primary"
                className="w-full h-auto min-h-[48px] gap-2 text-pp-md font-semibold shadow-sm bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
              >
                {loading ? (
                  <>
                    <Loader2 size={20} className="animate-spin" />
                    {t('companyLogin.signingIn')}
                  </>
                ) : (
                  t('companyLogin.signIn')
                )}
              </Button>
            </form>

            {/* PWA Install Prompt */}
            <InstallPromptPopup />

            <div className="mt-6 pt-5 border-t border-pp-border space-y-2 text-center">
              <p className="text-pp-fg-soft text-pp-sm">
                {t('companyLogin.noAccess')}{' '}
                <Link
                  href={`/c/${slug}/setup`}
                  className="inline-flex items-center min-h-[44px] xl:min-h-0 text-pp-accent hover:text-pp-accent-hover hover:underline font-medium"
                >
                  {t('companyLogin.companySetup')}
                </Link>
              </p>
              <p className="text-pp-fg-muted text-pp-xs">
                {t('companyLogin.manageMultiple')}{' '}
                <Link href="/login" className="inline-flex items-center min-h-[44px] xl:min-h-0 text-pp-fg-soft hover:text-pp-fg underline">
                  {t('companyLogin.accountPortal')}
                </Link>
              </p>
            </div>
          </div>

          {/* Security badge */}
          <div className="mt-6 flex items-center justify-center gap-2 text-pp-fg-muted animate-auth-fade-in-delay">
            <Lock size={14} />
            <span className="text-pp-xs">{t('forgotPassword.companySecured')}</span>
          </div>
          <p className="lg:hidden mt-4 text-center text-pp-xs text-pp-fg-muted">
            {t('companyLogin.needAccess')}
          </p>
        </div>
      </main>
    </div>
  )
}

function LoginFallback() {
  const t = useTranslations('auth')
  return (
    <div className="min-h-dvh flex items-center justify-center bg-pp-bg">
      <div role="status" className="flex items-center gap-3">
        <Loader2 size={24} className="animate-spin text-pp-accent" />
        <span className="text-pp-fg-soft">{t('companyLogin.loading')}</span>
      </div>
    </div>
  )
}

export default function CompanyLoginPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params)
  return (
    <Suspense fallback={<LoginFallback />}>
      <CompanyLoginForm slug={slug} />
    </Suspense>
  )
}
