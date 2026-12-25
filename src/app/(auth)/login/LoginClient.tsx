'use client'

import { useState, useEffect, Suspense } from 'react'
import { signIn } from 'next-auth/react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import Image from 'next/image'
import { useTranslations } from 'next-intl'
import {
  Mail, Lock, Loader2, CheckCircle, Eye, EyeOff,
  ShieldCheck, BarChart3, Zap, Users, Sparkles,
} from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Label } from '@ui-sdk/react/label'
import { Input } from '@ui-sdk/react/input'
import { Logo } from '@/components/ui/logo'
import { broadcastAuthEvent } from '@/lib/auth/events'

// 16px on mobile prevents iOS Safari auto-zoom on focus; 44px minimum touch target.
const inputClass =
  'w-full h-auto min-h-[44px] ps-11 pe-4 py-3 rounded-xl border border-white/20 bg-white/10 text-[16px] md:text-sm text-white placeholder:text-slate-300/60 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-amber-400 focus-visible:border-amber-300/80 focus-visible:bg-white/15 transition-colors'

const passwordInputClass = `${inputClass} pe-14`

function LoginForm() {
  const t = useTranslations('auth')
  const router = useRouter()
  const searchParams = useSearchParams()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [checkingSession, setCheckingSession] = useState(true)

  useEffect(() => {
    fetch('/api/account-auth/session')
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (data?.user?.id) {
          router.push('/account')
        } else {
          setCheckingSession(false)
        }
      })
      .catch(() => setCheckingSession(false))
  }, [router])

  const registered = searchParams.get('registered') === 'true'

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setLoading(true)
    setError('')

    try {
      const result = await signIn('credentials', {
        email,
        password,
        redirect: false,
      })

      if (result?.error) {
        // Every refusal of the provider reads the same: a missing account, a
        // wrong password and a deactivated account are the same answer, and
        // the reason never reaches the screen.
        setError(t('accountLogin.invalidCredentials'))
        setLoading(false)
      } else {
        broadcastAuthEvent('login', 'account')
        router.push('/account')
        router.refresh()
      }
    } catch {
      setError(t('common.genericError'))
      setLoading(false)
    }
  }

  if (checkingSession) {
    return <LoginFallback />
  }

  const features = [
    { icon: Sparkles, label: t('accountLogin.featuresAnalytics'), desc: t('accountLogin.featuresAnalyticsBody') },
    { icon: Zap, label: t('accountLogin.featuresSync'), desc: t('accountLogin.featuresSyncBody') },
    { icon: Users, label: t('accountLogin.featuresUsers'), desc: t('accountLogin.featuresUsersBody') },
    { icon: BarChart3, label: t('accountLogin.featuresAll'), desc: t('accountLogin.featuresAllBody') },
  ]

  const stats = [
    { value: '4', label: t('accountLogin.statBusinessTypes') },
    { value: '100%', label: t('accountLogin.statDataIsolation') },
    { value: '99.9%', label: t('accountLogin.statUptime') },
  ]

  return (
    <div className="relative min-h-dvh w-full overflow-hidden flex flex-col justify-between text-white">
      {/* Full-bleed Kuwait Twilight architectural backdrop */}
      <Image
        src="/images/login-kuwait-twilight.jpg"
        alt=""
        fill
        priority
        sizes="100vw"
        quality={88}
        className="object-cover object-center"
      />
      {/* Directional twilight scrim for WCAG AA contrast across light & dark regions */}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-br from-slate-950/80 via-slate-950/45 to-slate-950/75"
      />

      {/* Top brand lockup (LanguageSwitch is rendered once by AuthLayout at top-3 end-3) */}
      <header className="relative z-10 flex items-center justify-between px-5 pt-4 sm:px-8 sm:pt-6 lg:px-12">
        <Logo variant="full" size={40} onDark subtitle={t('common.pointOfSaleSystem')} />
      </header>

      {/* Main asymmetric layout: brand story + floating frosted glass card (bottom sheet on mobile) */}
      <div className="relative z-10 flex-1 flex items-end sm:items-center justify-center px-0 pt-6 sm:px-6 sm:py-8 lg:px-12">
        <div className="w-full max-w-6xl grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,430px)] items-center gap-6 lg:gap-12">
          {/* Brand story & highlights */}
          <section className="px-5 sm:px-0 max-w-xl">
            <h1 className="text-2xl sm:text-4xl xl:text-5xl font-extrabold leading-tight tracking-tight text-white drop-shadow-sm">
              {t('accountLogin.heroTitleLead')}{' '}
              <span className="text-amber-300">
                {t('accountLogin.heroTitleAccent')}
              </span>
            </h1>
            <p className="hidden sm:block mt-3 text-base lg:text-lg text-slate-200/90 leading-relaxed max-w-lg">
              {t('accountLogin.heroBody')}
            </p>

            {/* Frosted feature chips */}
            <div className="hidden md:grid grid-cols-2 gap-3 mt-7">
              {features.map((f) => (
                <div
                  key={f.label}
                  className="flex items-start gap-3 rounded-2xl border border-white/15 bg-slate-950/45 p-3.5 backdrop-blur-md"
                >
                  <f.icon size={18} className="mt-0.5 shrink-0 text-amber-300" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white">{f.label}</p>
                    <p className="text-xs text-slate-300/85 mt-0.5">{f.desc}</p>
                  </div>
                </div>
              ))}
            </div>

            {/* Stats strip */}
            <div className="hidden lg:flex items-center gap-7 mt-8 pt-6 border-t border-white/15">
              {stats.map((stat, i) => (
                <div key={stat.label} className="flex items-center gap-3">
                  {i > 0 && <div className="h-8 w-px bg-white/20" aria-hidden="true" />}
                  <div className={i > 0 ? 'ps-3' : ''}>
                    <p className="text-xl font-extrabold tabular-nums text-white">{stat.value}</p>
                    <p className="text-xs text-slate-300/85">{stat.label}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Floating frosted glass form (anchored bottom sheet on phone, floating card on tablet/desktop) */}
          <section className="w-full sm:max-w-md sm:mx-auto lg:max-w-none">
            <div className="rounded-t-3xl sm:rounded-3xl border border-white/20 border-b-0 sm:border-b bg-slate-950/60 p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:p-8 shadow-2xl shadow-black/50 backdrop-blur-2xl">
              <div className="mb-6">
                <h2 className="text-2xl font-extrabold tracking-tight text-white">
                  {t('accountLogin.title')}
                </h2>
                <p className="mt-1 text-sm text-slate-300/85">
                  {t('accountLogin.subtitle')}
                </p>
              </div>

              {registered && (
                <div
                  role="status"
                  className="mb-5 flex items-start gap-3 rounded-xl border border-emerald-400/35 bg-emerald-500/15 p-3.5"
                >
                  <CheckCircle className="mt-0.5 shrink-0 text-emerald-300" size={18} aria-hidden="true" />
                  <div>
                    <p className="text-sm font-semibold text-emerald-200">
                      {t('accountLogin.registeredTitle')}
                    </p>
                    <p className="text-xs text-emerald-200/85 mt-0.5">
                      {t('accountLogin.registeredBody')}
                    </p>
                  </div>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="mb-5 rounded-xl border border-rose-400/35 bg-rose-500/15 p-3.5"
                >
                  <p className="text-sm font-medium text-rose-200">{error}</p>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <Label htmlFor="email" className="mb-1.5 block text-sm font-medium text-slate-200">
                    {t('common.emailAddress')}
                  </Label>
                  <div className="relative">
                    <Mail
                      className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 text-slate-300/70"
                      size={18}
                      aria-hidden="true"
                    />
                    <Input
                      id="email"
                      name="email"
                      type="email"
                      dir="ltr"
                      autoComplete="email"
                      placeholder={t('accountLogin.emailPlaceholder')}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                      className={inputClass}
                    />
                  </div>
                </div>

                <div>
                  <Label htmlFor="password" className="mb-1.5 block text-sm font-medium text-slate-200">
                    {t('common.password')}
                  </Label>
                  <div className="relative">
                    <Lock
                      className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 text-slate-300/70"
                      size={18}
                      aria-hidden="true"
                    />
                    <Input
                      id="password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      dir="ltr"
                      autoComplete="current-password"
                      placeholder={t('accountLogin.passwordPlaceholder')}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      className={passwordInputClass}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label={showPassword ? t('common.hidePassword') : t('common.showPassword')}
                      className="absolute end-1.5 top-1/2 -translate-y-1/2 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-300/75 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber-400 transition-colors"
                    >
                      {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                    </button>
                  </div>
                </div>

                <div className="flex justify-end">
                  <Link
                    href="/forgot-password"
                    className="inline-flex min-h-[44px] items-center rounded-md px-1 text-sm font-semibold text-amber-300 hover:text-amber-200 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
                  >
                    {t('accountLogin.forgotPassword')}
                  </Link>
                </div>

                <Button
                  type="submit"
                  data-variant="primary"
                  disabled={loading}
                  className="w-full h-auto min-h-[48px] rounded-xl border-0 bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 px-4 py-3 text-base font-bold text-slate-950 shadow-lg shadow-amber-500/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 flex items-center justify-center gap-2 transition-all disabled:opacity-60"
                >
                  {loading ? (
                    <>
                      <Loader2 size={20} className="animate-spin" aria-hidden="true" />
                      {t('accountLogin.signingIn')}
                    </>
                  ) : (
                    t('accountLogin.signIn')
                  )}
                </Button>
              </form>

              <div className="mt-5 text-center">
                <p className="text-sm text-slate-300/85">
                  {t('accountLogin.noAccount')}{' '}
                  <Link
                    href="/register"
                    className="inline-flex min-h-[44px] items-center rounded-md px-1 font-bold text-amber-300 hover:text-amber-200 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
                  >
                    {t('accountLogin.createAccount')}
                  </Link>
                </p>
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* Security trust footer */}
      <footer className="relative z-10 hidden sm:flex items-center justify-center gap-2 pb-5 text-slate-200/75">
        <ShieldCheck size={14} aria-hidden="true" />
        <span className="text-xs">{t('common.secureBadge')}</span>
      </footer>
    </div>
  )
}

function LoginFallback() {
  const t = useTranslations('auth')
  return (
    <div className="min-h-dvh flex items-center justify-center bg-slate-950">
      <div className="flex items-center gap-3">
        <Loader2 size={24} className="animate-spin text-amber-400" aria-hidden="true" />
        <span className="text-slate-300">{t('common.loading')}</span>
      </div>
    </div>
  )
}

export default function LoginClient() {
  return (
    <Suspense fallback={<LoginFallback />}>
      <LoginForm />
    </Suspense>
  )
}
