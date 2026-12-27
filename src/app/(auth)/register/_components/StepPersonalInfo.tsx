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

// The fields of the register steps read like the fields of the login card:
// translucent surfaces, amber focus, and a 44px touch target below xl.
const inputClass =
  'w-full h-auto min-h-[44px] xl:min-h-0 ps-10 pe-4 py-3 rounded-xl! border! border-white/35! bg-white/10! text-[16px]! lg:text-sm! text-white! placeholder:text-slate-200/80! focus:shadow-none! focus:border-amber-300/80! focus-visible:outline-2! focus-visible:outline-offset-0! focus-visible:outline-amber-400! focus-visible:border-amber-300/80! focus-visible:bg-white/15! transition-colors'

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

  return (
    <div>
      <div className="text-center mb-6">
        <h2 className="text-2xl font-extrabold text-white">{t('register.personalInfo.title')}</h2>
        <p className="text-slate-200/80 mt-1">{t('register.personalInfo.subtitle')}</p>
      </div>

      <div className="space-y-4">
        <div>
          <Label htmlFor="fullName" className="block text-sm font-medium text-slate-200 mb-1.5">
            {t('register.personalInfo.fullName')}
          </Label>
          <div className="relative">
            <User className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-200/85 pointer-events-none" size={18} />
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
          <Label htmlFor="email" className="block text-sm font-medium text-slate-200 mb-1.5">
            {t('register.personalInfo.email')}
          </Label>
          <div className="relative" dir="ltr">
            <Mail className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-200/85 pointer-events-none" size={18} />
            <Input
              id="email"
              type="email"
              dir="ltr"
              value={email}
              onChange={(e) => { onChange('email', e.target.value); setEmailError('') }}
              placeholder={t('register.personalInfo.emailPlaceholder')}
              required
              className={inputClass}
            />
          </div>
          {emailError && (
            <p role="alert" className="text-xs text-rose-300 mt-1.5">{emailError}</p>
          )}
        </div>

        <div>
          <Label htmlFor="phone" className="block text-sm font-medium text-slate-200 mb-1.5">
            {t('register.personalInfo.phone')}
          </Label>
          <div className="relative" dir="ltr">
            <Phone className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-200/85 pointer-events-none" size={18} />
            <Input
              id="phone"
              type="tel"
              dir="ltr"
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
          className="h-auto min-h-[44px] xl:min-h-0 min-w-[44px] px-4 rounded-xl border border-white/25 bg-transparent text-slate-200 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 transition-colors flex items-center justify-center"
        >
          <ArrowLeft size={20} className="rtl:-scale-x-100" />
        </Button>
        <Button
          type="button"
          onClick={handleNext}
          disabled={!canContinue || checking}
          className="flex-1 h-auto min-h-[44px] xl:min-h-0 rounded-xl border-0 bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 px-4 py-3 text-base! font-bold text-slate-950 shadow-lg shadow-amber-500/25 focus-visible:outline-2! focus-visible:outline-offset-2! focus-visible:outline-amber-300! flex items-center justify-center gap-2 transition-all disabled:opacity-60 disabled:cursor-not-allowed"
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
