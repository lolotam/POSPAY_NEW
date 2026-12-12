'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useTranslations } from 'next-intl'
import { Activity, ChevronLeft, ChevronRight, User, FileText, Wrench, Car, Package, Calendar, ShoppingCart, Download, X, Settings, CreditCard, Truck, Warehouse, ClipboardList, Users, Tag, Gift, BarChart3 } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { ExportDialog } from '@/components/import-export/ExportDialog'
import { useExport } from '@/hooks/useExport'
import { useFormatting } from '@/hooks/useFormatting'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/toast'
import { PermissionGuard } from '@/components/auth/PermissionGuard'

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

export default function ActivityLogPage() {
  const t = useTranslations('staff')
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

  // The stored action and entity codes stay the payload; only the caption is
  // translated, and an unknown code keeps its raw text.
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

  const entityTypeLabels: Record<string, string> = {
    work_order: t('activityLog.entityTypes.work_order'),
    estimate: t('activityLog.entityTypes.estimate'),
    customer: t('activityLog.entityTypes.customer'),
    vehicle: t('activityLog.entityTypes.vehicle'),
    item: t('activityLog.entityTypes.item'),
    appointment: t('activityLog.entityTypes.appointment'),
    sale: t('activityLog.entityTypes.sale'),
    supplier: t('activityLog.entityTypes.supplier'),
    purchase: t('activityLog.entityTypes.purchase'),
    purchase_order: t('activityLog.entityTypes.purchase_order'),
    category: t('activityLog.entityTypes.category'),
    gift_card: t('activityLog.entityTypes.gift_card'),
    employee: t('activityLog.entityTypes.employee'),
    warehouse: t('activityLog.entityTypes.warehouse'),
    stock_transfer: t('activityLog.entityTypes.stock_transfer'),
    stock_take: t('activityLog.entityTypes.stock_take'),
    held_sale: t('activityLog.entityTypes.held_sale'),
    settings: t('activityLog.entityTypes.settings'),
    user: t('activityLog.entityTypes.user'),
    saved_report: t('activityLog.entityTypes.saved_report'),
    print_template: t('activityLog.entityTypes.print_template'),
    letter_head: t('activityLog.entityTypes.letter_head'),
    notification_template: t('activityLog.entityTypes.notification_template'),
    vehicle_make: t('activityLog.entityTypes.vehicle_make'),
    vehicle_model: t('activityLog.entityTypes.vehicle_model'),
    staff_invite: t('activityLog.entityTypes.staff_invite'),
    custom_role: t('activityLog.entityTypes.custom_role'),
    role_permissions: t('activityLog.entityTypes.role_permissions'),
    sms_settings: t('activityLog.entityTypes.sms_settings'),
    email_settings: t('activityLog.entityTypes.email_settings'),
    warehouse_stock: t('activityLog.entityTypes.warehouse_stock'),
    account: t('activityLog.entityTypes.account'),
    gl_entry: t('activityLog.entityTypes.gl_entry'),
    journal_entry: t('activityLog.entityTypes.journal_entry'),
    payment_entry: t('activityLog.entityTypes.payment_entry'),
    employee_profile: t('activityLog.entityTypes.employee_profile'),
    session: t('activityLog.entityTypes.session'),
  }

  // Fetch users for filter dropdown
  useEffect(() => {
    fetch('/api/users?all=true')
      .then(res => res.ok ? res.json() : [])
      .then(data => {
        const list = Array.isArray(data) ? data : data.data || []
        setUsers(list.map((u: { id: string; fullName?: string; email?: string }) => ({
          id: u.id,
          fullName: u.fullName || u.email || 'Unknown',
        })))
      })
      .catch(() => {})
  }, [])

  // Track current request to ignore stale responses
  const requestCounterRef = useRef(0)
  const currentRequestRef = useRef(0)
  const limit = 50

  const fetchLogs = useCallback(async () => {
    const thisRequest = ++requestCounterRef.current
    currentRequestRef.current = thisRequest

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

      // Ignore stale responses
      if (currentRequestRef.current !== thisRequest) return

      if (res.ok) {
        const data = await res.json()
        setLogs(data.logs)
        setServerPagination(data.pagination)
      } else if (res.status === 403) {
        toast.error(t('activityLog.messages.accessDenied'))
      } else {
        toast.error(t('activityLog.messages.loadFailed'))
      }
    } catch (error) {
      if (currentRequestRef.current === thisRequest) {
        console.error('Error fetching activity logs:', error)
        toast.error(t('activityLog.messages.loadFailed'))
      }
    } finally {
      if (currentRequestRef.current === thisRequest) {
        setLoading(false)
      }
    }
  }, [page, filters, t])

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
    <PermissionGuard permission="viewReports">
    <ListPageLayout
      module={t('activityLog.module')}
      moduleHref="/reports"
      title={t('activityLog.title')}
      actionContent={
        <Button
          type="button"
          variant="outline"
          onClick={openExport}
          className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
        >
          <Download size={14} />
          {t('activityLog.export')}
        </Button>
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
                        {entityTypeLabels[log.entityType] ?? log.entityType.replace(/_/g, ' ')}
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

    <ExportDialog
      isOpen={showExportDialog}
      onClose={closeExport}
      entity="activity-logs"
      currentFilters={{ entityType: filters.entityType || '', action: filters.action || '', userId: filters.userId || '', startDate: filters.startDate || '', endDate: filters.endDate || '' }}
    />
    </PermissionGuard>
  )
}
