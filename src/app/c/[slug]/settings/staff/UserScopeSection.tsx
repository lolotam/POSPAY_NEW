'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxGroup, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Radio, RadioGroup, RadioIndicator } from '@ui-sdk/react/radio'
import { Check, Loader2 } from 'lucide-react'
import { displayLocalizedName, hierarchyStyles } from '@/components/settings/hierarchy-shared'
import { toast } from '@/components/ui/toast'
import { SCOPED_MODE_AVAILABLE } from '@/lib/branches/scope-coverage'
import { cn } from '@/lib/utils'

// The section "Where can this user work" of the staff page (station 1.9,
// section 6 of the spec).
//
// The person of the company may work everywhere (the company mode), in the
// branches of some activities, or in some branches. The server owns the rule:
// it refuses a scoped mode while the coverage gate is closed, and the section
// shows the scoped options as disabled until then.
//
// Station 1.9b part i covered every read path of the company (the
// UNFILTERED_READ_ALLOWLIST is empty), but the gate itself stays closed until
// part iii: the branch policies of the operational tables, the numbering and
// the realtime part have to land before the first scoped person is created.

interface ActivityOption {
  id: string
  name: string
  nameAr: string | null
  isDefault: boolean
  isActive: boolean
}

interface BranchOption {
  id: string
  name: string
  nameAr: string | null
  code: string
  activityId: string
  isDefault: boolean
  isActive: boolean
}

interface ScopeGrant {
  activityId?: string
  branchId?: string
}

/**
 * The choice of the section: the whole company, the chosen activities or the
 * chosen branches.
 *
 * The server knows two modes only ('company' and 'scoped'): the two scoped
 * choices of the section are the same mode with a different grant.
 */
type ScopeChoice = 'company' | 'activities' | 'branches'

/** The reasons of the refusals of the scope API, with their translation. */
const KNOWN_REASONS = [
  'SCOPE_EDIT_REQUIRES_COMPANY',
  'OWNER_ALWAYS_COMPANY',
  'MANAGE_TENANT_ALWAYS_COMPANY',
  'SCOPE_TARGET_NOT_MODIFIABLE',
  'CANNOT_CHANGE_OWN_SCOPE',
  'SCOPED_MODE_UNAVAILABLE',
  'SCOPE_GRANT_NOT_FOUND',
  'USER_NOT_FOUND',
] as const

type KnownReason = (typeof KNOWN_REASONS)[number]

const radioClass =
  'inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-pp-border-strong bg-pp-surface transition-colors data-checked:border-pp-primary data-disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pp-ring'

const radioIndicatorClass =
  'size-2.5 rounded-full bg-pp-primary opacity-0 transition-opacity data-checked:opacity-100'

export interface UserScopeSectionProps {
  /** The person whose scope is shown. */
  userId: string
}

export default function UserScopeSection({ userId }: UserScopeSectionProps) {
  const locale = useLocale()
  const t = useTranslations('settings.staff.scope')

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [choice, setChoice] = useState<ScopeChoice>('company')
  const [loadedChoice, setLoadedChoice] = useState<ScopeChoice>('company')
  const [selectedActivityIds, setSelectedActivityIds] = useState<string[]>([])
  const [selectedBranchIds, setSelectedBranchIds] = useState<string[]>([])
  const [loadedActivityIds, setLoadedActivityIds] = useState<string[]>([])
  const [loadedBranchIds, setLoadedBranchIds] = useState<string[]>([])

  const [activities, setActivities] = useState<ActivityOption[]>([])
  const [branches, setBranches] = useState<BranchOption[]>([])
  const [optionsDenied, setOptionsDenied] = useState(false)

  /** The message of a refusal of the API, in the language of the screen. */
  const translateReason = useCallback(
    (payload: { error?: unknown; reason?: unknown } | null): string => {
      const reason = typeof payload?.reason === 'string' ? payload.reason : null
      if (reason && (KNOWN_REASONS as readonly string[]).includes(reason)) {
        return t(`reasons.${reason as KnownReason}`)
      }
      if (typeof payload?.error === 'string' && payload.error.trim().length > 0) {
        return payload.error
      }
      return t('saveError')
    },
    [t]
  )

  const fetchScope = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/users/${userId}/scope`)
      const payload = await res.json().catch(() => null)
      if (!res.ok) {
        setError(translateReason(payload))
        return
      }

      const grants: ScopeGrant[] = Array.isArray(payload?.grants) ? payload.grants : []
      const activityIds = grants
        .map((grant) => grant.activityId)
        .filter((id): id is string => typeof id === 'string')
      const branchIds = grants
        .map((grant) => grant.branchId)
        .filter((id): id is string => typeof id === 'string')

      const loaded: ScopeChoice =
        payload?.accessMode === 'scoped'
          ? activityIds.length > 0
            ? 'activities'
            : 'branches'
          : 'company'

      setChoice(loaded)
      setLoadedChoice(loaded)
      setSelectedActivityIds(activityIds)
      setSelectedBranchIds(branchIds)
      setLoadedActivityIds(activityIds)
      setLoadedBranchIds(branchIds)
    } catch {
      setError(t('loadError'))
    } finally {
      setLoading(false)
    }
  }, [t, translateReason, userId])

  const fetchOptions = useCallback(async () => {
    try {
      const [activitiesRes, branchesRes] = await Promise.all([
        fetch('/api/activities'),
        fetch('/api/branches'),
      ])

      // The management routes of the hierarchy are reserved to the owner: a
      // reader without that permission gets no list, and the section says so.
      setOptionsDenied(!activitiesRes.ok || !branchesRes.ok)

      if (activitiesRes.ok) {
        const rows = await activitiesRes.json().catch(() => [])
        setActivities(Array.isArray(rows) ? rows : [])
      }
      if (branchesRes.ok) {
        const rows = await branchesRes.json().catch(() => [])
        setBranches(Array.isArray(rows) ? rows : [])
      }
    } catch {
      setOptionsDenied(true)
    }
  }, [])

  useEffect(() => {
    void fetchScope()
    void fetchOptions()
  }, [fetchOptions, fetchScope])

  const sameIds = useCallback(
    (left: string[], right: string[]) =>
      left.length === right.length && left.every((id) => right.includes(id)),
    []
  )

  const dirty = useMemo(
    () =>
      choice !== loadedChoice ||
      !sameIds(selectedActivityIds, loadedActivityIds) ||
      !sameIds(selectedBranchIds, loadedBranchIds),
    [
      choice,
      loadedChoice,
      sameIds,
      selectedActivityIds,
      selectedBranchIds,
      loadedActivityIds,
      loadedBranchIds,
    ]
  )

  async function handleSave() {
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/users/${userId}/scope`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accessMode: choice === 'company' ? 'company' : 'scoped',
          activityIds: choice === 'activities' ? selectedActivityIds : [],
          branchIds: choice === 'branches' ? selectedBranchIds : [],
        }),
      })
      const payload = await res.json().catch(() => null)
      if (!res.ok) {
        const message = translateReason(payload)
        setError(message)
        toast.error(message)
        return
      }

      const grants: ScopeGrant[] = Array.isArray(payload?.grants) ? payload.grants : []
      const activityIds = grants
        .map((grant) => grant.activityId)
        .filter((id): id is string => typeof id === 'string')
      const branchIds = grants
        .map((grant) => grant.branchId)
        .filter((id): id is string => typeof id === 'string')

      setLoadedChoice(choice)
      setLoadedActivityIds(activityIds)
      setLoadedBranchIds(branchIds)
      toast.success(t('saved'))
    } catch {
      setError(t('saveError'))
      toast.error(t('saveError'))
    } finally {
      setSaving(false)
    }
  }

  const scopedDisabled = !SCOPED_MODE_AVAILABLE
  const showActivities = choice === 'activities' || scopedDisabled
  const showBranches = choice === 'branches' || scopedDisabled

  const options: Array<{ value: ScopeChoice; label: string; hint: string }> = [
    { value: 'company', label: t('companyLabel'), hint: t('companyHint') },
    { value: 'activities', label: t('activitiesLabel'), hint: t('activitiesHint') },
    { value: 'branches', label: t('branchesLabel'), hint: t('branchesHint') },
  ]

  return (
    <section
      aria-labelledby="user-scope-heading"
      className="space-y-3 rounded-[var(--pp-radius-md)] border border-pp-border bg-pp-surface-2/40 p-3 sm:p-4"
    >
      <div className="space-y-1">
        <h3 id="user-scope-heading" className="m-0 text-pp-sm font-semibold text-pp-fg">
          {t('title')}
        </h3>
        <p className="m-0 text-pp-xs text-pp-fg-muted">{t('description')}</p>
      </div>

      {loading ? (
        <div
          role="status"
          aria-label={t('loading')}
          className="flex items-center gap-2 py-4 text-pp-sm text-pp-fg-muted"
        >
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          <span>{t('loading')}</span>
        </div>
      ) : (
        <div className="space-y-4">
          <Field>
            <FieldLabel>{t('title')}</FieldLabel>
            <RadioGroup
              value={choice}
              onValueChange={(next) => {
                if (next === 'activities' || next === 'branches' || next === 'company') {
                  setChoice(next)
                }
              }}
              className="space-y-2"
            >
              {options.map((option) => (
                <label
                  key={option.value}
                  className={cn(
                    'flex min-h-[44px] cursor-pointer items-start gap-3 rounded-[var(--pp-radius-sm)] border bg-pp-surface px-3 py-2.5 transition-colors',
                    option.value === choice
                      ? 'border-pp-primary bg-pp-accent-soft'
                      : 'border-pp-border hover:bg-pp-surface-2'
                  )}
                >
                  <Radio
                    value={option.value}
                    disabled={option.value !== 'company' && scopedDisabled}
                    className={radioClass}
                  >
                    <RadioIndicator className={radioIndicatorClass} />
                  </Radio>
                  <span className="min-w-0 flex-1">
                    <span className="block text-pp-sm font-medium text-pp-fg">{option.label}</span>
                    <span className="block text-pp-xs text-pp-fg-muted">{option.hint}</span>
                  </span>
                </label>
              ))}
            </RadioGroup>
          </Field>

          {scopedDisabled && (
            <p
              role="note"
              className="m-0 rounded-[var(--pp-radius-sm)] border border-pp-info/30 bg-pp-info-soft px-3 py-2 text-pp-xs text-pp-info"
            >
              {t('unavailable')}
            </p>
          )}

          {optionsDenied && (
            <p className="m-0 text-pp-xs text-pp-fg-muted">{t('optionsUnavailable')}</p>
          )}

          {showActivities && (
            <section className="space-y-2">
              <h4 className="m-0 text-pp-xs font-semibold text-pp-fg-soft">{t('activitiesHeading')}</h4>
              {activities.length === 0 ? (
                <p className="m-0 text-pp-xs text-pp-fg-muted">{t('noActivities')}</p>
              ) : (
                <CheckboxGroup
                  value={selectedActivityIds}
                  onValueChange={(next) => setSelectedActivityIds(next)}
                  className="max-h-56 divide-y divide-pp-border overflow-y-auto rounded-[var(--pp-radius-md)] border border-pp-border"
                >
                  {activities.map((activity) => (
                    <label
                      key={activity.id}
                      className="flex min-h-[44px] cursor-pointer items-center gap-3 px-3 py-2.5 transition-colors hover:bg-pp-surface-2"
                    >
                      <Checkbox
                        value={activity.id}
                        disabled={scopedDisabled}
                        className={cn(hierarchyStyles.checkbox, 'mt-0.5')}
                      >
                        <CheckboxIndicator>
                          <Check className="size-3.5" aria-hidden="true" />
                        </CheckboxIndicator>
                      </Checkbox>
                      <span className="min-w-0 flex-1 truncate text-pp-sm text-pp-fg">
                        {displayLocalizedName(locale, activity.name, activity.nameAr)}
                      </span>
                    </label>
                  ))}
                </CheckboxGroup>
              )}
            </section>
          )}

          {showBranches && (
            <section className="space-y-2">
              <h4 className="m-0 text-pp-xs font-semibold text-pp-fg-soft">{t('branchesHeading')}</h4>
              {branches.length === 0 ? (
                <p className="m-0 text-pp-xs text-pp-fg-muted">{t('noBranches')}</p>
              ) : (
                <CheckboxGroup
                  value={selectedBranchIds}
                  onValueChange={(next) => setSelectedBranchIds(next)}
                  className="max-h-56 divide-y divide-pp-border overflow-y-auto rounded-[var(--pp-radius-md)] border border-pp-border"
                >
                  {branches.map((branch) => (
                    <label
                      key={branch.id}
                      className="flex min-h-[44px] cursor-pointer items-center gap-3 px-3 py-2.5 transition-colors hover:bg-pp-surface-2"
                    >
                      <Checkbox
                        value={branch.id}
                        disabled={scopedDisabled}
                        className={cn(hierarchyStyles.checkbox, 'mt-0.5')}
                      >
                        <CheckboxIndicator>
                          <Check className="size-3.5" aria-hidden="true" />
                        </CheckboxIndicator>
                      </Checkbox>
                      <span className="min-w-0 flex-1 truncate text-pp-sm text-pp-fg">
                        {displayLocalizedName(locale, branch.name, branch.nameAr)}
                      </span>
                      <span className="shrink-0 font-mono text-pp-2xs text-pp-fg-muted">
                        <bdi dir="ltr">{branch.code}</bdi>
                      </span>
                    </label>
                  ))}
                </CheckboxGroup>
              )}
            </section>
          )}

          {error && (
            <p role="alert" className="m-0 text-pp-xs font-medium text-pp-danger">
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              data-variant="primary"
              pendingAnnouncement=""
              disabled={!dirty || saving}
              onClick={handleSave}
              className={hierarchyStyles.primaryButton}
            >
              {saving && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              <span>{saving ? t('saving') : t('save')}</span>
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
