'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import Image from 'next/image'
import { useTranslations } from 'next-intl'
import {
  Check, Lock, ShieldCheck, LogIn, X,
} from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Logo } from '@/components/ui/logo'
import { MockDashboard } from '@/components/landing/mockups/MockDashboard'
import { MockBrowserFrame } from '@/components/landing/mockups/MockBrowserFrame'
import { DEFAULT_GCC_COUNTRY, detectCountryFromTimezone, resolveGccCountry } from '@/lib/utils/countries'
import { errorContractHeaders } from '@/lib/errors/contract'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { ProgressSteps } from './_components/ProgressSteps'
import { StepCountry } from './_components/StepCountry'
import { StepPersonalInfo } from './_components/StepPersonalInfo'
import { StepEmailVerification } from './_components/StepEmailVerification'
import { StepPassword } from './_components/StepPassword'

export default function RegisterClient() {
  const t = useTranslations('auth')
  const { describe, describeStatus } = useErrorDisplay()
  const router = useRouter()
  const [currentStep, setCurrentStep] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [loggedInUser, setLoggedInUser] = useState<{ fullName?: string; email?: string } | null>(null)
  const [bannerDismissed, setBannerDismissed] = useState(false)

  const [formData, setFormData] = useState({
    fullName: '',
    email: '',
    phone: '',
    country: DEFAULT_GCC_COUNTRY,
    tosAccepted: false,
    verificationToken: '',
  })

  useEffect(() => {
    fetch('/api/auth/session')
      .then(res => res.ok ? res.json() : null)
      .then(data => { if (data?.user) setLoggedInUser(data.user) })
      .catch(() => {})

    // Only the six GCC countries are offered; a detection outside them falls back to Kuwait.
    const detected = resolveGccCountry(detectCountryFromTimezone())
    setFormData(prev => ({ ...prev, country: detected }))
  }, [])

  const handleFieldChange = (field: string, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }))
  }

  const handleSubmit = async (password: string) => {
    setError('')
    setLoading(true)

    try {
      const res = await fetch('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: JSON.stringify({
          fullName: formData.fullName,
          email: formData.email,
          phone: formData.phone,
          password,
          country: formData.country,
          verificationToken: formData.verificationToken,
          tosAcceptedAt: formData.tosAccepted ? new Date().toISOString() : null,
        }),
      })

      const data = await res.json().catch(() => null)

      if (!res.ok) {
        const descriptor = resolveErrorDescriptor(data)
        setError(descriptor ? describe(descriptor) : describeStatus(res.status))
        setLoading(false)
        return
      }

      router.push('/login?registered=true')
    } catch {
      setError(t('register.failed'))
      setLoading(false)
    } finally {
      setLoading(false)
    }
  }

  const stepLabels = [
    t('register.steps.country'),
    t('register.steps.details'),
    t('register.steps.verify'),
    t('register.steps.password'),
  ]

  const benefits = [
    t('register.benefits.allFeatures'),
    t('register.benefits.unlimitedUsers'),
    t('register.benefits.aiAnalytics'),
    t('register.benefits.security'),
  ]

  return (
    <div className="min-h-dvh flex">
      {/* Left side — Image + gradient hero panel */}
      <div className="hidden lg:flex lg:w-[55%] relative overflow-hidden">
        {/* Background image */}
        <Image
          src="https://images.unsplash.com/photo-1460925895917-afdab827c52f?w=1200"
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
          <div className="absolute top-[12%] right-[12%] w-20 h-20 rounded-2xl bg-white/10 backdrop-blur-sm rotate-12 sparkle-1" />
          <div className="absolute bottom-[25%] left-[8%] w-16 h-16 rounded-full bg-white/10 backdrop-blur-sm sparkle-2" />
          <div className="absolute top-[50%] right-[5%] w-12 h-12 rounded-md bg-white/10 backdrop-blur-sm -rotate-12 sparkle-3" />
          <div className="absolute top-[75%] left-[20%] w-14 h-14 rounded-2xl bg-white/10 backdrop-blur-sm rotate-45 sparkle-1" />
        </div>

        {/* Content */}
        <div className="relative z-10 flex flex-col justify-between p-12 w-full">
          <div>
            <Logo variant="full" size={44} onDark subtitle={t('common.pointOfSaleSystem')} />
          </div>

          <div>
            <h2 className="text-4xl xl:text-5xl font-extrabold leading-tight text-white mb-4 tracking-tight">
              {t('register.heroTitleLead')}{' '}
              <span className="bg-gradient-to-r from-amber-300 to-emerald-300 bg-clip-text text-transparent">
                {t('register.heroTitleAccent')}
              </span>
            </h2>
            <p className="text-lg text-emerald-200 mb-10 max-w-md">
              {t('register.heroBody')}
            </p>

            {/* App mockup preview */}
            <div className="my-6 rounded-md overflow-hidden shadow-2xl shadow-black/30 border border-white/20">
              <MockBrowserFrame url="app.pospay.systems/dashboard">
                <div className="max-h-[220px] overflow-hidden">
                  <MockDashboard />
                </div>
              </MockBrowserFrame>
            </div>

            {/* Benefits list */}
            <div className="space-y-3">
              {benefits.map((benefit) => (
                <div key={benefit} className="flex items-center gap-3">
                  <div className="w-7 h-7 bg-white/15 backdrop-blur-sm rounded flex items-center justify-center border border-white/20 flex-shrink-0">
                    <Check size={14} className="text-emerald-300" />
                  </div>
                  <span className="text-sm text-emerald-100">{benefit}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <ShieldCheck size={20} className="text-emerald-300 flex-shrink-0" />
            <div>
              <p className="text-sm text-emerald-200">{t('register.trustLine')}</p>
              <p className="text-base font-bold text-white">{t('register.trustTitle')}</p>
            </div>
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

          {/* Logged-in banner */}
          {loggedInUser && !bannerDismissed && (
            <div className="mb-4 p-4 bg-emerald-500/10 border border-emerald-500/30 rounded-md relative">
              <Button
                type="button"
                onClick={() => setBannerDismissed(true)}
                aria-label={t('common.close')}
                data-variant="ghost"
                className="absolute top-2 end-2 min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1 text-emerald-500 hover:text-emerald-300 transition-colors"
              >
                <X size={16} />
              </Button>
              <p className="text-emerald-300 text-sm font-medium mb-2">
                {t('register.signedInAs', { name: loggedInUser.fullName || loggedInUser.email || '' })}
              </p>
              <Link
                href="/account"
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-gradient-to-r from-emerald-600 to-emerald-500 text-white text-sm font-medium rounded hover:from-emerald-700 hover:to-emerald-600 transition-all shadow-sm"
              >
                <LogIn size={16} className="rtl:-scale-x-100" />
                {t('register.goToAccount')}
              </Link>
              <p className="text-emerald-400 text-xs mt-2">
                {t('register.orContinue')}
              </p>
            </div>
          )}

          {/* Form card */}
          <div className="glass-card-v2 rounded-2xl p-8">
            <ProgressSteps steps={stepLabels} currentStep={currentStep} />

            {currentStep === 0 && (
              <StepCountry
                country={formData.country}
                tosAccepted={formData.tosAccepted}
                onCountryChange={(country) => handleFieldChange('country', country)}
                onTosChange={(accepted) => setFormData(prev => ({ ...prev, tosAccepted: accepted }))}
                onNext={() => setCurrentStep(1)}
              />
            )}

            {currentStep === 1 && (
              <StepPersonalInfo
                fullName={formData.fullName}
                email={formData.email}
                phone={formData.phone}
                onChange={handleFieldChange}
                onNext={() => setCurrentStep(2)}
                onBack={() => setCurrentStep(0)}
              />
            )}

            {currentStep === 2 && (
              <StepEmailVerification
                email={formData.email}
                onVerified={(token) => {
                  setFormData(prev => ({ ...prev, verificationToken: token }))
                  setCurrentStep(3)
                }}
                onBack={() => setCurrentStep(1)}
              />
            )}

            {currentStep === 3 && (
              <StepPassword
                onSubmit={handleSubmit}
                loading={loading}
                error={error}
                onBack={() => setCurrentStep(2)}
              />
            )}

            <div className="mt-5 text-center">
              <p className="text-zinc-400">
                {t('register.alreadyHaveAccount')}{' '}
                <Link href="/login" className="inline-flex items-center min-h-[44px] xl:min-h-0 text-emerald-400 hover:underline font-semibold">
                  {t('register.signIn')}
                </Link>
              </p>
            </div>
          </div>

          <div className="mt-6 flex items-center justify-center gap-2 text-zinc-500">
            <Lock size={14} />
            <span className="text-xs">{t('common.secureBadge')}</span>
          </div>
        </div>
      </div>
    </div>
  )
}
