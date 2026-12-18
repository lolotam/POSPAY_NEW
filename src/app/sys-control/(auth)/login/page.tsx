'use client'
import { adminError } from '@/app/sys-control/translations'
import { LanguageSwitch } from '@/components/i18n/LanguageSwitch'

import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Shield, Loader2, AlertCircle } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Card } from '@/components/pospay/Card'

export default function AdminLoginPage() {
  const t = useTranslations('sysControl')
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)

    try {
      const res = await fetch('/api/sys-control/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      })

      const data = await res.json()

      if (!res.ok) {
        setError(adminError(t, data, 'loginFailed'))
        return
      }

      // Redirect to admin dashboard
      router.push('/sys-control')
      router.refresh()
    } catch {
      setError(t('anErrorOccurredPleaseTryAgain'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-pp-bg px-4 py-8">
      <Card className="w-full max-w-md">
        <div className="mb-4 flex justify-end">
          <LanguageSwitch />
        </div>
        <div className="mb-6 text-center">
          <div className="mb-4 inline-flex size-16 items-center justify-center rounded-full bg-pp-accent text-pp-accent-fg">
            <Shield aria-hidden="true" className="size-8" />
          </div>
          <h1 className="text-pp-2xl font-bold text-pp-fg">{t('adminAccess')}</h1>
          <p className="mt-2 text-pp-md text-pp-fg-muted">{t('superAdministratorLogin')}</p>
        </div>

        <form onSubmit={handleSubmit}>
          {error && (
            <div
              role="alert"
              className="mb-6 flex items-center gap-2 rounded-pp-md border border-pp-danger bg-pp-danger-soft p-3 text-pp-danger"
            >
              <AlertCircle aria-hidden="true" className="size-5 shrink-0" />
              <span className="text-pp-sm">{error}</span>
            </div>
          )}

          <div className="space-y-4">
            <div>
              <label
                htmlFor="admin-email"
                className="mb-1 block text-pp-sm font-medium text-pp-fg-soft"
              >
                {t('emailAddress')}
              </label>
              <Input
                id="admin-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
                placeholder={t('adminExampleCom')}
                className="min-h-[44px]"
              />
            </div>

            <div>
              <label
                htmlFor="admin-password"
                className="mb-1 block text-pp-sm font-medium text-pp-fg-soft"
              >
                {t('password')}
              </label>
              <Input
                id="admin-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
                placeholder="••••••••"
                className="min-h-[44px]"
              />
            </div>
          </div>

          <Button
            type="submit"
            data-variant="primary"
            data-size="lg"
            disabled={loading}
            className="mt-6 min-h-[44px] w-full justify-center"
          >
            {loading ? (
              <>
                <Loader2 aria-hidden="true" className="size-5 animate-spin" />
                {t('signingIn')}
              </>
            ) : (
              t('signIn')
            )}
          </Button>
        </form>
      </Card>

      <p className="mt-6 w-full max-w-md text-center text-pp-sm text-pp-fg-muted">
        {t('thisIsARestrictedAreaUnauthorizedAccessIsProhibited')}
      </p>
    </div>
  )
}
