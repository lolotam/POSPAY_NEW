'use client'

import { useState, useEffect, useMemo, useCallback } from 'react'
import { useRouter, useParams } from 'next/navigation'
import Link from 'next/link'
import { Plus, Pencil, Trash2, Calendar, Clock, Car, Wrench, X, List, CalendarDays, Download } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { ExportDialog } from '@/components/import-export/ExportDialog'
import { useExport } from '@/hooks/useExport'
import { CancellationReasonModal } from '@/components/modals'
import { AppointmentCalendar } from '@/components/appointments'
import { usePaginatedData } from '@/hooks'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { Pagination } from '@/components/ui/pagination'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { useFormatting } from '@/hooks/useFormatting'
import { useTranslations, useLocale } from 'next-intl'
import { intlLocaleOf } from '@/i18n/config'

interface Customer {
  id: string
  name: string
  phone: string | null
}

interface Vehicle {
  id: string
  make: string
  model: string
  year: number | null
  licensePlate: string | null
  customerId: string | null
}

interface ServiceType {
  id: string
  name: string
}

interface WorkOrder {
  id: string
  orderNo: string
}

interface Appointment {
  id: string
  scheduledDate: string
  scheduledTime: string
  durationMinutes: number
  status: 'scheduled' | 'confirmed' | 'arrived' | 'completed' | 'cancelled' | 'no_show'
  notes: string | null
  customerId: string | null
  vehicleId: string | null
  serviceTypeId: string | null
  workOrderId: string | null
  cancellationReason: string | null
  recurrencePattern: 'none' | 'daily' | 'weekly' | 'biweekly' | 'monthly' | null
  recurrenceEndDate: string | null
  parentAppointmentId: string | null
  customer: Customer | null
  vehicle: Vehicle | null
  serviceType: ServiceType | null
  workOrder: WorkOrder | null
}

const statusColors: Record<string, string> = {
  scheduled: 'bg-pp-info-soft text-pp-info',
  confirmed: 'bg-pp-success-soft text-pp-success',
  arrived: 'bg-pp-warning-soft text-pp-warning',
  completed: 'bg-pp-primary text-pp-primary-fg',
  cancelled: 'bg-pp-danger-soft text-pp-danger',
  no_show: 'bg-pp-surface-2 text-pp-fg-soft',
}

// Valid MANUAL status transitions
const validStatusTransitions: Record<string, string[]> = {
  scheduled: ['confirmed'],
  confirmed: [],
  arrived: [],
  completed: [],
  cancelled: [],
  no_show: [],
}

const statusButtonColors: Record<string, string> = {
  confirmed: 'bg-pp-success-soft text-pp-success hover:bg-pp-success/20',
  arrived: 'bg-pp-warning-soft text-pp-warning hover:bg-pp-warning/20',
  completed: 'bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover',
  no_show: 'bg-pp-surface-2 text-pp-fg-soft hover:bg-pp-surface-3',
}

export default function AppointmentsPage() {
  const t = useTranslations('autoService')
  const formatDuration = (minutes: number): string => {
    if (minutes < 60) return t('appointmentDetailPage.minutes', { count: minutes })
    const hours = Math.floor(minutes / 60)
    const mins = minutes % 60
    return mins === 0
      ? t('appointmentsPage.durationHours', { hours })
      : t('appointmentsPage.durationHoursMinutes', { hours, minutes: mins })
  }
  // The formatting of the screen: the day of an appointment is the civil
  // day it names, and the time of an appointment is the wall time it
  // carries, read in the clock of the tenant.
  const formatting = useFormatting()
  const statusLabels: Record<string, string> = {
    scheduled: t('appointmentDetailPage.scheduled'),
    confirmed: t('appointmentDetailPage.confirmed'),
    arrived: t('appointmentDetailPage.arrived'),
    completed: t('appointmentDetailPage.completed'),
    cancelled: t('appointmentDetailPage.cancelled'),
    no_show: t('appointmentDetailPage.noShow'),
  }
  const router = useRouter()
  const params = useParams()
  const slug = params.slug as string
  const { showExportDialog, openExport, closeExport } = useExport()
  const [calendarAppointments, setCalendarAppointments] = useState<Appointment[]>([])
  const [calendarLoading, setCalendarLoading] = useState(true)
  const [dateFilter, setDateFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [viewMode, setViewMode] = useState<'list' | 'calendar'>('list')

  // Modal states
  const [showCancellationModal, setShowCancellationModal] = useState(false)
  const [cancellingAppointmentId, setCancellingAppointmentId] = useState<string | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState<{ open: boolean; id: string | null }>({ open: false, id: null })
  const [createWOConfirm, setCreateWOConfirm] = useState<{ open: boolean; id: string | null }>({ open: false, id: null })
  const [processingAction, setProcessingAction] = useState(false)

  // 8L: Tenant timezone for display
  const [timezoneAbbr, setTimezoneAbbr] = useState('IST')
  // The language of the screen decides the name of the zone.
  const locale = useLocale()

  useEffect(() => {
    fetch('/api/tenant')
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (data?.timezone) {
          try {
            const abbr = new Intl.DateTimeFormat(intlLocaleOf(locale), { timeZone: data.timezone, timeZoneName: 'shortGeneric' })
              .formatToParts(new Date())
              .find(p => p.type === 'timeZoneName')?.value || 'IST'
            setTimezoneAbbr(abbr)
          } catch { /* use default */ }
        }
      })
      .catch(() => { /* use default */ })
  }, [locale])

  // Build additionalParams for list view pagination
  const listViewParams = useMemo(() => {
    const params: Record<string, string> = {}
    if (dateFilter) {
      params.startDate = dateFilter
      params.endDate = dateFilter
    }
    if (statusFilter) params.status = statusFilter
    return params
  }, [dateFilter, statusFilter])

  // Paginated appointments for list view
  const {
    data: listAppointments,
    pagination,
    loading: listLoading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh: refreshList,
  } = usePaginatedData<Appointment>({
    endpoint: '/api/appointments',
    entityType: 'appointment',
    storageKey: 'appointments-page-size',
    additionalParams: listViewParams,
    realtimeEnabled: viewMode === 'list',
  })

  // Fetch all appointments for calendar view
  const fetchCalendarAppointments = useCallback(async () => {
    try {
      const res = await fetch('/api/appointments?all=true')
      if (res.ok) {
        const data = await res.json()
        setCalendarAppointments(data)
      } else {
        toast.error(t('appointmentsPage.loadFailed'))
      }
    } catch (error) {
      console.error('Error fetching appointments:', error)
      toast.error(t('appointmentsPage.loadFailed'))
    } finally {
      setCalendarLoading(false)
    }
  }, [t])

  useEffect(() => {
    fetchCalendarAppointments()
  }, [fetchCalendarAppointments])

  // Real-time updates for calendar view
  useRealtimeData(fetchCalendarAppointments, { entityType: 'appointment', refreshOnMount: false, enabled: viewMode === 'calendar' })

  // Unified refresh function for both views
  const fetchAppointments = useCallback(() => {
    if (viewMode === 'calendar') {
      fetchCalendarAppointments()
    } else {
      refreshList()
    }
  }, [viewMode, fetchCalendarAppointments, refreshList])

  // Use appropriate appointments based on view mode
  const appointments = viewMode === 'calendar' ? calendarAppointments : listAppointments
  const loading = viewMode === 'calendar' ? calendarLoading : listLoading

  async function handleDelete() {
    if (!deleteConfirm.id || processingAction) return

    setProcessingAction(true)
    try {
      const res = await fetch(`/api/appointments/${deleteConfirm.id}`, { method: 'DELETE' })
      if (res.ok) {
        fetchAppointments()
        toast.success(t('appointmentsPage.deleted'))
      } else {
        const data = await res.json()
        toast.error(data.error || t('appointmentsPage.deleteFailed'))
      }
    } catch (error) {
      console.error('Error deleting appointment:', error)
      toast.error(t('appointmentsPage.deleteFailed'))
    } finally {
      setProcessingAction(false)
      setDeleteConfirm({ open: false, id: null })
    }
  }

  async function handleCreateWorkOrder() {
    if (!createWOConfirm.id || processingAction) return

    setProcessingAction(true)
    try {
      const res = await fetch(`/api/appointments/${createWOConfirm.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ createWorkOrder: true }),
      })

      if (res.ok) {
        const data = await res.json()
        fetchAppointments()
        toast.success(t('appointmentDetailPage.workOrderCreated'))
        if (data.workOrder) {
          window.location.href = `/c/${slug}/work-orders/${data.workOrder.id}`
        }
      } else {
        const data = await res.json()
        toast.error(data.error || t('appointmentDetailPage.workOrderFailed'))
      }
    } catch (error) {
      console.error('Error creating work order:', error)
      toast.error(t('appointmentDetailPage.workOrderFailed'))
    } finally {
      setProcessingAction(false)
      setCreateWOConfirm({ open: false, id: null })
    }
  }

  async function handleStatusChange(id: string, newStatus: string, cancellationReason?: string) {
    if (processingAction) return

    setProcessingAction(true)
    try {
      const body: Record<string, unknown> = { status: newStatus }
      if (newStatus === 'cancelled' && cancellationReason) {
        body.cancellationReason = cancellationReason
      }
      const res = await fetch(`/api/appointments/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

      if (res.ok) {
        fetchAppointments()
        setShowCancellationModal(false)
        setCancellingAppointmentId(null)
        toast.success(t('appointmentsPage.statusUpdated'))
      } else {
        const data = await res.json()
        toast.error(data.error || t('appointmentDetailPage.statusFailed'))
      }
    } catch (error) {
      console.error('Error updating status:', error)
      toast.error(t('appointmentDetailPage.statusFailed'))
    } finally {
      setProcessingAction(false)
    }
  }

  function handleCancelClick(id: string) {
    setCancellingAppointmentId(id)
    setShowCancellationModal(true)
  }

  function handleEdit(appointment: Appointment) {
    router.push(`/c/${slug}/appointments/${appointment.id}`)
  }

  // Group by date for list view
  const groupedAppointments = useMemo(() => {
    return listAppointments.reduce((groups, apt) => {
      const date = apt.scheduledDate
      if (!groups[date]) {
        groups[date] = []
      }
      groups[date].push(apt)
      return groups
    }, {} as Record<string, Appointment[]>)
  }, [listAppointments])

  // Sort dates
  const sortedDates = useMemo(() => {
    return Object.keys(groupedAppointments).sort((a, b) => b.localeCompare(a))
  }, [groupedAppointments])

  if (loading && appointments.length === 0) {
    return <PageLoading text={t('appointmentsPage.loading')} />
  }

  const hasFilters = !!(dateFilter || statusFilter)

  return (
    <>
    <ListPageLayout
      module={t('shared.module')}
      moduleHref="/auto-service"
      title={t('appointmentsPage.title')}
      actionContent={
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          {/* Export */}
          <button
            onClick={openExport}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-fg-soft bg-pp-surface border border-pp-border-strong rounded hover:bg-pp-surface-2"
          >
            <Download size={14} />
            {t('appointmentsPage.export')}
          </button>
          {/* View toggle */}
          <div className="flex items-center border border-pp-border-strong rounded overflow-hidden">
            <button
              onClick={() => setViewMode('list')}
              className={`min-h-[44px] xl:min-h-0 flex items-center gap-1 px-3 py-1.5 text-sm ${
                viewMode === 'list'
                  ? 'bg-pp-primary text-pp-primary-fg'
                  : 'bg-pp-surface text-pp-fg-soft hover:bg-pp-surface-2'
              }`}
              aria-label={t('appointmentsPage.listView')}
            >
              <List size={16} />
              {t('appointmentsPage.list')}
            </button>
            <button
              onClick={() => setViewMode('calendar')}
              className={`min-h-[44px] xl:min-h-0 flex items-center gap-1 px-3 py-1.5 text-sm ${
                viewMode === 'calendar'
                  ? 'bg-pp-primary text-pp-primary-fg'
                  : 'bg-pp-surface text-pp-fg-soft hover:bg-pp-surface-2'
              }`}
              aria-label={t('appointmentsPage.calendarView')}
            >
              <CalendarDays size={16} />
              {t('appointmentsPage.calendar')}
            </button>
          </div>
          <button
            onClick={() => router.push(`/c/${slug}/appointments/new`)}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
            aria-label={t('appointmentsPage.newAria')}
          >
            <Plus size={16} aria-hidden="true" />
            {t('appointmentDetailPage.new')}
          </button>
        </div>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={fetchAppointments}
      searchPlaceholder={t('appointmentsPage.search')}
      filterContent={viewMode === 'list' ? (
        <>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm border border-pp-border-strong rounded focus:outline-none focus:ring-1 focus:ring-pp-ring bg-pp-surface text-pp-fg"
          >
            <option value="">{t('appointmentsPage.allStatuses')}</option>
            {Object.entries(statusLabels).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
          <input
            type="date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm border border-pp-border-strong rounded focus:outline-none focus:ring-1 focus:ring-pp-ring bg-pp-surface text-pp-fg"
          />
          {hasFilters && (
            <button onClick={() => { setDateFilter(''); setStatusFilter(''); }} className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center text-xs text-pp-fg-muted hover:text-pp-danger px-2 py-1.5">
              <X size={14} />
            </button>
          )}
        </>
      ) : undefined}
    >
      {/* Calendar View */}
      {viewMode === 'calendar' ? (
        <div className="flex-1 overflow-auto p-4">
          <AppointmentCalendar
            appointments={calendarAppointments}
            selectedDate={dateFilter}
            onSelectDate={(date) => {
              setDateFilter(date === dateFilter ? '' : date)
            }}
            onSelectAppointment={(apt) => handleEdit(apt)}
          />
        </div>
      ) : (
        <>
          {sortedDates.length === 0 ? (
            <div className="bg-pp-surface rounded border border-pp-border p-8 text-center text-pp-fg-muted">
              {search || dateFilter || statusFilter ? t('appointmentsPage.noMatches') : t('appointmentsPage.empty')}
            </div>
          ) : (
            <div className="space-y-6 list-container-xl">
              {sortedDates.map(date => (
                <div key={date} className="bg-pp-surface rounded border border-pp-border">
                  <div className="px-4 py-3 bg-pp-surface-2 border-b border-pp-border flex flex-wrap items-center gap-2">
                    <Calendar size={18} className="text-pp-fg-muted" />
                    <span className="font-medium text-pp-fg">
                      {formatting.formatCivilDate(date, { style: 'full' })}
                    </span>
                    <span className="text-sm text-pp-fg-muted">
                      {t('appointmentsPage.dateCount', { count: groupedAppointments[date].length })}
                    </span>
                  </div>
                  <div className="divide-y divide-pp-border">
                    {groupedAppointments[date]
                      .sort((a, b) => a.scheduledTime.localeCompare(b.scheduledTime))
                      .map(apt => (
                        <div key={apt.id} className={`p-4 ${
                          apt.status === 'cancelled' ? 'bg-pp-danger-soft/50 opacity-75' :
                          apt.status === 'no_show' ? 'bg-pp-warning-soft/50 opacity-75' :
                          apt.status === 'completed' ? 'bg-pp-success-soft/50' :
                          'hover:bg-pp-surface-2'
                        }`}>
                          <div className="flex flex-col sm:flex-row sm:justify-between sm:items-start gap-3">
                            <div className="flex gap-3 sm:gap-4 min-w-0">
                              <div className="text-center min-w-[80px] shrink-0">
                                <div className="flex items-center gap-1 text-pp-fg-soft">
                                  <Clock size={14} />
                                  <span className="font-medium"><bdi dir="ltr">{formatting.formatWallTime(apt.scheduledTime)}</bdi></span>
                                  <span className="text-xs text-pp-fg-muted">{timezoneAbbr}</span>
                                </div>
                                <div className="text-xs text-pp-fg-muted">{formatDuration(apt.durationMinutes)}</div>
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="font-medium text-pp-fg">
                                  {apt.customer?.name || t('appointmentsPage.noCustomer')}
                                </div>
                                {apt.vehicle && (
                                  <div className="text-sm text-pp-fg-soft flex items-center gap-1 flex-wrap">
                                    <Car size={14} />
                                    {apt.vehicle.licensePlate && <span className="font-medium">[<bdi dir="ltr">{apt.vehicle.licensePlate}</bdi>]</span>}
                                    {apt.vehicle.year ? `${apt.vehicle.year} ` : ''}
                                    {apt.vehicle.make} {apt.vehicle.model}
                                  </div>
                                )}
                                {apt.serviceType && (
                                  <div className="text-sm text-pp-fg-soft">{apt.serviceType.name}</div>
                                )}
                                {apt.notes && (
                                  <div className="text-sm text-pp-fg-muted mt-1">{apt.notes}</div>
                                )}
                              </div>
                            </div>
                            <div className="flex flex-col items-start sm:items-end gap-2">
                              {/* Status transition buttons */}
                              <div className="flex flex-wrap items-center gap-1">
                                <span className={`px-2 py-1 text-xs font-medium rounded-full ${statusColors[apt.status]}`}>
                                  {statusLabels[apt.status]}
                                </span>
                                {validStatusTransitions[apt.status]?.map(nextStatus => (
                                  <button
                                    key={nextStatus}
                                    onClick={() => handleStatusChange(apt.id, nextStatus)}
                                    disabled={processingAction}
                                    className={`min-h-[44px] xl:min-h-0 px-2.5 py-1 text-xs font-medium rounded-full transition-colors disabled:opacity-50 ${statusButtonColors[nextStatus]}`}
                                    title={t('appointmentsPage.markAs', { status: statusLabels[nextStatus] })}
                                  >
                                    → {statusLabels[nextStatus]}
                                  </button>
                                ))}
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                              {apt.workOrder ? (
                                <Link
                                  href={`/work-orders/${apt.workOrder.id}`}
                                  className="min-h-[44px] xl:min-h-0 inline-flex items-center gap-1 px-2.5 py-1 bg-pp-info-soft text-pp-info rounded-full text-xs font-medium hover:bg-pp-info/20 transition-colors"
                                  aria-label={t('appointmentsPage.viewWorkOrder', { number: apt.workOrder.orderNo })}
                                >
                                  <Wrench size={12} />
                                  <bdi dir="ltr">{apt.workOrder.orderNo}</bdi>
                                </Link>
                              ) : apt.status !== 'cancelled' && apt.status !== 'no_show' && apt.status !== 'completed' && (
                                <button
                                  onClick={() => setCreateWOConfirm({ open: true, id: apt.id })}
                                  disabled={processingAction}
                                  className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-success hover:bg-pp-success-soft rounded disabled:opacity-50"
                                  title={t('appointmentDetailPage.createWorkOrder')}
                                  aria-label={t('appointmentsPage.createWorkOrderAria')}
                                >
                                  <Wrench size={16} aria-hidden="true" />
                                </button>
                              )}
                              <button
                                onClick={() => handleEdit(apt)}
                                disabled={processingAction || ['completed', 'cancelled', 'no_show'].includes(apt.status)}
                                className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-accent hover:bg-pp-accent-soft rounded disabled:opacity-50 disabled:cursor-not-allowed"
                                title={['completed', 'cancelled', 'no_show'].includes(apt.status) ? t('appointmentsPage.cannotEdit') : t('appointmentsPage.edit')}
                                aria-label={t('appointmentsPage.editAria')}
                              >
                                <Pencil size={16} aria-hidden="true" />
                              </button>
                              {apt.status !== 'cancelled' && apt.status !== 'completed' && apt.status !== 'no_show' && apt.status !== 'arrived' && (
                                <>
                                  <button
                                    onClick={() => handleStatusChange(apt.id, 'no_show')}
                                    disabled={processingAction}
                                    className="min-h-[44px] xl:min-h-0 px-2.5 py-1 text-xs font-medium rounded-full bg-pp-surface-2 text-pp-fg-soft hover:bg-pp-surface-3 disabled:opacity-50"
                                    title={t('appointmentsPage.markNoShow')}
                                    aria-label={t('appointmentsPage.markNoShowAria')}
                                  >
                                    {t('appointmentDetailPage.noShow')}
                                  </button>
                                  <button
                                    onClick={() => handleCancelClick(apt.id)}
                                    disabled={processingAction}
                                    className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-warning hover:bg-pp-warning-soft rounded disabled:opacity-50"
                                    title={t('appointmentDetailPage.cancelAppointment')}
                                    aria-label={t('appointmentsPage.cancelAria')}
                                  >
                                    <X size={16} aria-hidden="true" />
                                  </button>
                                </>
                              )}
                              <button
                                onClick={() => setDeleteConfirm({ open: true, id: apt.id })}
                                disabled={processingAction || apt.status === 'completed'}
                                className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-danger hover:bg-pp-danger-soft rounded disabled:opacity-50 disabled:cursor-not-allowed"
                                title={apt.status === 'completed' ? t('appointmentsPage.cannotDelete') : t('insuranceCompaniesPage.delete')}
                                aria-label={t('appointmentsPage.deleteAria')}
                              >
                                <Trash2 size={16} aria-hidden="true" />
                              </button>
                              </div>
                              {apt.status === 'cancelled' && apt.cancellationReason && (
                                <p className="text-xs text-pp-danger" title={apt.cancellationReason}>
                                  {t('appointmentsPage.reason', { reason: apt.cancellationReason.length > 40 ? `${apt.cancellationReason.slice(0, 40)}...` : apt.cancellationReason })}
                                </p>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Pagination */}
          {pagination.total > 0 && (
            <div className="mt-4 bg-pp-surface rounded border border-pp-border">
              <Pagination
                page={pagination.page}
                pageSize={pagination.pageSize}
                total={pagination.total}
                totalPages={pagination.totalPages}
                onPageChange={setPage}
                onPageSizeChange={setPageSize}
                className="px-4"
              />
            </div>
          )}
        </>
      )}
    </ListPageLayout>

    <CancellationReasonModal
      isOpen={showCancellationModal}
      onClose={() => {
        setShowCancellationModal(false)
        setCancellingAppointmentId(null)
      }}
      onConfirm={(reason) => {
        if (cancellingAppointmentId) {
          handleStatusChange(cancellingAppointmentId, 'cancelled', reason)
        }
      }}
      title={t('appointmentDetailPage.cancelAppointment')}
      itemName={cancellingAppointmentId ? t('appointmentDetailPage.onDate', { date: appointments.find(a => a.id === cancellingAppointmentId)?.scheduledDate ?? '' }) : undefined}
      processing={processingAction}
      documentType="work_order"
    />

    <ConfirmModal
      isOpen={deleteConfirm.open}
      onClose={() => setDeleteConfirm({ open: false, id: null })}
      onConfirm={handleDelete}
      title={t('appointmentsPage.deleteAppointment')}
      message={t('appointmentsPage.deleteMessage')}
      confirmText={t('insuranceCompaniesPage.delete')}
      variant="danger"
    />

    <ConfirmModal
      isOpen={createWOConfirm.open}
      onClose={() => setCreateWOConfirm({ open: false, id: null })}
      onConfirm={handleCreateWorkOrder}
      title={t('appointmentDetailPage.createWorkOrder')}
      message={t('appointmentsPage.createWorkOrderMessage')}
      confirmText={t('appointmentsPage.create')}
      variant="info"
    />

    <ExportDialog
      isOpen={showExportDialog}
      onClose={closeExport}
      entity="appointments"
      currentFilters={{ search, status: statusFilter, startDate: dateFilter || '', endDate: dateFilter || '' }}
    />
    </>
  )
}
