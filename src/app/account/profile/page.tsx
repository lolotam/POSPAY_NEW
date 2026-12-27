'use client'

import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Label } from '@ui-sdk/react/label'
import { PageSkeleton } from '@/components/ui/skeleton'
import { intlLocaleOf } from '@/i18n/config'
import { toast } from '@/components/ui/toast'
import { useUnsavedChangesWarning } from '@/hooks'
import {
  User,
  Lock,
  Save,
  Check,
  Eye,
  EyeOff,
  Mail,
  Phone,
  Calendar,
  Shield,
  Loader2,
  Camera,
  Trash2
} from 'lucide-react'

interface AccountProfile {
  id: string
  email: string
  fullName: string
  phone: string | null
  avatarUrl: string | null
  emailVerified: boolean
  createdAt: string
}

function resizeImage(file: File, maxDimension: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')

    if (!ctx) {
      reject(new Error('Canvas context not available'))
      return
    }

    img.onload = () => {
      URL.revokeObjectURL(img.src)
      let width = img.width
      let height = img.height

      if (width > height && width > maxDimension) {
        height = (height * maxDimension) / width
        width = maxDimension
      } else if (height > maxDimension) {
        width = (width * maxDimension) / height
        height = maxDimension
      }

      canvas.width = Math.round(width)
      canvas.height = Math.round(height)
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)

      const quality = ['image/jpeg', 'image/webp'].includes(file.type) ? 0.85 : undefined
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob)
          else reject(new Error('Failed to create blob'))
        },
        file.type,
        quality
      )
    }

    img.onerror = () => {
      URL.revokeObjectURL(img.src)
      reject(new Error('Failed to load image'))
    }
    img.src = URL.createObjectURL(file)
  })
}

export default function ProfilePage() {
  const t = useTranslations('account')
  const tUi = useTranslations('ui')
  const locale = useLocale()
  const [profile, setProfile] = useState<AccountProfile | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [savingPassword, setSavingPassword] = useState(false)
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const [passwordError, setPasswordError] = useState('')
  const avatarInputRef = useRef<HTMLInputElement>(null)

  const [formData, setFormData] = useState({
    fullName: '',
    phone: '',
  })

  const [passwordData, setPasswordData] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  })

  const [showPasswords, setShowPasswords] = useState({
    current: false,
    new: false,
    confirm: false,
  })

  // Track unsaved changes for profile form
  const hasUnsavedChanges = useMemo(() => {
    if (!profile) return false
    return formData.fullName !== profile.fullName || formData.phone !== (profile.phone || '')
  }, [formData, profile])

  useUnsavedChangesWarning(hasUnsavedChanges)

  const fetchProfile = useCallback(async () => {
    try {
      const res = await fetch('/api/account')
      if (res.ok) {
        const data = await res.json()
        setProfile(data)
        setFormData({
          fullName: data.fullName,
          phone: data.phone || '',
        })
      }
    } catch (error) {
      console.error('Failed to fetch profile:', error)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchProfile()
  }, [fetchProfile])

  const userInitials = (profile?.fullName || '')
    .split(' ')
    .map((n: string) => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2) || '?'

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    const allowedTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp']
    if (!allowedTypes.includes(file.type)) {
      toast.error(t('profile.picture.invalidFileType'))
      return
    }

    if (file.size > 2 * 1024 * 1024) {
      toast.error(t('profile.picture.fileTooLarge'))
      return
    }

    setUploadingAvatar(true)

    try {
      const resized = await resizeImage(file, 300)
      const formData = new FormData()
      formData.append('avatar', resized, file.name)

      const res = await fetch('/api/account/avatar', {
        method: 'POST',
        body: formData,
      })

      const data = await res.json()

      if (!res.ok) {
        toast.error(data.error || t('profile.picture.uploadFailed'))
        return
      }

      setProfile((prev) => prev ? { ...prev, avatarUrl: data.avatarUrl } : prev)
      toast.success(t('profile.picture.updated'))
    } catch {
      toast.error(t('profile.picture.uploadFailed'))
    } finally {
      setUploadingAvatar(false)
      if (avatarInputRef.current) avatarInputRef.current.value = ''
    }
  }

  const handleRemoveAvatar = async () => {
    setUploadingAvatar(true)

    try {
      const res = await fetch('/api/account/avatar', { method: 'DELETE' })

      if (!res.ok) {
        const data = await res.json()
        toast.error(data.error || t('profile.picture.removeFailed'))
        return
      }

      setProfile((prev) => prev ? { ...prev, avatarUrl: null } : prev)
      toast.success(t('profile.picture.removed'))
    } catch {
      toast.error(t('profile.picture.removeFailed'))
    } finally {
      setUploadingAvatar(false)
    }
  }

  const handleSaveProfile = async () => {
    setSaving(true)

    try {
      const res = await fetch('/api/account', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        // The phone is sent only when the user changed it, so a profile that failed to load
        // (empty field) can never wipe a stored number. An emptied field sends null: it
        // clears the number, which an account without one (a Google account) has.
        body: JSON.stringify({
          fullName: formData.fullName,
          ...(profile && formData.phone !== (profile.phone || '') ? { phone: formData.phone.trim() || null } : {}),
        }),
      })

      const data = await res.json()

      if (!res.ok) {
        toast.error(data.error || t('common.failedToSaveProfile'))
        return
      }

      setProfile(data)
      // Show what is stored now, so a following save compares against it.
      setFormData((prev) => ({ ...prev, phone: data.phone || '' }))
      toast.success(t('profile.information.saved'))
    } catch {
      toast.error(t('common.failedToSaveProfile'))
    } finally {
      setSaving(false)
    }
  }

  const handleChangePassword = async () => {
    setPasswordError('')

    if (passwordData.newPassword !== passwordData.confirmPassword) {
      setPasswordError(t('profile.password.mismatch'))
      return
    }

    if (passwordData.newPassword.length < 8) {
      setPasswordError(t('common.passwordMinLength'))
      return
    }

    setSavingPassword(true)

    try {
      const res = await fetch('/api/account/password', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword: passwordData.currentPassword,
          newPassword: passwordData.newPassword,
        }),
      })

      const data = await res.json()

      if (!res.ok) {
        setPasswordError(data.error || t('common.failedToChangePassword'))
        return
      }

      setPasswordData({
        currentPassword: '',
        newPassword: '',
        confirmPassword: '',
      })
      toast.success(t('profile.password.updated'))
    } catch {
      setPasswordError(t('common.failedToChangePassword'))
    } finally {
      setSavingPassword(false)
    }
  }

  if (loading) {
    return (
      <div className="max-w-2xl space-y-8">
        <div>
          <h1 className="text-pp-2xl font-semibold tracking-tight text-pp-fg">{t('profile.title')}</h1>
          <p className="mt-1 text-pp-sm text-pp-fg-muted">{t('profile.loadingSubtitle')}</p>
        </div>
        <PageSkeleton layout="form" />
      </div>
    )
  }

  return (
    <div className="max-w-3xl space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-pp-2xl font-semibold tracking-tight text-pp-fg">{t('profile.title')}</h1>
        <p className="mt-1 text-pp-sm text-pp-fg-muted">
          {t('profile.subtitle')}
        </p>
      </div>

      {/* Avatar Section */}
      <div className="rounded-pp-lg border border-pp-border bg-pp-surface text-pp-fg shadow-pp-xs">
        <div className="account-card-header justify-start">
          <div className="account-icon-box account-icon-box-accent">
            <Camera className="size-5" />
          </div>
          <div>
            <h2 className="text-pp-lg font-semibold">{t('profile.picture.title')}</h2>
            <p className="text-pp-sm text-pp-fg-muted">{t('profile.picture.subtitle')}</p>
          </div>
        </div>
        <div className="p-4 sm:p-5">
          <div className="flex flex-col sm:flex-row items-center gap-4 sm:gap-6">
            {/* Avatar preview */}
            <div className="relative">
              {profile?.avatarUrl ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={profile.avatarUrl}
                  alt={profile.fullName}
                  className="size-20 rounded-full border border-pp-border object-cover"
                />
              ) : (
                <div className="flex size-20 items-center justify-center rounded-full border border-pp-border bg-pp-surface-2">
                  <span className="text-pp-2xl font-semibold text-pp-fg-muted">{userInitials}</span>
                </div>
              )}
              {uploadingAvatar && (
                <div className="absolute inset-0 rounded-full bg-black/40 flex items-center justify-center">
                  <Loader2 className="w-6 h-6 animate-spin text-white" />
                </div>
              )}
            </div>

            {/* Upload controls */}
            <div className="flex flex-col gap-2 w-full sm:w-auto items-center sm:items-start">
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/png,image/jpeg,image/jpg,image/webp"
                onChange={handleAvatarUpload}
                className="hidden"
              />
              <Button
                onClick={() => avatarInputRef.current?.click()}
                disabled={uploadingAvatar}
                data-variant="secondary"
                className="h-auto w-full min-h-[44px] sm:w-auto xl:min-h-[36px]"
              >
                <Camera className="w-4 h-4" />
                {profile?.avatarUrl ? t('profile.picture.changePhoto') : t('profile.picture.uploadPhoto')}
              </Button>
              {profile?.avatarUrl && (
                <Button
                  onClick={handleRemoveAvatar}
                  disabled={uploadingAvatar}
                  data-variant="ghost"
                  className="h-auto w-full min-h-[44px] text-pp-danger hover:bg-pp-danger-soft sm:w-auto xl:min-h-[36px]"
                >
                  <Trash2 className="w-4 h-4" />
                  {tUi('badge.remove')}
                </Button>
              )}
              <p className="mt-1 text-pp-xs text-pp-fg-muted">{t('profile.picture.hint')}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Profile Information */}
      <div className="rounded-pp-lg border border-pp-border bg-pp-surface text-pp-fg shadow-pp-xs">
        <div className="account-card-header justify-start">
          <div className="account-icon-box">
            <User className="size-5" />
          </div>
          <div>
            <h2 className="text-pp-lg font-semibold">{t('common.profileInformation')}</h2>
            <p className="text-pp-sm text-pp-fg-muted">{t('profile.information.subtitle')}</p>
          </div>
        </div>
        <div className="space-y-4 p-4 sm:p-5">
          <div>
            <Label htmlFor="email" className="mb-2 block text-pp-sm font-medium">
              {t('common.emailAddress')}
            </Label>
            <div className="relative">
              <Mail className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-pp-fg-muted" />
              <Input
                id="email"
                value={profile?.email || ''}
                disabled
                dir="ltr"
                className="account-input ps-10 disabled:opacity-100"
              />
            </div>
            <p className="mt-2 text-pp-xs text-pp-fg-muted">
              {t('common.emailCannotBeChanged')}
            </p>
          </div>

          <div>
            <Label htmlFor="fullName" className="mb-2 block text-pp-sm font-medium">
              {t('common.fullName')}
            </Label>
            <div className="relative">
              <User className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-pp-fg-muted" />
              <Input
                id="fullName"
                value={formData.fullName}
                onChange={(e) => setFormData((prev) => ({ ...prev, fullName: e.target.value }))}
                autoComplete="name"
                className="account-input ps-10"
                placeholder={t('profile.information.fullNamePlaceholder')}
              />
            </div>
          </div>

          <div>
            <Label htmlFor="phone" className="mb-2 block text-pp-sm font-medium">
              {t('common.phoneNumber')}
            </Label>
            <div className="relative">
              <Phone className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-pp-fg-muted" />
              <Input
                id="phone"
                value={formData.phone}
                onChange={(e) => setFormData((prev) => ({ ...prev, phone: e.target.value }))}
                placeholder="+1 234 567 8900"
                autoComplete="tel"
                dir="ltr"
                className="account-input ps-10"
              />
            </div>
          </div>

          <div className="pt-2">
            <Button
              onClick={handleSaveProfile}
              disabled={saving}
              pendingAnnouncement=""
              data-variant="primary"
              className="h-auto min-h-[44px] xl:min-h-[36px]"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              {saving ? tUi('dialog.saving') : tUi('grid.saveChanges')}
            </Button>
          </div>
        </div>
      </div>

      {/* Change Password */}
      <div className="rounded-pp-lg border border-pp-border bg-pp-surface text-pp-fg shadow-pp-xs">
        <div className="account-card-header justify-start">
          <div className="account-icon-box">
            <Lock className="size-5" />
          </div>
          <div>
            <h2 className="text-pp-lg font-semibold">{t('profile.password.title')}</h2>
            <p className="text-pp-sm text-pp-fg-muted">{t('profile.password.subtitle')}</p>
          </div>
        </div>
        <div className="space-y-4 p-4 sm:p-5">
          {passwordError && (
            <div className="flex items-center gap-2 rounded-pp-md bg-pp-danger-soft p-3 text-pp-sm text-pp-danger">
              <Shield className="size-4 shrink-0" />
              {passwordError}
            </div>
          )}

          <div>
            <Label htmlFor="currentPassword" className="mb-2 block text-pp-sm font-medium">
              {t('common.currentPassword')}
            </Label>
            <div className="relative">
              <Lock className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-pp-fg-muted" />
              <Input
                id="currentPassword"
                type={showPasswords.current ? 'text' : 'password'}
                value={passwordData.currentPassword}
                onChange={(e) =>
                  setPasswordData((prev) => ({ ...prev, currentPassword: e.target.value }))
                }
                autoComplete="current-password"
                dir="ltr"
                className="account-input ps-10 pe-12"
                placeholder={t('profile.password.currentPlaceholder')}
              />
              <Button
                type="button"
                onClick={() => setShowPasswords((prev) => ({ ...prev, current: !prev.current }))}
                aria-label={showPasswords.current ? t('common.hidePassword') : t('common.showPassword')}
                data-variant="ghost"
                className="absolute end-0 top-1/2 h-auto w-auto min-h-[44px] min-w-[44px] -translate-y-1/2 p-0 text-pp-fg-muted xl:min-h-[38px]"
              >
                {showPasswords.current ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
              </Button>
            </div>
          </div>

          <div>
            <Label htmlFor="newPassword" className="mb-2 block text-pp-sm font-medium">
              {t('common.newPassword')}
            </Label>
            <div className="relative">
              <Lock className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-pp-fg-muted" />
              <Input
                id="newPassword"
                type={showPasswords.new ? 'text' : 'password'}
                value={passwordData.newPassword}
                onChange={(e) =>
                  setPasswordData((prev) => ({ ...prev, newPassword: e.target.value }))
                }
                autoComplete="new-password"
                dir="ltr"
                className="account-input ps-10 pe-12"
                placeholder={t('profile.password.newPlaceholder')}
              />
              <Button
                type="button"
                onClick={() => setShowPasswords((prev) => ({ ...prev, new: !prev.new }))}
                aria-label={showPasswords.new ? t('common.hidePassword') : t('common.showPassword')}
                data-variant="ghost"
                className="absolute end-0 top-1/2 h-auto w-auto min-h-[44px] min-w-[44px] -translate-y-1/2 p-0 text-pp-fg-muted xl:min-h-[38px]"
              >
                {showPasswords.new ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
              </Button>
            </div>
            <p className="mt-2 text-pp-xs text-pp-fg-muted">
              {t('profile.password.minimumHint')}
            </p>
          </div>

          <div>
            <Label htmlFor="confirmPassword" className="mb-2 block text-pp-sm font-medium">
              {t('common.confirmNewPassword')}
            </Label>
            <div className="relative">
              <Lock className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-pp-fg-muted" />
              <Input
                id="confirmPassword"
                type={showPasswords.confirm ? 'text' : 'password'}
                value={passwordData.confirmPassword}
                onChange={(e) =>
                  setPasswordData((prev) => ({ ...prev, confirmPassword: e.target.value }))
                }
                autoComplete="new-password"
                dir="ltr"
                className="account-input ps-10 pe-12"
                placeholder={t('profile.password.confirmPlaceholder')}
              />
              <Button
                type="button"
                onClick={() => setShowPasswords((prev) => ({ ...prev, confirm: !prev.confirm }))}
                aria-label={showPasswords.confirm ? t('common.hidePassword') : t('common.showPassword')}
                data-variant="ghost"
                className="absolute end-0 top-1/2 h-auto w-auto min-h-[44px] min-w-[44px] -translate-y-1/2 p-0 text-pp-fg-muted xl:min-h-[38px]"
              >
                {showPasswords.confirm ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
              </Button>
            </div>
          </div>

          <div className="pt-2">
            <Button
              onClick={handleChangePassword}
              disabled={
                savingPassword ||
                !passwordData.currentPassword ||
                !passwordData.newPassword ||
                !passwordData.confirmPassword
              }
              pendingAnnouncement=""
              data-variant="secondary"
              className="h-auto min-h-[44px] xl:min-h-[36px]"
            >
              {savingPassword ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Shield className="w-4 h-4" />
              )}
              {savingPassword ? t('profile.password.updating') : t('common.updatePassword')}
            </Button>
          </div>
        </div>
      </div>

      {/* Account Info */}
      <div className="rounded-pp-lg border border-pp-border bg-pp-surface text-pp-fg shadow-pp-xs">
        <div className="account-card-header justify-start">
          <div className="account-icon-box">
            <Shield className="size-5" />
          </div>
          <div>
            <h2 className="text-pp-lg font-semibold">{t('profile.account.title')}</h2>
            <p className="text-pp-sm text-pp-fg-muted">{t('profile.account.subtitle')}</p>
          </div>
        </div>
        <div>
          <div className="account-ledger-list">
            <div className="account-ledger-row flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <Shield className="size-4 text-pp-fg-muted" />
                <span className="text-pp-fg-muted">{t('profile.account.id')}</span>
              </div>
              <span className="min-w-0 rounded-pp-sm bg-pp-surface-2 px-2 py-1 font-mono text-pp-xs wrap-anywhere">
                <bdi dir="ltr">{profile?.id?.slice(0, 8)}...</bdi>
              </span>
            </div>
            <div className="account-ledger-row flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <Calendar className="size-4 text-pp-fg-muted" />
                <span className="text-pp-fg-muted">{t('profile.account.memberSince')}</span>
              </div>
              <span className="font-medium account-ledger-num">
                <bdi dir="ltr">
                  {profile?.createdAt
                    ? new Date(profile.createdAt).toLocaleDateString(intlLocaleOf(locale), {
                        year: 'numeric',
                        month: 'long',
                        day: 'numeric',
                      })
                    : '-'}
                </bdi>
              </span>
            </div>
            <div className="account-ledger-row flex flex-wrap items-center justify-between gap-2 rounded-b-pp-lg">
              <div className="flex items-center gap-3">
                <Mail className="size-4 text-pp-fg-muted" />
                <span className="text-pp-fg-muted">{t('profile.account.emailVerified')}</span>
              </div>
              {profile?.emailVerified ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-pp-success-soft px-2 py-1 text-pp-xs font-medium text-pp-success">
                  <Check className="w-4 h-4" />
                  {t('profile.account.verified')}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-pp-warning-soft px-2 py-1 text-pp-xs font-medium text-pp-warning">
                  {t('profile.account.pending')}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
