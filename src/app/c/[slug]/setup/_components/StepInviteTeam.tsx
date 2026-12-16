'use client'

import { useTranslations } from 'next-intl'
import { Users, Plus, Trash2, SkipForward } from 'lucide-react'
import type { SetupWizardData } from '@/lib/setup/create-seed-data'
import { useStepSuggestions } from './useStepSuggestions'
import { AISuggestionTip } from './AISuggestionChip'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface StepInviteTeamProps {
  data: SetupWizardData
  businessType: string
  companySlug: string
  onChange: (updates: Partial<SetupWizardData>) => void
  onNext: () => void
  onBack: () => void
}

function getRolesForBusinessType(businessType: string, t: ReturnType<typeof useTranslations<'onboarding'>>) {
  switch (businessType) {
    case 'restaurant':
      return [
        { value: 'manager', label: t('stepInviteTeam.manager') },
        { value: 'cashier', label: t('stepInviteTeam.cashier') },
        { value: 'chef', label: t('stepInviteTeam.chef') },
        { value: 'waiter', label: t('stepInviteTeam.waiter') },
      ]
    case 'auto_service':
      return [
        { value: 'manager', label: t('stepInviteTeam.manager') },
        { value: 'cashier', label: t('stepInviteTeam.cashier') },
        { value: 'technician', label: t('stepInviteTeam.technician') },
      ]
    default:
      return [
        { value: 'manager', label: t('stepInviteTeam.manager') },
        { value: 'cashier', label: t('stepInviteTeam.cashier') },
      ]
  }
}

export function StepInviteTeam({ data, businessType, companySlug, onChange, onNext, onBack }: StepInviteTeamProps) {
  const t = useTranslations('onboarding')
  const roles = getRolesForBusinessType(businessType, t)
  const invites = data.teamInvites || []

  const { suggestions, loading } = useStepSuggestions<{ suggestedRoles: string[]; tip: string }>({
    step: 'team',
    context: { businessType },
    companySlug,
  })

  const addInvite = () => {
    if (invites.length >= 5) return
    onChange({
      teamInvites: [...invites, { email: '', role: roles[0].value }],
    })
  }

  const updateInvite = (index: number, field: 'email' | 'role', value: string) => {
    const updated = [...invites]
    updated[index] = { ...updated[index], [field]: value }
    onChange({ teamInvites: updated })
  }

  const removeInvite = (index: number) => {
    onChange({ teamInvites: invites.filter((_, i) => i !== index) })
  }

  const hasValidInvites = invites.some(inv => inv.email.trim() && inv.email.includes('@'))

  return (
    <div>
      <div className="mb-6">
        <h2 className="text-xl font-bold text-pp-fg flex items-center gap-2">
          <Users size={24} className="text-pp-primary" />
          {t('stepInviteTeam.title')}
        </h2>
        <p className="text-pp-fg-muted mt-1">
          {t('stepInviteTeam.description')}
        </p>
      </div>

      {/* AI tip */}
      <AISuggestionTip tip={suggestions?.tip || ''} loading={loading} />

      <div className="space-y-3">
        {invites.map((invite, index) => (
          <div key={index} className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
            <Input
              type="email"
              value={invite.email}
              onChange={(e) => updateInvite(index, 'email', e.target.value)}
              placeholder="team@example.com"
              className="flex-1"
            />
            <div className="flex items-center gap-2 sm:contents">
              <select
                value={invite.role}
                onChange={(e) => updateInvite(index, 'role', e.target.value)}
                aria-label={t('stepInviteTeam.role')}
                className="flex-1 sm:flex-none min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong rounded bg-pp-surface text-[16px] md:text-sm text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring"
              >
                {roles.map((role) => (
                  <option key={role.value} value={role.value}>
                    {role.label}
                  </option>
                ))}
              </select>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => removeInvite(index)}
                aria-label={t('stepInviteTeam.remove')}
                className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 text-pp-fg-muted hover:text-pp-danger shrink-0"
              >
                <Trash2 size={18} />
              </Button>
            </div>
          </div>
        ))}

        {invites.length < 5 && (
          <Button
            type="button"
            variant="outline"
            onClick={addInvite}
            className="w-full h-auto min-h-[44px] xl:min-h-0 py-2.5 gap-2 border-dashed text-pp-fg-soft hover:border-pp-primary hover:text-pp-primary"
          >
            <Plus size={18} />
            {t('stepInviteTeam.add')}
          </Button>
        )}

        {invites.length === 0 && (
          <div className="text-center py-8 text-pp-fg-muted">
            <Users size={40} className="mx-auto mb-3 opacity-30" />
            <p className="text-sm">{t('stepInviteTeam.empty')}</p>
            <p className="text-xs mt-1">{t('stepInviteTeam.emptyHint')}</p>
          </div>
        )}
      </div>

      <div className="mt-8 flex flex-wrap justify-between gap-3">
        <Button
          type="button"
          variant="outline"
          onClick={onBack}
          className="h-auto min-h-[44px] xl:min-h-0 px-6 py-2.5 font-medium"
        >
          {t('wizard.back')}
        </Button>
        <div className="flex flex-wrap gap-3">
          {!hasValidInvites && (
            <Button
              type="button"
              variant="outline"
              onClick={onNext}
              className="h-auto min-h-[44px] xl:min-h-0 px-6 py-2.5 gap-2 font-medium"
            >
              <SkipForward size={18} className="rtl:-scale-x-100" />
              {t('stepInviteTeam.skip')}
            </Button>
          )}
          <Button
            type="button"
            onClick={onNext}
            className="h-auto min-h-[44px] xl:min-h-0 px-6 py-2.5 font-medium"
          >
            {hasValidInvites ? t('stepInviteTeam.complete') : t('stepInviteTeam.skipAndComplete')}
          </Button>
        </div>
      </div>
    </div>
  )
}
