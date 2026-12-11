'use client'

import { useState, useEffect } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Mail, Loader2, ArrowLeft } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { errorContractHeaders } from '@/lib/errors/contract'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { OTPInput } from './OTPInput'

interface StepEmailVerificationProps {
  email: string
  onVerified: (token: string) => void
  onBack: () => void
}

export function StepEmailVerification({ email, onVerified, onBack }: StepEmailVerificationProps) {
  const t = useTranslations('auth')
  const locale = useLocale()
  const { describe, describeStatus } = useErrorDisplay()
  const [otp, setOtp] = useState('')
  const [sending, setSending] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)
  const [cooldown, setCooldown] = useState(0)

  // Send OTP on mount
  useEffect(() => {
    sendOtp()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Cooldown timer
  useEffect(() => {
    if (cooldown > 0) {
      const timer = setTimeout(() => setCooldown(c => c - 1), 1000)
      return () => clearTimeout(timer)
    }
  }, [cooldown])

  // Auto-verify when all digits entered
  useEffect(() => {
    if (otp.length === 5 && !verifying) {
      verifyOtp()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [otp])

  const sendOtp = async () => {
    setSending(true)
    setError('')

    try {
      const res = await fetch('/api/register/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // The language of this flow travels with the request, so the code
        // arrives in the language the visitor chose before it was sent.
        body: JSON.stringify({ email, locale }),
      })

      await res.json().catch(() => null)

      if (!res.ok) {
        setError(t('register.verification.sendFailed'))
        return
      }

      setSent(true)
      setCooldown(60)
    } catch {
      setError(t('register.verification.sendFailed'))
    } finally {
      setSending(false)
    }
  }

  const verifyOtp = async () => {
    if (otp.length !== 5) return

    setVerifying(true)
    setError('')

    try {
      const res = await fetch('/api/register/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: JSON.stringify({ email, otp }),
      })

      const data = await res.json().catch(() => null)

      if (!res.ok) {
        const descriptor = resolveErrorDescriptor(data)
        const remaining = descriptor?.params?.remaining
        if (descriptor?.code === 'VERIFICATION_CODE_INCORRECT' && typeof remaining === 'number') {
          setError(t('register.verification.attemptsRemaining', { count: remaining }))
        } else if (descriptor) {
          setError(describe(descriptor))
        } else {
          setError(describeStatus(res.status))
        }
        setOtp('')
        setVerifying(false)
        return
      }

      onVerified(data.verificationToken)
    } catch {
      setError(t('register.verification.verifyFailed'))
      setOtp('')
    } finally {
      setVerifying(false)
    }
  }

  return (
    <div>
      <div className="text-center mb-6">
        <div className="w-14 h-14 rounded-full bg-gradient-to-br from-emerald-500/20 to-violet-500/20 flex items-center justify-center mx-auto mb-4">
          <Mail size={28} className="text-emerald-400" />
        </div>
        <h2 className="text-2xl font-extrabold text-white">{t('register.verification.title')}</h2>
        <p className="text-zinc-500 mt-1">
          {t('register.verification.sentTo')}
        </p>
        <p className="text-emerald-400 font-semibold"><bdi dir="ltr">{email}</bdi></p>
        {sent && (
          <div className="mt-3 px-4 py-2.5 bg-amber-500/10 border border-amber-500/30 rounded-md">
            <p className="text-amber-300 text-xs leading-relaxed">
              {t('register.verification.spamHint')}
            </p>
          </div>
        )}
      </div>

      {error && (
        <div role="alert" className="mb-4 p-3 bg-red-500/10 border border-red-500/30 rounded-md">
          <p className="text-red-400 text-sm text-center">{error}</p>
        </div>
      )}

      <div className="mb-6">
        <OTPInput
          value={otp}
          onChange={setOtp}
          disabled={verifying}
        />
      </div>

      {verifying && (
        <div className="flex items-center justify-center gap-2 text-emerald-400 mb-4">
          <Loader2 size={18} className="animate-spin" />
          <span className="text-sm font-medium">{t('register.verification.verifying')}</span>
        </div>
      )}

      <div className="text-center mb-6">
        <p className="text-sm text-zinc-500">
          {t('register.verification.didNotReceive')}{' '}
          {cooldown > 0 ? (
            <span className="text-zinc-500">
              {t('register.verification.resendIn', { seconds: cooldown })}
            </span>
          ) : (
            <button
              type="button"
              onClick={sendOtp}
              disabled={sending}
              className="text-emerald-400 hover:underline font-semibold disabled:opacity-50"
            >
              {sending ? t('register.verification.sending') : t('register.verification.resend')}
            </button>
          )}
        </p>
      </div>

      {!sent && sending && (
        <div className="flex items-center justify-center gap-2 text-zinc-500 mb-4">
          <Loader2 size={18} className="animate-spin" />
          <span className="text-sm">{t('register.verification.sendingCode')}</span>
        </div>
      )}

      <Button
        type="button"
        onClick={onBack}
        className="w-full h-auto py-3 px-4 border border-white/10 text-zinc-300 rounded-md hover:bg-white/5 transition-colors flex items-center justify-center gap-2"
      >
        <ArrowLeft size={18} className="rtl:-scale-x-100" />
        {t('register.verification.back')}
      </Button>
    </div>
  )
}
