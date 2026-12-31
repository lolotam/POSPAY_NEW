'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useSession } from 'next-auth/react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { Layers, Edit2, Loader2, Plus, RefreshCw } from 'lucide-react'
import { Badge } from '@/components/pospay/Badge'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { CommissionAccessDenied } from '@/components/commissions/access-denied'
import { commissionErrorKey } from '@/components/commissions/errors'
import { draftFromBody, type WirePlanBody } from '@/components/commissions/plan-body'
import {
  PlanFormDialog,
  type PlanFormValues,
} from '@/components/commissions/plan-form-dialog'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { hierarchyStyles } from '@/components/settings/hierarchy-shared'
import { toast } from '@/components/ui/toast'
import { Pagination } from '@/components/ui/pagination'
import { useEffectivePermissions } from '@/hooks/useEffectivePermissions'
import { cn } from '@/lib/utils'

interface PlanRow {
  id: string
  name: string
  description: string | null
  plan: WirePlanBody
  isActive: boolean
  createdBy: string
  createdAt: string
  updatedAt: string
  /** The number of the staff on the plan, as the list of the API answers it. */
  staffCount: number
}

interface PlansPagination {
  page: number
  pageSize: number
  total: number
  totalPages: number
}

/**
 * The rule of a plan, in one line.
 *
 * The rule is read from the body the API answered, so the line always tells
 * what is written, never what the editor last held.
 */
function RuleSummary({ body }: { body: unknown }) {
  const t = useTranslations('commissions')
  const draft = draftFromBody(body)

  if (draft.kind === 'REVENUE_PCT') {
    return <>{t('plans.ruleSummary.revenuePct', { percent: draft.percent })}</>
  }
  if (draft.kind === 'FIXED') {
    return <>{t('plans.ruleSummary.fixed', { amount: draft.amount })}</>
  }
  if (draft.kind === 'TIERED') {
    return <>{t('plans.ruleSummary.tiered', { count: draft.bands.length })}</>
  }
  return <>{t('plans.ruleSummary.perItemPct', { percent: draft.percent })}</>
}

/**
 * The commission plans of the company (station 4.4).
 *
 * The head of a plan is a draft: the versions of the plan keep their own copy
 * of the rules, so an edit never reaches a staff member on its own.
 */
function CommissionPlansPageInner() {
  const { status: sessionStatus } = useSession()
  const { tenantSlug } = useCompany()
  const t = useTranslations('commissions')
  const {
    permissions,
    loading: permissionsLoading,
    hasPermission,
    stale: permissionsStale,
  } = useEffectivePermissions()

  const permissionsPending =
    sessionStatus === 'loading' || permissionsLoading || permissionsStale || !permissions
  const canManage = !permissionsPending && hasPermission('manageCommissions')

  const [plans, setPlans] = useState<PlanRow[]>([])
  const [pagination, setPagination] = useState<PlansPagination>({
    page: 1,
    pageSize: 25,
    total: 0,
    totalPages: 0,
  })
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [pageError, setPageError] = useState<string | null>(null)

  const [formOpen, setFormOpen] = useState(false)
  // The key of the dialog: a new key remounts it, so the form starts on the
  // plan that was chosen.
  const [formKey, setFormKey] = useState(0)
  const [editingPlan, setEditingPlan] = useState<PlanRow | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const messageOf = useCallback((key: string) => t(key as Parameters<typeof t>[0]), [t])

  // The number of the last request: a late answer of an old request never
  // replaces the rows of a newer one, so the reader always sees the search
  // he wrote.
  const requestSeq = useRef(0)

  const loadPlans = useCallback(async () => {
    if (!canManage) return
    const requestId = ++requestSeq.current
    setRefreshing(true)
    try {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
      })
      if (search) params.set('search', search)
      const res = await fetch(`/api/commission-plans?${params.toString()}`)
      if (!res.ok) {
        const payload = await res.json().catch(() => null)
        if (requestId !== requestSeq.current) return
        const message = messageOf(commissionErrorKey(res.status, payload))
        setPageError(message)
        toast.error(message)
        return
      }
      const body = await res.json()
      if (requestId !== requestSeq.current) return
      const rows: PlanRow[] = body?.data ?? []
      setPlans(rows)
      setPagination(body?.pagination ?? { page, pageSize, total: 0, totalPages: 0 })
      setPageError(null)
    } catch {
      if (requestId !== requestSeq.current) return
      const message = messageOf('errors.networkError')
      setPageError(message)
      toast.error(message)
    } finally {
      if (requestId === requestSeq.current) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }, [canManage, messageOf, page, pageSize, search])

  // The search waits for the reader to stop typing.
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim())
      setPage(1)
    }, 350)
    return () => clearTimeout(timer)
  }, [searchInput])

  useEffect(() => {
    if (permissionsPending) return
    if (!canManage) {
      setLoading(false)
      return
    }
    void loadPlans()
  }, [permissionsPending, canManage, loadPlans])

  async function handleSubmit(values: PlanFormValues) {
    setSubmitting(true)
    setFormError(null)
    try {
      const url = editingPlan
        ? `/api/commission-plans/${editingPlan.id}`
        : '/api/commission-plans'
      const res = await fetch(url, {
        method: editingPlan ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      })

      if (res.ok) {
        toast.success(
          editingPlan ? t('plans.toasts.updated') : t('plans.toasts.created'),
        )
        setFormOpen(false)
        await loadPlans()
      } else {
        const payload = await res.json().catch(() => null)
        const message = messageOf(commissionErrorKey(res.status, payload))
        setFormError(message)
        toast.error(message)
      }
    } catch {
      const message = messageOf('errors.networkError')
      setFormError(message)
      toast.error(message)
    } finally {
      setSubmitting(false)
    }
  }

  if (permissionsPending) return null
  if (!canManage) {
    return <CommissionAccessDenied tenantSlug={tenantSlug} />
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="m-0 text-pp-2xl font-semibold text-pp-fg">{t('plans.title')}</h1>
          <p className="mt-1 text-pp-sm text-pp-fg-muted">{t('plans.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
          <Button
            type="button"
            data-variant="secondary"
            pendingAnnouncement=""
            disabled={refreshing}
            onClick={() => {
              void loadPlans()
            }}
            className={hierarchyStyles.secondaryButton}
          >
            <RefreshCw className={cn('size-4', refreshing && 'animate-spin')} aria-hidden="true" />
            <span>{t('common.refresh')}</span>
          </Button>
          <Button
            type="button"
            data-variant="primary"
            pendingAnnouncement=""
            onClick={() => {
              setEditingPlan(null)
              setFormError(null)
              setFormKey((key) => key + 1)
              setFormOpen(true)
            }}
            className={hierarchyStyles.primaryButton}
          >
            <Plus className="size-4" aria-hidden="true" />
            <span>{t('plans.add')}</span>
          </Button>
        </div>
      </div>

      {pageError && (
        <div
          role="alert"
          className="rounded-[var(--pp-radius-md)] border border-pp-danger/40 bg-pp-danger-soft px-4 py-3 text-pp-sm text-pp-danger"
        >
          {pageError}
        </div>
      )}

      {loading ? (
        <div
          role="status"
          aria-label={t('plans.loading')}
          className="flex items-center justify-center gap-2 rounded-[var(--pp-radius-lg)] border border-pp-border bg-pp-surface py-14 text-pp-sm text-pp-fg-muted"
        >
          <Loader2 className="size-5 animate-spin" aria-hidden="true" />
          <span>{t('plans.loading')}</span>
        </div>
      ) : plans.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-[var(--pp-radius-lg)] border border-dashed border-pp-border-strong bg-pp-surface px-6 py-12 text-center">
          <div className="flex size-12 items-center justify-center rounded-full bg-pp-surface-2 text-pp-fg-muted">
            <Layers className="size-6" aria-hidden="true" />
          </div>
          <h2 className="m-0 text-pp-md font-semibold text-pp-fg">{t('plans.emptyTitle')}</h2>
          <p className="m-0 max-w-md text-pp-sm text-pp-fg-muted">
            {t('plans.emptyDescription')}
          </p>
          <Button
            type="button"
            data-variant="primary"
            pendingAnnouncement=""
            onClick={() => {
              setEditingPlan(null)
              setFormError(null)
              setFormKey((key) => key + 1)
              setFormOpen(true)
            }}
            className={hierarchyStyles.primaryButton}
          >
            {t('plans.add')}
          </Button>
        </div>
      ) : (
        <>
          <Field name="search" className="max-w-sm">
            <FieldLabel className={hierarchyStyles.fieldLabel}>
              {t('common.search')}
            </FieldLabel>
            <Input
              value={searchInput}
              type="search"
              onValueChange={(value) => setSearchInput(value)}
              className={hierarchyStyles.input}
            />
          </Field>

          <div
            role="region"
            aria-label={t('plans.tableCaption')}
            tabIndex={0}
            className={hierarchyStyles.tableContainer}
          >
            <table className="w-full border-collapse text-pp-xs sm:text-pp-sm">
              <caption className="sr-only">{t('plans.tableCaption')}</caption>
              <thead>
                <tr className="border-b border-pp-border bg-pp-surface-2">
                  <th
                    scope="col"
                    className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                  >
                    {t('plans.columns.name')}
                  </th>
                  <th
                    scope="col"
                    className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                  >
                    {t('plans.columns.status')}
                  </th>
                  <th
                    scope="col"
                    className="px-2.5 py-2.5 text-end font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                  >
                    {t('plans.columns.staff')}
                  </th>
                  <th
                    scope="col"
                    className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                  >
                    {t('plans.columns.rule')}
                  </th>
                  <th
                    scope="col"
                    className="px-2.5 py-2.5 text-end font-semibold whitespace-nowrap text-pp-fg-muted sm:px-4"
                  >
                    {t('plans.columns.actions')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pp-border">
                {plans.map((plan) => (
                  <tr key={plan.id} className="transition-colors hover:bg-pp-surface-2">
                    <td className="px-2.5 py-2.5 font-medium text-pp-fg sm:px-4">
                      <span className="block">{plan.name}</span>
                      {plan.description && (
                        <span className="block text-pp-xs text-pp-fg-muted">
                          {plan.description}
                        </span>
                      )}
                    </td>
                    <td className="px-2.5 py-2.5 whitespace-nowrap text-pp-fg-soft sm:px-4">
                      <Badge tone={plan.isActive ? 'success' : 'neutral'} dot>
                        {plan.isActive ? t('common.active') : t('common.inactive')}
                      </Badge>
                    </td>
                    <td className="px-2.5 py-2.5 text-end tabular-nums whitespace-nowrap text-pp-fg sm:px-4">
                      {plan.staffCount ?? 0}
                    </td>
                    <td className="px-2.5 py-2.5 whitespace-nowrap text-pp-fg-soft sm:px-4">
                      <RuleSummary body={plan.plan} />
                    </td>
                    <td className="px-2.5 py-2 text-end whitespace-nowrap sm:px-4">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <Button
                          type="button"
                          data-variant="secondary"
                          pendingAnnouncement=""
                          onClick={() => {
                            setEditingPlan(plan)
                            setFormError(null)
                            setFormKey((key) => key + 1)
                            setFormOpen(true)
                          }}
                          className={hierarchyStyles.rowActionButton}
                        >
                          <Edit2 className="size-3.5" aria-hidden="true" />
                          <span>{t('plans.actions.edit')}</span>
                        </Button>
                        <Button
                          type="button"
                          data-variant="secondary"
                          pendingAnnouncement=""
                          className={hierarchyStyles.rowActionButton}
                          render={
                            <Link
                              href={`/c/${tenantSlug}/settings/commission-plans/${plan.id}`}
                            />
                          }
                        >
                          <Layers className="size-3.5" aria-hidden="true" />
                          <span>{t('plans.actions.open')}</span>
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Pagination
            page={pagination.page}
            pageSize={pagination.pageSize}
            total={pagination.total}
            totalPages={pagination.totalPages}
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              setPageSize(size)
              setPage(1)
            }}
          />
        </>
      )}

      <PlanFormDialog
        key={formKey}
        open={formOpen}
        plan={editingPlan}
        submitting={submitting}
        error={formError}
        onOpenChange={setFormOpen}
        onSubmit={(values) => {
          void handleSubmit(values)
        }}
      />
    </div>
  )
}

/**
 * The commission plans of the company (station 1.9c, part C).
 *
 * Every primary call of the screen is company-only, so the page is wrapped in
 * <CompanyScopeGuard>: a branch-limited person gets <CompanyOnlyScreen /> and
 * the page is never mounted, so no refused request is made.
 */
export default function CommissionPlansPage() {
  return (
    <CompanyScopeGuard>
      <CommissionPlansPageInner />
    </CompanyScopeGuard>
  )
}
