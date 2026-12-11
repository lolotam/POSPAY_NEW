'use client'

import { useState, useEffect, Suspense, use } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Mail, Lock, Loader2, ArrowLeft, CheckCircle, Eye, EyeOff } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Label } from '@ui-sdk/react/label'
import { errorContractHeaders } from '@/lib/errors/contract'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'

function StaffForgotPasswordForm({ slug }: { slug: string }) {
  const searchParams = useSearchParams()
  const resetToken = searchParams.get('token')

  // If token is present, show the reset form; otherwise show the forgot form
  if (resetToken) {
    return <ResetPasswordForm slug={slug} token={resetToken} />
  }

  return <ForgotPasswordForm slug={slug} />
}

function ForgotPasswordForm({ slug }: { slug: string }) {
  const t = useTranslations('auth')
  const [email, setEmail] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [companyName, setCompanyName] = useState('')

  useEffect(() => {
    fetch(`/api/c/${slug}/public-info`)
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (data?.name) setCompanyName(data.name)
      })
      .catch(() => {})
  }, [slug])

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setLoading(true)
    setError('')

    try {
      const res = await fetch('/api/auth/staff-forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, tenantSlug: slug }),
      })

      await res.json().catch(() => null)

      if (!res.ok) {
        // A limit is its own answer; every other refusal is a failure of the
        // request itself, never a statement about the address.
        setError(res.status === 429 ? t('forgotPassword.rateLimited') : t('common.genericError'))
        setLoading(false)
        return
      }

      // One acknowledgement for every state of the address: existing, missing
      // and restricted staff rows read the same.
      setSubmitted(true)
    } catch {
      setError(t('common.genericError'))
    } finally {
      setLoading(false)
    }
  }

  const displayName = companyName || slug

  return (
    <div className="min-h-dvh flex items-center justify-center p-6 sm:p-8 relative overflow-hidden bg-gradient-to-br from-pp-surface-2 to-pp-info-soft">
      <div className="absolute -top-24 -end-24 w-64 h-64 bg-pp-primary/10 rounded-full blur-3xl" />
      <div className="absolute -bottom-32 -start-32 w-80 h-80 bg-pp-primary/10 rounded-full blur-3xl" />

      <div className="w-full max-w-md relative z-10">
        <div className="glass-card p-8">
          {submitted ? (
            <div className="text-center">
              <div className="mx-auto w-16 h-16 rounded-full bg-pp-success-soft border border-pp-success flex items-center justify-center mb-6">
                <CheckCircle className="text-pp-success" size={32} />
              </div>
              <h2 className="text-2xl font-bold text-pp-fg mb-2">{t('forgotPassword.checkTitle')}</h2>
              <p className="text-pp-fg-soft mb-6">
                {t.rich('forgotPassword.staffCheckBody', {
                  email,
                  company: displayName,
                  emailText: (chunks) => <bdi dir="ltr">{chunks}</bdi>,
                })}
              </p>
              <p className="text-pp-fg-muted text-sm mb-8">
                {t('forgotPassword.staffCheckHint')}
              </p>
              <div className="space-y-3">
                <Button
                  type="button"
                  data-variant="secondary"
                  onClick={() => { setSubmitted(false); setEmail('') }}
                  className="w-full h-auto min-h-[44px] xl:min-h-0 py-3 font-medium"
                >
                  {t('forgotPassword.tryAnother')}
                </Button>
                <Link
                  href={`/c/${slug}/login`}
                  className="w-full min-h-[44px] py-3 px-4 btn-glow flex items-center justify-center gap-2"
                >
                  <ArrowLeft size={18} className="rtl:-scale-x-100" />
                  {t('common.backToSignIn')}
                </Link>
              </div>
            </div>
          ) : (
            <>
              <div className="text-center mb-8">
                <h2 className="text-2xl font-bold text-pp-fg">{t('forgotPassword.title')}</h2>
                <p className="text-pp-fg-muted mt-1">
                  {t('forgotPassword.staffSubtitle', { company: displayName })}
                </p>
              </div>

              {error && (
                <div className="mb-6 p-4 bg-pp-danger-soft border border-pp-danger rounded-md">
                  <p className="text-pp-danger text-sm">{error}</p>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-5">
                <div>
                  <Label htmlFor="email" className="block text-sm font-medium text-pp-fg-soft mb-2">
                    {t('common.emailAddress')}
                  </Label>
                  <div className="relative">
                    <Mail className="absolute start-3 top-1/2 -translate-y-1/2 text-pp-fg-muted pointer-events-none" size={18} />
                    <Input
                      id="email"
                      name="email"
                      type="email"
                      placeholder={t('accountLogin.emailPlaceholder')}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                      autoFocus
                      className="auth-input"
                    />
                  </div>
                </div>

                <Button
                  type="submit"
                  disabled={loading}
                  className="w-full h-auto min-h-[44px] py-3 gap-2 font-semibold"
                >
                  {loading ? (
                    <>
                      <Loader2 size={20} className="animate-spin" />
                      {t('forgotPassword.sending')}
                    </>
                  ) : (
                    t('forgotPassword.send')
                  )}
                </Button>
              </form>

              <div className="mt-6 text-center">
                <Link
                  href={`/c/${slug}/login`}
                  className="text-pp-primary hover:underline font-medium inline-flex items-center min-h-[44px] xl:min-h-0 gap-1.5"
                >
                  <ArrowLeft size={16} className="rtl:-scale-x-100" />
                  {t('common.backToSignIn')}
                </Link>
              </div>
            </>
          )}
        </div>

        <div className="mt-6 flex items-center justify-center gap-2 text-pp-fg-muted">
          <Lock size={14} />
          <span className="text-xs">{t('forgotPassword.companySecured')}</span>
        </div>
      </div>
    </div>
  )
}

function ResetPasswordForm({ slug, token }: { slug: string; token: string }) {
  const t = useTranslations('auth')
  const { describe, describeStatus } = useErrorDisplay()
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const [companyName, setCompanyName] = useState('')

  useEffect(() => {
    fetch(`/api/c/${slug}/public-info`)
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (data?.name) setCompanyName(data.name)
      })
      .catch(() => {})
  }, [slug])

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError('')

    if (newPassword !== confirmPassword) {
      setError(t('resetPassword.passwordsDoNotMatch'))
      return
    }

    if (newPassword.length < 8) {
      setError(t('resetPassword.tooShort'))
      return
    }

    setLoading(true)

    try {
      const res = await fetch('/api/auth/staff-reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: JSON.stringify({ token, newPassword }),
      })

      const data = await res.json()

      if (!res.ok) {
        const descriptor = resolveErrorDescriptor(data)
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

  const displayName = companyName || slug

  return (
    <div className="min-h-dvh flex items-center justify-center p-6 sm:p-8 relative overflow-hidden bg-gradient-to-br from-pp-surface-2 to-pp-info-soft">
      <div className="absolute -top-24 -end-24 w-64 h-64 bg-pp-primary/10 rounded-full blur-3xl" />
      <div className="absolute -bottom-32 -start-32 w-80 h-80 bg-pp-primary/10 rounded-full blur-3xl" />

      <div className="w-full max-w-md relative z-10">
        <div className="glass-card p-8">
          {success ? (
            <div className="text-center">
              <div className="mx-auto w-16 h-16 rounded-full bg-pp-success-soft border border-pp-success flex items-center justify-center mb-6">
                <CheckCircle className="text-pp-success" size={32} />
              </div>
              <h2 className="text-2xl font-bold text-pp-fg mb-2">{t('resetPassword.successTitle')}</h2>
              <p className="text-pp-fg-soft mb-8">
                {t('resetPassword.staffSuccessBody', { company: displayName })}
              </p>
              <Link
                href={`/c/${slug}/login`}
                className="btn-glow w-full py-3 px-4 flex items-center justify-center gap-2"
              >
                {t('resetPassword.signIn')}
              </Link>
            </div>
          ) : (
            <>
              <div className="text-center mb-8">
                <h2 className="text-2xl font-bold text-pp-fg">{t('resetPassword.staffTitle')}</h2>
                <p className="text-pp-fg-muted mt-1">
                  {t('resetPassword.staffSubtitle', { company: displayName })}
                </p>
              </div>

              {error && (
                <div className="mb-6 p-4 bg-pp-danger-soft border border-pp-danger rounded-md">
                  <p className="text-pp-danger text-sm">{error}</p>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-5">
                <div>
                  <Label htmlFor="newPassword" className="block text-sm font-medium text-pp-fg-soft mb-2">
                    {t('resetPassword.newPasswordLabel')}
                  </Label>
                  <div className="relative">
                    <Lock className="absolute start-3 top-1/2 -translate-y-1/2 text-pp-fg-muted pointer-events-none" size={18} />
                    <Input
                      id="newPassword"
                      type={showPassword ? 'text' : 'password'}
                      placeholder={t('resetPassword.newPasswordPlaceholder')}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      required
                      minLength={8}
                      autoFocus
                      className="auth-input"
                      style={{ paddingInlineEnd: '3rem' }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label={showPassword ? t('common.hidePassword') : t('common.showPassword')}
                      className="absolute end-0.5 top-1/2 -translate-y-1/2 w-[44px] h-[44px] flex items-center justify-center rounded-pp-md text-pp-fg-muted hover:text-pp-fg-soft focus-visible:outline-2 focus-visible:outline-pp-ring transition-colors"
                    >
                      {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                </div>

                <div>
                  <Label htmlFor="confirmPassword" className="block text-sm font-medium text-pp-fg-soft mb-2">
                    {t('resetPassword.confirmPasswordLabel')}
                  </Label>
                  <div className="relative">
                    <Lock className="absolute start-3 top-1/2 -translate-y-1/2 text-pp-fg-muted pointer-events-none" size={18} />
                    <Input
                      id="confirmPassword"
                      type={showPassword ? 'text' : 'password'}
                      placeholder={t('resetPassword.confirmPasswordPlaceholder')}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      required
                      minLength={8}
                      className="auth-input"
                    />
                  </div>
                </div>

                <Button
                  type="submit"
                  disabled={loading}
                  className="w-full h-auto min-h-[44px] py-3 gap-2 font-semibold"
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
                <Link
                  href={`/c/${slug}/login`}
                  className="text-pp-primary hover:underline font-medium inline-flex items-center min-h-[44px] xl:min-h-0 gap-1.5"
                >
                  <ArrowLeft size={16} className="rtl:-scale-x-100" />
                  {t('common.backToSignIn')}
                </Link>
              </div>
            </>
          )}
        </div>

        <div className="mt-6 flex items-center justify-center gap-2 text-pp-fg-muted">
          <Lock size={14} />
          <span className="text-xs">{t('forgotPassword.companySecured')}</span>
        </div>
      </div>
    </div>
  )
}

function PageFallback() {
  const t = useTranslations('auth')
  return (
    <div className="min-h-dvh flex items-center justify-center bg-gradient-to-br from-pp-surface-2 to-pp-info-soft">
      <div className="flex items-center gap-3">
        <Loader2 size={24} className="animate-spin text-pp-primary" />
        <span className="text-pp-fg-soft">{t('common.loading')}</span>
      </div>
    </div>
  )
}

export default function StaffForgotPasswordPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params)
  return (
    <Suspense fallback={<PageFallback />}>
      <StaffForgotPasswordForm slug={slug} />
    </Suspense>
  )
}
