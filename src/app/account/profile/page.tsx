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
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('profile.title')}</h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">{t('profile.loadingSubtitle')}</p>
        </div>
        <PageSkeleton layout="form" />
      </div>
    )
  }

  return (
    <div className="max-w-2xl space-y-8">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('profile.title')}</h1>
        <p className="text-gray-500 dark:text-gray-400 mt-1">
          {t('profile.subtitle')}
        </p>
      </div>

      {/* Avatar Section */}
      <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center gap-3">
          <div className="w-10 h-10 bg-indigo-100 dark:bg-indigo-900/30 rounded-md flex items-center justify-center">
            <Camera className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{t('profile.picture.title')}</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('profile.picture.subtitle')}</p>
          </div>
        </div>
        <div className="p-6">
          <div className="flex flex-col sm:flex-row items-center gap-4 sm:gap-6">
            {/* Avatar preview */}
            <div className="relative">
              {profile?.avatarUrl ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={profile.avatarUrl}
                  alt={profile.fullName}
                  className="w-24 h-24 rounded-full object-cover border-2 border-gray-200 dark:border-gray-700"
                />
              ) : (
                <div className="w-24 h-24 rounded-full bg-gray-100 dark:bg-gray-700 flex items-center justify-center border-2 border-gray-200 dark:border-gray-700">
                  <span className="text-2xl font-semibold text-gray-400">{userInitials}</span>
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
                className="inline-flex h-auto items-center justify-center gap-2 border-0 px-4 py-2 bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 rounded hover:bg-gray-800 dark:hover:bg-gray-300 transition-colors text-sm font-medium disabled:opacity-50 w-full sm:w-auto min-h-[44px] xl:min-h-0"
              >
                <Camera className="w-4 h-4" />
                {profile?.avatarUrl ? t('profile.picture.changePhoto') : t('profile.picture.uploadPhoto')}
              </Button>
              {profile?.avatarUrl && (
                <Button
                  onClick={handleRemoveAvatar}
                  disabled={uploadingAvatar}
                  className="inline-flex h-auto items-center justify-center gap-2 border border-red-200 dark:border-red-800 px-4 py-2 text-red-600 dark:text-red-400 rounded hover:bg-red-50 dark:hover:bg-red-900/30 transition-colors text-sm font-medium disabled:opacity-50 w-full sm:w-auto min-h-[44px] xl:min-h-0"
                >
                  <Trash2 className="w-4 h-4" />
                  {tUi('badge.remove')}
                </Button>
              )}
              <p className="text-xs text-gray-400 mt-1">{t('profile.picture.hint')}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Profile Information */}
      <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center gap-3">
          <div className="w-10 h-10 bg-blue-100 dark:bg-blue-900/30 rounded-md flex items-center justify-center">
            <User className="w-5 h-5 text-blue-600 dark:text-blue-400" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{t('common.profileInformation')}</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('profile.information.subtitle')}</p>
          </div>
        </div>
        <div className="p-6 space-y-5">
          <div>
            <Label htmlFor="email" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              {t('common.emailAddress')}
            </Label>
            <div className="relative">
              <Mail className="absolute start-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
              <Input
                id="email"
                value={profile?.email || ''}
                disabled
                dir="ltr"
                className="w-full h-auto ps-12 pe-4 py-3 border border-gray-200 dark:border-gray-600 rounded-md bg-gray-50 dark:bg-gray-700 text-gray-500 dark:text-gray-400 cursor-not-allowed disabled:opacity-100"
              />
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
              {t('common.emailCannotBeChanged')}
            </p>
          </div>

          <div>
            <Label htmlFor="fullName" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              {t('common.fullName')}
            </Label>
            <div className="relative">
              <User className="absolute start-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
              <Input
                id="fullName"
                value={formData.fullName}
                onChange={(e) => setFormData((prev) => ({ ...prev, fullName: e.target.value }))}
                autoComplete="name"
                className="w-full h-auto ps-12 pe-4 py-3 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-md focus:ring-2 focus:ring-gray-900 focus:border-gray-900 transition-all dark:placeholder-gray-400"
                placeholder={t('profile.information.fullNamePlaceholder')}
              />
            </div>
          </div>

          <div>
            <Label htmlFor="phone" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              {t('common.phoneNumber')}
            </Label>
            <div className="relative">
              <Phone className="absolute start-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
              <Input
                id="phone"
                value={formData.phone}
                onChange={(e) => setFormData((prev) => ({ ...prev, phone: e.target.value }))}
                placeholder="+1 234 567 8900"
                autoComplete="tel"
                dir="ltr"
                className="w-full h-auto ps-12 pe-4 py-3 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-md focus:ring-2 focus:ring-gray-900 focus:border-gray-900 transition-all dark:placeholder-gray-400"
              />
            </div>
          </div>

          <div className="pt-2">
            <Button
              onClick={handleSaveProfile}
              disabled={saving}
              pendingAnnouncement=""
              className="inline-flex h-auto items-center gap-2 border-0 px-6 py-3 bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 rounded-md hover:bg-gray-800 dark:hover:bg-gray-300 transition-colors font-medium disabled:opacity-50 min-h-[44px] xl:min-h-0"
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
      <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center gap-3">
          <div className="w-10 h-10 bg-amber-100 dark:bg-amber-900/30 rounded-md flex items-center justify-center">
            <Lock className="w-5 h-5 text-amber-600 dark:text-amber-400" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{t('profile.password.title')}</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('profile.password.subtitle')}</p>
          </div>
        </div>
        <div className="p-6 space-y-5">
          {passwordError && (
            <div className="p-4 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-400 rounded-md text-sm flex items-center gap-2">
              <Shield className="w-4 h-4" />
              {passwordError}
            </div>
          )}

          <div>
            <Label htmlFor="currentPassword" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              {t('common.currentPassword')}
            </Label>
            <div className="relative">
              <Lock className="absolute start-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
              <Input
                id="currentPassword"
                type={showPasswords.current ? 'text' : 'password'}
                value={passwordData.currentPassword}
                onChange={(e) =>
                  setPasswordData((prev) => ({ ...prev, currentPassword: e.target.value }))
                }
                autoComplete="current-password"
                dir="ltr"
                className="w-full h-auto ps-12 pe-12 py-3 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-md focus:ring-2 focus:ring-gray-900 focus:border-gray-900 transition-all dark:placeholder-gray-400"
                placeholder={t('profile.password.currentPlaceholder')}
              />
              <Button
                type="button"
                onClick={() => setShowPasswords((prev) => ({ ...prev, current: !prev.current }))}
                aria-label={showPasswords.current ? t('common.hidePassword') : t('common.showPassword')}
                className="absolute end-4 top-1/2 -translate-y-1/2 h-auto w-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 border-0 bg-transparent p-0 text-gray-400 shadow-none hover:bg-transparent hover:text-gray-600 dark:hover:text-gray-300"
              >
                {showPasswords.current ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
              </Button>
            </div>
          </div>

          <div>
            <Label htmlFor="newPassword" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              {t('common.newPassword')}
            </Label>
            <div className="relative">
              <Lock className="absolute start-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
              <Input
                id="newPassword"
                type={showPasswords.new ? 'text' : 'password'}
                value={passwordData.newPassword}
                onChange={(e) =>
                  setPasswordData((prev) => ({ ...prev, newPassword: e.target.value }))
                }
                autoComplete="new-password"
                dir="ltr"
                className="w-full h-auto ps-12 pe-12 py-3 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-md focus:ring-2 focus:ring-gray-900 focus:border-gray-900 transition-all dark:placeholder-gray-400"
                placeholder={t('profile.password.newPlaceholder')}
              />
              <Button
                type="button"
                onClick={() => setShowPasswords((prev) => ({ ...prev, new: !prev.new }))}
                aria-label={showPasswords.new ? t('common.hidePassword') : t('common.showPassword')}
                className="absolute end-4 top-1/2 -translate-y-1/2 h-auto w-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 border-0 bg-transparent p-0 text-gray-400 shadow-none hover:bg-transparent hover:text-gray-600 dark:hover:text-gray-300"
              >
                {showPasswords.new ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
              </Button>
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
              {t('profile.password.minimumHint')}
            </p>
          </div>

          <div>
            <Label htmlFor="confirmPassword" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              {t('common.confirmNewPassword')}
            </Label>
            <div className="relative">
              <Lock className="absolute start-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
              <Input
                id="confirmPassword"
                type={showPasswords.confirm ? 'text' : 'password'}
                value={passwordData.confirmPassword}
                onChange={(e) =>
                  setPasswordData((prev) => ({ ...prev, confirmPassword: e.target.value }))
                }
                autoComplete="new-password"
                dir="ltr"
                className="w-full h-auto ps-12 pe-12 py-3 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-md focus:ring-2 focus:ring-gray-900 focus:border-gray-900 transition-all dark:placeholder-gray-400"
                placeholder={t('profile.password.confirmPlaceholder')}
              />
              <Button
                type="button"
                onClick={() => setShowPasswords((prev) => ({ ...prev, confirm: !prev.confirm }))}
                aria-label={showPasswords.confirm ? t('common.hidePassword') : t('common.showPassword')}
                className="absolute end-4 top-1/2 -translate-y-1/2 h-auto w-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 border-0 bg-transparent p-0 text-gray-400 shadow-none hover:bg-transparent hover:text-gray-600 dark:hover:text-gray-300"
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
              className="inline-flex h-auto items-center gap-2 border-0 px-6 py-3 bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 rounded-md hover:bg-gray-800 dark:hover:bg-gray-300 transition-colors font-medium disabled:opacity-50 min-h-[44px] xl:min-h-0"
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
      <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center gap-3">
          <div className="w-10 h-10 bg-purple-100 dark:bg-purple-900/30 rounded-md flex items-center justify-center">
            <Shield className="w-5 h-5 text-purple-600 dark:text-purple-400" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{t('profile.account.title')}</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('profile.account.subtitle')}</p>
          </div>
        </div>
        <div className="p-6">
          <div className="grid gap-4">
            <div className="flex items-center justify-between py-3 border-b border-gray-100 dark:border-gray-700">
              <div className="flex items-center gap-3">
                <Shield className="w-5 h-5 text-gray-400" />
                <span className="text-gray-600 dark:text-gray-400">{t('profile.account.id')}</span>
              </div>
              <span className="font-mono text-sm text-gray-900 dark:text-white bg-gray-100 dark:bg-gray-700 px-3 py-1 rounded">
                <bdi dir="ltr">{profile?.id?.slice(0, 8)}...</bdi>
              </span>
            </div>
            <div className="flex items-center justify-between py-3 border-b border-gray-100 dark:border-gray-700">
              <div className="flex items-center gap-3">
                <Calendar className="w-5 h-5 text-gray-400" />
                <span className="text-gray-600 dark:text-gray-400">{t('profile.account.memberSince')}</span>
              </div>
              <span className="text-gray-900 dark:text-white font-medium">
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
            <div className="flex items-center justify-between py-3">
              <div className="flex items-center gap-3">
                <Mail className="w-5 h-5 text-gray-400" />
                <span className="text-gray-600 dark:text-gray-400">{t('profile.account.emailVerified')}</span>
              </div>
              {profile?.emailVerified ? (
                <span className="inline-flex items-center gap-1 px-3 py-1 bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400 text-sm font-medium rounded-full">
                  <Check className="w-4 h-4" />
                  {t('profile.account.verified')}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-3 py-1 bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400 text-sm font-medium rounded-full">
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
