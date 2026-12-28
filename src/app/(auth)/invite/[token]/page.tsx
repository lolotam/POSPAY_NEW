'use client'

import { useState, useEffect, use } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { User, Lock, Building2, Loader2, CheckCircle, AlertCircle, Phone } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Label } from '@ui-sdk/react/label'
import { Logo } from '@/components/ui/logo'
import { errorContractHeaders } from '@/lib/errors/contract'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'

interface TenantAssignment {
  tenantId: string
  tenantName: string
  tenantSlug: string
  businessType: string
  role: string
}

interface InviteData {
  email: string
  invitedBy: string
  expiresAt: string
  tenantAssignments: TenantAssignment[]
}

export default function InviteAcceptPage({
  params,
}: {
  params: Promise<{ token: string }>
}) {
  const t = useTranslations('auth')
  const { describe, describeStatus } = useErrorDisplay()
  const { token } = use(params)
  const [invite, setInvite] = useState<InviteData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [accepting, setAccepting] = useState(false)
  const [success, setSuccess] = useState(false)
  const [accountMode, setAccountMode] = useState<'new' | 'existing'>('new')

  const [formData, setFormData] = useState({
    fullName: '',
    phone: '',
    password: '',
    confirmPassword: '',
  })

  useEffect(() => {
    async function fetchInvite() {
      try {
        const res = await fetch(`/api/invites/${token}`, { headers: errorContractHeaders() })
        const data = await res.json().catch(() => null)

        if (!res.ok) {
          // The lookup is the same answer for a missing, an expired and an
          // already used invitation.
          const descriptor = resolveErrorDescriptor(data)
          setError(descriptor ? describe(descriptor) : describeStatus(res.status))
          return
        }

        setInvite(data)
      } catch {
        setError(t('invite.invalidBody'))
      } finally {
        setLoading(false)
      }
    }

    fetchInvite()
  }, [token, t, describe, describeStatus])

  const handleAccept = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    if (accountMode === 'existing') {
      if (!formData.password) {
        setError(t('invite.invalidBody'))
        return
      }
    } else {
      // Validate for new accounts
      if (!formData.fullName.trim()) {
        setError(t('invite.nameRequired'))
        return
      }
      if (!formData.phone.trim()) {
        setError(t('invite.phoneRequired'))
        return
      }
      if (formData.password.length < 8) {
        setError(t('invite.tooShort'))
        return
      }
      if (formData.password !== formData.confirmPassword) {
        setError(t('invite.passwordsDoNotMatch'))
        return
      }
    }

    setAccepting(true)

    try {
      const res = await fetch(`/api/invites/${token}/accept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: JSON.stringify(
          accountMode === 'existing'
            ? { password: formData.password }
            : {
                fullName: formData.fullName.trim(),
                phone: formData.phone.trim(),
                password: formData.password,
                confirmPassword: formData.confirmPassword,
              }
        ),
      })

      const data = await res.json().catch(() => null)

      if (!res.ok) {
        // Every refusal of the acceptance reads the same, so the answer never
        // tells whether an account exists for the invited address.
        const descriptor = resolveErrorDescriptor(data)
        setError(descriptor ? describe(descriptor) : describeStatus(res.status))
        setAccepting(false)
        return
      }

      setSuccess(true)
    } catch {
      setError(t('invite.invalidBody'))
      setAccepting(false)
    }
  }

  if (loading) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-gray-50">
        <div className="flex items-center gap-3">
          <Loader2 size={24} className="animate-spin text-blue-600" />
          <span className="text-gray-600">{t('invite.loading')}</span>
        </div>
      </div>
    )
  }

  if (error && !invite) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-gray-50">
        <div className="max-w-md w-full mx-4">
          <div className="bg-white rounded-2xl shadow-xl p-8 border border-gray-100 text-center">
            <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
              <AlertCircle className="w-8 h-8 text-red-600" />
            </div>
            <h2 className="text-xl font-bold text-gray-900 mb-2">{t('invite.invalidTitle')}</h2>
            <p className="text-gray-600 mb-6">{error}</p>
            <Link href="/login">
              <Button className="inline-flex items-center justify-center whitespace-nowrap rounded text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring disabled:pointer-events-none disabled:opacity-60 h-8 px-3 py-1.5 gap-1.5 bg-pp-primary text-pp-primary-fg shadow-sm hover:bg-pp-primary-hover">
                {t('invite.goToLogin')}
              </Button>
            </Link>
          </div>
        </div>
      </div>
    )
  }

  if (success) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-gray-50">
        <div className="max-w-md w-full mx-4">
          <div className="bg-white rounded-2xl shadow-xl p-8 border border-gray-100 text-center">
            <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
              <CheckCircle className="w-8 h-8 text-green-600" />
            </div>
            <h2 className="text-xl font-bold text-gray-900 mb-2">{t('invite.acceptedTitle')}</h2>
            <p className="text-gray-600 mb-6">
              {t('invite.acceptedBody')}
            </p>
            <Link href="/login">
              <Button className="inline-flex items-center justify-center whitespace-nowrap rounded text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring disabled:pointer-events-none disabled:opacity-60 w-full h-8 px-3 py-1.5 gap-1.5 bg-pp-primary text-pp-primary-fg shadow-sm hover:bg-pp-primary-hover">
                {t('invite.signIn')}
              </Button>
            </Link>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-dvh flex items-center justify-center bg-gray-50 py-12 px-4">
      <div className="max-w-lg w-full">
        {/* Header */}
        <div className="flex items-center justify-center gap-3 mb-8">
          <Logo size={48} />
          <div>
            <h1 className="text-2xl font-bold text-gray-900">PosPay</h1>
            <p className="text-gray-500 text-sm">{t('common.pointOfSaleSystem')}</p>
          </div>
        </div>

        <div className="bg-white rounded-2xl shadow-xl p-8 border border-gray-100">
          <div className="text-center mb-6">
            <h2 className="text-xl font-bold text-gray-900">{t('invite.invitedTitle')}</h2>
            <p className="text-gray-500 mt-1">
              {t('invite.invitedBody', { name: invite?.invitedBy || '' })}
            </p>
          </div>

          {/* Companies you're invited to */}
          <div className="mb-6">
            <Label className="block text-sm font-medium text-gray-700 mb-2">
              {t('invite.accessLabel')}
            </Label>
            <div className="space-y-2">
              {invite?.tenantAssignments.map((tenant) => (
                <div
                  key={tenant.tenantId}
                  className="flex items-center justify-between p-3 bg-gray-50 rounded"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 bg-blue-100 rounded flex items-center justify-center">
                      <Building2 className="w-4 h-4 text-blue-600" />
                    </div>
                    <div>
                      <div className="font-medium text-gray-900">{tenant.tenantName}</div>
                      <div className="text-xs text-gray-500 capitalize">{tenant.businessType.replace('_', ' ')}</div>
                    </div>
                  </div>
                  <span className="text-xs px-2 py-1 bg-blue-100 text-blue-700 rounded capitalize">
                    {tenant.role}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {error && (
            <div role="alert" className="mb-6 p-4 bg-red-50 border border-red-200 rounded-md">
              <p className="text-red-600 text-sm">{error}</p>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 mb-6">
            <Button
              type="button"
              onClick={() => {
                setAccountMode('new')
                setError('')
              }}
              className={`inline-flex items-center justify-center whitespace-nowrap rounded text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring disabled:pointer-events-none disabled:opacity-60 h-7 px-2.5 text-xs gap-1 ${
                accountMode === 'new'
                  ? 'bg-pp-primary text-pp-primary-fg shadow-sm hover:bg-pp-primary-hover'
                  : 'border border-pp-border-strong bg-pp-surface text-pp-fg shadow-sm hover:bg-pp-surface-2'
              }`}
            >
              {t('invite.modeNew')}
            </Button>
            <Button
              type="button"
              onClick={() => {
                setAccountMode('existing')
                setError('')
              }}
              className={`inline-flex items-center justify-center whitespace-nowrap rounded text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring disabled:pointer-events-none disabled:opacity-60 h-7 px-2.5 text-xs gap-1 ${
                accountMode === 'existing'
                  ? 'bg-pp-primary text-pp-primary-fg shadow-sm hover:bg-pp-primary-hover'
                  : 'border border-pp-border-strong bg-pp-surface text-pp-fg shadow-sm hover:bg-pp-surface-2'
              }`}
            >
              {t('invite.modeExisting')}
            </Button>
          </div>

          {accountMode === 'existing' ? (
            // Existing account - confirm with the account password
            <form onSubmit={handleAccept} className="space-y-4">
              <div className="p-4 bg-blue-50 border border-blue-200 rounded-md">
                <p className="text-blue-800 text-sm">
                  {t('invite.acceptingAs', { email: invite?.email || '' })}
                </p>
              </div>

              <div>
                <Label htmlFor="existingPassword">{t('invite.existingPasswordLabel')}</Label>
                <div className="relative mt-1">
                  <Lock className="absolute start-3 top-1/2 -translate-y-1/2 text-gray-400" size={20} />
                  <Input
                    id="existingPassword"
                    type="password"
                    value={formData.password}
                    onChange={(e) => setFormData((prev) => ({ ...prev, password: e.target.value }))}
                    placeholder={t('invite.existingPasswordPlaceholder')}
                    className="ps-11"
                    autoComplete="current-password"
                    required
                  />
                </div>
              </div>

              <Button type="submit" disabled={accepting} className={`inline-flex items-center justify-center whitespace-nowrap rounded text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring disabled:pointer-events-none disabled:opacity-60 w-full h-8 px-3 py-1.5 gap-1.5 bg-pp-primary text-pp-primary-fg shadow-sm hover:bg-pp-primary-hover`}>
                {accepting ? (
                  <>
                    <Loader2 size={20} className="animate-spin me-2" />
                    {t('invite.accepting')}
                  </>
                ) : (
                  t('invite.accept')
                )}
              </Button>
            </form>
          ) : (
            // New account - need to create
            <form onSubmit={handleAccept} className="space-y-4">
              <div className="p-4 bg-gray-50 rounded">
                <Label className="text-gray-600 text-sm">{t('invite.emailLabel')}</Label>
                <p className="font-medium text-gray-900"><bdi dir="ltr">{invite?.email}</bdi></p>
              </div>

              <div>
                <Label htmlFor="fullName">{t('invite.nameLabel')}</Label>
                <div className="relative mt-1">
                  <User className="absolute start-3 top-1/2 -translate-y-1/2 text-gray-400" size={20} />
                  <Input
                    id="fullName"
                    value={formData.fullName}
                    onChange={(e) => setFormData((prev) => ({ ...prev, fullName: e.target.value }))}
                    placeholder={t('invite.namePlaceholder')}
                    className="ps-11"
                    required
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="phone">{t('invite.phoneLabel')}</Label>
                <div className="relative mt-1">
                  <Phone className="absolute start-3 top-1/2 -translate-y-1/2 text-gray-400" size={20} />
                  <Input
                    id="phone"
                    type="tel"
                    value={formData.phone}
                    onChange={(e) => setFormData((prev) => ({ ...prev, phone: e.target.value }))}
                    placeholder={t('invite.phonePlaceholder')}
                    className="ps-11"
                    required
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="password">{t('invite.passwordLabel')}</Label>
                <div className="relative mt-1">
                  <Lock className="absolute start-3 top-1/2 -translate-y-1/2 text-gray-400" size={20} />
                  <Input
                    id="password"
                    type="password"
                    value={formData.password}
                    onChange={(e) => setFormData((prev) => ({ ...prev, password: e.target.value }))}
                    placeholder={t('invite.passwordPlaceholder')}
                    className="ps-11"
                    required
                    minLength={8}
                  />
                </div>
                <p className="text-xs text-gray-500 mt-1">{t('invite.tooShort')}</p>
              </div>

              <div>
                <Label htmlFor="confirmPassword">{t('invite.confirmPasswordLabel')}</Label>
                <div className="relative mt-1">
                  <Lock className="absolute start-3 top-1/2 -translate-y-1/2 text-gray-400" size={20} />
                  <Input
                    id="confirmPassword"
                    type="password"
                    value={formData.confirmPassword}
                    onChange={(e) => setFormData((prev) => ({ ...prev, confirmPassword: e.target.value }))}
                    placeholder={t('invite.confirmPasswordPlaceholder')}
                    className="ps-11"
                    required
                  />
                </div>
              </div>

              <Button type="submit" disabled={accepting} className={`inline-flex items-center justify-center whitespace-nowrap rounded text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring disabled:pointer-events-none disabled:opacity-60 w-full h-8 px-3 py-1.5 gap-1.5 bg-pp-primary text-pp-primary-fg shadow-sm hover:bg-pp-primary-hover`}>
                {accepting ? (
                  <>
                    <Loader2 size={20} className="animate-spin me-2" />
                    {t('invite.creating')}
                  </>
                ) : (
                  t('invite.createAndAccept')
                )}
              </Button>
            </form>
          )}

          <div className="mt-6 text-center">
            <p className="text-sm text-gray-500">
              {t('invite.alreadyHaveAccount')}{' '}
              <Link href="/login" className="text-blue-600 hover:text-blue-700 font-medium">
                {t('invite.signIn')}
              </Link>
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
