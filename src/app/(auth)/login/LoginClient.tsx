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

// 16px prevents iOS/iPadOS auto-zoom; keep a 44px touch target below xl.
// Trailing ! overrides unlayered legacy globals.css rules.
const inputBaseClass =
  'w-full h-auto min-h-[44px] xl:min-h-0 ps-11 py-3 rounded-xl! border! border-white/35! bg-white/10! text-[16px]! lg:text-sm! text-white! placeholder:text-slate-200/80! focus:shadow-none! focus:border-amber-300/80! focus-visible:outline-2! focus-visible:outline-offset-0! focus-visible:outline-amber-400! focus-visible:border-amber-300/80! focus-visible:bg-white/15! transition-colors'

const emailInputClass = `${inputBaseClass} pe-4`
const passwordInputClass = `${inputBaseClass} pe-16 xl:pe-12`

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
    <div className="relative min-h-dvh w-full overflow-x-clip flex flex-col justify-between text-white">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <Image
          src="/images/login-kuwait-twilight.jpg"
          alt=""
          fill
          preload
          sizes="100vw"
          quality={85}
          className="object-cover object-center"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-slate-950/80 via-slate-950/65 to-slate-950/80" />
      </div>

      {/* AuthLayout renders LanguageSwitch once at top-3 end-3. */}
      <header className="relative z-10 flex min-w-0 items-center justify-between ps-5 pe-40 pt-4 sm:ps-8 sm:pe-44 sm:pt-6 lg:ps-12 lg:pe-44">
        <Logo variant="full" size={40} onDark subtitle={t('common.pointOfSaleSystem')} />
      </header>

      <div className="relative z-10 flex-1 flex items-end sm:items-center justify-center px-0 pt-6 sm:px-6 sm:py-8 lg:px-12">
        <div className="w-full max-w-6xl grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,430px)] items-center gap-6 lg:gap-12">
          <section className="px-5 sm:px-0 max-w-xl">
            <h1 className="text-2xl sm:text-4xl xl:text-5xl font-extrabold leading-tight tracking-tight text-white drop-shadow-sm">
              {t('accountLogin.heroTitleLead')}{' '}
              <span className="text-amber-300">
                {t('accountLogin.heroTitleAccent')}
              </span>
            </h1>
            <p className="hidden sm:block mt-3 text-base lg:text-lg text-slate-200 leading-relaxed max-w-lg">
              {t('accountLogin.heroBody')}
            </p>

            <div className="hidden md:grid grid-cols-2 gap-3 mt-7">
              {features.map((f) => (
                <div
                  key={f.label}
                  className="flex items-start gap-3 rounded-2xl border border-white/15 bg-slate-950/55 p-3.5 backdrop-blur-md"
                >
                  <f.icon size={18} className="mt-0.5 shrink-0 text-amber-300" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white">{f.label}</p>
                    <p className="text-xs text-slate-200/90 mt-0.5">{f.desc}</p>
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden lg:flex items-center gap-6 mt-8 pt-6 border-t border-white/15">
              {stats.map((stat, i) => (
                <div key={stat.label} className="flex items-center gap-6">
                  {i > 0 && <div className="h-8 w-px bg-white/20" aria-hidden="true" />}
                  <div>
                    <p dir="ltr" className="text-xl font-extrabold tabular-nums text-white">{stat.value}</p>
                    <p className="text-xs text-slate-200">{stat.label}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="w-full sm:max-w-md sm:mx-auto lg:max-w-none">
            <div className="rounded-t-3xl sm:rounded-3xl border-t border-x-0 border-b-0 sm:border-x sm:border-b border-white/20 bg-slate-950/65 p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:p-8 shadow-2xl shadow-black/50 backdrop-blur-2xl">
              <div className="mb-6">
                <h2 className="text-2xl font-extrabold tracking-tight text-white">
                  {t('accountLogin.title')}
                </h2>
                <p className="mt-1 text-sm text-slate-200/90">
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
                  <div className="relative" dir="ltr">
                    <Mail
                      className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 text-slate-200/85"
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
                      className={emailInputClass}
                    />
                  </div>
                </div>

                <div>
                  <Label htmlFor="password" className="mb-1.5 block text-sm font-medium text-slate-200">
                    {t('common.password')}
                  </Label>
                  <div className="relative" dir="ltr">
                    <Lock
                      className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 text-slate-200/85"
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
                      className="absolute end-1.5 top-1/2 -translate-y-1/2 inline-flex min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 xl:p-1.5 items-center justify-center rounded-lg text-slate-200/85 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber-400 transition-colors"
                    >
                      {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                    </button>
                  </div>
                </div>

                <div className="flex justify-end">
                  <Link
                    href="/forgot-password"
                    className="inline-flex min-h-[44px] xl:min-h-0 items-center rounded-md px-1 text-sm font-semibold text-amber-300 hover:text-amber-200 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
                  >
                    {t('accountLogin.forgotPassword')}
                  </Link>
                </div>

                <Button
                  type="submit"
                  disabled={loading}
                  className="w-full h-auto min-h-[44px] xl:min-h-0 rounded-xl border-0 bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 px-4 py-3 text-base! font-bold text-slate-950 shadow-lg shadow-amber-500/25 focus-visible:outline-2! focus-visible:outline-offset-2! focus-visible:outline-amber-300! flex items-center justify-center gap-2 transition-all disabled:opacity-60"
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
                <p className="text-sm text-slate-200/90">
                  {t('accountLogin.noAccount')}{' '}
                  <Link
                    href="/register"
                    className="inline-flex min-h-[44px] xl:min-h-0 items-center rounded-md px-1 font-bold text-amber-300 hover:text-amber-200 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
                  >
                    {t('accountLogin.createAccount')}
                  </Link>
                </p>
              </div>
              <div className="mt-5 flex sm:hidden items-center justify-center gap-2 text-slate-200/90">
                <ShieldCheck size={14} aria-hidden="true" />
                <span className="text-xs">{t('common.secureBadge')}</span>
              </div>
            </div>
          </section>
        </div>
      </div>

      <footer className="relative z-10 hidden sm:flex items-center justify-center gap-2 pb-5 text-slate-200/90">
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
