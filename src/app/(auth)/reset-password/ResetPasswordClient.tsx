'use client'

import { useState, Suspense } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import {
  Lock, Loader2, ArrowLeft, CheckCircle, Eye, EyeOff,
  ShieldCheck, AlertTriangle,
} from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Label } from '@ui-sdk/react/label'
import { Input } from '@ui-sdk/react/input'
import { errorContractHeaders } from '@/lib/errors/contract'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { Logo } from '@/components/ui/logo'

function ResetPasswordForm({ hasResetToken }: { hasResetToken: boolean }) {
  const t = useTranslations('auth')
  const { describe, describeStatus } = useErrorDisplay()

  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)

  const [invalidLink, setInvalidLink] = useState(false)

  if (!hasResetToken || invalidLink) {
    return (
      <div className="min-h-dvh flex items-center justify-center p-6 sm:p-8 relative overflow-hidden bg-[#09090b]">
        <div className="absolute -top-24 -end-24 w-72 h-72 bg-emerald-500/10 rounded-full blur-3xl" />
        <div className="absolute -bottom-32 -start-32 w-80 h-80 bg-amber-500/10 rounded-full blur-3xl" />

        <div className="w-full max-w-md relative z-10">
          <div className="flex items-center justify-center mb-8">
            <Logo variant="full" size={44} onDark subtitle={t('common.pointOfSaleSystem')} />
          </div>

          <div className="glass-card-v2 rounded-2xl p-8 text-center">
            <div className="mx-auto w-16 h-16 rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center mb-6">
              <AlertTriangle className="text-amber-400" size={32} />
            </div>
            <h2 className="text-2xl font-extrabold text-white mb-2">{t('resetPassword.invalidTitle')}</h2>
            <p className="text-zinc-400 mb-6">
              {t('resetPassword.invalidBody')}
            </p>
            <div className="space-y-3">
              <Link
                href="/forgot-password"
                className="w-full h-auto min-h-[44px] xl:min-h-0 py-3 px-4 bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-700 hover:to-emerald-600 text-white font-semibold rounded-md transition-all shadow-lg shadow-emerald-600/25 hover:shadow-emerald-600/40 flex items-center justify-center gap-2"
              >
                {t('resetPassword.requestNew')}
              </Link>
              <Link
                href="/login"
                className="w-full h-auto min-h-[44px] xl:min-h-0 py-3 px-4 bg-white/5 border border-white/10 hover:bg-white/10 text-white font-semibold rounded-md transition-all flex items-center justify-center gap-2"
              >
                <ArrowLeft size={18} className="rtl:-scale-x-100" />
                {t('common.backToSignIn')}
              </Link>
            </div>
          </div>
        </div>
      </div>
    )
  }

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError('')

    // Client-side validation
    if (newPassword.length < 8) {
      setError(t('resetPassword.tooShort'))
      return
    }

    if (newPassword !== confirmPassword) {
      setError(t('resetPassword.passwordsDoNotMatch'))
      return
    }

    setLoading(true)

    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        // The page's no-referrer policy can suppress the Origin required by the API.
        referrerPolicy: 'origin',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: JSON.stringify({ newPassword }),
      })

      const data = await res.json().catch(() => null)

      if (!res.ok) {
        const descriptor = resolveErrorDescriptor(data)
        if (res.status === 400 && descriptor && ['RESET_LINK_INVALID', 'USER_NOT_FOUND', 'LINKED_ACCOUNT_RESET'].includes(descriptor.code)) {
          setInvalidLink(true)
          return
        }
        setError(descriptor ? describe(descriptor) : describeStatus(res.status))
        setLoading(false)
        return
      }

      setSuccess(true)
    } catch {
      setError(t('common.genericError'))
    } finally {
      setLoading(false)
    }
  }

  const inputClass = 'w-full h-auto ps-10 pe-11 py-3 bg-white/5 border border-white/10 rounded-md text-sm text-white placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500 transition-all'

  return (
    <div className="min-h-dvh flex items-center justify-center p-6 sm:p-8 relative overflow-hidden bg-[#09090b]">
      {/* Subtle background orbs */}
      <div className="absolute -top-24 -end-24 w-72 h-72 bg-emerald-500/10 rounded-full blur-3xl" />
      <div className="absolute -bottom-32 -start-32 w-80 h-80 bg-amber-500/10 rounded-full blur-3xl" />

      <div className="w-full max-w-md relative z-10">
        {/* Logo */}
        <div className="flex items-center justify-center mb-8">
          <Logo variant="full" size={44} onDark subtitle={t('common.pointOfSaleSystem')} />
        </div>

        {/* Form card */}
        <div className="glass-card-v2 rounded-2xl p-8">
          {success ? (
            /* Success state */
            <div className="text-center">
              <div className="mx-auto w-16 h-16 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center mb-6">
                <CheckCircle className="text-emerald-400" size={32} />
              </div>
              <h2 className="text-2xl font-extrabold text-white mb-2">{t('resetPassword.successTitle')}</h2>
              <p className="text-zinc-400 mb-8">
                {t('resetPassword.successBody')}
              </p>
              <Link
                href="/login"
                className="w-full h-auto min-h-[44px] xl:min-h-0 py-3 px-4 bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-700 hover:to-emerald-600 text-white font-semibold rounded-md transition-all shadow-lg shadow-emerald-600/25 hover:shadow-emerald-600/40 flex items-center justify-center gap-2"
              >
                {t('resetPassword.signIn')}
              </Link>
            </div>
          ) : (
            /* Form state */
            <>
              <div className="text-center mb-8">
                <h2 className="text-2xl font-extrabold text-white">{t('resetPassword.title')}</h2>
                <p className="text-zinc-500 mt-1">
                  {t('resetPassword.subtitle')}
                </p>
              </div>

              {error && (
                <div role="alert" className="mb-6 p-4 bg-red-500/10 border border-red-500/30 rounded-md">
                  <p className="text-red-400 text-sm">{error}</p>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-5">
                <div>
                  <Label htmlFor="newPassword" className="block text-sm font-medium text-zinc-300 mb-2">
                    {t('resetPassword.newPasswordLabel')}
                  </Label>
                  <div className="relative">
                    <Lock className="absolute start-3 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none" size={18} />
                    <Input
                      id="newPassword"
                      name="newPassword"
                      type={showPassword ? 'text' : 'password'}
                      placeholder={t('resetPassword.newPasswordPlaceholder')}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      required
                      minLength={8}
                      autoFocus
                      className={inputClass}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label={showPassword ? t('common.hidePassword') : t('common.showPassword')}
                      className="absolute end-3 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-300 transition-colors"
                    >
                      {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                  {newPassword.length > 0 && newPassword.length < 8 && (
                    <p className="text-amber-400 text-xs mt-1.5">{t('resetPassword.tooShort')}</p>
                  )}
                </div>

                <div>
                  <Label htmlFor="confirmPassword" className="block text-sm font-medium text-zinc-300 mb-2">
                    {t('resetPassword.confirmPasswordLabel')}
                  </Label>
                  <div className="relative">
                    <Lock className="absolute start-3 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none" size={18} />
                    <Input
                      id="confirmPassword"
                      name="confirmPassword"
                      type={showConfirmPassword ? 'text' : 'password'}
                      placeholder={t('resetPassword.confirmPasswordPlaceholder')}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      required
                      minLength={8}
                      className={inputClass}
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                      aria-label={showConfirmPassword ? t('common.hidePassword') : t('common.showPassword')}
                      className="absolute end-3 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-300 transition-colors"
                    >
                      {showConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                  {confirmPassword.length > 0 && newPassword !== confirmPassword && (
                    <p className="text-red-400 text-xs mt-1.5">{t('resetPassword.passwordsDoNotMatch')}</p>
                  )}
                </div>

                <Button
                  type="submit"
                  disabled={loading || newPassword.length < 8 || newPassword !== confirmPassword}
                  className="w-full h-auto py-3 px-4 bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-700 hover:to-emerald-600 text-white font-semibold rounded-md transition-all shadow-lg shadow-emerald-600/25 hover:shadow-emerald-600/40 flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  {loading ? (
                    <>
                      <Loader2 size={20} className="animate-spin" />
                      {t('resetPassword.submitting')}
                    </>
                  ) : (
                    t('resetPassword.submit')
                  )}
                </Button>
              </form>

              <div className="mt-6 text-center">
                <Link href="/login" className="text-emerald-400 hover:underline font-semibold inline-flex items-center gap-1.5 min-h-[44px] xl:min-h-0">
                  <ArrowLeft size={16} className="rtl:-scale-x-100" />
                  {t('common.backToSignIn')}
                </Link>
              </div>
            </>
          )}
        </div>

        {/* Security badge */}
        <div className="mt-6 flex items-center justify-center gap-2 text-zinc-500">
          <ShieldCheck size={14} />
          <span className="text-xs">{t('common.secureBadge')}</span>
        </div>
      </div>
    </div>
  )
}

function ResetPasswordFallback() {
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

export default function ResetPasswordClient({ hasResetToken }: { hasResetToken: boolean }) {
  return (
    <Suspense fallback={<ResetPasswordFallback />}>
      <ResetPasswordForm hasResetToken={hasResetToken} />
    </Suspense>
  )
}
