'use client'

import { useState, useMemo } from 'react'
import { useSession } from 'next-auth/react'
import { motion, AnimatePresence } from 'framer-motion'
import { Users, Plus, Trash2, User, Mail, Shield, CheckCircle, XCircle } from 'lucide-react'
import type { SetupWizardData } from '@/lib/setup/create-seed-data'
import { FormInput, FormSelect } from '@/components/ui/form-elements'
import { Button } from '@/components/ui/button'

interface StepUsersProps {
  data: SetupWizardData
  onChange: (updates: Partial<SetupWizardData>) => void
}

const ROLES = [
  { value: 'system_manager', label: 'System Manager' },
  { value: 'accounts_manager', label: 'Accounts Manager' },
  { value: 'sales_manager', label: 'Sales Manager' },
  { value: 'purchase_manager', label: 'Purchase Manager' },
  { value: 'hr_manager', label: 'HR Manager' },
  { value: 'stock_manager', label: 'Stock Manager' },
  { value: 'pos_user', label: 'POS User' },
  { value: 'report_user', label: 'Report User' },
]

const DEFAULT_INVITED_USER = {
  email: '',
  role: 'pos_user',
  sendInvite: true
}

export function StepUsers({ data, onChange }: StepUsersProps) {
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
        setEmailErrors(prev => ({ ...prev, [index]: 'Invalid email' }))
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

  return (
    <div className="space-y-5">
      {/* Step Header */}
      <div>
        <h2 className="text-lg font-bold text-pp-fg tracking-tight">
          Users & Permissions
        </h2>
        <p className="text-sm text-pp-fg-muted mt-0.5">
          Invite team members by email and assign roles.
        </p>
      </div>

      {/* Owner Card */}
      <div className="rounded-xl border border-pp-success bg-gradient-to-r from-pp-success-soft to-pp-surface p-4 flex items-center gap-3">
        <div className="w-10 h-10 bg-gradient-to-br from-pp-success to-pp-success rounded-xl flex items-center justify-center flex-shrink-0 shadow-pp-sm">
          <User size={18} className="text-pp-primary-fg" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="text-sm font-semibold text-pp-fg">You (Owner)</p>
            <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-pp-success-soft text-pp-success uppercase tracking-wide">
              Admin
            </span>
          </div>
          <p className="text-xs text-pp-fg-muted truncate mt-0.5">
            {session?.user?.email || 'Your email'}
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
            <h3 className="text-sm font-semibold text-pp-fg">Team Members</h3>
            <p className="text-[11px] text-pp-fg-muted">Add up to 10 team members</p>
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
                    <FormInput
                      type="email"
                      value={user.email}
                      onChange={(e) => updateUser(index, 'email', e.target.value)}
                      leftIcon={<Mail size={14} />}
                      error={!!emailErrors[index]}
                      placeholder="email@company.com"
                    />
                    {emailErrors[index] && (
                      <p className="text-[11px] text-pp-danger mt-1 flex items-center gap-1">
                        <XCircle size={10} /> {emailErrors[index]}
                      </p>
                    )}
                    {user.email && !emailErrors[index] && isValidEmail(user.email) && (
                      <p className="text-[11px] text-pp-success mt-1 flex items-center gap-1">
                        <CheckCircle size={10} /> Valid
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 sm:contents">
                    {/* Role Select */}
                    <div className="flex-1 sm:w-40 sm:flex-none">
                      <FormSelect
                        value={user.role}
                        onChange={(e) => updateUser(index, 'role', e.target.value)}
                      >
                        {ROLES.map((role) => (
                          <option key={role.value} value={role.value}>
                            {role.label}
                          </option>
                        ))}
                      </FormSelect>
                    </div>

                    {/* Invite Toggle */}
                    <label className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 sm:pt-2.5 flex-shrink-0 cursor-pointer" title="Send invite email">
                      <input
                        type="checkbox"
                        checked={user.sendInvite}
                        onChange={(e) => updateUser(index, 'sendInvite', e.target.checked)}
                        className="w-3.5 h-3.5 rounded border-pp-border text-pp-primary focus:ring-pp-ring"
                      />
                      <span className="text-xs text-pp-fg-muted hidden sm:inline">Invite</span>
                    </label>

                    {/* Remove */}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => removeUser(index)}
                      aria-label="Remove team member"
                      className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 rounded-lg text-pp-fg-muted hover:text-pp-danger hover:bg-pp-danger-soft flex-shrink-0"
                      title="Remove"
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
            variant="outline"
            onClick={addUser}
            className="mt-3 w-full h-auto min-h-[44px] xl:min-h-0 py-2.5 border-2 border-dashed border-pp-border rounded-xl text-sm text-pp-fg-muted hover:border-pp-primary hover:text-pp-primary gap-2"
          >
            <Plus size={15} />
            Add Team Member
          </Button>
        )}
      </div>

      {/* Note */}
      <div className="flex items-start gap-2.5 px-4 py-3 bg-pp-info-soft/60 border border-pp-primary rounded-xl">
        <Mail size={14} className="text-pp-primary flex-shrink-0 mt-0.5" />
        <p className="text-xs text-pp-primary leading-relaxed">
          Invitations are sent after setup. Existing users are added immediately.
          You can always add more users later from Settings.
        </p>
      </div>
    </div>
  )
}
