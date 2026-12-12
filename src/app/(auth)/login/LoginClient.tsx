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
import { MockPOS } from '@/components/landing/mockups/MockPOS'
import { MockBrowserFrame } from '@/components/landing/mockups/MockBrowserFrame'

// Every field of the screen is at least 44px tall below 1280px, and the
// field of the password leaves that room at its end for the button that
// shows the password.
const inputClass =
  'w-full h-auto min-h-[44px] xl:min-h-0 ps-10 pe-4 py-3 bg-white/5 border border-white/10 rounded-md text-sm text-white placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500 transition-all'

const passwordInputClass = `${inputClass} pe-16 xl:pe-11`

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
    { icon: Sparkles, label: t('accountLogin.featuresAnalytics'), desc: t('accountLogin.featuresAnalyticsBody'), color: 'text-amber-300' },
    { icon: Zap, label: t('accountLogin.featuresSync'), desc: t('accountLogin.featuresSyncBody'), color: 'text-emerald-300' },
    { icon: Users, label: t('accountLogin.featuresUsers'), desc: t('accountLogin.featuresUsersBody'), color: 'text-violet-300' },
    { icon: BarChart3, label: t('accountLogin.featuresAll'), desc: t('accountLogin.featuresAllBody'), color: 'text-sky-300' },
  ]

  const stats = [
    { value: '4', label: t('accountLogin.statBusinessTypes') },
    { value: '100%', label: t('accountLogin.statDataIsolation') },
    { value: '99.9%', label: t('accountLogin.statUptime') },
  ]

  return (
    <div className="min-h-dvh flex">
      {/* Left side — Image + gradient hero panel */}
      <div className="hidden lg:flex lg:w-[55%] relative overflow-hidden">
        {/* Background image */}
        <Image
          src="https://images.unsplash.com/photo-1556742031-c6961e8560b0?w=1200"
          alt=""
          fill
          className="object-cover"
          priority
          quality={85}
        />
        {/* Gradient overlay */}
        <div className="absolute inset-0 bg-gradient-to-br from-emerald-900/90 via-emerald-800/80 to-stone-900/70" />

        {/* Floating decorative shapes */}
        <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
          <div className="absolute top-[10%] right-[15%] w-20 h-20 rounded-2xl bg-white/10 backdrop-blur-sm rotate-12 sparkle-1" />
          <div className="absolute bottom-[20%] left-[10%] w-16 h-16 rounded-full bg-white/10 backdrop-blur-sm sparkle-2" />
          <div className="absolute top-[45%] right-[8%] w-12 h-12 rounded-md bg-white/10 backdrop-blur-sm -rotate-12 sparkle-3" />
          <div className="absolute top-[70%] left-[25%] w-14 h-14 rounded-2xl bg-white/10 backdrop-blur-sm rotate-45 sparkle-1" />
        </div>

        {/* Content */}
        <div className="relative z-10 flex flex-col justify-between p-12 w-full">
          <div>
            <Logo variant="full" size={44} onDark subtitle={t('common.pointOfSaleSystem')} />
          </div>

          <div>
            <h2 className="text-4xl xl:text-5xl font-extrabold leading-tight text-white mb-4 tracking-tight">
              {t('accountLogin.heroTitleLead')}{' '}
              <span className="bg-gradient-to-r from-amber-300 to-emerald-300 bg-clip-text text-transparent">
                {t('accountLogin.heroTitleAccent')}
              </span>
            </h2>
            <p className="text-lg text-emerald-200 mb-10 max-w-md">
              {t('accountLogin.heroBody')}
            </p>

            {/* App mockup preview */}
            <div className="my-6 rounded-md overflow-hidden shadow-2xl shadow-black/30 border border-white/20">
              <MockBrowserFrame url="app.pospay.systems/pos">
                <div className="max-h-[250px] overflow-hidden">
                  <MockPOS />
                </div>
              </MockBrowserFrame>
            </div>

            {/* Feature highlights */}
            <div className="grid grid-cols-2 gap-3">
              {features.map((f) => (
                <div key={f.label} className="flex items-center gap-3 p-3 rounded-md bg-white/10 backdrop-blur-sm border border-white/10">
                  <f.icon size={20} className={`${f.color} flex-shrink-0`} />
                  <div>
                    <p className="font-semibold text-sm text-white">{f.label}</p>
                    <p className="text-emerald-200 text-xs">{f.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Stats bar */}
          <div className="flex items-center gap-8 text-sm">
            {stats.map((stat, i) => (
              <div key={stat.label} className="flex items-center gap-3">
                {i > 0 && <div className="w-px h-8 bg-white/20" />}
                <div className={i > 0 ? 'ps-3' : ''}>
                  <p className="font-extrabold text-xl text-white">{stat.value}</p>
                  <p className="text-emerald-200 text-xs">{stat.label}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Right side — Form panel */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-8 relative overflow-hidden bg-[#09090b]">
        {/* Subtle orbs */}
        <div className="absolute -top-24 -end-24 w-72 h-72 bg-emerald-500/10 rounded-full blur-3xl" />
        <div className="absolute -bottom-32 -start-32 w-80 h-80 bg-amber-500/10 rounded-full blur-3xl" />

        <div className="w-full max-w-md relative z-10">
          {/* Mobile logo */}
          <div className="lg:hidden flex items-center justify-center mb-8">
            <Logo variant="full" size={44} onDark subtitle={t('common.pointOfSaleSystem')} />
          </div>

          {/* Form card */}
          <div className="glass-card-v2 rounded-2xl p-8">
            <div className="text-center mb-8">
              <h2 className="text-2xl font-extrabold text-white">{t('accountLogin.title')}</h2>
              <p className="text-zinc-500 mt-1">{t('accountLogin.subtitle')}</p>
            </div>

            {registered && (
              <div role="status" className="mb-6 p-4 bg-emerald-500/10 border border-emerald-500/30 rounded-md flex items-center gap-3">
                <CheckCircle className="text-emerald-400 flex-shrink-0" size={20} />
                <div>
                  <p className="text-emerald-300 font-semibold">{t('accountLogin.registeredTitle')}</p>
                  <p className="text-emerald-400 text-sm">{t('accountLogin.registeredBody')}</p>
                </div>
              </div>
            )}

            {error && (
              <div role="alert" className="mb-6 p-4 bg-red-500/10 border border-red-500/30 rounded-md">
                <p className="text-red-400 text-sm">{error}</p>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-5">
              <div>
                <Label htmlFor="email" className="block text-sm font-medium text-zinc-300 mb-2">
                  {t('common.emailAddress')}
                </Label>
                <div className="relative">
                  <Mail className="absolute start-3 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none" size={18} />
                  <Input
                    id="email"
                    name="email"
                    type="email"
                    placeholder={t('accountLogin.emailPlaceholder')}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    className={inputClass}
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="password" className="block text-sm font-medium text-zinc-300 mb-2">
                  {t('common.password')}
                </Label>
                <div className="relative">
                  <Lock className="absolute start-3 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none" size={18} />
                  <Input
                    id="password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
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
                    className="absolute end-3 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center text-zinc-500 hover:text-zinc-300 transition-colors"
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>

              <div className="flex justify-end">
                <Link href="/forgot-password" className="text-sm text-emerald-400 hover:underline inline-flex items-center min-h-[44px] xl:min-h-0">
                  {t('accountLogin.forgotPassword')}
                </Link>
              </div>

              <Button
                type="submit"
                disabled={loading}
                className="w-full h-auto min-h-[44px] xl:min-h-0 py-3 px-4 bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-700 hover:to-emerald-600 text-white font-semibold rounded-md transition-all shadow-lg shadow-emerald-600/25 hover:shadow-emerald-600/40 flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {loading ? (
                  <>
                    <Loader2 size={20} className="animate-spin" />
                    {t('accountLogin.signingIn')}
                  </>
                ) : (
                  t('accountLogin.signIn')
                )}
              </Button>
            </form>

            <div className="mt-6 text-center">
              <p className="text-zinc-400">
                {t('accountLogin.noAccount')}{' '}
                <Link href="/register" className="inline-flex items-center min-h-[44px] xl:min-h-0 text-emerald-400 hover:underline font-semibold">
                  {t('accountLogin.createAccount')}
                </Link>
              </p>
            </div>
          </div>

          {/* Security badge */}
          <div className="mt-6 flex items-center justify-center gap-2 text-zinc-500">
            <ShieldCheck size={14} />
            <span className="text-xs">{t('common.secureBadge')}</span>
          </div>
        </div>
      </div>
    </div>
  )
}

function LoginFallback() {
  const t = useTranslations('auth')
  return (
    <div className="min-h-dvh flex items-center justify-center bg-[#09090b]">
      <div className="flex items-center gap-3">
        <Loader2 size={24} className="animate-spin text-emerald-500" />
        <span className="text-zinc-400">{t('common.loading')}</span>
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
