'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Mail, Loader2, ArrowLeft, CheckCircle, ShieldCheck } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Label } from '@ui-sdk/react/label'
import { Input } from '@ui-sdk/react/input'
import { Logo } from '@/components/ui/logo'

export default function ForgotPasswordClient() {
  const t = useTranslations('auth')
  const [email, setEmail] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [submitted, setSubmitted] = useState(false)

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setLoading(true)
    setError('')

    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })

      if (!res.ok) {
        // A limit is its own answer; every other refusal is a failure of the
        // request itself, never a statement about the address.
        setError(res.status === 429 ? t('forgotPassword.rateLimited') : t('common.genericError'))
        setLoading(false)
        return
      }

      // One acknowledgement for every state of the address: existing, missing
      // and restricted accounts read the same.
      setSubmitted(true)
    } catch {
      setError(t('common.genericError'))
    } finally {
      setLoading(false)
    }
  }

  const inputClass = 'w-full h-auto min-h-[44px] xl:min-h-0 ps-10 pe-4 py-3 bg-white/5 border border-white/10 rounded-md text-sm text-white placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500 transition-all'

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
          {submitted ? (
            /* Success state */
            <div className="text-center">
              <div className="mx-auto w-16 h-16 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center mb-6">
                <CheckCircle className="text-emerald-400" size={32} />
              </div>
              <h2 className="text-2xl font-extrabold text-white mb-2">{t('forgotPassword.checkTitle')}</h2>
              <p className="text-zinc-400 mb-6">
                {t.rich('forgotPassword.checkBody', {
                  email,
                  emailText: (chunks) => <bdi dir="ltr">{chunks}</bdi>,
                })}
              </p>
              <p className="text-zinc-500 text-sm mb-8">
                {t('forgotPassword.checkHint')}
              </p>
              <div className="space-y-3">
                <Button
                  type="button"
                  onClick={() => {
                    setSubmitted(false)
                    setEmail('')
                  }}
                  className="w-full h-auto min-h-[44px] xl:min-h-0 py-3 px-4 bg-white/5 border border-white/10 hover:bg-white/10 text-white font-semibold rounded-md transition-all"
                >
                  {t('forgotPassword.tryAnother')}
                </Button>
                <Link
                  href="/login"
                  className="w-full h-auto min-h-[44px] xl:min-h-0 py-3 px-4 bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-700 hover:to-emerald-600 text-white font-semibold rounded-md transition-all shadow-lg shadow-emerald-600/25 hover:shadow-emerald-600/40 flex items-center justify-center gap-2"
                >
                  <ArrowLeft size={18} className="rtl:-scale-x-100" />
                  {t('common.backToSignIn')}
                </Link>
              </div>
            </div>
          ) : (
            /* Form state */
            <>
              <div className="text-center mb-8">
                <h2 className="text-2xl font-extrabold text-white">{t('forgotPassword.title')}</h2>
                <p className="text-zinc-500 mt-1">
                  {t('forgotPassword.subtitle')}
                </p>
              </div>

              {error && (
                <div role="alert" className="mb-6 p-4 bg-red-500/10 border border-red-500/30 rounded-md">
                  <p className="text-red-400 text-sm">{error}</p>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-5">
                <div>
                  <Label htmlFor="email" className="block text-sm font-medium text-zinc-300 mb-2">
                    {t('forgotPassword.emailLabel')}
                  </Label>
                  <div className="relative">
                    <Mail className="absolute start-3 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none" size={18} />
                    <Input
                      id="email"
                      name="email"
                      type="email"
                      placeholder={t('forgotPassword.emailPlaceholder')}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                      autoFocus
                      className={inputClass}
                    />
                  </div>
                </div>

                <Button
                  type="submit"
                  disabled={loading}
                  className="w-full h-auto min-h-[44px] xl:min-h-0 py-3 px-4 bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-700 hover:to-emerald-600 text-white font-semibold rounded-md transition-all shadow-lg shadow-emerald-600/25 hover:shadow-emerald-600/40 flex items-center justify-center gap-2 disabled:opacity-60"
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
