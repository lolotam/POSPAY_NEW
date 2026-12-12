'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { User, Mail, Phone, Loader2, ArrowLeft } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Label } from '@ui-sdk/react/label'
import { Input } from '@ui-sdk/react/input'

interface StepPersonalInfoProps {
  fullName: string
  email: string
  phone: string
  onChange: (field: string, value: string) => void
  onNext: () => void
  onBack: () => void
}

export function StepPersonalInfo({ fullName, email, phone, onChange, onNext, onBack }: StepPersonalInfoProps) {
  const t = useTranslations('auth')
  const [checking, setChecking] = useState(false)
  const [emailError, setEmailError] = useState('')

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
  const canContinue = fullName.trim() && email.trim() && emailRegex.test(email) && phone.trim()

  const handleNext = async () => {
    if (!canContinue) return

    setChecking(true)
    setEmailError('')

    try {
      const res = await fetch('/api/register/check-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })

      // A limit is its own answer: the visitor waits and asks again.
      if (res.status === 429) {
        setEmailError(t('register.personalInfo.emailRateLimited'))
        return
      }

      // Only a successful answer that says the address is taken means the
      // address is registered. A refusal, a failure and an answer the server
      // could not read are not the same thing, and none of them is a proof.
      if (!res.ok) {
        setEmailError(t('register.personalInfo.emailUnavailable'))
        return
      }

      let data: unknown
      try {
        data = await res.json()
      } catch {
        setEmailError(t('register.personalInfo.emailUnavailable'))
        return
      }

      const available = (data as { available?: unknown } | null)?.available
      if (typeof available !== 'boolean') {
        setEmailError(t('register.personalInfo.emailUnavailable'))
        return
      }

      if (!available) {
        setEmailError(t('register.personalInfo.emailAlreadyRegistered'))
        return
      }

      onNext()
    } catch {
      setEmailError(t('register.personalInfo.emailNetworkError'))
    } finally {
      setChecking(false)
    }
  }

  const inputClass = 'w-full h-auto min-h-[44px] xl:min-h-0 ps-10 pe-4 py-3 bg-white/5 border border-white/10 rounded-md text-sm text-white placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500 transition-all'

  return (
    <div>
      <div className="text-center mb-6">
        <h2 className="text-2xl font-extrabold text-white">{t('register.personalInfo.title')}</h2>
        <p className="text-zinc-500 mt-1">{t('register.personalInfo.subtitle')}</p>
      </div>

      <div className="space-y-4">
        <div>
          <Label htmlFor="fullName" className="block text-sm font-medium text-zinc-300 mb-1.5">
            {t('register.personalInfo.fullName')}
          </Label>
          <div className="relative">
            <User className="absolute start-3 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none" size={18} />
            <Input
              id="fullName"
              value={fullName}
              onChange={(e) => onChange('fullName', e.target.value)}
              placeholder={t('register.personalInfo.fullNamePlaceholder')}
              required
              className={inputClass}
            />
          </div>
        </div>

        <div>
          <Label htmlFor="email" className="block text-sm font-medium text-zinc-300 mb-1.5">
            {t('register.personalInfo.email')}
          </Label>
          <div className="relative">
            <Mail className="absolute start-3 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none" size={18} />
            <Input
              id="email"
              type="email"
              value={email}
              onChange={(e) => { onChange('email', e.target.value); setEmailError('') }}
              placeholder={t('register.personalInfo.emailPlaceholder')}
              required
              className={inputClass}
            />
          </div>
          {emailError && (
            <p role="alert" className="text-xs text-red-400 mt-1.5">{emailError}</p>
          )}
        </div>

        <div>
          <Label htmlFor="phone" className="block text-sm font-medium text-zinc-300 mb-1.5">
            {t('register.personalInfo.phone')}
          </Label>
          <div className="relative">
            <Phone className="absolute start-3 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none" size={18} />
            <Input
              id="phone"
              type="tel"
              value={phone}
              onChange={(e) => onChange('phone', e.target.value)}
              placeholder={t('register.personalInfo.phonePlaceholder')}
              required
              className={inputClass}
            />
          </div>
        </div>
      </div>

      <div className="flex gap-3 mt-6">
        <Button
          type="button"
          onClick={onBack}
          aria-label={t('register.personalInfo.back')}
          className="h-auto min-h-[44px] xl:min-h-0 min-w-[44px] px-4 py-3 border border-white/10 bg-transparent text-zinc-300 rounded-md hover:bg-white/5 transition-colors"
        >
          <ArrowLeft size={20} className="rtl:-scale-x-100" />
        </Button>
        <Button
          type="button"
          onClick={handleNext}
          disabled={!canContinue || checking}
          className="flex-1 h-auto min-h-[44px] xl:min-h-0 py-3 px-4 border-0 bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-700 hover:to-emerald-600 text-white font-semibold rounded-md transition-all shadow-lg shadow-emerald-600/25 hover:shadow-emerald-600/40 flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {checking ? (
            <>
              <Loader2 size={20} className="animate-spin" />
              {t('register.personalInfo.checking')}
            </>
          ) : (
            t('register.personalInfo.continue')
          )}
        </Button>
      </div>
    </div>
  )
}
