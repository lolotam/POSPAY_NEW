'use client'

import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Check, ChevronRight, Home, Plus, RefreshCw, ShieldX } from 'lucide-react'
import type { BranchAccessReason, BranchScopeReason, HierarchyReason } from '@/lib/branches/errors'
import { isValidTimeZone } from '@/lib/branches/timezone'
import { cn } from '@/lib/utils'

const KNOWN_HIERARCHY_REASONS: ReadonlySet<string> = new Set<HierarchyReason>([
  'ACTIVITY_IS_DEFAULT',
  'LAST_ACTIVE_ACTIVITY',
  'ACTIVITY_HAS_ACTIVE_BRANCHES',
  'ACTIVITY_NOT_FOUND',
  'ACTIVITY_INACTIVE',
  'BRANCH_IS_DEFAULT',
  'LAST_ACTIVE_BRANCH',
  'BRANCH_INACTIVE',
  'BRANCH_ACTIVITY_INACTIVE',
  'BRANCH_HAS_OPEN_SHIFT',
  'BRANCH_HAS_LIVE_BOOKINGS',
  'BRANCH_MISMATCH',
  'PROFILE_HAS_OPEN_SHIFT',
  'WAREHOUSE_HAS_OPEN_SHIFT',
  'PROFILE_NOT_FOUND',
  'PROFILE_MISMATCH',
  'RESOURCE_HAS_HISTORY',
  'RESOURCE_BUSY',
  'WAREHOUSE_MISMATCH',
  'WAREHOUSE_NOT_FOUND',
  'OPENING_ENTRY_NOT_FOUND',
  'HIERARCHY_NOT_READY',
  'ACTIVITY_NAME_TAKEN',
  'BRANCH_CODE_TAKEN',
  'SHIFT_NOT_OPEN',
  'HELD_SHIFT_MISMATCH',
])

/**
 * The refusals of the branch scope (station 1.9). They come with a 403 and a
 * stable reason, and the user reads why the action was refused and not only
 * that it was refused.
 */
const KNOWN_BRANCH_SCOPE_REASONS: ReadonlySet<string> = new Set<BranchScopeReason>([
  'BRANCH_OUT_OF_SCOPE',
  'RETURN_ORIGIN_NOT_ASSIGNED',
  'COMPANY_SCOPE_REQUIRED',
])

/**
 * The access refusals of the operational resolver (station 1.8). They come
 * with a 403 and a stable reason, and the user reads why the action was
 * refused and not only that it was refused.
 */
const KNOWN_BRANCH_ACCESS_REASONS: ReadonlySet<string> = new Set<BranchAccessReason>([
  'CASHIER_NOT_OWNER',
  'PROFILE_USER_MISSING',
])

export type SettingsTranslator = ReturnType<typeof useTranslations<'settings'>>

export function displayLocalizedName(
  locale: string,
  name: string,
  nameAr?: string | null,
): string {
  if (locale === 'ar' && nameAr && nameAr.trim().length > 0) {
    return nameAr
  }
  return name
}

/**
 * The server and the client share one rule for the time zone of a branch.
 */
export function isValidIanaTimeZone(timeZone: string): boolean {
  return isValidTimeZone(timeZone)
}

export interface ApiErrorPayload {
  error?: unknown
  reason?: unknown
}

export function resolveHierarchyApiError(
  t: SettingsTranslator,
  status: number,
  payload: ApiErrorPayload | null | undefined,
  fallback?: string,
): string {
  if (status === 403) {
    const accessReason = typeof payload?.reason === 'string' ? payload.reason : null
    if (accessReason && KNOWN_BRANCH_ACCESS_REASONS.has(accessReason)) {
      return t(`reasons.${accessReason}` as Parameters<SettingsTranslator>[0])
    }
    if (accessReason && KNOWN_BRANCH_SCOPE_REASONS.has(accessReason)) {
      return t(`reasons.${accessReason}` as Parameters<SettingsTranslator>[0])
    }
    const serverMessage =
      typeof payload?.error === 'string' && payload.error.trim().length > 0
        ? payload.error.trim()
        : null
    const translated = t('common.forbiddenError')
    if (serverMessage && serverMessage !== 'Insufficient permissions') {
      return serverMessage
    }
    return translated
  }

  const reason = typeof payload?.reason === 'string' ? payload.reason : null
  if (status === 409 && reason) {
    if (KNOWN_HIERARCHY_REASONS.has(reason)) {
      return t(`reasons.${reason}` as Parameters<SettingsTranslator>[0])
    }
    if (typeof payload?.error === 'string' && payload.error.trim().length > 0) {
      return payload.error
    }
    return t('reasons.unknown')
  }

  if (typeof payload?.error === 'string' && payload.error.trim().length > 0) {
    return payload.error
  }

  return fallback ?? t('common.unknownError')
}

export const hierarchyStyles = {
  primaryButton:
    'inline-flex h-auto min-h-[44px] items-center justify-center gap-2 rounded-[var(--pp-radius-md)] border border-pp-primary bg-pp-primary px-4 py-2 text-pp-sm font-medium text-pp-primary-fg transition-colors hover:bg-pp-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pp-ring disabled:cursor-not-allowed disabled:opacity-50',
  secondaryButton:
    'inline-flex h-auto min-h-[44px] items-center justify-center gap-2 rounded-[var(--pp-radius-md)] border border-pp-border-strong bg-pp-surface px-4 py-2 text-pp-sm font-medium text-pp-fg transition-colors hover:bg-pp-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pp-ring disabled:cursor-not-allowed disabled:opacity-50',
  dangerButton:
    'inline-flex h-auto min-h-[44px] items-center justify-center gap-2 rounded-[var(--pp-radius-md)] border border-pp-danger bg-pp-danger px-4 py-2 text-pp-sm font-medium text-pp-surface transition-colors hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pp-ring disabled:cursor-not-allowed disabled:opacity-50',
  rowActionButton:
    'inline-flex h-auto min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-[var(--pp-radius-md)] border border-pp-border-strong bg-pp-surface px-3 py-2 text-pp-xs font-medium text-pp-fg transition-colors hover:bg-pp-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pp-ring disabled:cursor-not-allowed disabled:opacity-50',
  rowDangerButton:
    'inline-flex h-auto min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-[var(--pp-radius-md)] border border-pp-danger/40 bg-pp-surface px-3 py-2 text-pp-xs font-medium text-pp-danger transition-colors hover:bg-pp-danger-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pp-ring disabled:cursor-not-allowed disabled:opacity-50',
  field: 'flex flex-col gap-1.5',
  fieldLabel: 'text-pp-sm font-medium text-pp-fg-soft',
  fieldDescription: 'text-pp-xs text-pp-fg-muted',
  fieldError: 'text-pp-xs font-medium text-pp-danger',
  input:
    'min-h-[44px] w-full rounded-[var(--pp-radius-md)] border border-pp-border-strong bg-pp-surface px-3 py-2 text-[16px] sm:text-pp-sm text-pp-fg placeholder:text-pp-fg-muted focus-visible:border-pp-ring focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-pp-ring disabled:cursor-not-allowed disabled:opacity-50 data-[invalid]:border-pp-danger',
  selectTrigger:
    'flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[var(--pp-radius-md)] border border-pp-border-strong bg-pp-surface px-3 py-2 text-start text-[16px] sm:text-pp-sm text-pp-fg transition-colors hover:border-pp-fg-muted focus-visible:border-pp-ring focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-pp-ring disabled:cursor-not-allowed disabled:opacity-50 data-[invalid]:border-pp-danger',
  selectContent:
    'z-50 min-w-[var(--anchor-width)] max-w-[calc(100dvw-2rem)] max-h-[min(var(--available-height,16rem),16rem)] overflow-y-auto rounded-[var(--pp-radius-lg)] border border-pp-border bg-pp-surface p-1 text-pp-fg shadow-[var(--pp-shadow-md)]',
  selectItem:
    'flex min-h-[44px] w-full cursor-pointer items-center gap-2 rounded-[var(--pp-radius-sm)] px-3 py-2 text-start text-pp-sm text-pp-fg outline-none transition-colors data-highlighted:bg-pp-surface-2 data-selected:bg-pp-accent-soft data-selected:text-pp-accent-soft-fg',
  checkbox:
    'inline-flex size-5 shrink-0 items-center justify-center rounded border border-pp-border-strong bg-pp-surface text-pp-primary-fg transition-colors data-checked:border-pp-primary data-checked:bg-pp-primary data-disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pp-ring',
  dialogBackdrop:
    'fixed inset-0 z-50 bg-[color:var(--pp-overlay)] transition-opacity data-starting-style:opacity-0 data-ending-style:opacity-0',
  dialogContent:
    'fixed inset-0 z-50 m-auto flex h-fit max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[480px] flex-col gap-4 overflow-x-hidden overflow-y-auto rounded-[var(--pp-radius-xl)] border border-pp-border bg-pp-surface p-4 text-pp-fg shadow-[var(--pp-shadow-lg)] sm:p-6',
  tableContainer:
    'relative w-full max-w-full overflow-x-auto rounded-[var(--pp-radius-lg)] border border-pp-border bg-pp-surface shadow-[var(--pp-shadow-xs)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pp-ring',
} as const

export function HierarchyAccessDenied({
  tenantSlug,
  message,
  t,
}: {
  tenantSlug: string
  message?: string
  t: SettingsTranslator
}) {
  return (
    <div
      role="alert"
      className="mx-auto flex max-w-lg flex-col items-center justify-center gap-4 rounded-[var(--pp-radius-lg)] border border-pp-border bg-pp-surface px-6 py-12 text-center shadow-[var(--pp-shadow-xs)]"
    >
      <div className="flex size-12 items-center justify-center rounded-full bg-pp-danger-soft text-pp-danger">
        <ShieldX className="size-6" aria-hidden="true" />
      </div>
      <h1 className="m-0 text-pp-lg font-semibold text-pp-fg">
        {t('common.accessDeniedTitle')}
      </h1>
      <p className="m-0 text-pp-sm text-pp-fg-muted">
        {message || t('common.accessDeniedDescription')}
      </p>
      <Button
        data-variant="secondary"
        className={hierarchyStyles.secondaryButton}
        render={<Link href={`/c/${tenantSlug}/settings`} />}
      >
        {t('common.backToSettings')}
      </Button>
    </div>
  )
}

export function HierarchyPageHeader({
  tenantSlug,
  pageTitle,
  subtitle,
  showInactive,
  onShowInactiveChange,
  onRefresh,
  refreshing,
  addLabel,
  onAdd,
  t,
}: {
  tenantSlug: string
  pageTitle: string
  subtitle: string
  showInactive: boolean
  onShowInactiveChange: (checked: boolean) => void
  onRefresh: () => void
  refreshing: boolean
  addLabel: string
  onAdd: () => void
  t: SettingsTranslator
}) {
  const tNav = useTranslations('nav')

  return (
    <div className="space-y-4">
      <nav aria-label={tNav('breadcrumb')} className="flex flex-wrap items-center gap-1.5 text-pp-sm text-pp-fg-muted">
        <Link
          href={`/c/${tenantSlug}/dashboard`}
          aria-label={tNav('labels.dashboard')}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[var(--pp-radius-sm)] text-pp-fg-muted transition-colors hover:text-pp-fg"
        >
          <Home size={15} aria-hidden="true" />
        </Link>
        <ChevronRight size={14} className="shrink-0 rtl:-scale-x-100" aria-hidden="true" />
        <Link
          href={`/c/${tenantSlug}/settings`}
          className="inline-flex min-h-[44px] items-center px-1 text-pp-fg-muted transition-colors hover:text-pp-fg"
        >
          {t('nav.settings')}
        </Link>
        <ChevronRight size={14} className="shrink-0 rtl:-scale-x-100" aria-hidden="true" />
        <span className="font-medium text-pp-fg">{pageTitle}</span>
      </nav>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="m-0 text-pp-2xl font-semibold text-pp-fg">{pageTitle}</h1>
          <p className="mt-1 text-pp-sm text-pp-fg-muted">{subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
          <label className="inline-flex min-h-[44px] cursor-pointer select-none items-center rounded-[var(--pp-radius-md)] border border-pp-border bg-pp-surface pe-3 text-pp-sm text-pp-fg-soft">
            <Checkbox
              checked={showInactive}
              onCheckedChange={(checked) => onShowInactiveChange(checked === true)}
              className="inline-flex size-[44px] shrink-0 items-center justify-center border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-pp-ring"
            >
              <span className={cn(hierarchyStyles.checkbox, showInactive && 'border-pp-primary bg-pp-primary')}>
                <CheckboxIndicator>
                  <Check className="size-3.5" aria-hidden="true" />
                </CheckboxIndicator>
              </span>
            </Checkbox>
            <span>{t('common.showInactive')}</span>
          </label>

          <Button
            type="button"
            data-variant="secondary"
            pendingAnnouncement=""
            disabled={refreshing}
            onClick={onRefresh}
            className={hierarchyStyles.secondaryButton}
          >
            <RefreshCw className={cn('size-4', refreshing && 'animate-spin')} aria-hidden="true" />
            <span>{t('common.refresh')}</span>
          </Button>

          <Button
            type="button"
            data-variant="primary"
            pendingAnnouncement=""
            onClick={onAdd}
            className={hierarchyStyles.primaryButton}
          >
            <Plus className="size-4" aria-hidden="true" />
            <span>{addLabel}</span>
          </Button>
        </div>
      </div>
    </div>
  )
}
