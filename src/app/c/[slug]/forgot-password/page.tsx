'use client'

import { useState, useEffect, Suspense, use } from 'react'
import Link from 'next/link'
import { Mail, Lock, Loader2, ArrowLeft, CheckCircle, Eye, EyeOff } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { Button } from '@/components/ui/button'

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

      const data = await res.json()

      if (!res.ok) {
        setError(data.error || 'Something went wrong. Please try again.')
        setLoading(false)
        return
      }

      setSubmitted(true)
    } catch {
      setError('An error occurred. Please try again.')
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
              <h2 className="text-2xl font-bold text-pp-fg mb-2">Check your email</h2>
              <p className="text-pp-fg-soft mb-6">
                If a staff account exists with <span className="font-medium text-pp-fg">{email}</span> at {displayName}, we&apos;ve sent password reset instructions.
              </p>
              <p className="text-pp-fg-muted text-sm mb-8">
                Didn&apos;t receive an email? Check your spam folder, or try again.
              </p>
              <div className="space-y-3">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => { setSubmitted(false); setEmail('') }}
                  className="w-full h-auto min-h-[44px] xl:min-h-0 py-3 font-medium"
                >
                  Try another email
                </Button>
                <Link
                  href={`/c/${slug}/login`}
                  className="w-full min-h-[44px] py-3 px-4 btn-glow flex items-center justify-center gap-2"
                >
                  <ArrowLeft size={18} className="rtl:-scale-x-100" />
                  Back to Sign In
                </Link>
              </div>
            </div>
          ) : (
            <>
              <div className="text-center mb-8">
                <h2 className="text-2xl font-bold text-pp-fg">Forgot password?</h2>
                <p className="text-pp-fg-muted mt-1">
                  Enter your email and we&apos;ll send you a link to reset your {displayName} password.
                </p>
              </div>

              {error && (
                <div className="mb-6 p-4 bg-pp-danger-soft border border-pp-danger rounded-md">
                  <p className="text-pp-danger text-sm">{error}</p>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-5">
                <div>
                  <label htmlFor="email" className="block text-sm font-medium text-pp-fg-soft mb-2">
                    Email Address
                  </label>
                  <div className="relative">
                    <Mail className="absolute start-3 top-1/2 -translate-y-1/2 text-pp-fg-muted pointer-events-none" size={18} />
                    <input
                      id="email"
                      name="email"
                      type="email"
                      placeholder="you@example.com"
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
                      Sending...
                    </>
                  ) : (
                    'Send Reset Link'
                  )}
                </Button>
              </form>

              <div className="mt-6 text-center">
                <Link
                  href={`/c/${slug}/login`}
                  className="text-pp-primary hover:underline font-medium inline-flex items-center min-h-[44px] xl:min-h-0 gap-1.5"
                >
                  <ArrowLeft size={16} className="rtl:-scale-x-100" />
                  Back to Sign In
                </Link>
              </div>
            </>
          )}
        </div>

        <div className="mt-6 flex items-center justify-center gap-2 text-pp-fg-muted">
          <Lock size={14} />
          <span className="text-xs">Company-secured workspace</span>
        </div>
      </div>
    </div>
  )
}

function ResetPasswordForm({ slug, token }: { slug: string; token: string }) {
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
      setError('Passwords do not match.')
      return
    }

    if (newPassword.length < 8) {
      setError('Password must be at least 8 characters.')
      return
    }

    setLoading(true)

    try {
      const res = await fetch('/api/auth/staff-reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, newPassword }),
      })

      const data = await res.json()

      if (!res.ok) {
        setError(data.error || 'Failed to reset password. Please try again.')
        setLoading(false)
        return
      }

      setSuccess(true)
    } catch {
      setError('An error occurred. Please try again.')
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
              <h2 className="text-2xl font-bold text-pp-fg mb-2">Password reset!</h2>
              <p className="text-pp-fg-soft mb-8">
                Your password has been updated successfully. You can now sign in to {displayName} with your new password.
              </p>
              <Link
                href={`/c/${slug}/login`}
                className="btn-glow w-full py-3 px-4 flex items-center justify-center gap-2"
              >
                Sign In
              </Link>
            </div>
          ) : (
            <>
              <div className="text-center mb-8">
                <h2 className="text-2xl font-bold text-pp-fg">Set new password</h2>
                <p className="text-pp-fg-muted mt-1">
                  Choose a new password for your {displayName} account.
                </p>
              </div>

              {error && (
                <div className="mb-6 p-4 bg-pp-danger-soft border border-pp-danger rounded-md">
                  <p className="text-pp-danger text-sm">{error}</p>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-5">
                <div>
                  <label htmlFor="newPassword" className="block text-sm font-medium text-pp-fg-soft mb-2">
                    New Password
                  </label>
                  <div className="relative">
                    <Lock className="absolute start-3 top-1/2 -translate-y-1/2 text-pp-fg-muted pointer-events-none" size={18} />
                    <input
                      id="newPassword"
                      type={showPassword ? 'text' : 'password'}
                      placeholder="Enter new password"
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
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute end-0.5 top-1/2 -translate-y-1/2 w-[44px] h-[44px] flex items-center justify-center rounded-pp-md text-pp-fg-muted hover:text-pp-fg-soft focus-visible:outline-2 focus-visible:outline-pp-ring transition-colors"
                    >
                      {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="confirmPassword" className="block text-sm font-medium text-pp-fg-soft mb-2">
                    Confirm Password
                  </label>
                  <div className="relative">
                    <Lock className="absolute start-3 top-1/2 -translate-y-1/2 text-pp-fg-muted pointer-events-none" size={18} />
                    <input
                      id="confirmPassword"
                      type={showPassword ? 'text' : 'password'}
                      placeholder="Confirm new password"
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
                      Resetting...
                    </>
                  ) : (
                    'Reset Password'
                  )}
                </Button>
              </form>

              <div className="mt-6 text-center">
                <Link
                  href={`/c/${slug}/login`}
                  className="text-pp-primary hover:underline font-medium inline-flex items-center min-h-[44px] xl:min-h-0 gap-1.5"
                >
                  <ArrowLeft size={16} className="rtl:-scale-x-100" />
                  Back to Sign In
                </Link>
              </div>
            </>
          )}
        </div>

        <div className="mt-6 flex items-center justify-center gap-2 text-pp-fg-muted">
          <Lock size={14} />
          <span className="text-xs">Company-secured workspace</span>
        </div>
      </div>
    </div>
  )
}

function PageFallback() {
  return (
    <div className="min-h-dvh flex items-center justify-center bg-gradient-to-br from-pp-surface-2 to-pp-info-soft">
      <div className="flex items-center gap-3">
        <Loader2 size={24} className="animate-spin text-pp-primary" />
        <span className="text-pp-fg-soft">Loading...</span>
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
