'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Lock, Eye, EyeOff, Loader2, ArrowLeft } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Label } from '@ui-sdk/react/label'
import { Input } from '@ui-sdk/react/input'

interface StepPasswordProps {
  onSubmit: (password: string) => void
  loading: boolean
  error: string
  onBack: () => void
}

type StrengthKey = 'weak' | 'fair' | 'good' | 'strong'
type Strength = { score: number; key: StrengthKey; color: string }

/** The key of the message of each strength. */
const STRENGTH_KEYS: Record<StrengthKey, 'register.password.strengthWeak' | 'register.password.strengthFair' | 'register.password.strengthGood' | 'register.password.strengthStrong'> = {
  weak: 'register.password.strengthWeak',
  fair: 'register.password.strengthFair',
  good: 'register.password.strengthGood',
  strong: 'register.password.strengthStrong',
}

function getPasswordStrength(password: string): Strength {
  let score = 0
  if (password.length >= 8) score++
  if (password.length >= 12) score++
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score++
  if (/\d/.test(password)) score++
  if (/[^a-zA-Z0-9]/.test(password)) score++

  if (score <= 1) return { score: 1, key: 'weak', color: 'bg-red-500' }
  if (score === 2) return { score: 2, key: 'fair', color: 'bg-orange-500' }
  if (score === 3) return { score: 3, key: 'good', color: 'bg-amber-500' }
  return { score: 4, key: 'strong', color: 'bg-emerald-500' }
}

export function StepPassword({ onSubmit, loading, error, onBack }: StepPasswordProps) {
  const t = useTranslations('auth')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)

  const strength = password ? getPasswordStrength(password) : null
  const passwordsMatch = password && confirmPassword && password === confirmPassword
  const canSubmit = password.length >= 8 && passwordsMatch && !loading

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (canSubmit) {
      onSubmit(password)
    }
  }

  // The fields of the register steps read like the fields of the login card:
  // translucent surfaces, amber focus, and a 44px touch target below xl.
  // The button that shows the password is 44 px wide on a phone and on a
  // tablet, so the field leaves that room at its end: the text of the
  // password never goes under the button.
  const inputClass =
    'w-full h-auto min-h-[44px] xl:min-h-0 ps-11 pe-16 xl:pe-11 py-3 rounded-xl! border! border-white/35! bg-white/10! text-[16px]! lg:text-sm! text-white! placeholder:text-slate-200/80! focus:shadow-none! focus:border-amber-300/80! focus-visible:outline-2! focus-visible:outline-offset-0! focus-visible:outline-amber-400! focus-visible:border-amber-300/80! focus-visible:bg-white/15! transition-colors'

  const toggleButtonClass =
    'absolute end-1.5 top-1/2 -translate-y-1/2 inline-flex min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 xl:p-1.5 items-center justify-center rounded-lg text-slate-200/85 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber-400 transition-colors'

  return (
    <div>
      <div className="text-center mb-6">
        <h2 className="text-2xl font-extrabold text-white">{t('register.password.title')}</h2>
        <p className="text-slate-200/80 mt-1">{t('register.password.subtitle')}</p>
      </div>

      {error && (
        <div role="alert" className="mb-4 rounded-xl border border-rose-400/35 bg-rose-500/15 p-3.5">
          <p className="text-rose-200 text-sm">{error}</p>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <Label htmlFor="password" className="block text-sm font-medium text-slate-200 mb-1.5">
            {t('register.password.label')}
          </Label>
          <div className="relative" dir="ltr">
            <Lock className="absolute start-3.5 top-1/2 -translate-y-1/2 text-slate-200/85 pointer-events-none" size={18} />
            <Input
              id="password"
              type={showPassword ? 'text' : 'password'}
              dir="ltr"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={t('register.password.placeholder')}
              minLength={8}
              required
              className={inputClass}
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              aria-label={showPassword ? t('common.hidePassword') : t('common.showPassword')}
              className={toggleButtonClass}
            >
              {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>

          {/* Strength indicator */}
          {strength && (
            <div className="mt-2">
              <div className="flex gap-1 mb-1">
                {[1, 2, 3, 4].map((level) => (
                  <div
                    key={level}
                    className={`h-1.5 flex-1 rounded-full transition-colors ${
                      level <= strength.score ? strength.color : 'bg-white/15'
                    }`}
                  />
                ))}
              </div>
              <p className={`text-xs font-medium ${
                strength.score <= 1 ? 'text-red-400' :
                strength.score === 2 ? 'text-orange-400' :
                strength.score === 3 ? 'text-amber-300' :
                'text-emerald-400'
              }`}>
                {t(STRENGTH_KEYS[strength.key])}
              </p>
            </div>
          )}
        </div>

        <div>
          <Label htmlFor="confirmPassword" className="block text-sm font-medium text-slate-200 mb-1.5">
            {t('register.password.confirmLabel')}
          </Label>
          <div className="relative" dir="ltr">
            <Lock className="absolute start-3.5 top-1/2 -translate-y-1/2 text-slate-200/85 pointer-events-none" size={18} />
            <Input
              id="confirmPassword"
              type={showConfirmPassword ? 'text' : 'password'}
              dir="ltr"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder={t('register.password.confirmPlaceholder')}
              required
              className={inputClass}
            />
            <button
              type="button"
              onClick={() => setShowConfirmPassword(!showConfirmPassword)}
              aria-label={showConfirmPassword ? t('common.hidePassword') : t('common.showPassword')}
              className={toggleButtonClass}
            >
              {showConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
          {/* The two passwords are compared here, and the screen says so in
              its own language when they do not match. */}
          {confirmPassword && !passwordsMatch && (
            <p role="alert" className="mt-2 text-sm text-rose-300">
              {t('register.password.mismatch')}
            </p>
          )}
        </div>

        <Button
          type="submit"
          disabled={!canSubmit}
          className="w-full h-auto min-h-[44px] xl:min-h-0 rounded-xl border-0 bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 px-4 py-3 text-base! font-bold text-slate-950 shadow-lg shadow-amber-500/25 focus-visible:outline-2! focus-visible:outline-offset-2! focus-visible:outline-amber-300! flex items-center justify-center gap-2 transition-all disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {loading ? (
            <>
              <Loader2 size={20} className="animate-spin" />
              {t('register.password.submitting')}
            </>
          ) : (
            t('register.password.submit')
          )}
        </Button>
      </form>

      <Button
        type="button"
        onClick={onBack}
        className="w-full h-auto min-h-[44px] xl:min-h-0 py-3 px-4 mt-4 rounded-xl border border-white/25 text-slate-200 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 transition-colors flex items-center justify-center gap-2"
      >
        <ArrowLeft size={18} className="rtl:-scale-x-100" />
        {t('register.password.back')}
      </Button>
    </div>
  )
}
