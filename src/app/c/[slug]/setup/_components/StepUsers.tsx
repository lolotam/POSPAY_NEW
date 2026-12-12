'use client'

import { useState, useMemo } from 'react'
import { useSession } from 'next-auth/react'
import { motion, AnimatePresence } from 'framer-motion'
import { useTranslations } from 'next-intl'
import { Users, Plus, Trash2, User, Mail, Shield, CheckCircle, XCircle, Check, ChevronDown } from 'lucide-react'
import type { SetupWizardData } from '@/lib/setup/create-seed-data'
import { Input } from '@ui-sdk/react/input'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { Button } from '@ui-sdk/react/button'
import { setupButtonClass, setupStyles } from './setupUi'

interface StepUsersProps {
  data: SetupWizardData
  onChange: (updates: Partial<SetupWizardData>) => void
}

/**
 * The roles a member of the team can be given.
 *
 * The value is the role the server knows, and the label is a display label.
 */
const ROLES = [
  { value: 'system_manager', labelKey: 'users.roles.system_manager' },
  { value: 'accounts_manager', labelKey: 'users.roles.accounts_manager' },
  { value: 'sales_manager', labelKey: 'users.roles.sales_manager' },
  { value: 'purchase_manager', labelKey: 'users.roles.purchase_manager' },
  { value: 'hr_manager', labelKey: 'users.roles.hr_manager' },
  { value: 'stock_manager', labelKey: 'users.roles.stock_manager' },
  { value: 'pos_user', labelKey: 'users.roles.pos_user' },
  { value: 'report_user', labelKey: 'users.roles.report_user' },
] as const

const DEFAULT_INVITED_USER = {
  email: '',
  role: 'pos_user',
  sendInvite: true
}

export function StepUsers({ data, onChange }: StepUsersProps) {
  const t = useTranslations('onboarding')
  const { data: session } = useSession()
  // Derive invited users from parent data (source of truth comes from wizardData)
  const invitedUsers = useMemo(() =>
    (data.users || []).map(user => ({
      email: user.email,
      role: user.role || 'pos_user',
      sendInvite: user.sendInvite !== false
    })),
    [data.users]
  )

  const [emailErrors, setEmailErrors] = useState<Record<number, string>>({})

  const handleUsersChange = (updatedUsers: typeof invitedUsers) => {
    onChange({ users: updatedUsers.map(user => ({
      email: user.email,
      role: user.role,
      sendInvite: user.sendInvite,
    })) })
  }

  const addUser = () => {
    if (invitedUsers.length >= 10) return
    handleUsersChange([...invitedUsers, { ...DEFAULT_INVITED_USER }])
  }

  const removeUser = (index: number) => {
    handleUsersChange(invitedUsers.filter((_, i) => i !== index))
  }

  const updateUser = (index: number, field: keyof typeof DEFAULT_INVITED_USER, value: string | boolean) => {
    const updated = [...invitedUsers]
    updated[index] = { ...updated[index], [field]: value }

    if (field === 'email') {
      const email = value as string
      if (email && !isValidEmail(email)) {
        setEmailErrors(prev => ({ ...prev, [index]: t('users.team.invalidEmail') }))
      } else {
        setEmailErrors(prev => {
          const newErrors = { ...prev }
          delete newErrors[index]
          return newErrors
        })
      }
    }

    handleUsersChange(updated)
  }

  const isValidEmail = (email: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)

  const roleItems = ROLES.map((role) => ({ value: role.value, label: t(role.labelKey) }))

  return (
    <div className="space-y-5">
      {/* Step Header */}
      <div>
        <h2 className="text-lg font-bold text-pp-fg tracking-tight">
          {t('users.title')}
        </h2>
        <p className="text-sm text-pp-fg-muted mt-0.5">
          {t('users.subtitle')}
        </p>
      </div>

      {/* Owner Card */}
      <div className="rounded-xl border border-pp-success bg-gradient-to-r from-pp-success-soft to-pp-surface p-4 flex items-center gap-3">
        <div className="w-10 h-10 bg-pp-success rounded-xl flex items-center justify-center flex-shrink-0 shadow-pp-sm">
          <User size={18} className="text-pp-primary-fg" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="text-sm font-semibold text-pp-fg">{t('users.owner.name')}</p>
            <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-pp-success-soft text-pp-success uppercase tracking-wide">
              {t('users.owner.admin')}
            </span>
          </div>
          <p className="text-xs text-pp-fg-muted truncate mt-0.5">
            <bdi dir="ltr">{session?.user?.email || t('users.owner.emailFallback')}</bdi>
          </p>
        </div>
        <Shield size={16} className="text-pp-success flex-shrink-0" />
      </div>

      {/* Team Members Section */}
      <div className="rounded-xl border border-pp-border bg-pp-surface p-5">
        <div className="flex items-center gap-3 mb-4">
          <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-pp-info-soft">
            <Users size={16} className="text-pp-primary" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-pp-fg">{t('users.team.title')}</h3>
            <p className="text-[11px] text-pp-fg-muted">{t('users.team.subtitle')}</p>
          </div>
        </div>

        {/* User Rows */}
        <div className="space-y-2.5 max-h-[320px] overflow-y-auto">
          <AnimatePresence>
            {invitedUsers.map((user, index) => (
              <motion.div
                key={index}
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.2 }}
                className="border border-pp-border rounded-xl p-3.5 bg-pp-surface-2/40"
              >
                <div className="flex flex-col sm:flex-row sm:items-start gap-2.5">
                  {/* Email */}
                  <div className="w-full sm:flex-1 min-w-0">
                    <div className="relative">
                      <Mail
                        size={14}
                        aria-hidden="true"
                        className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-pp-fg-muted"
                      />
                      <Input
                        type="email"
                        value={user.email}
                        onValueChange={(value) => updateUser(index, 'email', value)}
                        aria-label={t('users.team.emailPlaceholder')}
                        dir="ltr"
                        className={`${setupStyles.input} ps-9 ${
                          emailErrors[index] ? 'border-pp-danger focus-visible:border-pp-danger' : ''
                        }`}
                        placeholder={t('users.team.emailPlaceholder')}
                      />
                    </div>
                    {emailErrors[index] && (
                      <p className="text-[11px] text-pp-danger mt-1 flex items-center gap-1">
                        <XCircle size={10} /> {emailErrors[index]}
                      </p>
                    )}
                    {user.email && !emailErrors[index] && isValidEmail(user.email) && (
                      <p className="text-[11px] text-pp-success mt-1 flex items-center gap-1">
                        <CheckCircle size={10} /> {t('users.team.valid')}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 sm:contents">
                    {/* Role Select */}
                    <div className="flex-1 sm:w-40 sm:flex-none">
                      <Select
                        items={roleItems}
                        value={user.role}
                        onValueChange={(value) => {
                          if (value) updateUser(index, 'role', value)
                        }}
                      >
                        <SelectTrigger
                          aria-label={roleItems.find((role) => role.value === user.role)?.label || t('users.team.roleLabel')}
                          className={setupStyles.selectTrigger}
                        >
                          <SelectValue placeholder={t('users.team.roleLabel')} />
                          <ChevronDown size={15} className="shrink-0 text-pp-fg-muted" aria-hidden="true" />
                        </SelectTrigger>
                        <SelectContent className={setupStyles.selectContent}>
                          {roleItems.map((item) => (
                            <SelectItem
                              key={item.value}
                              value={item.value}
                              label={item.label}
                              className={setupStyles.selectItem}
                            >
                              <span className="flex-1 truncate">{item.label}</span>
                              <SelectItemIndicator className="text-pp-accent">
                                <Check size={14} aria-hidden="true" />
                              </SelectItemIndicator>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    {/* Invite Toggle */}
                    <label
                      className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 sm:pt-2.5 flex-shrink-0 cursor-pointer"
                      title={t('users.team.inviteTitle')}
                    >
                      <Checkbox
                        checked={user.sendInvite}
                        onCheckedChange={(checked) => updateUser(index, 'sendInvite', checked === true)}
                        aria-label={t('users.team.invite')}
                        className={setupStyles.checkbox}
                      >
                        <CheckboxIndicator>
                          <Check size={12} className="text-pp-primary-fg" aria-hidden="true" />
                        </CheckboxIndicator>
                      </Checkbox>
                      <span className="text-xs text-pp-fg-muted hidden sm:inline">{t('users.team.invite')}</span>
                    </label>

                    {/* Remove */}
                    <Button
                      type="button"
                      data-variant="ghost"
                      pendingAnnouncement=""
                      onClick={() => removeUser(index)}
                      aria-label={t('users.team.removeMember')}
                      className={setupButtonClass('ghost', 'icon', 'h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 rounded-lg text-pp-fg-muted hover:text-pp-danger hover:bg-pp-danger-soft flex-shrink-0')}
                      title={t('users.team.removeMember')}
                    >
                      <Trash2 size={14} />
                    </Button>
                  </div>
                </div>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>

        {/* Add User */}
        {invitedUsers.length < 10 && (
          <Button
            type="button"
            data-variant="outline"
            pendingAnnouncement=""
            onClick={addUser}
            className={setupButtonClass('outline', 'default', 'mt-3 w-full h-auto min-h-[44px] xl:min-h-0 py-2.5 border-2 border-dashed border-pp-border rounded-xl text-sm text-pp-fg-muted hover:border-pp-primary hover:text-pp-primary gap-2')}
          >
            <Plus size={15} />
            {t('users.team.addMember')}
          </Button>
        )}
      </div>

      {/* Note */}
      <div className="flex items-start gap-2.5 px-4 py-3 bg-pp-info-soft/60 border border-pp-primary rounded-xl">
        <Mail size={14} className="text-pp-primary flex-shrink-0 mt-0.5" />
        <p className="text-xs text-pp-primary leading-relaxed">
          {t('users.team.note')}
        </p>
      </div>
    </div>
  )
}
