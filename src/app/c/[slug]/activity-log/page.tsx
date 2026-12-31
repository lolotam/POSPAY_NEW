'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useSession } from 'next-auth/react'
import { useTranslations } from 'next-intl'
import { Activity, ChevronLeft, ChevronRight, User, FileText, Wrench, Car, Package, Calendar, ShoppingCart, Download, X, Settings, CreditCard, Truck, Warehouse, ClipboardList, Users, Tag, Gift, BarChart3, ShieldX } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { ExportDialog } from '@/components/import-export/ExportDialog'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { useEffectivePermissions } from '@/hooks/useEffectivePermissions'
import { useActivityEntityLabel } from '@/hooks/useActivityEntityLabel'
import { useExport } from '@/hooks/useExport'
import { useFormatting } from '@/hooks/useFormatting'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/toast'

function ActivityLogAccessDenied() {
  const tAuth = useTranslations('auth')
  return (
    <div className="flex flex-col items-center justify-center min-h-[400px] gap-4 px-4">
      <ShieldX size={48} className="text-pp-fg-muted" />
      <h2 className="text-xl font-semibold text-pp-fg-soft">{tAuth('permissionGuard.denied')}</h2>
      <p className="text-pp-fg-muted text-center max-w-md">
        {tAuth('permissionGuard.description')}
      </p>
    </div>
  )
}

/**
 * S094: the single fail-closed gate of the activity log. The reader below
 * only mounts for an authenticated user of this tenant with a fresh
 * effective map that carries viewActivityLogs. Anything else renders
 * nothing (pending, stale or failed map) or Access Denied, so no log or
 * user-filter request can start there. viewReports and manageUsers are
 * passed down as flags: export and the user filter stay separate grants.
 */
function ActivityLogAccessGate({ children }: {
  children: (flags: { canExport: boolean; canReadUsers: boolean; identityKey: string }) => React.ReactNode
}) {
  const { data: session, status } = useSession()
  const { permissions, loading, stale, failed, hasPermission } = useEffectivePermissions(true)
  const userId = session?.user?.id
  const tenantId = session?.user?.tenantId

  if (status !== 'authenticated' || !userId || !tenantId) return null
  if (loading || stale || failed || !permissions) return null
  if (!hasPermission('viewActivityLogs')) return <ActivityLogAccessDenied />

  const identityKey = `${userId}::${tenantId}`
  return (
    <>{children({ canExport: hasPermission('viewReports'), canReadUsers: hasPermission('manageUsers'), identityKey })}</>
  )
}

interface UserOption {
  id: string
  fullName: string
}

interface ActivityLog {
  id: string
  action: string
  entityType: string
  entityId: string | null
  entityName: string | null
  description: string | null
  metadata: Record<string, unknown> | null
  createdAt: string
  user: {
    id: string
    fullName: string
    email: string
  } | null
}

interface Pagination {
  page: number
  limit: number
  total: number
  totalPages: number
}

function activityText(value: unknown): string | null {
  if (typeof value === 'string') return value
  if (typeof value === 'number') return String(value)
  return null
}

const actionColors: Record<string, string> = {
  create: 'bg-pp-success-soft text-pp-success',
  update: 'bg-pp-info-soft text-pp-info',
  delete: 'bg-pp-danger-soft text-pp-danger',
  status_change: 'bg-pp-warning-soft text-pp-warning',
  submit: 'bg-pp-accent-soft text-pp-accent-soft-fg',
  approve: 'bg-pp-success-soft text-pp-success',
  reject: 'bg-pp-danger-soft text-pp-danger',
  cancel: 'bg-pp-warning-soft text-pp-warning',
  convert: 'bg-pp-info-soft text-pp-info',
  login: 'bg-pp-surface-3 text-pp-fg-soft',
  logout: 'bg-pp-surface-3 text-pp-fg-soft',
  print: 'bg-pp-info-soft text-pp-info',
  export: 'bg-pp-info-soft text-pp-info',
}

const entityIcons: Record<string, React.ReactNode> = {
  work_order: <Wrench size={16} />,
  estimate: <FileText size={16} />,
  customer: <User size={16} />,
  vehicle: <Car size={16} />,
  item: <Package size={16} />,
  appointment: <Calendar size={16} />,
  sale: <ShoppingCart size={16} />,
  supplier: <Truck size={16} />,
  purchase: <CreditCard size={16} />,
  purchase_order: <ClipboardList size={16} />,
  category: <Tag size={16} />,
  gift_card: <Gift size={16} />,
  employee: <Users size={16} />,
  warehouse: <Warehouse size={16} />,
  stock_transfer: <Warehouse size={16} />,
  stock_take: <ClipboardList size={16} />,
  settings: <Settings size={16} />,
  user: <Users size={16} />,
  saved_report: <BarChart3 size={16} />,
  held_sale: <ShoppingCart size={16} />,
  print_template: <FileText size={16} />,
  letter_head: <FileText size={16} />,
  notification_template: <FileText size={16} />,
  vehicle_make: <Car size={16} />,
  vehicle_model: <Car size={16} />,
  staff_invite: <Users size={16} />,
  custom_role: <Settings size={16} />,
  role_permissions: <Settings size={16} />,
  sms_settings: <Settings size={16} />,
  email_settings: <Settings size={16} />,
  warehouse_stock: <Warehouse size={16} />,
}

function ActivityLogPageInner({ canExport, canReadUsers, identityKey }: {
  canExport: boolean
  canReadUsers: boolean
  // The auth identity the reader was mounted for. A change remounts the
  // reader (see below), so no row of a previous user is ever shown here.
  identityKey: string
}) {
  const t = useTranslations('staff')
  const entityLabel = useActivityEntityLabel()
  // One context and one moment for the whole page (station 2.7): the rows
  // are measured from the same instant, and the absolute moment of a row is
  // read in the effective zone of the tenant.
  const formatting = useFormatting()
  const { showExportDialog, openExport, closeExport } = useExport()
  const [logs, setLogs] = useState<ActivityLog[]>([])
  const [page, setPage] = useState(1)
  const [serverPagination, setServerPagination] = useState<Pagination>({
    page: 1,
    limit: 50,
    total: 0,
    totalPages: 0,
  })
  const [loading, setLoading] = useState(true)
  const [filters, setFilters] = useState({
    entityType: '',
    action: '',
    userId: '',
    startDate: '',
    endDate: '',
  })
  const [users, setUsers] = useState<UserOption[]>([])

  // The stored action and entity codes stay the payload; only the captions are translated.
  const actionLabels: Record<string, string> = {
    create: t('activityLog.actions.create'),
    update: t('activityLog.actions.update'),
    delete: t('activityLog.actions.delete'),
    status_change: t('activityLog.actions.statusChange'),
    submit: t('activityLog.actions.submit'),
    approve: t('activityLog.actions.approve'),
    reject: t('activityLog.actions.reject'),
    cancel: t('activityLog.actions.cancel'),
    convert: t('activityLog.actions.convert'),
    login: t('activityLog.actions.login'),
    logout: t('activityLog.actions.logout'),
    print: t('activityLog.actions.print'),
    export: t('activityLog.actions.export'),
  }

  // The mount state of this reader: a retired answer (unmounted, or a
  // newer request) applies nothing — no rows, no loading flip, no toast.
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // Fetch users for filter dropdown. Only a manageUsers holder may start
  // this read; anyone else keeps an empty user filter and the log itself.
  useEffect(() => {
    if (!canReadUsers) {
      setUsers([])
      return
    }
    let retired = false
    fetch('/api/users?all=true')
      .then(res => res.ok ? res.json() : [])
      .then(data => {
        if (retired || !mountedRef.current) return
        const list = Array.isArray(data) ? data : data.data || []
        setUsers(list.map((u: { id: string; fullName?: string; email?: string }) => ({
          id: u.id,
          fullName: u.fullName || u.email || 'Unknown',
        })))
      })
      .catch(() => {})
    return () => {
      retired = true
    }
  }, [canReadUsers])

  // Track current request to ignore stale responses
  const requestCounterRef = useRef(0)
  const currentRequestRef = useRef(0)
  const limit = 50

  const fetchLogs = useCallback(async () => {
    const thisRequest = ++requestCounterRef.current
    currentRequestRef.current = thisRequest
    // The identity this attempt started for: a newer identity (or an
    // unmount) retires it before it may touch state or toast.
    const startedIdentity = identityKey

    try {
      const params = new URLSearchParams({
        page: page.toString(),
        limit: limit.toString(),
      })

      if (filters.entityType) params.append('entityType', filters.entityType)
      if (filters.action) params.append('action', filters.action)
      if (filters.userId) params.append('userId', filters.userId)
      if (filters.startDate) params.append('startDate', filters.startDate)
      if (filters.endDate) params.append('endDate', filters.endDate)

      const res = await fetch(`/api/activity-logs?${params}`)

      // Ignore retired responses: superseded, unmounted, or another identity.
      if (!mountedRef.current || currentRequestRef.current !== thisRequest || startedIdentity !== identityKey) return

      if (res.ok) {
        const data = await res.json()
        if (!mountedRef.current || currentRequestRef.current !== thisRequest || startedIdentity !== identityKey) return
        setLogs(data.logs)
        setServerPagination(data.pagination)
      } else if (res.status === 403) {
        toast.error(t('activityLog.messages.accessDenied'))
      } else {
        toast.error(t('activityLog.messages.loadFailed'))
      }
    } catch (error) {
      if (mountedRef.current && currentRequestRef.current === thisRequest && startedIdentity === identityKey) {
        console.error('Error fetching activity logs:', error)
        toast.error(t('activityLog.messages.loadFailed'))
      }
    } finally {
      if (mountedRef.current && currentRequestRef.current === thisRequest && startedIdentity === identityKey) {
        setLoading(false)
      }
    }
  }, [page, filters, t, identityKey])

  useEffect(() => {
    setLoading(true)
    fetchLogs()
  }, [fetchLogs])

  // Real-time updates via WebSocket (listens to all entity types)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  useRealtimeData(fetchLogs, { entityType: '*' as any, refreshOnMount: false })

  function handlePageChange(newPage: number) {
    setPage(newPage)
  }

  function handleFilterChange(key: string, value: string) {
    setFilters({ ...filters, [key]: value })
    setPage(1) // Reset to first page
  }

  function clearFilters() {
    setFilters({
      entityType: '',
      action: '',
      userId: '',
      startDate: '',
      endDate: '',
    })
    setPage(1)
  }

  if (loading && logs.length === 0) {
    return <PageLoading text={t('activityLog.loading')} />
  }

  const hasFilters = !!(filters.entityType || filters.action || filters.userId || filters.startDate || filters.endDate)
  const firstEntry = ((serverPagination.page - 1) * serverPagination.limit) + 1
  const lastEntry = Math.min(serverPagination.page * serverPagination.limit, serverPagination.total)

  return (
    <>
    <ListPageLayout
      module={t('activityLog.module')}
      moduleHref="/reports"
      title={t('activityLog.title')}
      actionContent={
        canExport ? (
        <Button
          type="button"
          variant="outline"
          onClick={openExport}
          className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
        >
          <Download size={14} />
          {t('activityLog.export')}
        </Button>
        ) : undefined
      }
      onRefresh={fetchLogs}
      filterContent={
        <div className="flex flex-col md:flex-row md:flex-wrap gap-3 md:items-center w-full">
          <select
            aria-label={t('activityLog.filters.entityType')}
            value={filters.entityType}
            onChange={(e) => handleFilterChange('entityType', e.target.value)}
            className="w-full md:w-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 text-[16px] md:text-sm bg-pp-surface text-pp-fg border border-pp-border-strong rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
          >
            <option value="">{t('activityLog.filters.allTypes')}</option>
            <option value="work_order">{t('activityLog.entityTypeOptions.work_order')}</option>
            <option value="estimate">{t('activityLog.entityTypeOptions.estimate')}</option>
            <option value="customer">{t('activityLog.entityTypeOptions.customer')}</option>
            <option value="vehicle">{t('activityLog.entityTypeOptions.vehicle')}</option>
            <option value="item">{t('activityLog.entityTypeOptions.item')}</option>
            <option value="appointment">{t('activityLog.entityTypeOptions.appointment')}</option>
            <option value="sale">{t('activityLog.entityTypeOptions.sale')}</option>
            <option value="supplier">{t('activityLog.entityTypeOptions.supplier')}</option>
            <option value="purchase">{t('activityLog.entityTypeOptions.purchase')}</option>
            <option value="purchase_order">{t('activityLog.entityTypeOptions.purchase_order')}</option>
            <option value="category">{t('activityLog.entityTypeOptions.category')}</option>
            <option value="gift_card">{t('activityLog.entityTypeOptions.gift_card')}</option>
            <option value="employee">{t('activityLog.entityTypeOptions.employee')}</option>
            <option value="warehouse">{t('activityLog.entityTypeOptions.warehouse')}</option>
            <option value="stock_transfer">{t('activityLog.entityTypeOptions.stock_transfer')}</option>
            <option value="stock_take">{t('activityLog.entityTypeOptions.stock_take')}</option>
            <option value="held_sale">{t('activityLog.entityTypeOptions.held_sale')}</option>
            <option value="settings">{t('activityLog.entityTypeOptions.settings')}</option>
            <option value="user">{t('activityLog.entityTypeOptions.user')}</option>
            <option value="saved_report">{t('activityLog.entityTypeOptions.saved_report')}</option>
            <option value="print_template">{t('activityLog.entityTypeOptions.print_template')}</option>
            <option value="letter_head">{t('activityLog.entityTypeOptions.letter_head')}</option>
            <option value="notification_template">{t('activityLog.entityTypeOptions.notification_template')}</option>
            <option value="vehicle_make">{t('activityLog.entityTypeOptions.vehicle_make')}</option>
            <option value="vehicle_model">{t('activityLog.entityTypeOptions.vehicle_model')}</option>
            <option value="sms_settings">{t('activityLog.entityTypeOptions.sms_settings')}</option>
            <option value="email_settings">{t('activityLog.entityTypeOptions.email_settings')}</option>
          </select>
          <select
            aria-label={t('activityLog.filters.action')}
            value={filters.action}
            onChange={(e) => handleFilterChange('action', e.target.value)}
            className="w-full md:w-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 text-[16px] md:text-sm bg-pp-surface text-pp-fg border border-pp-border-strong rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
          >
            <option value="">{t('activityLog.filters.allActions')}</option>
            <option value="create">{t('activityLog.actionOptions.create')}</option>
            <option value="update">{t('activityLog.actionOptions.update')}</option>
            <option value="delete">{t('activityLog.actionOptions.delete')}</option>
            <option value="status_change">{t('activityLog.actionOptions.statusChange')}</option>
            <option value="submit">{t('activityLog.actionOptions.submit')}</option>
            <option value="approve">{t('activityLog.actionOptions.approve')}</option>
            <option value="reject">{t('activityLog.actionOptions.reject')}</option>
            <option value="cancel">{t('activityLog.actionOptions.cancel')}</option>
            <option value="convert">{t('activityLog.actionOptions.convert')}</option>
          </select>
          <select
            aria-label={t('activityLog.filters.user')}
            value={filters.userId}
            onChange={(e) => handleFilterChange('userId', e.target.value)}
            className="w-full md:w-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 text-[16px] md:text-sm bg-pp-surface text-pp-fg border border-pp-border-strong rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
          >
            <option value="">{t('activityLog.filters.allUsers')}</option>
            {users.map(u => (
              <option key={u.id} value={u.id}>{u.fullName}</option>
            ))}
          </select>
          <Input
            type="date"
            aria-label={t('activityLog.filters.startDate')}
            value={filters.startDate}
            onChange={(e) => handleFilterChange('startDate', e.target.value)}
            className="w-full md:w-auto h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-3 py-1.5 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border border-pp-border-strong dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
          />
          <Input
            type="date"
            aria-label={t('activityLog.filters.endDate')}
            value={filters.endDate}
            onChange={(e) => handleFilterChange('endDate', e.target.value)}
            className="w-full md:w-auto h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-3 py-1.5 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border border-pp-border-strong dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
          />
          {hasFilters && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t('activityLog.filters.clear')}
              onClick={clearFilters}
              className="h-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 text-pp-fg-muted hover:bg-pp-surface-2 hover:text-pp-danger dark:hover:bg-pp-surface-2 dark:hover:text-pp-danger"
            >
              <X size={14} />
            </Button>
          )}
        </div>
      }
    >
      {/* Activity List */}
      <div className="bg-pp-surface rounded border border-pp-border flex-1 overflow-auto">
        {logs.length === 0 ? (
          <div className="p-8 text-center text-pp-fg-muted">
            {t('activityLog.empty')}
          </div>
        ) : (
          <div className="divide-y divide-pp-border">
            {logs.map((log) => (
              <div key={log.id} className="p-4 hover:bg-pp-surface-2">
                <div className="flex items-start gap-4">
                  <div className="flex-shrink-0 w-10 h-10 rounded-full bg-pp-surface-2 flex items-center justify-center text-pp-fg-soft">
                    {entityIcons[log.entityType] || <Activity size={16} />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`px-2 py-0.5 text-xs font-medium rounded-full ${actionColors[log.action] || 'bg-pp-surface-3 text-pp-fg-soft'}`}>
                        {actionLabels[log.action] ?? log.action.replace(/_/g, ' ')}
                      </span>
                      <span className="text-sm font-medium text-pp-fg">
                        {entityLabel(log.entityType)}
                      </span>
                      {log.entityName && (
                        <span className="text-sm text-pp-fg-soft">
                          - <bdi dir="ltr">{log.entityName}</bdi>
                        </span>
                      )}
                    </div>
                    {log.description && (
                      <p className="mt-1 text-sm text-pp-fg-soft">{log.description}</p>
                    )}
                    {(() => {
                      const meta = log.metadata
                      if (meta && meta.event === 'service_charge_original_posting_missing') {
                        const originalInvoice = activityText(meta.originalInvoiceNumber) ?? ''
                        const originalService = activityText(meta.originalServiceAmount) ?? ''
                        const refundedService = activityText(meta.refundedServiceAmount) ?? ''
                        const currency = activityText(meta.currency) ?? ''
                        const evidenceStatus = activityText(meta.evidenceStatus)
                        const postingBasis = activityText(meta.postingBasis)
                        const marker = activityText(meta.marker) ?? ''
                        const evidenceKey = evidenceStatus === 'unusable'
                          ? 'activityLog.serviceChargePostingException.evidenceStatuses.unusable'
                          : 'activityLog.serviceChargePostingException.evidenceStatuses.missing'
                        const basisKey = postingBasis === 'posting_disabled'
                          ? 'activityLog.serviceChargePostingException.postingBases.postingDisabled'
                          : postingBasis === 'original_posting'
                            ? 'activityLog.serviceChargePostingException.postingBases.originalPosting'
                            : 'activityLog.serviceChargePostingException.postingBases.currentIncomeMapping'
                        const translate = (key: string) => t(key as Parameters<typeof t>[0])
                        return (
                          <div
                            data-testid="service-charge-posting-exception-activity"
                            className="mt-2 space-y-1 rounded border border-pp-border bg-pp-surface-2 p-2 text-xs text-pp-fg-soft"
                          >
                            <p className="font-medium text-pp-fg">
                              {translate('activityLog.serviceChargePostingException.title')}
                            </p>
                            {originalInvoice && (
                              <p>
                                {translate('activityLog.serviceChargePostingException.originalInvoice')}:{' '}
                                <bdi dir="ltr">{originalInvoice}</bdi>
                              </p>
                            )}
                            {originalService && (
                              <p>
                                {translate('activityLog.serviceChargePostingException.originalService')}:{' '}
                                <bdi dir="ltr">{originalService} {currency}</bdi>
                              </p>
                            )}
                            {refundedService && (
                              <p>
                                {translate('activityLog.serviceChargePostingException.refundedService')}:{' '}
                                <bdi dir="ltr">{refundedService} {currency}</bdi>
                              </p>
                            )}
                            {evidenceStatus && (
                              <p>
                                {translate('activityLog.serviceChargePostingException.evidenceStatus')}:{' '}
                                {translate(evidenceKey)}
                              </p>
                            )}
                            {postingBasis && (
                              <p>
                                {translate('activityLog.serviceChargePostingException.postingBasis')}:{' '}
                                {translate(basisKey)}
                              </p>
                            )}
                            {marker && (
                              <p>
                                {translate('activityLog.serviceChargePostingException.marker')}:{' '}
                                <bdi dir="ltr">{marker}</bdi>
                              </p>
                            )}
                          </div>
                        )
                      }
                      if (!meta || (meta.event !== 'service_charge_removed' && meta.event !== 'service_charge_removal_rejected')) return null
                      const rejected = meta.event === 'service_charge_removal_rejected'
                      const amount = activityText(meta.removedAmount) ?? activityText(meta.attemptedAmount) ?? ''
                      const currency = activityText(meta.currency) ?? ''
                      const reason = activityText(meta.reason) ?? ''
                      const before = activityText(meta.beforeTotal) ?? ''
                      const after = activityText(meta.afterTotal) ?? ''
                      const reasonCode = activityText(meta.reasonCode)
                      const offline = meta.origin === 'offline'
                      const actionId = activityText(meta.offlineActionId)
                      const deviceId = activityText(meta.deviceId)
                      const capturedAt = activityText(meta.capturedAt)
                      return (
                        <div
                          data-testid={rejected ? 'service-charge-removal-rejected-activity' : 'service-charge-removal-activity'}
                          className="mt-2 space-y-1 rounded border border-pp-border bg-pp-surface-2 p-2 text-xs text-pp-fg-soft"
                        >
                          <p className="font-medium text-pp-fg">
                            {t(rejected ? 'activityLog.serviceChargeRemoval.rejectedTitle' : 'activityLog.serviceChargeRemoval.title')}
                          </p>
                          {amount && (
                            <p>
                              {t('activityLog.serviceChargeRemoval.amount')}:{' '}
                              <bdi dir="ltr">{amount} {currency}</bdi>
                            </p>
                          )}
                          {reason && <p>{t('activityLog.serviceChargeRemoval.reason')}: {reason}</p>}
                          {reasonCode && <p>{t('activityLog.serviceChargeRemoval.reasonCode')}: <bdi dir="ltr">{reasonCode}</bdi></p>}
                          {!rejected && before && after && (
                            <p>
                              {t('activityLog.serviceChargeRemoval.before')}: <bdi dir="ltr">{before}</bdi>{' '}
                              — {t('activityLog.serviceChargeRemoval.after')}: <bdi dir="ltr">{after}</bdi>
                            </p>
                          )}
                          {offline && (
                            <p data-testid="service-charge-removal-offline">
                              {t('activityLog.serviceChargeRemoval.offline')}
                              {actionId && <> — {t('activityLog.serviceChargeRemoval.actionId')}: <bdi dir="ltr">{actionId}</bdi></>}
                              {deviceId && <> — {t('activityLog.serviceChargeRemoval.device')}: <bdi dir="ltr">{deviceId}</bdi></>}
                              {capturedAt && <> — {t('activityLog.serviceChargeRemoval.capturedAt')}: <bdi dir="ltr">{capturedAt}</bdi></>}
                            </p>
                          )}
                        </div>
                      )
                    })()}
                    <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-pp-fg-muted">
                      {log.user && (
                        <span className="flex items-center gap-1">
                          <User size={12} />
                          {log.user.fullName}
                        </span>
                      )}
                      <span title={formatting.formatDateTime(log.createdAt)}>
                        {formatting.formatRelativeTime(log.createdAt)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Pagination */}
        {serverPagination.totalPages > 1 && (
          <div className="p-4 border-t border-pp-border flex flex-col sm:flex-row items-center justify-between gap-3">
            <p className="text-sm text-pp-fg-soft">
              {t('activityLog.showing', {
                from: String(firstEntry),
                to: String(lastEntry),
                total: String(serverPagination.total),
                count: serverPagination.total,
              })}
            </p>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => handlePageChange(serverPagination.page - 1)}
                disabled={serverPagination.page <= 1}
                aria-label={t('activityLog.previousPage')}
                className="h-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
              >
                <ChevronLeft size={18} className="rtl:-scale-x-100" />
              </Button>
              <span className="text-sm text-pp-fg-soft">
                {t('activityLog.pageOf', {
                  page: String(serverPagination.page),
                  total: String(serverPagination.totalPages),
                })}
              </span>
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => handlePageChange(serverPagination.page + 1)}
                disabled={serverPagination.page >= serverPagination.totalPages}
                aria-label={t('activityLog.nextPage')}
                className="h-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
              >
                <ChevronRight size={18} className="rtl:-scale-x-100" />
              </Button>
            </div>
          </div>
        )}
      </div>
    </ListPageLayout>

    {canExport ? (
    <ExportDialog
      isOpen={showExportDialog}
      onClose={closeExport}
      entity="activity-logs"
      currentFilters={{ entityType: filters.entityType || '', action: filters.action || '', userId: filters.userId || '', startDate: filters.startDate || '', endDate: filters.endDate || '' }}
    />
    ) : null}
    </>
  )
}

/**
 * S094: the page mounts its reader only for a company-scope reader with the
 * current viewActivityLogs grant, keyed by auth identity. A scoped person
 * gets <CompanyOnlyScreen /> and the reader never mounts; a denied, stale
 * or failed grant renders nothing or Access Denied. The Reports tab itself
 * is untouched: reachability of a legitimate reader without viewReports
 * stays the queued account-menu work.
 */
export default function ActivityLogPage() {
  return (
    <CompanyScopeGuard>
      <ActivityLogAccessGate>
        {({ canExport, canReadUsers, identityKey }) => (
          <ActivityLogPageInner
            key={identityKey}
            canExport={canExport}
            canReadUsers={canReadUsers}
            identityKey={identityKey}
          />
        )}
      </ActivityLogAccessGate>
    </CompanyScopeGuard>
  )
}
