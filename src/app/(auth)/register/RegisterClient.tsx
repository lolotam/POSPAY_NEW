'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import {
  Check, ShieldCheck, LogIn, X,
} from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { AuthVisualFrame } from '../components/AuthVisualFrame'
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
    <AuthVisualFrame
      marketing={
        <>
          <h1 className="text-2xl sm:text-4xl xl:text-5xl font-extrabold leading-tight tracking-tight text-white drop-shadow-sm">
            {t('register.heroTitleLead')}{' '}
            <span className="text-amber-300">
              {t('register.heroTitleAccent')}
            </span>
          </h1>
          <p className="hidden sm:block mt-3 text-base lg:text-lg text-slate-200 leading-relaxed max-w-lg">
            {t('register.heroBody')}
          </p>

          <div className="hidden md:grid grid-cols-2 gap-3 mt-7">
            {benefits.map((benefit) => (
              <div
                key={benefit}
                className="flex items-start gap-3 rounded-2xl border border-white/15 bg-slate-950/55 p-3.5 backdrop-blur-md"
              >
                <span className="mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-full bg-amber-400/20" aria-hidden="true">
                  <Check size={12} strokeWidth={3} className="text-amber-300" />
                </span>
                <p className="min-w-0 text-sm font-semibold text-white">{benefit}</p>
              </div>
            ))}
          </div>

          <div className="hidden lg:flex items-center gap-4 mt-8 pt-6 border-t border-white/15">
            <ShieldCheck size={20} className="shrink-0 text-amber-300" aria-hidden="true" />
            <div>
              <p className="text-sm text-slate-200">{t('register.trustLine')}</p>
              <p className="text-base font-bold text-white">{t('register.trustTitle')}</p>
            </div>
          </div>
        </>
      }
      form={
        <>
          {/* Logged-in banner */}
          {loggedInUser && !bannerDismissed && (
            <div className="mb-4 p-4 bg-emerald-500/10 border border-emerald-500/30 rounded-xl relative">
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
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-gradient-to-r from-amber-500 to-amber-400 text-slate-950 text-sm font-bold rounded-lg hover:from-amber-400 hover:to-amber-300 transition-all shadow-sm shadow-amber-500/25"
              >
                <LogIn size={16} className="rtl:-scale-x-100" />
                {t('register.goToAccount')}
              </Link>
              <p className="text-emerald-300/90 text-xs mt-2">
                {t('register.orContinue')}
              </p>
            </div>
          )}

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
            <p className="text-sm text-slate-200/90">
              {t('register.alreadyHaveAccount')}{' '}
              <Link
                href="/login"
                className="inline-flex min-h-[44px] xl:min-h-0 items-center rounded-md px-1 font-bold text-amber-300 hover:text-amber-200 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
              >
                {t('register.signIn')}
              </Link>
            </p>
          </div>
        </>
      }
    />
  )
}
