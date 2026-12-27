'use client'

import { useState, useEffect, useMemo } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Mail, Loader2, ArrowLeft } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { errorContractHeaders } from '@/lib/errors/contract'
import { useErrorDisplay, type ErrorDescriptor } from '@/lib/errors/adapter'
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
  const [sent, setSent] = useState(false)
  const [cooldown, setCooldown] = useState(0)

  // The failure is kept as a descriptor and never as a sentence: a language
  // switch renders the same outcome again in the new language.
  const [errorDescriptor, setErrorDescriptor] = useState<ErrorDescriptor | null>(null)
  // The status of a failure that names no outcome, kept for the same reason.
  const [errorStatus, setErrorStatus] = useState<number | null>(null)
  // The key of a failure that never reached the server.
  const [errorKey, setErrorKey] = useState<
    'register.verification.sendFailed' | 'register.verification.verifyFailed' | null
  >(null)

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

  /** The sentence of the failure, in the language of the screen. */
  const errorText = useMemo(() => {
    if (errorDescriptor) {
      const remaining = errorDescriptor.params?.remaining
      if (errorDescriptor.code === 'VERIFICATION_CODE_INCORRECT' && typeof remaining === 'number') {
        return t('register.verification.attemptsRemaining', { count: remaining })
      }
      return describe(errorDescriptor)
    }
    if (errorStatus !== null) return describeStatus(errorStatus)
    if (errorKey) return t(errorKey)
    return ''
  }, [errorDescriptor, errorStatus, errorKey, describe, describeStatus, t])

  const clearError = () => {
    setErrorDescriptor(null)
    setErrorStatus(null)
    setErrorKey(null)
  }

  const sendOtp = async () => {
    setSending(true)
    clearError()

    try {
      const res = await fetch('/api/register/send-otp', {
        method: 'POST',
        // The screen asks for the new representation, so a refusal of the
        // route names its outcome instead of only its prose.
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        // The language of this flow travels with the request, so the code
        // arrives in the language the visitor chose before it was sent.
        body: JSON.stringify({ email, locale }),
      })

      const data = await res.json().catch(() => null)

      // The status of the answer is not the outcome of the operation: the
      // countdown starts only when the route says that it sent the code.
      if (!res.ok || data?.success !== true) {
        const descriptor = resolveErrorDescriptor(data)
        if (descriptor) {
          setErrorDescriptor(descriptor)
        } else if (res.status === 429) {
          // A refused rate limit has its own guidance: waiting is the action.
          setErrorDescriptor({ code: 'RATE_LIMITED' })
        } else {
          setErrorKey('register.verification.sendFailed')
        }
        return
      }

      setSent(true)
      setCooldown(60)
    } catch {
      setErrorKey('register.verification.sendFailed')
    } finally {
      setSending(false)
    }
  }

  const verifyOtp = async () => {
    if (otp.length !== 5) return

    setVerifying(true)
    clearError()

    try {
      const res = await fetch('/api/register/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: JSON.stringify({ email, otp }),
      })

      const data = await res.json().catch(() => null)

      if (!res.ok) {
        const descriptor = resolveErrorDescriptor(data)
        if (descriptor) {
          setErrorDescriptor(descriptor)
        } else {
          setErrorStatus(res.status)
        }
        setOtp('')
        setVerifying(false)
        return
      }

      onVerified(data.verificationToken)
    } catch {
      setErrorKey('register.verification.verifyFailed')
      setOtp('')
    } finally {
      setVerifying(false)
    }
  }

  return (
    <div>
      <div className="text-center mb-6">
        <div className="w-14 h-14 rounded-full bg-amber-400/15 border border-white/15 flex items-center justify-center mx-auto mb-4">
          <Mail size={28} className="text-amber-300" />
        </div>
        <h2 className="text-2xl font-extrabold text-white">{t('register.verification.title')}</h2>
        <p className="text-slate-200/80 mt-1">
          {t('register.verification.sentTo')}
        </p>
        <p className="text-amber-300 font-semibold"><bdi dir="ltr">{email}</bdi></p>
        {sent && (
          <div className="mt-3 px-4 py-2.5 bg-amber-400/10 border border-amber-300/30 rounded-xl">
            <p className="text-amber-200 text-xs leading-relaxed">
              {t('register.verification.spamHint')}
            </p>
          </div>
        )}
      </div>

      {errorText && (
        <div role="alert" className="mb-4 rounded-xl border border-rose-400/35 bg-rose-500/15 p-3.5">
          <p className="text-rose-200 text-sm text-center">{errorText}</p>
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
        <div className="flex items-center justify-center gap-2 text-amber-300 mb-4">
          <Loader2 size={18} className="animate-spin" />
          <span className="text-sm font-medium">{t('register.verification.verifying')}</span>
        </div>
      )}

      <div className="text-center mb-6">
        <p className="text-sm text-slate-200/80">
          {t('register.verification.didNotReceive')}{' '}
          {cooldown > 0 ? (
            <span className="text-slate-200/80">
              {t('register.verification.resendIn', { seconds: cooldown })}
            </span>
          ) : (
            <button
              type="button"
              onClick={sendOtp}
              disabled={sending}
              className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center text-amber-300 hover:text-amber-200 hover:underline font-semibold disabled:opacity-50"
            >
              {sending ? t('register.verification.sending') : t('register.verification.resend')}
            </button>
          )}
        </p>
      </div>

      {!sent && sending && (
        <div className="flex items-center justify-center gap-2 text-slate-200/80 mb-4">
          <Loader2 size={18} className="animate-spin" />
          <span className="text-sm">{t('register.verification.sendingCode')}</span>
        </div>
      )}

      <Button
        type="button"
        onClick={onBack}
        className="w-full h-auto min-h-[44px] xl:min-h-0 py-3 px-4 mt-4 rounded-xl border border-white/25 text-slate-200 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 transition-colors flex items-center justify-center gap-2"
      >
        <ArrowLeft size={18} className="rtl:-scale-x-100" />
        {t('register.verification.back')}
      </Button>
    </div>
  )
}
