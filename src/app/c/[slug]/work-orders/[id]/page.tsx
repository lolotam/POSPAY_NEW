'use client'

import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import React, { useState, useEffect, useLayoutEffect, use, useMemo, useCallback, useRef } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { DEFAULT_LOCALE, toAppLocale, type AppLocale } from '@/i18n/config'
import { compareMoney, compareMoneyExact, currencyDecimals, moneyInputStep, parseMoneyInput, subMoney, sumMoney } from '@/lib/money'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  Home, ChevronRight, Plus, FileText, Wrench, Package, Car,
  CheckCircle, CreditCard, Calendar, Clock, AlertCircle,
  Printer, ClipboardCheck, Save, RotateCcw
} from 'lucide-react'
import { ServiceTypeModal, ItemModal, CancellationReasonModal, CustomerFormModal, VehicleModal } from '@/components/modals'
import { WarehouseSelector } from '@/components/ui/warehouse-selector'
import { InspectionSummaryCard, InspectionModal } from '@/components/inspection'
import { CreatableSelect } from '@/components/ui/creatable-select'
import { LinkFieldOption } from '@/components/ui/link-field'
import { EditableGrid, ColumnDef } from '@/components/ui/editable-grid'
import { FormInput, FormSelect, FormTextarea, FormLabel } from '@/components/ui/form-elements'
import { useRealtimeDataMultiple } from '@/hooks/useRealtimeData'
import { useFormatting } from '@/hooks/useFormatting'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { AlertModal } from '@/components/ui/alert-modal'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { DetailPageActions, type ActionConfig } from '@/components/ui/detail-page-actions'
import { isValidPositiveNumber } from '@/lib/utils/validation'
import { formatCurrencyWithSymbol } from '@/lib/utils/currency'
import { PrintPreview, WorkOrderTemplate } from '@/components/print'
import { DEFAULT_PRINT_SETTINGS } from '@/lib/print/types'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { DocumentCommentsAndActivity } from '@/components/ui/document-comments'
import { buildItemSearchOption, formatItemLabel } from '@/lib/utils/item-display'
import { workOrderScreenTotals, workOrderPartTotal, workOrderServiceTotal } from '@/lib/work-orders/screen-totals'
import { type ResolvedTaxTemplate } from '@/lib/utils/tax-template'
import { errorContractHeaders } from '@/lib/errors/contract'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { useErrorDisplay } from '@/lib/errors/adapter'

// ============================================
// TYPES
// ============================================

interface Category {
  id: string
  name: string
}

interface Customer {
  id: string
  name: string
  phone: string | null
  email: string | null
}

interface VehicleType {
  id: string
  name: string
  bodyType: string
  wheelCount: number
}

interface Vehicle {
  id: string
  make: string
  model: string
  year: number | null
  licensePlate: string | null
  currentMileage: number | null
  customerId: string | null
  vehicleTypeId: string | null
  vehicleType: VehicleType | null
}

interface VehicleMake {
  id: string
  name: string
}

interface UserInfo {
  id: string
  fullName: string
}

interface Technician {
  id: string
  fullName: string
  role: string
}

interface ServiceType {
  id: string
  name: string
  defaultHours: string | null
  defaultRate: string | null
}

interface WorkOrderService {
  id: string
  serviceTypeId: string | null
  description: string | null
  hours: string
  rate: string
  amount: string
  serviceType: ServiceType | null
  technician: UserInfo | null
}

interface Item {
  id: string
  name: string
  /** The tax template of the item, when it carries one (review round 2, P2-7). */
  taxTemplateId?: string | null
  barcode?: string
  sku?: string
  oemPartNumber?: string
  pluCode?: string
  sellingPrice: string
  costPrice?: string
  currentStock: string
  reservedStock: string
  availableStock: string
  trackStock?: boolean
}

interface WorkOrderPart {
  id: string
  itemId: string
  quantity: string
  unitPrice: string
  total: string
  coreCharge: string | null
  discount?: string | null
  item: Item | null
}

interface PendingAppointment {
  id: string
  scheduledDate: string
  scheduledTime: string
  durationMinutes: number
  status: string
  notes: string | null
  customer: { id: string; name: string } | null
  serviceType: { id: string; name: string } | null
}

interface Inspection {
  id: string
  inspectionType: 'check_in' | 'check_out'
  status: 'draft' | 'completed'
  fuelLevel: number | null
  odometerReading: string | null
  startedAt: string
  completedAt: string | null
  _count?: {
    responses: number
    damageMarks: number
    photos: number
  }
}

interface ServiceHistoryEntry {
  id: string
  orderNo: string
  status: string
  odometerIn: number | null
  createdAt: string
  completedAt: string | null
  total: string
  services: { id: string; name: string; hours: string; amount: string }[]
  partsCount: number
}

interface WarehouseInfo {
  id: string
  name: string
  code: string
}

interface CostCenter {
  id: string
  name: string
  isGroup: boolean
  isActive: boolean
}

interface WorkOrder {
  id: string
  branchTimeZone?: string | null
  currencyCode?: string
  orderNo: string
  status: 'draft' | 'confirmed' | 'in_progress' | 'completed' | 'invoiced' | 'cancelled'
  priority: string
  odometerIn: number | null
  customerComplaint: string | null
  diagnosis: string | null
  subtotal: string
  taxAmount: string
  total: string
  saleId: string | null
  customerId: string | null
  vehicleId: string | null
  warehouseId: string | null
  costCenterId: string | null
  createdAt: string
  updatedAt: string | null
  customer: Customer | null
  vehicle: Vehicle | null
  warehouse: WarehouseInfo | null
  assignedUser: UserInfo | null
  createdByUser: UserInfo | null
  services: WorkOrderService[]
  parts: WorkOrderPart[]
  cancellationReason: string | null
}

// Grid row types for EditableGrid
interface ServiceGridRow {
  [key: string]: unknown
  id: string
  serviceTypeId: string
  serviceName: string
  // The saved activity summary uses the original fallback name.
  activityName?: string
  technicianId: string
  hours: number
  rate: string
  amount: string
  isNew?: boolean
  isDeleted?: boolean
  isDirty?: boolean
}

interface PartGridRow {
  [key: string]: unknown
  id: string
  itemId: string
  itemName: string
  // The saved activity summary uses the original fallback name.
  activityName?: string
  quantity: number
  unitPrice: string
  total?: string
  availableStock: number
  discount?: string | null
  taxTemplateId?: string | null
  isNew?: boolean
  isDeleted?: boolean
  isDirty?: boolean
}

// ============================================
// CONSTANTS
// ============================================

const statusColors: Record<string, string> = {
  draft: 'bg-pp-warning-soft text-pp-warning',
  confirmed: 'bg-pp-info-soft text-pp-info',
  in_progress: 'bg-pp-warning-soft text-pp-warning',
  completed: 'bg-pp-success-soft text-pp-success',
  invoiced: 'bg-pp-success-soft text-pp-success',
  cancelled: 'bg-pp-danger-soft text-pp-danger',
}

type AutoServiceKey = Parameters<ReturnType<typeof useTranslations<'autoService'>>>[0]

const statusLabelKeys = {
  draft: 'shared.workOrderStatus.draft',
  confirmed: 'shared.workOrderStatus.confirmed',
  in_progress: 'shared.workOrderStatus.in_progress',
  completed: 'shared.workOrderStatus.completed',
  invoiced: 'shared.workOrderStatus.invoiced',
  cancelled: 'shared.workOrderStatus.cancelled',
} satisfies Record<string, AutoServiceKey>

const historyStatusLabelKeys = {
  draft: 'workOrder.detail.historyStatus.draft',
  confirmed: 'workOrder.detail.historyStatus.confirmed',
  in_progress: 'workOrder.detail.historyStatus.in_progress',
  completed: 'workOrder.detail.historyStatus.completed',
  invoiced: 'workOrder.detail.historyStatus.invoiced',
  cancelled: 'workOrder.detail.historyStatus.cancelled',
} satisfies Record<string, AutoServiceKey>

const priorityLabelKeys = {
  low: 'workOrder.detail.priority.low',
  normal: 'workOrder.detail.priority.normal',
  high: 'workOrder.detail.priority.high',
  urgent: 'workOrder.detail.priority.urgent',
} satisfies Record<string, AutoServiceKey>

const priorityDisplayLabelKeys = {
  low: 'workOrder.detail.priorityDisplay.low',
  normal: 'workOrder.detail.priorityDisplay.normal',
  high: 'workOrder.detail.priorityDisplay.high',
  urgent: 'workOrder.detail.priorityDisplay.urgent',
} satisfies Record<string, AutoServiceKey>

const inspectionTypeLabelKeys = {
  'Check-in': 'workOrder.detail.inspectionType.checkIn',
  'Check-out': 'workOrder.detail.inspectionType.checkOut',
} satisfies Record<string, AutoServiceKey>

const paymentMethodLabelKeys = {
  cash: 'workOrder.detail.paymentMethod.cash',
  card: 'workOrder.detail.paymentMethod.card',
  bank_transfer: 'workOrder.detail.paymentMethod.bank_transfer',
  credit: 'workOrder.detail.paymentMethod.credit',
  gift_card: 'workOrder.detail.paymentMethod.gift_card',
  online: 'workOrder.detail.paymentMethod.online',
  knet: 'workOrder.detail.paymentMethod.knet',
} satisfies Record<string, AutoServiceKey>

const statusTransitions: Record<string, string[]> = {
  draft: ['cancelled'],
  invoiced: ['cancelled'],
  cancelled: [],
}

function toServiceGridRow(service: WorkOrderService): ServiceGridRow {
  const name = service.serviceType?.name || service.description
  return {
    id: service.id,
    serviceTypeId: service.serviceTypeId || '',
    serviceName: name || 'Custom Service',
    activityName: name ? undefined : 'Custom Service',
    technicianId: service.technician?.id || '',
    hours: parseFloat(service.hours) || 0,
    rate: service.rate ?? '0',
    amount: service.amount,
  }
}

function isValidWorkOrderQuantity(value: unknown): boolean {
  if (typeof value !== 'number') return false
  try {
    // Use the same exact number parsing as the server's line calculation.
    return compareMoneyExact(value, 0) > 0
  } catch {
    return false
  }
}

function generateTempId(): string {
  return `temp-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
}

// ============================================
// MAIN COMPONENT
// ============================================

export default function WorkOrderDetailPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = use(params)
  const router = useRouter()
  const { businessType, tenantSlug, currency, tenantName } = useCompany()
  // Station 2.7d: the dates of the order are read through the shared
  // formatting layer.
  const formatting = useFormatting()
  const locale = useLocale()
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('autoService')
  const displayLabel = (value: string, keys: Partial<Record<string, AutoServiceKey>>) => {
    const key = Object.hasOwn(keys, value) ? keys[value] : undefined
    return key ? t(key) : value
  }
  const serviceNameForDisplay = (row: ServiceGridRow) => row.activityName ? t('workOrder.detail.labels.customService') : row.serviceName
  const partNameForDisplay = (row: PartGridRow) => row.activityName ? t('workOrder.detail.labels.unknownItem') : row.itemName
  const tPrint = useTranslations('print')
  const tValidation = useTranslations('errors.workOrder')
  const { describe, describeStatus, describeNetwork } = useErrorDisplay()
  const isCreateMode = id === 'new'

  // ============================================
  // STATE
  // ============================================

  // Core data
  const [workOrder, setWorkOrder] = useState<WorkOrder | null>(null)
  const [loading, setLoading] = useState(!isCreateMode)
  const [saving, setSaving] = useState(false)
  const [justSaved, setJustSaved] = useState(false)

  // Reference data
  const [customers, setCustomers] = useState<Customer[]>([])
  const [vehicles, setVehicles] = useState<Vehicle[]>([])
  const [makes, setMakes] = useState<VehicleMake[]>([])
  const [serviceTypes, setServiceTypes] = useState<ServiceType[]>([])
  const [, setItems] = useState<Item[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [technicians, setTechnicians] = useState<Technician[]>([])
  const [costCenters, setCostCenters] = useState<CostCenter[]>([])
  // The tax context of the company (review round 2, P2-7): the templates that
  // price the lines of the work order, the way the route of the work order
  // prices them.
  const [taxTemplatesMap, setTaxTemplatesMap] = useState<Map<string, ResolvedTaxTemplate>>(new Map())
  const [defaultTaxTemplate, setDefaultTaxTemplate] = useState<ResolvedTaxTemplate | null>(null)

  // The tax context of the company (review round 2, P2-7): the templates
  // that price the lines of the work order, the way the route of the work
  // order prices them.
  useEffect(() => {
    let cancelled = false
    async function loadTaxContext() {
      try {
        const res = await fetch('/api/sales/tax-context')
        if (!res.ok) return
        const data = await res.json()
        const map = new Map<string, ResolvedTaxTemplate>()
        const list: Array<{ id: string; name: string; items: Array<{ id: string; taxName: string; rate: string; accountId: string | null; includedInPrice: boolean }> }> =
          data?.templates ?? []
        for (const template of list) {
          map.set(template.id, {
            id: template.id,
            name: template.name,
            items: template.items.map((component) => ({
              taxComponentId: component.id ?? null,
              taxName: component.taxName,
              rate: Number(component.rate),
              accountId: component.accountId,
              includedInPrice: component.includedInPrice,
            })),
          })
        }
        if (cancelled) return
        setTaxTemplatesMap(map)
        if (data?.defaultTemplateId && map.has(data.defaultTemplateId)) {
          setDefaultTaxTemplate(map.get(data.defaultTemplateId) ?? null)
        }
      } catch {
        // A tax context that cannot be read leaves the map empty: the route
        // prices the work order anyway.
      }
    }
    void loadTaxContext()
    return () => {
      cancelled = true
    }
  }, [])

  // Form state for header fields (used in both create and edit)
  const [formData, setFormData] = useState({
    customerId: '',
    vehicleId: '',
    warehouseId: null as string | null,
    costCenterId: '' as string,
    priority: 'normal',
    odometerIn: '',
    customerComplaint: '',
    diagnosis: '',
  })

  // Grid data for services and parts
  const [services, setServices] = useState<ServiceGridRow[]>([])
  const [parts, setParts] = useState<PartGridRow[]>([])

  // Original data for dirty tracking (edit mode)
  const [originalFormData, setOriginalFormData] = useState<typeof formData | null>(null)
  const [workOrderUpdatedAt, setWorkOrderUpdatedAt] = useState<string | null>(null)

  // Track deleted items for activity log change summaries
  const [deletedPartNames, setDeletedPartNames] = useState<string[]>([])
  const [deletedServiceNames, setDeletedServiceNames] = useState<string[]>([])

  // Related data for existing work orders
  const [pendingAppointments, setPendingAppointments] = useState<PendingAppointment[]>([])
  const [inspections, setInspections] = useState<Inspection[]>([])
  const [totalChecklistItems, setTotalChecklistItems] = useState(0)
  const [serviceHistory, setServiceHistory] = useState<ServiceHistoryEntry[]>([])
  const [showServiceHistory, setShowServiceHistory] = useState(false)
  const [linkedEstimate, setLinkedEstimate] = useState<{ id: string; estimateNo: string; status: string } | null>(null)
  const [linkedAppointment, setLinkedAppointment] = useState<{ id: string; scheduledDate: string; scheduledTime: string; status: string } | null>(null)

  // Modal states
  const [showServiceTypeModal, setShowServiceTypeModal] = useState(false)
  const [pendingServiceTypeName, setPendingServiceTypeName] = useState('')
  const [showItemModal, setShowItemModal] = useState(false)
  const [pendingItemName, setPendingItemName] = useState('')
  const [showCustomerModal, setShowCustomerModal] = useState(false)
  const [pendingCustomerName, setPendingCustomerName] = useState('')
  const [showVehicleModal, setShowVehicleModal] = useState(false)
  const [showCancellationModal, setShowCancellationModal] = useState(false)
  const [showPrintPreview, setShowPrintPreview] = useState(false)
  // The language and the title of the printed document, captured when the
  // preview opens, so a language switch does not change the open document.
  // The rest of the context of the document — the date pattern, the clock,
  // the zone and the currency — is captured by the preview itself, when it
  // opens (station 2.7h), and the template reads that captured context.
  const [printSnapshot, setPrintSnapshot] = useState<{ locale: AppLocale; title: string } | null>(null)
  const [estimateAction, setEstimateAction] = useState<'cancel' | 'revert' | ''>('')
  const [appointmentAction, setAppointmentAction] = useState<'cancel' | 'revert' | ''>('')

  // Inspection modal state
  const [inspectionModal, setInspectionModal] = useState<{
    isOpen: boolean
    type: 'check_in' | 'check_out'
    existingId: string | null
  }>({ isOpen: false, type: 'check_in', existingId: null })

  // Confirmation modals
  const [deleteInspectionConfirm, setDeleteInspectionConfirm] = useState<{ open: boolean; id: string | null; type: string }>({ open: false, id: null, type: '' })
  const [alertModal, setAlertModal] = useState<{ open: boolean; title: string; message: string; variant: 'error' | 'success' | 'warning' | 'info' }>({ open: false, title: '', message: '', variant: 'error' })

  // Payment display state
  // Station 1.9c.ii: the amount that is still due on the invoice is the one the
  // server computed. The rows a scoped person may see are not all the money
  // that paid the invoice: a receipt that pins the money of the header of an
  // old sale is not answered to them, and neither is a receipt of another
  // branch. Adding up the rows the screen can see makes the balance too big,
  // and a receipt that opens for that balance collects the same money twice.
  const [saleBalanceDue, setSaleBalanceDue] = useState<string | null>(null)
  // The sum of the rows the screen can see. It is not the balance: it is only
  // the fallback for the case where the server answered without one.
  const [salePaidAmount, setSalePaidAmount] = useState('0')
  const [salePayments, setSalePayments] = useState<{ id: string; amount: string; method: string; reference: string | null; receivedBy: string | null; createdAt: string }[]>([])
  const [paymentEntriesData, setPaymentEntriesData] = useState<{ id: string; paymentEntryId: string; entryNumber: string; postingDate: string; allocatedAmount: string; status: string }[]>([])
  const [showPaymentHistory, setShowPaymentHistory] = useState(true)

  // Bulk technician assignment
  const [bulkTechnicianId, setBulkTechnicianId] = useState('')
  const [assigningToAll, setAssigningToAll] = useState(false)

  // ============================================
  // COMPUTED VALUES
  // ============================================

  const canModify = isCreateMode || (workOrder && !['invoiced', 'cancelled'].includes(workOrder.status))
  const allowedTransitions = workOrder ? (statusTransitions[workOrder.status] || []) : []

  /**
   * Opens the preview of the printed document.
   *
   * The language of the screen and the title of the document are captured
   * here, before the preview loads the print settings, so the document keeps
   * the language it was opened in.
   */
  const openPrintPreview = useCallback(() => {
    const snapshotLocale = toAppLocale(locale) ?? DEFAULT_LOCALE
    setPrintSnapshot({
      locale: snapshotLocale,
      title: tPrint('titles.workOrder', { orderNo: workOrder?.orderNo ?? '' }),
    })
    setShowPrintPreview(true)
  }, [locale, tPrint, workOrder?.orderNo])

  // Dirty tracking
  const isHeaderDirty = useMemo(() => {
    if (isCreateMode || !originalFormData) return false
    return (
      formData.customerId !== originalFormData.customerId ||
      formData.vehicleId !== originalFormData.vehicleId ||
      formData.warehouseId !== originalFormData.warehouseId ||
      formData.costCenterId !== originalFormData.costCenterId ||
      formData.priority !== originalFormData.priority ||
      formData.odometerIn !== originalFormData.odometerIn ||
      formData.customerComplaint !== originalFormData.customerComplaint ||
      formData.diagnosis !== originalFormData.diagnosis
    )
  }, [isCreateMode, formData, originalFormData])

  const isServicesDirty = useMemo(() => {
    if (isCreateMode) return false
    return services.some(s => s.isDirty || s.isNew || s.isDeleted)
  }, [isCreateMode, services])

  const isPartsDirty = useMemo(() => {
    if (isCreateMode) return false
    return parts.some(p => p.isDirty || p.isNew || p.isDeleted)
  }, [isCreateMode, parts])

  const hasDirtyChanges = isHeaderDirty || isServicesDirty || isPartsDirty
  const hasDirtyChangesRef = useRef(hasDirtyChanges)
  const savingRef = useRef(saving)
  const assigningToAllRef = useRef(assigningToAll)
  const gridsRef = useRef<HTMLDivElement>(null)
  const requestSeqRef = useRef(0)
  const minValidSeqRef = useRef(0)
  const lastAppliedSeqRef = useRef(0)
  const mutationSeqRef = useRef(0)
  const skippedBackgroundRefreshRef = useRef(false)
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const isMountedRef = useRef(true)
  const loadWorkOrderRef = useRef<(background: boolean) => Promise<void>>(() => Promise.resolve())

  useLayoutEffect(() => {
    hasDirtyChangesRef.current = hasDirtyChanges
    savingRef.current = saving
    assigningToAllRef.current = assigningToAll
  }, [hasDirtyChanges, saving, assigningToAll])

  // Totals calculation
  const serviceAmount = useCallback((row: ServiceGridRow) =>
    isValidWorkOrderQuantity(row.hours) ? workOrderServiceTotal(row, currency) : '0',
  [currency])
  const partAmount = useCallback((row: PartGridRow) =>
    isValidWorkOrderQuantity(row.quantity) ? workOrderPartTotal(row, currency) : '0',
  [currency])

  const totals = useMemo(() => {
    // A cleared grid cell contributes no amount or tax until it has a valid quantity.
    const activeServices = services.filter(s => !s.isDeleted && isValidWorkOrderQuantity(s.hours))
    const activeParts = parts.filter(p => !p.isDeleted && isValidWorkOrderQuantity(p.quantity))
    // The routes of the services and of the parts round the amount of every line at
    // the decimals of the currency and add the rounded lines, so the screen adds the
    // lines the same way: a total of floats is a total the work order never carries.
    // The route of the work order adds the tax that is not in the price to the
    // subtotal, so the screen adds it too (review round 2, P2-7).
    return workOrderScreenTotals({
      services: activeServices,
      parts: activeParts,
      currency,
      templates: taxTemplatesMap,
      defaultTemplate: defaultTaxTemplate,
    })
  }, [services, parts, currency, taxTemplatesMap, defaultTaxTemplate])

  // Filter vehicles by selected customer
  const filteredVehicles = useMemo(() => {
    if (!formData.customerId) return vehicles
    const customerVehicles = vehicles.filter(v => v.customerId === formData.customerId)
    const otherVehicles = vehicles.filter(v => v.customerId !== formData.customerId)
    return [...customerVehicles, ...otherVehicles]
  }, [vehicles, formData.customerId])

  // Filter customers by selected vehicle
  const filteredCustomers = useMemo(() => {
    if (!formData.vehicleId) return customers
    const selectedVehicle = vehicles.find(v => v.id === formData.vehicleId)
    if (!selectedVehicle?.customerId) return customers
    const ownerCustomer = customers.filter(c => c.id === selectedVehicle.customerId)
    const otherCustomers = customers.filter(c => c.id !== selectedVehicle.customerId)
    return [...ownerCustomer, ...otherCustomers]
  }, [customers, vehicles, formData.vehicleId])

  const selectedCustomer = useMemo(() => customers.find(c => c.id === formData.customerId), [customers, formData.customerId])

  // Customer-vehicle mismatch check
  const hasMismatch = useMemo(() => {
    if (!formData.vehicleId || !formData.customerId) return false
    const vehicle = vehicles.find(v => v.id === formData.vehicleId)
    return vehicle?.customerId && vehicle.customerId !== formData.customerId
  }, [vehicles, formData.vehicleId, formData.customerId])

  // Technician options for select
  const technicianOptions = useMemo(() =>
    technicians.map(t => ({ value: t.id, label: t.fullName })),
  [technicians])

  // ============================================
  // GRID COLUMN DEFINITIONS
  // ============================================

  // Search functions for link fields
  const searchServiceTypes = useCallback(async (search: string): Promise<LinkFieldOption[]> => {
    const params = new URLSearchParams({ pageSize: '20' })
    if (search) params.set('search', search)
    const res = await fetch(`/api/service-types?${params}`)
    const result = await res.json()
    const data = result.data || result
    return data.map((s: ServiceType) => ({
      value: s.id,
      label: s.name,
      data: { defaultRate: s.defaultRate, defaultHours: s.defaultHours }
    }))
  }, [])

  const searchItems = useCallback(async (search: string): Promise<LinkFieldOption[]> => {
    const params = new URLSearchParams({ pageSize: '20' })
    if (search) params.set('search', search)
    if (formData.warehouseId) params.set('warehouseId', formData.warehouseId)
    const res = await fetch(`/api/items?${params}`)
    const result = await res.json()
    const data: Item[] = result.data || result
    return data.map((item) => {
      const option = buildItemSearchOption(item, businessType, {
        showStock: true,
        formatStock: formatting.formatQuantity,
        stockLabel: () => t('workOrder.detail.labels.stockAvailable'),
      })
      return { ...option, data: { ...option.data, taxTemplateId: item.taxTemplateId ?? null } }
    })
  }, [businessType, formData.warehouseId, formatting, t])

  const serviceColumns = useMemo((): ColumnDef<ServiceGridRow>[] => [
    {
      key: 'serviceName',
      label: t('workOrder.detail.labels.serviceType'),
      type: 'link',
      width: '30%',
      fetchOptions: searchServiceTypes,
      placeholder: t('workOrder.detail.placeholders.searchServices'),
      createLabel: t('workOrder.detail.actions.addServiceType'),
      onCreateNew: (name) => {
        setPendingServiceTypeName(name)
        setShowServiceTypeModal(true)
      },
      onChange: (value, _row, _index, option) => {
        // Use option data to populate serviceName and rate
        return {
          serviceTypeId: value as string,
          serviceName: option?.label || '',
          activityName: undefined,
          rate: String(option?.data?.defaultRate ?? '0'),
          hours: parseFloat(option?.data?.defaultHours as string || '1'),
        }
      },
    },
    {
      key: 'technicianId',
      label: t('workOrder.detail.labels.technician'),
      type: 'select',
      width: '20%',
      options: technicianOptions,
      placeholder: t('workOrder.detail.placeholders.select'),
    },
    {
      key: 'hours',
      label: t('workOrder.detail.labels.hours'),
      type: 'number',
      width: '12%',
      align: 'right',
      min: 0.25,
      step: 0.25,
      precision: 2,
      validateNumber: isValidWorkOrderQuantity,
    },
    {
      key: 'rate',
      label: t('workOrder.detail.labels.rate'),
      type: 'currency',
      width: '15%',
      align: 'right',
      min: 0,
      step: Number(moneyInputStep(currency)),
      precision: currencyDecimals(currency),
      decimalText: true,
    },
    {
      key: 'amount',
      label: t('workOrder.detail.labels.amount'),
      type: 'currency',
      width: '15%',
      align: 'right',
      precision: currencyDecimals(currency),
      calculate: serviceAmount,
    },
  ], [searchServiceTypes, technicianOptions, currency, serviceAmount, t])

  const partColumns = useMemo((): ColumnDef<PartGridRow>[] => [
    {
      key: 'itemName',
      label: t('workOrder.detail.labels.item'),
      type: 'link',
      width: '30%',
      fetchOptions: searchItems,
      placeholder: t('workOrder.detail.placeholders.searchParts'),
      createLabel: t('workOrder.detail.actions.addItem'),
      onCreateNew: (name) => {
        setPendingItemName(name)
        setShowItemModal(true)
      },
      onChange: (value, _row, _index, option) => {
        const name = option?.data?.name as string || ''
        const barcode = option?.data?.barcode as string || null
        const sku = option?.data?.sku as string || null
        const oemPartNumber = option?.data?.oemPartNumber as string || null
        return {
          itemId: value as string,
          itemName: formatItemLabel({ name, barcode, sku, oemPartNumber }, businessType),
          activityName: undefined,
          unitPrice: String(option?.data?.sellingPrice ?? '0'),
          taxTemplateId: (option?.data?.taxTemplateId as string | null) ?? null,
          availableStock: parseFloat(option?.data?.availableStock as string || '0'),
        }
      },
    },
    {
      key: 'quantity',
      label: t('workOrder.detail.labels.quantity'),
      type: 'number',
      width: '10%',
      align: 'right',
      min: 1,
      step: 1,
      precision: 0,
      validateNumber: isValidWorkOrderQuantity,
    },
    {
      key: 'unitPrice',
      label: t('workOrder.detail.labels.unitPrice'),
      type: 'currency',
      width: '15%',
      align: 'right',
      min: 0,
      step: Number(moneyInputStep(currency)),
      precision: currencyDecimals(currency),
      decimalText: true,
    },
    {
      key: 'total',
      label: t('workOrder.detail.labels.total'),
      type: 'currency',
      width: '15%',
      align: 'right',
      precision: currencyDecimals(currency),
      calculate: partAmount,
    },
    {
      key: 'availableStock',
      label: t('workOrder.detail.labels.stock'),
      type: 'readonly',
      width: '12%',
      align: 'right',
      render: (value, row) => {
        const stock = typeof value === 'number' ? value : 0
        const lowStock = stock < row.quantity
        return (
          <span className={lowStock ? 'text-pp-danger font-medium' : 'text-pp-fg-muted'}>
            {stock.toFixed(0)}
          </span>
        )
      },
    },
  ], [searchItems, businessType, currency, partAmount, t])

  // ============================================
  // DATA FETCHING
  // ============================================

  const clearRetryTimer = useCallback(() => {
    if (retryTimerRef.current !== null) {
      clearTimeout(retryTimerRef.current)
      retryTimerRef.current = null
    }
  }, [])

  const setSavingState = useCallback((value: boolean) => {
    savingRef.current = value
    setSaving(value)
  }, [])

  // A write to the server makes every response requested before it stale and leaves a reload owed.
  const beginMutation = useCallback(() => {
    minValidSeqRef.current = ++requestSeqRef.current
    mutationSeqRef.current = minValidSeqRef.current
    skippedBackgroundRefreshRef.current = true
  }, [])

  // If the mutation ended without starting its own reload (it failed), do the owed reload in the background.
  const settleMutation = useCallback(() => {
    if (!isMountedRef.current || !skippedBackgroundRefreshRef.current) return
    if (requestSeqRef.current !== mutationSeqRef.current) return
    void loadWorkOrderRef.current(true)
  }, [])

  const loadWorkOrder = useCallback(async (background: boolean) => {
    if (isCreateMode || !isMountedRef.current) return

    // Query the DOM directly because EditableGrid keeps uncommitted cell drafts in internal state without exposing it
    const hasOpenGridCell = () =>
      Boolean(
        gridsRef.current?.querySelector(
          'input:not([role="combobox"]), input[role="combobox"][aria-expanded="true"]'
        )
      )

    const shouldSkipBackground = () =>
      hasDirtyChangesRef.current ||
      savingRef.current ||
      assigningToAllRef.current ||
      hasOpenGridCell()

    const markSkipped = () => {
      if (!isMountedRef.current) return
      skippedBackgroundRefreshRef.current = true
      if (!hasDirtyChangesRef.current && retryTimerRef.current === null) {
        retryTimerRef.current = setTimeout(() => {
          retryTimerRef.current = null
          if (!isMountedRef.current) return
          void loadWorkOrderRef.current(true)
        }, 2000)
      }
    }

    if (background && shouldSkipBackground()) {
      markSkipped()
      return
    }
    if (background) {
      clearRetryTimer()
    }
    const seq = ++requestSeqRef.current
    if (!background) {
      minValidSeqRef.current = seq
    }
    let skipped = false
    try {
      const res = await fetch(`/api/work-orders/${id}`)
      if (!isMountedRef.current) {
        skipped = true
        return
      }
      if (seq < minValidSeqRef.current) {
        if (background && !(seq < lastAppliedSeqRef.current)) {
          markSkipped()
        }
        skipped = true
        return
      }
      if (background && shouldSkipBackground()) {
        markSkipped()
        skipped = true
        return
      }
      if (res.ok) {
        const data = await res.json()
        if (!isMountedRef.current) {
          skipped = true
          return
        }
        if (seq < minValidSeqRef.current) {
          if (background && !(seq < lastAppliedSeqRef.current)) {
            markSkipped()
          }
          skipped = true
          return
        }
        if (background && shouldSkipBackground()) {
          markSkipped()
          skipped = true
          return
        }
        minValidSeqRef.current = seq
        lastAppliedSeqRef.current = seq
        skippedBackgroundRefreshRef.current = false
        clearRetryTimer()
        setWorkOrder(data)

        // Populate form data from work order
        const newFormData = {
          customerId: data.customerId || '',
          vehicleId: data.vehicleId || '',
          warehouseId: data.warehouseId || null,
          costCenterId: data.costCenterId || '',
          priority: data.priority || 'normal',
          odometerIn: data.odometerIn?.toString() || '',
          customerComplaint: data.customerComplaint || '',
          diagnosis: data.diagnosis || '',
        }
        setFormData(newFormData)
        setOriginalFormData(newFormData)
        setWorkOrderUpdatedAt(data.updatedAt || null)

        // Convert services to grid rows
        setServices(data.services.map(toServiceGridRow))

        // Convert parts to grid rows
        setParts(data.parts.map((p: WorkOrderPart) => ({
          id: p.id,
          itemId: p.itemId,
          itemName: p.item ? formatItemLabel(p.item, businessType) : 'Unknown Item',
          activityName: p.item ? undefined : 'Unknown Item',
          quantity: parseFloat(p.quantity) || 0,
          unitPrice: p.unitPrice ?? '0',
          total: p.total,
          discount: p.discount,
          taxTemplateId: p.item?.taxTemplateId ?? null,
          availableStock: parseFloat(p.item?.availableStock || '0') || 0,
        })))

        // Fetch related data
        if (data.vehicleId) {
          fetchPendingAppointments(data.vehicleId)
        }
        if (data.saleId) {
          fetchPaymentData(data.saleId, currency)
        }
        fetchLinkedEstimate()
        fetchLinkedAppointment()
      } else if (res.status === 404) {
        router.push(`/c/${slug}/work-orders`)
      } else if (background || skippedBackgroundRefreshRef.current) {
        markSkipped()
      }
    } catch (error) {
      console.error('Error fetching work order:', error)
      if ((background || skippedBackgroundRefreshRef.current) && isMountedRef.current) {
        markSkipped()
      }
    } finally {
      if (!skipped && isMountedRef.current) {
        setLoading(false)
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- fetchPaymentData, fetchPendingAppointments, fetchLinkedEstimate, fetchLinkedAppointment are stable
  }, [id, isCreateMode, router, slug, clearRetryTimer, currency])

  useLayoutEffect(() => {
    loadWorkOrderRef.current = loadWorkOrder
  }, [loadWorkOrder])

  const fetchWorkOrder = useCallback(() => loadWorkOrder(false), [loadWorkOrder])
  const fetchWorkOrderBackground = useCallback(() => loadWorkOrder(true), [loadWorkOrder])

  const fetchCustomers = useCallback(async () => {
    try {
      const res = await fetch('/api/customers?all=true')
      if (res.ok) {
        const data = await res.json()
        setCustomers(data)
      }
    } catch (error) {
      console.error('Error fetching customers:', error)
    }
  }, [])

  const fetchVehicles = useCallback(async () => {
    try {
      const res = await fetch('/api/vehicles?all=true')
      if (res.ok) {
        const data = await res.json()
        setVehicles(data)
      }
    } catch (error) {
      console.error('Error fetching vehicles:', error)
    }
  }, [])

  const fetchMakes = useCallback(async () => {
    try {
      const res = await fetch('/api/vehicle-makes')
      if (res.ok) {
        const data = await res.json()
        setMakes(data)
      }
    } catch (error) {
      console.error('Error fetching makes:', error)
    }
  }, [])

  const fetchServiceTypes = useCallback(async () => {
    try {
      const res = await fetch('/api/service-types?all=true')
      if (res.ok) {
        const data = await res.json()
        setServiceTypes(Array.isArray(data) ? data : [])
      }
    } catch (error) {
      console.error('Error fetching service types:', error)
    }
  }, [])

  const fetchItems = useCallback(async () => {
    try {
      const res = await fetch('/api/items?all=true')
      if (res.ok) {
        const data = await res.json()
        setItems(Array.isArray(data) ? data : [])
      }
    } catch (error) {
      console.error('Error fetching items:', error)
    }
  }, [])

  const fetchCategories = useCallback(async () => {
    try {
      const res = await fetch('/api/categories?all=true')
      if (res.ok) {
        const data = await res.json()
        setCategories(Array.isArray(data) ? data : [])
      }
    } catch (error) {
      console.error('Error fetching categories:', error)
    }
  }, [])

  const fetchTechnicians = useCallback(async () => {
    try {
      // The staff directory answers the name and the role only: the picker
      // needs no email and no last login.
      const res = await fetch('/api/users/directory?role=technician')
      if (res.ok) {
        const data = await res.json()
        const list = Array.isArray(data) ? data : []
        setTechnicians(
          list.map((u: { id: string; name: string; role: string }) => ({
            id: u.id,
            fullName: u.name,
            role: u.role,
          }))
        )
      }
    } catch (error) {
      console.error('Error fetching technicians:', error)
    }
  }, [])

  const fetchCostCenters = useCallback(async () => {
    try {
      const res = await fetch('/api/accounting/cost-centers?all=true')
      if (res.ok) {
        const data = await res.json()
        setCostCenters(Array.isArray(data) ? data.filter((cc: CostCenter) => !cc.isGroup && cc.isActive) : [])
      }
    } catch (error) {
      console.error('Error fetching cost centers:', error)
    }
  }, [])

  const fetchInspections = useCallback(async () => {
    if (isCreateMode) return
    try {
      const res = await fetch(`/api/work-orders/${id}/inspections`)
      if (res.ok) {
        const data = await res.json()
        setInspections(data)
        if (data.length > 0 && data[0].template?.categories) {
          const total = data[0].template.categories.reduce(
            (sum: number, cat: { items: unknown[] }) => sum + cat.items.length,
            0
          )
          setTotalChecklistItems(total)
        }
      }
    } catch (error) {
      console.error('Error fetching inspections:', error)
    }
  }, [id, isCreateMode])

  const fetchPendingAppointments = useCallback(async (vehicleId: string) => {
    try {
      const res = await fetch(`/api/vehicles/${vehicleId}/appointments`)
      if (res.ok) {
        const data = await res.json()
        setPendingAppointments(data)
      }
    } catch (error) {
      console.error('Error fetching pending appointments:', error)
    }
  }, [])

  const fetchLinkedEstimate = useCallback(async () => {
    if (isCreateMode) return
    try {
      const res = await fetch(`/api/insurance-estimates?workOrderId=${id}&all=true`)
      if (res.ok) {
        const data = await res.json()
        if (data.length > 0) {
          setLinkedEstimate({
            id: data[0].id,
            estimateNo: data[0].estimateNo,
            status: data[0].status,
          })
        } else {
          setLinkedEstimate(null)
        }
      }
    } catch (error) {
      console.error('Error fetching linked estimate:', error)
    }
  }, [id, isCreateMode])

  const fetchLinkedAppointment = useCallback(async () => {
    if (isCreateMode) return
    try {
      const res = await fetch(`/api/appointments?workOrderId=${id}&all=true`)
      if (res.ok) {
        const data = await res.json()
        if (data.length > 0) {
          setLinkedAppointment({
            id: data[0].id,
            scheduledDate: data[0].scheduledDate,
            scheduledTime: data[0].scheduledTime,
            status: data[0].status,
          })
        } else {
          setLinkedAppointment(null)
        }
      }
    } catch (error) {
      console.error('Error fetching linked appointment:', error)
    }
  }, [id, isCreateMode])

  const fetchServiceHistory = useCallback(async (vehicleId: string) => {
    try {
      const res = await fetch(`/api/vehicles/${vehicleId}/service-history?excludeWorkOrderId=${id}`)
      if (res.ok) {
        const data = await res.json()
        setServiceHistory(data)
      }
    } catch (error) {
      console.error('Error fetching service history:', error)
    }
  }, [id])

  const fetchPaymentData = useCallback(async (saleId: string, currency: string) => {
    try {
      const res = await fetch(`/api/sales/${saleId}/payments`)
      if (res.ok) {
        const data = await res.json()
        setSalePayments(data.payments || [])
        setPaymentEntriesData(data.paymentEntries || [])
        // The balance is the one of the server. The rows the screen can see are
        // never added up to find it.
        const serverBalanceDue = parseMoneyInput(String(data.balanceDue ?? ''), currency)
        setSaleBalanceDue(serverBalanceDue.ok ? serverBalanceDue.value : null)
        // The sum of the rows the screen can see. It is not the balance: it is
        // only the fallback for the case where the server answered without one.
        setSalePaidAmount(sumMoney([
          ...(data.payments || []).map((p: { amount: string }) => p.amount),
          ...(data.paymentEntries || []).map((pe: { allocatedAmount: string }) => pe.allocatedAmount),
        ], currency))
      }
    } catch {
      // ignore
    }
  }, [])

  // ============================================
  // EFFECTS
  // ============================================

  useEffect(() => {
    if (isCreateMode) {
      // Create mode: fetch reference data only
      Promise.all([fetchCustomers(), fetchVehicles(), fetchMakes(), fetchServiceTypes(), fetchItems(), fetchCategories(), fetchTechnicians(), fetchCostCenters()])
      setLoading(false)
    } else {
      // Edit mode: fetch work order and reference data
      Promise.all([fetchWorkOrder(), fetchServiceTypes(), fetchItems(), fetchCategories(), fetchTechnicians(), fetchInspections(), fetchCustomers(), fetchVehicles(), fetchMakes(), fetchCostCenters()])
    }
  }, [isCreateMode, fetchWorkOrder, fetchServiceTypes, fetchItems, fetchCategories, fetchTechnicians, fetchInspections, fetchCustomers, fetchVehicles, fetchMakes, fetchCostCenters])

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      clearRetryTimer()
    }
  }, [clearRetryTimer])

  // Catch up if a background refresh was skipped while the form was dirty
  useEffect(() => {
    if (!isCreateMode && !hasDirtyChanges && skippedBackgroundRefreshRef.current) {
      clearRetryTimer()
      fetchWorkOrderBackground()
    }
  }, [isCreateMode, hasDirtyChanges, clearRetryTimer, fetchWorkOrderBackground])

  // Real-time updates for edit mode
  useRealtimeDataMultiple(
    isCreateMode ? [] : [fetchWorkOrderBackground, fetchItems, fetchServiceTypes, fetchCategories, fetchTechnicians, fetchInspections],
    { entityType: ['work-order', 'item', 'service', 'category', 'sale'], refreshOnMount: false }
  )

  // ============================================
  // HANDLERS
  // ============================================

  function triggerSaveAnimation() {
    setJustSaved(true)
    setTimeout(() => {
      if (isMountedRef.current) {
        setJustSaved(false)
      }
    }, 1500)
  }

  // Form field handlers
  function handleVehicleChange(vehicleId: string) {
    const vehicle = vehicles.find(v => v.id === vehicleId)
    setFormData(prev => ({
      ...prev,
      vehicleId,
      customerId: (!prev.customerId && vehicle?.customerId) ? vehicle.customerId : prev.customerId
    }))
  }

  function handleCustomerChange(customerId: string) {
    setFormData(prev => ({ ...prev, customerId }))
  }

  // Grid row handlers
  function handleServiceAdd(): ServiceGridRow {
    return {
      id: generateTempId(),
      serviceTypeId: '',
      serviceName: '',
      technicianId: '',
      hours: 1,
      rate: '0',
      amount: '0',
      isNew: true,
    }
  }

  function handlePartAdd(): PartGridRow {
    return {
      id: generateTempId(),
      itemId: '',
      itemName: '',
      quantity: 1,
      unitPrice: '0',
      availableStock: 0,
      isNew: true,
    }
  }

  function handleServiceDelete(row: ServiceGridRow) {
    if (row.id.startsWith('temp-')) {
      setServices(prev => prev.filter(s => s.id !== row.id))
    } else {
      if (row.serviceName) setDeletedServiceNames(prev => [...prev, row.activityName ?? row.serviceName])
      setServices(prev => prev.map(s => s.id === row.id ? { ...s, isDeleted: true } : s))
    }
  }

  function handlePartDelete(row: PartGridRow) {
    if (row.id.startsWith('temp-')) {
      setParts(prev => prev.filter(p => p.id !== row.id))
    } else {
      if (row.itemName) setDeletedPartNames(prev => [...prev, row.activityName ?? row.itemName])
      setParts(prev => prev.map(p => p.id === row.id ? { ...p, isDeleted: true } : p))
    }
  }

  function handleServiceRowChange(row: ServiceGridRow, _rowIndex: number, _field: string, _value: unknown) {
    setServices(prev => prev.map(s => {
      if (s.id !== row.id) return s
      return { ...s, ...row, rate: row.rate || '0', isDirty: !s.isNew }
    }))
  }

  function handlePartRowChange(row: PartGridRow, _rowIndex: number, _field: string, _value: unknown) {
    setParts(prev => prev.map(p => {
      if (p.id !== row.id) return p
      return { ...p, ...row, unitPrice: row.unitPrice || '0', isDirty: !p.isNew }
    }))
  }

  // Wrapper onChange handlers that preserve soft-deleted items
  function handleServicesGridChange(newGridData: ServiceGridRow[]) {
    setServices(prev => {
      const deletedItems = prev.filter(s => s.isDeleted)
      return [...newGridData, ...deletedItems]
    })
  }

  function handlePartsGridChange(newGridData: PartGridRow[]) {
    setParts(prev => {
      const deletedItems = prev.filter(p => p.isDeleted)
      return [...newGridData, ...deletedItems]
    })
  }

  // Save handler
  async function handleSave() {
    // Validate required fields
    if (!formData.vehicleId) {
      setAlertModal({ open: true, title: t('workOrder.detail.validation.title'), message: t('workOrder.detail.validation.vehicleRequired'), variant: 'error' })
      return
    }
    if (!formData.customerId) {
      setAlertModal({ open: true, title: t('workOrder.detail.validation.title'), message: t('workOrder.detail.validation.customerRequired'), variant: 'error' })
      return
    }
    if (!formData.odometerIn || !isValidPositiveNumber(formData.odometerIn) || parseInt(formData.odometerIn) <= 0) {
      setAlertModal({ open: true, title: t('workOrder.detail.validation.title'), message: t('workOrder.detail.validation.odometerRequired'), variant: 'error' })
      return
    }
    if (!formData.warehouseId) {
      setAlertModal({ open: true, title: t('workOrder.detail.validation.title'), message: t('workOrder.detail.validation.warehouseRequired'), variant: 'error' })
      return
    }
    if (costCenters.length > 0 && !formData.costCenterId) {
      setAlertModal({ open: true, title: t('workOrder.detail.validation.title'), message: t('workOrder.detail.validation.costCenterRequired'), variant: 'error' })
      return
    }

    if (
      services.some(s => !s.isDeleted && !isValidWorkOrderQuantity(s.hours)) ||
      parts.some(p => !p.isDeleted && !isValidWorkOrderQuantity(p.quantity))
    ) {
      setAlertModal({
        open: true,
        title: tValidation('validationTitle'),
        message: tValidation('invalidLineQuantity'),
        variant: 'error',
      })
      return
    }

    // Validate stock for parts
    const activeParts = parts.filter(p => !p.isDeleted && p.itemId && p.quantity > 0)
    for (const part of activeParts) {
      if (part.quantity > part.availableStock) {
        setAlertModal({
          open: true,
          title: t('workOrder.detail.validation.stockTitle'),
          message: t('workOrder.detail.validation.stock', { name: partNameForDisplay(part), available: part.availableStock.toFixed(0) }),
          variant: 'warning'
        })
        return
      }
    }

    setSavingState(true)
    if (!isCreateMode) {
      beginMutation()
    }

    try {
      if (isCreateMode) {
        // Create new work order
        const servicesPayload = services
          .filter(s => s.serviceTypeId && s.hours > 0)
          .map(s => ({
            serviceTypeId: s.serviceTypeId,
            hours: s.hours,
            rate: s.rate,
            technicianId: s.technicianId || null,
          }))

        const partsPayload = activeParts.map(p => ({
          itemId: p.itemId,
          quantity: p.quantity,
          unitPrice: p.unitPrice || '0',
        }))

        const res = await fetch('/api/work-orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            customerId: formData.customerId || null,
            vehicleId: formData.vehicleId || null,
            warehouseId: formData.warehouseId || null,
            costCenterId: formData.costCenterId || null,
            priority: formData.priority,
            odometerIn: parseInt(formData.odometerIn),
            customerComplaint: formData.customerComplaint || null,
            services: servicesPayload,
            parts: partsPayload,
          }),
        })

        if (res.ok) {
          const newWorkOrder = await res.json()
          toast.success(t('workOrder.detail.state.created'))
          router.push(`/c/${slug}/work-orders/${newWorkOrder.id}`)
        } else {
          const data = await res.json()
          setAlertModal({ open: true, title: t('workOrder.detail.errors.title'), message: data.error || t('workOrder.detail.errors.create'), variant: 'error' })
        }
      } else {
        // Update existing work order
        // Track latest updatedAt locally to avoid stale closure issues with React state.
        // Each API call that modifies the work order bumps updatedAt on the server;
        // we must send the latest value to avoid false 409 Conflict errors.
        let latestUpdatedAt = workOrderUpdatedAt
        let hasErrors = false

        // Helper to extract workOrderUpdatedAt from API responses
        const extractUpdatedAt = (data: Record<string, unknown>) => {
          if (data?.workOrderUpdatedAt) latestUpdatedAt = data.workOrderUpdatedAt as string
        }

        // Build item changes summary for activity log
        const itemChanges: string[] = []
        if (deletedServiceNames.length > 0) {
          itemChanges.push(`removed service ${deletedServiceNames.join(', ')}`)
        }
        if (deletedPartNames.length > 0) {
          itemChanges.push(`removed ${deletedPartNames.join(', ')}`)
        }
        const newServicesList = services.filter(s => s.isNew && s.serviceTypeId && s.hours > 0 && !s.isDeleted)
        if (newServicesList.length > 0) {
          itemChanges.push(`added service ${newServicesList.map(s => s.serviceName).join(', ')}`)
        }
        const newPartsList = parts.filter(p => p.isNew && p.itemId && p.quantity > 0 && !p.isDeleted)
        if (newPartsList.length > 0) {
          itemChanges.push(`added ${newPartsList.map(p => p.itemName).join(', ')}`)
        }
        // Detect modified services/parts (dirty, not new, not deleted)
        const dirtyServicesList = services.filter(s => s.isDirty && !s.isNew && !s.isDeleted)
        for (const s of dirtyServicesList) {
          itemChanges.push(`${s.activityName ?? s.serviceName} modified`)
        }
        const dirtyPartsList = parts.filter(p => p.isDirty && !p.isNew && !p.isDeleted)
        for (const p of dirtyPartsList) {
          itemChanges.push(`${p.activityName ?? p.itemName} modified`)
        }
        const changesSummary = itemChanges.length > 0 ? itemChanges.join('; ') : undefined

        // 1. Update header (always send if there are any changes, to capture changesSummary in activity log)
        const shouldUpdateHeader = isHeaderDirty || changesSummary
        if (shouldUpdateHeader) {
          const res = await fetch(`/api/work-orders/${id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              customerId: formData.customerId || null,
              vehicleId: formData.vehicleId || null,
              warehouseId: formData.warehouseId || null,
              priority: formData.priority,
              odometerIn: parseInt(formData.odometerIn),
              customerComplaint: formData.customerComplaint || null,
              diagnosis: formData.diagnosis || null,
              expectedUpdatedAt: latestUpdatedAt,
              changesSummary,
            }),
          })

          if (res.status === 409) {
            setAlertModal({ open: true, title: t('workOrder.detail.errors.conflictTitle'), message: t('workOrder.detail.errors.conflict'), variant: 'warning' })
            hasErrors = true
          } else if (!res.ok) {
            const data = await res.json()
            setAlertModal({ open: true, title: t('workOrder.detail.errors.title'), message: data.error || t('workOrder.detail.errors.update'), variant: 'error' })
            hasErrors = true
          } else {
            const updated = await res.json()
            latestUpdatedAt = updated.updatedAt
            setWorkOrderUpdatedAt(updated.updatedAt)
            setOriginalFormData({ ...formData })
          }
        }

        if (hasErrors) { setSavingState(false); return }

        // 2. Delete services marked for deletion
        const servicesToDelete = services.filter(s => s.isDeleted && !s.id.startsWith('temp-'))
        for (const service of servicesToDelete) {
          const res = await fetch(`/api/work-orders/${id}/services?serviceId=${service.id}`, { method: 'DELETE' })
          if (!res.ok) { hasErrors = true; break }
          const data = await res.json()
          extractUpdatedAt(data)
        }

        if (hasErrors) { setSavingState(false); return }

        // 3. Add new services
        const newServices = services.filter(s => s.isNew && s.serviceTypeId && s.hours > 0 && !s.isDeleted)
        for (const service of newServices) {
          const res = await fetch(`/api/work-orders/${id}/services`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              serviceTypeId: service.serviceTypeId,
              hours: service.hours,
              rate: service.rate,
              technicianId: service.technicianId || null,
            }),
          })
          if (!res.ok) { hasErrors = true; break }
          const data = await res.json()
          extractUpdatedAt(data)
        }

        if (hasErrors) { setSavingState(false); return }

        // 4. Update dirty services
        const dirtyServices = services.filter(s => s.isDirty && !s.isNew && !s.isDeleted)
        for (const service of dirtyServices) {
          const res = await fetch(`/api/work-orders/${id}/services`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              serviceId: service.id,
              hours: service.hours,
              rate: service.rate,
              technicianId: service.technicianId || null,
              expectedUpdatedAt: latestUpdatedAt,
            }),
          })
          if (!res.ok) { hasErrors = true; break }
          const data = await res.json()
          extractUpdatedAt(data)
        }

        if (hasErrors) { setSavingState(false); return }

        // 5. Delete parts marked for deletion
        const partsToDelete = parts.filter(p => p.isDeleted && !p.id.startsWith('temp-'))
        for (const part of partsToDelete) {
          const res = await fetch(`/api/work-orders/${id}/parts?partId=${part.id}`, { method: 'DELETE' })
          if (!res.ok) { hasErrors = true; break }
          const data = await res.json()
          extractUpdatedAt(data)
        }

        if (hasErrors) { setSavingState(false); return }

        // 6. Add new parts
        const newParts = parts.filter(p => p.isNew && p.itemId && p.quantity > 0 && !p.isDeleted)
        for (const part of newParts) {
          const res = await fetch(`/api/work-orders/${id}/parts`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              itemId: part.itemId,
              quantity: part.quantity,
              unitPrice: part.unitPrice,
            }),
          })
          if (!res.ok) { hasErrors = true; break }
          const data = await res.json()
          extractUpdatedAt(data)
        }

        if (hasErrors) { setSavingState(false); return }

        // 7. Update dirty parts
        const dirtyParts = parts.filter(p => p.isDirty && !p.isNew && !p.isDeleted)
        for (const part of dirtyParts) {
          const res = await fetch(`/api/work-orders/${id}/parts`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              partId: part.id,
              quantity: part.quantity,
              unitPrice: part.unitPrice,
              expectedUpdatedAt: latestUpdatedAt,
            }),
          })
          if (!res.ok) { hasErrors = true; break }
          const data = await res.json()
          extractUpdatedAt(data)
        }

        if (!hasErrors) {
          // Sync the final updatedAt to React state
          setWorkOrderUpdatedAt(latestUpdatedAt)
          // Clear dirty flags
          setServices(prev => prev.filter(s => !s.isDeleted).map(s => ({
            ...s,
            amount: serviceAmount(s),
            isDirty: false,
            isNew: false,
          })))
          setParts(prev => prev.filter(p => !p.isDeleted).map(p => ({
            ...p,
            total: partAmount(p),
            isDirty: false,
            isNew: false,
          })))
          setDeletedPartNames([])
          setDeletedServiceNames([])
          fetchWorkOrder()
          fetchItems()
          triggerSaveAnimation()
        }
      }
    } catch (error) {
      console.error('Error saving work order:', error)
      setAlertModal({ open: true, title: t('workOrder.detail.errors.title'), message: t('workOrder.detail.errors.save'), variant: 'error' })
    } finally {
      setSavingState(false)
      if (!isCreateMode) {
        settleMutation()
      }
    }
  }

  function handleDiscardChanges() {
    if (!workOrder || isCreateMode) return
    // Reset to original values
    if (originalFormData) setFormData(originalFormData)
    setServices(workOrder.services.map(toServiceGridRow))
    setParts(workOrder.parts.map(p => ({
      id: p.id,
      itemId: p.itemId,
      itemName: p.item ? formatItemLabel(p.item, businessType) : 'Unknown Item',
      activityName: p.item ? undefined : 'Unknown Item',
      quantity: parseFloat(p.quantity) || 0,
      unitPrice: p.unitPrice ?? '0',
      total: p.total,
      discount: p.discount,
      taxTemplateId: p.item?.taxTemplateId ?? null,
      availableStock: parseFloat(p.item?.availableStock || '0') || 0,
    })))
    setDeletedPartNames([])
    setDeletedServiceNames([])
  }

  // Status update handler
  async function updateStatus(newStatus: string, cancellationReason?: string) {
    if (!workOrder) return
    beginMutation()
    setSavingState(true)
    try {
      const body: Record<string, unknown> = { status: newStatus }
      if (newStatus === 'cancelled' && cancellationReason) body.cancellationReason = cancellationReason
      if (newStatus === 'cancelled' && linkedEstimate) body.estimateAction = estimateAction
      if (newStatus === 'cancelled' && linkedAppointment) body.appointmentAction = appointmentAction

      const res = await fetch(`/api/work-orders/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: JSON.stringify(body),
      })
      if (res.ok) {
        fetchWorkOrder()
        setShowCancellationModal(false)
        setEstimateAction('')
        setAppointmentAction('')
      } else {
        const data = await res.json().catch(() => null)
        const descriptor = resolveErrorDescriptor(data)
        toast.error(descriptor ? describe(descriptor) : describeStatus(res.status))
      }
    } catch (error) {
      console.error('Error updating status:', error)
      toast.error(describeNetwork())
    } finally {
      setSavingState(false)
      settleMutation()
    }
  }

  // Submit (create invoice without payment)
  async function handleSubmit() {
    if (!workOrder) return
    if (workOrder.services.length === 0 && workOrder.parts.length === 0) {
      setAlertModal({ open: true, title: t('workOrder.detail.validation.title'), message: t('workOrder.detail.validation.linesRequired'), variant: 'error' })
      return
    }

    beginMutation()
    setSavingState(true)
    try {
      const res = await fetch(`/api/work-orders/${id}/invoice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedUpdatedAt: workOrderUpdatedAt,
        }),
      })
      if (res.ok) {
        toast.success(t('workOrder.detail.state.submitted'))
        fetchWorkOrder()
        triggerSaveAnimation()
      } else {
        const data = await res.json()
        if (data.code === 'CONFLICT') {
          setAlertModal({ open: true, title: t('workOrder.detail.errors.conflictTitle'), message: t('workOrder.detail.errors.conflict'), variant: 'warning' })
        } else {
          setAlertModal({ open: true, title: t('workOrder.detail.errors.submitTitle'), message: data.error || t('workOrder.detail.errors.createInvoice'), variant: 'error' })
        }
      }
    } catch (error) {
      console.error('Error submitting work order:', error)
      setAlertModal({ open: true, title: t('workOrder.detail.errors.submitTitle'), message: t('workOrder.detail.errors.createInvoice'), variant: 'error' })
    } finally {
      setSavingState(false)
      settleMutation()
    }
  }

  // Navigate to payment entries page for recording payment
  function navigateToPaymentEntry() {
    if (!workOrder?.saleId || !workOrder.customer?.id) return
    // The receipt opens with what the customer still owes, and the server owns
    // that number: the money of the branches the screen cannot see paid the
    // invoice too.
    const balanceDue = saleBalanceDue ?? subMoney(workOrder.total, salePaidAmount, currency)
    const params = new URLSearchParams({
      paymentType: 'receive',
      partyType: 'customer',
      partyId: workOrder.customer.id,
      partyName: workOrder.customer.name,
      referenceType: 'sale',
      referenceId: workOrder.saleId,
      amount: compareMoney(balanceDue, '0', currency) <= 0 ? '0' : balanceDue.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, ''),
      returnUrl: `/c/${tenantSlug}/work-orders/${workOrder.id}`,
    })
    router.push(`/c/${tenantSlug}/accounting/payment-entries/new?${params}`)
  }

  // Inspection handlers
  function openInspectionModal(type: 'check_in' | 'check_out', existingId: string | null = null) {
    setInspectionModal({ isOpen: true, type, existingId })
  }

  function closeInspectionModal() {
    setInspectionModal({ isOpen: false, type: 'check_in', existingId: null })
  }

  async function handleDeleteInspection() {
    if (!deleteInspectionConfirm.id) return
    beginMutation()
    setSavingState(true)
    try {
      const res = await fetch(`/api/work-orders/${id}/inspections/${deleteInspectionConfirm.id}`, { method: 'DELETE' })
      if (res.ok) {
        fetchInspections()
        triggerSaveAnimation()
      } else {
        const data = await res.json()
        setAlertModal({ open: true, title: t('workOrder.detail.errors.title'), message: data.error || t('workOrder.detail.errors.deleteInspection'), variant: 'error' })
      }
    } catch (error) {
      console.error('Error deleting inspection:', error)
    } finally {
      setSavingState(false)
      setDeleteInspectionConfirm({ open: false, id: null, type: '' })
      settleMutation()
    }
  }

  // Appointment linking
  async function linkAppointmentToWorkOrder(appointmentId: string) {
    if (!workOrder) return
    beginMutation()
    try {
      const res = await fetch(`/api/appointments/${appointmentId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workOrderId: workOrder.id }),
      })
      if (res.ok) {
        setPendingAppointments(prev => prev.filter(a => a.id !== appointmentId))
      }
    } catch (error) {
      console.error('Error linking appointment:', error)
    } finally {
      settleMutation()
    }
  }

  // Bulk technician assignment
  async function handleAssignTechnicianToAll() {
    if (!workOrder || !bulkTechnicianId) return
    beginMutation()
    assigningToAllRef.current = true
    setAssigningToAll(true)
    try {
      for (const service of workOrder.services) {
        await fetch(`/api/work-orders/${id}/services`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            serviceId: service.id,
            hours: parseFloat(service.hours),
            rate: service.rate,
            technicianId: bulkTechnicianId,
          }),
        })
      }
      fetchWorkOrder()
      setBulkTechnicianId('')
      triggerSaveAnimation()
    } catch (error) {
      console.error('Error assigning technician:', error)
    } finally {
      assigningToAllRef.current = false
      setAssigningToAll(false)
      settleMutation()
    }
  }

  // Customer/Vehicle creation callbacks
  function handleCustomerCreated(customer: { id: string; name: string; phone: string | null }) {
    setCustomers(prev => [...prev, customer as Customer])
    setFormData(prev => ({ ...prev, customerId: customer.id }))
    setShowCustomerModal(false)
    setPendingCustomerName('')
  }

  function handleVehicleCreated(vehicle: { id: string; make: string; model: string; year: number | null; licensePlate: string | null; customerId: string | null }) {
    fetchVehicles()
    setFormData(prev => ({
      ...prev,
      vehicleId: vehicle.id,
      customerId: vehicle.customerId || prev.customerId
    }))
    setShowVehicleModal(false)
  }

  // ============================================
  // RENDER
  // ============================================

  if (loading) {
    return <PageLoading text={isCreateMode ? t('workOrder.detail.state.preparing') : t('workOrder.detail.state.loading')} />
  }

  if (!isCreateMode && !workOrder) {
    return <div className="flex items-center justify-center h-64">{t('workOrder.detail.state.notFound')}</div>
  }

  return (
    <div className="-m-5 flex flex-col h-[calc(100dvh-3rem)]">
      {/* ===================== STICKY PAGE HEAD ===================== */}
      <div className="sticky top-0 z-20 bg-pp-surface border-b border-pp-border px-4 sm:px-6 py-3 flex-shrink-0">
        {/* Row 1: Breadcrumb */}
        <nav className="flex items-center flex-wrap gap-1 text-xs text-pp-fg-muted mb-2">
          <Link href={`/c/${slug}/dashboard`} className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 hover:text-pp-fg" aria-label={t('workOrder.detail.actions.dashboard')}>
            <Home size={14} />
          </Link>
          <ChevronRight size={12} className="rtl:-scale-x-100" />
          <Link href={`/c/${slug}/work-orders`} className="hover:text-pp-fg">
            {t('shared.module')}
          </Link>
          <ChevronRight size={12} className="rtl:-scale-x-100" />
          <Link href={`/c/${slug}/work-orders`} className="hover:text-pp-fg">
            {t('workOrder.detail.sections.workOrders')}
          </Link>
          <ChevronRight size={12} className="rtl:-scale-x-100" />
          <span className="text-pp-fg font-medium">
            {isCreateMode ? t('workOrder.detail.actions.new') : <bdi dir="ltr">{workOrder?.orderNo}</bdi>}
          </span>
        </nav>

        {/* Row 2: Title + Status Badge + Saved indicator */}
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-3 min-w-0">
            <h1 className="text-xl font-bold text-pp-fg truncate">
              {isCreateMode ? t('workOrders.list.new') : <bdi dir="ltr">{workOrder?.orderNo}</bdi>}
            </h1>
            {justSaved && (
              <span className="flex items-center gap-1 text-xs font-medium text-pp-success animate-pulse">
                <CheckCircle size={14} /> {t('workOrder.detail.state.saved')}
              </span>
            )}
          </div>
          {!isCreateMode && workOrder && (
            <span className={`px-3 py-1 text-xs font-semibold rounded-full ${statusColors[workOrder.status]}`}>
              {displayLabel(workOrder.status, statusLabelKeys)}
            </span>
          )}
        </div>
      </div>

      {/* ===================== CONNECTIONS BAR ===================== */}
      {!isCreateMode && (linkedEstimate || linkedAppointment || workOrder?.saleId) && (
        <div className="flex items-center gap-2 px-4 sm:px-6 py-2 bg-pp-surface-2 border-b border-pp-border flex-shrink-0 flex-wrap">
          <span className="text-xs text-pp-fg-muted me-1">{t('workOrder.detail.sections.connections')}</span>
          {workOrder?.saleId && (
            <Link href={`/c/${slug}/sales/${workOrder.saleId}`} className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-full bg-pp-success-soft text-pp-success hover:opacity-90">
              <CreditCard size={12} />
              {t('workOrder.detail.labels.invoice')}
            </Link>
          )}
          {paymentEntriesData.length > 0 && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-full bg-pp-info-soft text-pp-info">
              <CreditCard size={12} />
              {t('workOrder.detail.labels.paymentCount', { count: paymentEntriesData.length })}
            </span>
          )}
          {linkedEstimate && (
            <Link href={`/c/${slug}/insurance-estimates/${linkedEstimate.id}`} className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-full bg-pp-info-soft text-pp-info hover:opacity-90">
              <FileText size={12} />
              {t.rich('workOrder.detail.labels.linkedEstimate', {
                number: linkedEstimate.estimateNo,
                identifier: (chunks) => <bdi dir="ltr">{chunks}</bdi>,
              })}
            </Link>
          )}
          {linkedAppointment && (
            <Link href={`/c/${slug}/appointments?date=${linkedAppointment.scheduledDate}`} className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-full bg-pp-info-soft text-pp-info hover:opacity-90">
              <Calendar size={12} />
              {t.rich('workOrder.detail.labels.linkedAppointment', {
                date: linkedAppointment.scheduledDate,
                identifier: (chunks) => <bdi dir="ltr">{chunks}</bdi>,
              })}
            </Link>
          )}
        </div>
      )}

      {/* ===================== WARNING BANNERS ===================== */}
      {!isCreateMode && workOrder?.status === 'cancelled' && workOrder.cancellationReason && (
        <div className="px-4 sm:px-6 py-3 bg-pp-danger-soft border-b border-pp-danger flex-shrink-0">
          <p className="text-sm text-pp-danger">
            <span className="font-medium">{t('workOrder.detail.labels.cancellationReason')}</span> {workOrder.cancellationReason}
          </p>
        </div>
      )}

      {!isCreateMode && pendingAppointments.length > 0 && workOrder?.status === 'draft' && (
        <div className="px-4 sm:px-6 py-3 bg-pp-warning-soft border-b border-pp-warning flex-shrink-0">
          <div className="flex items-start gap-3">
            <AlertCircle size={18} className="text-pp-warning mt-0.5 flex-shrink-0" />
            <div className="flex-1 min-w-0">
              <h3 className="font-medium text-pp-warning text-sm">
                {t('workOrder.detail.state.pendingAppointments', { count: pendingAppointments.length })}
              </h3>
              <div className="mt-2 space-y-2">
                {pendingAppointments.map(apt => (
                  <div key={apt.id} className="flex flex-wrap items-center justify-between gap-2 bg-pp-surface p-2.5 rounded border border-pp-warning">
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="flex items-center gap-1 text-pp-warning">
                        <Calendar size={13} />
                        <span className="text-xs font-medium">{formatting.formatCivilDate(apt.scheduledDate)}</span>
                      </div>
                      <div className="flex items-center gap-1 text-pp-warning">
                        <Clock size={13} />
                        <span className="text-xs"><bdi dir="ltr">{apt.scheduledTime.slice(0, 5)}</bdi></span>
                      </div>
                      {apt.serviceType && <span className="text-xs text-pp-fg-soft">{apt.serviceType.name}</span>}
                    </div>
                    <button
                      onClick={() => linkAppointmentToWorkOrder(apt.id)}
                      className="min-h-[44px] xl:min-h-0 px-2.5 py-1 bg-pp-warning text-pp-primary-fg text-xs rounded hover:opacity-90"
                    >
                      {t('workOrder.detail.actions.linkToOrder')}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================== FORM BODY + SIDEBAR ===================== */}
      <div className="flex-1 flex overflow-hidden">
        {/* LEFT: Form Sections */}
        <div className="flex-1 min-w-0 overflow-y-auto p-4 sm:p-6 space-y-5">

          {/* Section: Vehicle & Customer */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-pp-fg-muted flex items-center gap-2">
                <Car size={14} />
                {t('workOrder.detail.sections.vehicleCustomer')}
              </h2>
            </div>
            <div className="p-4 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Vehicle */}
                <div>
                  <FormLabel required>{t('workOrder.detail.labels.vehicle')}</FormLabel>
                  {canModify ? (
                    <CreatableSelect
                      options={filteredVehicles.map(v => ({
                        value: v.id,
                        label: `${v.licensePlate ? `[${v.licensePlate}] ` : ''}${v.year ? `${v.year} ` : ''}${v.make} ${v.model}`
                      }))}
                      value={formData.vehicleId}
                      onChange={handleVehicleChange}
                      onCreateNew={() => setShowVehicleModal(true)}
                      placeholder={t('workOrder.detail.placeholders.searchVehicle')}
                      createLabel={t('workOrder.detail.actions.addVehicle')}
                    />
                  ) : (
                    <p className="text-sm font-medium text-pp-fg mt-1">
                      {workOrder?.vehicle ? (
                        <>
                          {workOrder.vehicle.licensePlate && <span className="text-pp-accent font-bold">[<bdi dir="ltr">{workOrder.vehicle.licensePlate}</bdi>]</span>}{' '}
                          {workOrder.vehicle.year ? `${workOrder.vehicle.year} ` : ''}
                          {workOrder.vehicle.make} {workOrder.vehicle.model}
                        </>
                      ) : t('workOrder.detail.empty.vehicle')}
                    </p>
                  )}
                </div>

                {/* Customer */}
                <div>
                  <FormLabel required>{t('workOrder.detail.labels.customer')}</FormLabel>
                  {canModify ? (
                    <CreatableSelect
                      options={filteredCustomers.map(c => ({ value: c.id, label: c.name }))}
                      value={formData.customerId}
                      onChange={handleCustomerChange}
                      onCreateNew={(name) => { setPendingCustomerName(name); setShowCustomerModal(true) }}
                      placeholder={t('workOrder.detail.placeholders.searchCustomer')}
                      createLabel={t('workOrder.detail.actions.addCustomer')}
                    />
                  ) : (
                    <p className="text-sm font-medium text-pp-fg mt-1">{workOrder?.customer?.name || t('workOrder.detail.empty.customer')}</p>
                  )}
                  {selectedCustomer && (
                    <p className="text-xs text-pp-fg-muted mt-1">{selectedCustomer.phone ? <bdi dir="ltr">{selectedCustomer.phone}</bdi> : t('workOrder.detail.empty.phone')}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* Odometer */}
                <div>
                  <FormLabel required>{t('workOrder.detail.labels.odometerIn')}</FormLabel>
                  {canModify ? (
                    <FormInput
                      type="number"
                      min="1"
                      value={formData.odometerIn}
                      onChange={(e) => setFormData(prev => ({ ...prev, odometerIn: e.target.value }))}
                      placeholder={t('workOrder.detail.placeholders.odometer')}
                    />
                  ) : (
                    <p className="text-sm font-medium text-pp-fg mt-1 tabular-nums">{workOrder?.odometerIn !== undefined && workOrder?.odometerIn !== null ? formatting.formatCount(workOrder.odometerIn) : '-'}</p>
                  )}
                </div>

                {/* Priority */}
                <div>
                  <FormLabel>{t('workOrder.detail.labels.priority')}</FormLabel>
                  {canModify ? (
                    <FormSelect
                      value={formData.priority}
                      onChange={(e) => setFormData(prev => ({ ...prev, priority: e.target.value }))}
                    >
                      {!Object.hasOwn(priorityLabelKeys, formData.priority) && (
                        <option value={formData.priority}>{formData.priority}</option>
                      )}
                      {Object.entries(priorityLabelKeys).map(([value, labelKey]) => (
                        <option key={value} value={value}>{t(labelKey)}</option>
                      ))}
                    </FormSelect>
                  ) : (
                    <p className="text-sm font-medium text-pp-fg mt-1 capitalize">{displayLabel(workOrder?.priority || 'normal', priorityDisplayLabelKeys)}</p>
                  )}
                </div>

                {/* Warehouse */}
                <div>
                  <FormLabel required={isCreateMode}>{t('workOrder.detail.labels.warehouse')}</FormLabel>
                  {isCreateMode ? (
                    <WarehouseSelector
                      value={formData.warehouseId}
                      onChange={(newId) => setFormData(prev => ({ ...prev, warehouseId: newId }))}
                      userOnly={false}
                      placeholder={t('workOrder.detail.placeholders.warehouse')}
                      className="w-full"
                      required={true}
                    />
                  ) : (
                    <p className="text-sm font-medium text-pp-fg mt-1">
                      {workOrder?.warehouse ? <>{workOrder.warehouse.name} (<bdi dir="ltr">{workOrder.warehouse.code}</bdi>)</> : t('workOrder.detail.empty.notAssigned')}
                    </p>
                  )}
                </div>

                {/* Cost Center */}
                {costCenters.length > 0 && (
                  <div>
                    <FormLabel required>{t('workOrder.detail.labels.costCenter')}</FormLabel>
                    {canModify ? (
                      <FormSelect
                        value={formData.costCenterId}
                        onChange={(e) => setFormData(prev => ({ ...prev, costCenterId: e.target.value }))}
                      >
                        <option value="">{t('workOrder.detail.placeholders.costCenter')}</option>
                        {costCenters.map(cc => (
                          <option key={cc.id} value={cc.id}>{cc.name}</option>
                        ))}
                      </FormSelect>
                    ) : (
                      <p className="text-sm font-medium text-pp-fg mt-1">
                        {costCenters.find(cc => cc.id === workOrder?.costCenterId)?.name || t('workOrder.detail.empty.none')}
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Mismatch warning */}
              {hasMismatch && (
                <div className="p-3 bg-pp-warning-soft border border-pp-warning rounded text-sm text-pp-warning flex items-start gap-2">
                  <AlertCircle size={16} className="mt-0.5 flex-shrink-0" />
                  <span>{t('workOrder.detail.validation.customerMismatch')}</span>
                </div>
              )}
            </div>
          </div>

          {/* Section: Notes */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-pp-fg-muted">
                {t('workOrder.detail.sections.notes')}
              </h2>
            </div>
            <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <FormLabel>{t('workOrder.detail.labels.customerComplaint')}</FormLabel>
                {canModify ? (
                  <FormTextarea
                    value={formData.customerComplaint}
                    onChange={(e) => setFormData(prev => ({ ...prev, customerComplaint: e.target.value }))}
                    rows={3}
                    placeholder={t('workOrder.detail.placeholders.complaint')}
                  />
                ) : (
                  <p className="text-sm text-pp-fg-soft mt-1">{workOrder?.customerComplaint || <span className="text-pp-fg-muted">{t('workOrder.detail.empty.complaint')}</span>}</p>
                )}
              </div>
              <div>
                <FormLabel>{t('workOrder.detail.labels.diagnosis')}</FormLabel>
                {canModify ? (
                  <FormTextarea
                    value={formData.diagnosis}
                    onChange={(e) => setFormData(prev => ({ ...prev, diagnosis: e.target.value }))}
                    rows={3}
                    placeholder={t('workOrder.detail.placeholders.diagnosis')}
                  />
                ) : (
                  <p className="text-sm text-pp-fg-soft mt-1">{workOrder?.diagnosis || <span className="text-pp-fg-muted">{t('workOrder.detail.empty.diagnosis')}</span>}</p>
                )}
              </div>
            </div>
          </div>

          <div ref={gridsRef} className="space-y-5">
            {/* Section: Services */}
            <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border flex flex-wrap justify-between items-center gap-3">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-pp-fg-muted flex items-center gap-2">
                <Wrench size={14} />
                {t('workOrder.detail.sections.services')}
              </h2>
              {!isCreateMode && canModify && services.filter(s => !s.isDeleted).length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={bulkTechnicianId}
                    onChange={(e) => setBulkTechnicianId(e.target.value)}
                    className="min-h-[44px] xl:min-h-0 px-2 py-1 text-xs border border-pp-border-strong rounded bg-pp-surface text-pp-fg"
                    disabled={assigningToAll}
                  >
                    <option value="">{t('workOrder.detail.placeholders.technician')}</option>
                    {technicians.map(tech => (
                      <option key={tech.id} value={tech.id}>{tech.fullName}</option>
                    ))}
                  </select>
                  <button
                    onClick={handleAssignTechnicianToAll}
                    disabled={!bulkTechnicianId || assigningToAll}
                    className="min-h-[44px] xl:min-h-0 px-2 py-1 text-xs bg-pp-surface-2 text-pp-fg-soft rounded hover:bg-pp-surface-3 disabled:opacity-50"
                  >
                    {assigningToAll ? t('workOrder.detail.actions.assigning') : t('workOrder.detail.actions.assignAll')}
                  </button>
                </div>
              )}
            </div>
            <EditableGrid
              columns={serviceColumns}
              data={services.filter(s => !s.isDeleted).map(s => ({ ...s, serviceName: serviceNameForDisplay(s) }))}
              onChange={handleServicesGridChange}
              onRowAdd={handleServiceAdd}
              onRowDelete={handleServiceDelete}
              onRowChange={handleServiceRowChange}
              showRowNumbers
              showDeleteButton={canModify || false}
              showAddButton={canModify || false}
              addButtonLabel={t('workOrder.detail.actions.addService')}
              emptyMessage={t('workOrder.detail.empty.services')}
              maxHeight="350px"
              footerTotals={[{ key: 'serviceName', label: t('workOrder.detail.labels.totalFooter') }, { key: 'amount' }]}
              highlightNewRows
              disabled={!canModify}
            />
          </div>

          {/* Section: Parts */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-pp-fg-muted flex items-center gap-2">
                <Package size={14} />
                {t('workOrder.detail.sections.parts')}
              </h2>
            </div>
            <EditableGrid
              columns={partColumns}
              data={parts.filter(p => !p.isDeleted).map(p => ({ ...p, itemName: partNameForDisplay(p) }))}
              onChange={handlePartsGridChange}
              onRowAdd={handlePartAdd}
              onRowDelete={handlePartDelete}
              onRowChange={handlePartRowChange}
              showRowNumbers
              showDeleteButton={canModify || false}
              showAddButton={canModify || false}
              addButtonLabel={t('workOrder.detail.actions.addPart')}
              emptyMessage={t('workOrder.detail.empty.parts')}
              maxHeight="350px"
              footerTotals={[{ key: 'itemName', label: t('workOrder.detail.labels.totalFooter') }, { key: 'total' }]}
              highlightNewRows
              disabled={!canModify}
              businessType={businessType}
            />
          </div>
          </div>

          {/* Payment History */}
          {!isCreateMode && workOrder?.status === 'invoiced' && (salePayments.length > 0 || paymentEntriesData.length > 0) && (
            <div className="bg-pp-surface rounded border border-pp-border">
              <button
                onClick={() => setShowPaymentHistory(!showPaymentHistory)}
                className="min-h-[44px] xl:min-h-0 w-full px-4 py-3 flex justify-between items-center hover:bg-pp-surface-2 rounded"
              >
                <h2 className="text-xs font-semibold uppercase tracking-wide text-pp-fg-muted flex items-center gap-2">
                  <CreditCard size={14} />
                  {t('workOrder.detail.sections.paymentHistory')}
                </h2>
                <span className="text-xs text-pp-fg-muted">{showPaymentHistory ? t('workOrder.detail.actions.hide') : t('workOrder.detail.actions.show')}</span>
              </button>
              {showPaymentHistory && (
                <div className="border-t border-pp-border">
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs sm:text-sm">
                      <thead className="bg-pp-surface-2">
                        <tr>
                          <th className="px-3 py-2 text-start text-xs font-medium text-pp-fg-muted uppercase">{t('workOrder.detail.labels.date')}</th>
                          <th className="px-3 py-2 text-start text-xs font-medium text-pp-fg-muted uppercase">{t('workOrder.detail.labels.method')}</th>
                          <th className="px-3 py-2 text-start text-xs font-medium text-pp-fg-muted uppercase">{t('workOrder.detail.labels.reference')}</th>
                          <th className="px-3 py-2 text-end text-xs font-medium text-pp-fg-muted uppercase">{t('workOrder.detail.labels.amount')}</th>
                          <th className="px-3 py-2 text-start text-xs font-medium text-pp-fg-muted uppercase">{t('workOrder.detail.labels.by')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-pp-border">
                        {salePayments.map((payment) => (
                          <tr key={payment.id} className="hover:bg-pp-surface-2">
                            <td className="px-3 py-2 text-xs sm:text-sm">{formatting.formatCivilDate(payment.createdAt)}</td>
                            <td className="px-3 py-2 text-xs sm:text-sm capitalize">{displayLabel(payment.method, paymentMethodLabelKeys)}</td>
                            <td className="px-3 py-2 text-xs sm:text-sm text-pp-fg-muted">{payment.reference ? <bdi dir="ltr">{payment.reference}</bdi> : '-'}</td>
                            <td className="px-3 py-2 text-end text-xs sm:text-sm font-medium text-pp-success tabular-nums"><bdi>{formatCurrencyWithSymbol(payment.amount, currency, moneyLocale)}</bdi></td>
                            <td className="px-3 py-2 text-xs sm:text-sm text-pp-fg-muted">{payment.receivedBy || '-'}</td>
                          </tr>
                        ))}
                        {paymentEntriesData.map((pe) => (
                          <tr key={pe.id} className="hover:bg-pp-surface-2">
                            <td className="px-3 py-2 text-xs sm:text-sm">{formatting.formatCivilDate(pe.postingDate)}</td>
                            <td className="px-3 py-2 text-xs sm:text-sm">
                              <span className="px-2 py-0.5 rounded text-xs font-medium bg-pp-info-soft text-pp-info">
                                {t('workOrder.detail.labels.paymentEntry')}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-xs sm:text-sm">
                              <Link
                                href={`/c/${slug}/accounting/payment-entries/${pe.paymentEntryId}`}
                                className="text-pp-accent hover:underline"
                              >
                                <bdi dir="ltr">{pe.entryNumber}</bdi>
                              </Link>
                            </td>
                            <td className="px-3 py-2 text-end text-xs sm:text-sm font-medium text-pp-success tabular-nums"><bdi>{formatCurrencyWithSymbol(pe.allocatedAmount, currency, moneyLocale)}</bdi></td>
                            <td className="px-3 py-2 text-xs sm:text-sm text-pp-fg-muted">-</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

        </div>

        {/* RIGHT: Sidebar */}
        <div className="w-80 flex-shrink-0 overflow-y-auto border-s border-pp-border hidden lg:block bg-pp-surface-2">
          <div className="p-4 space-y-4">

            {/* Order Summary */}
            <div className="bg-pp-surface rounded border border-pp-border p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-pp-fg-muted mb-3">{t('workOrder.detail.sections.orderSummary')}</h3>
              <div className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-pp-fg-soft">{t('workOrder.detail.sections.services')}</span>
                  <span className="text-pp-fg tabular-nums"><bdi dir="ltr">{formatting.formatMoney(totals.servicesTotal, { symbol: false })}</bdi></span>
                </div>
                <div className="flex justify-between">
                  <span className="text-pp-fg-soft">{t('workOrder.detail.sections.parts')}</span>
                  <span className="text-pp-fg tabular-nums"><bdi dir="ltr">{formatting.formatMoney(totals.partsTotal, { symbol: false })}</bdi></span>
                </div>
                <div className="flex justify-between">
                  <span className="text-pp-fg-soft">{tPrint('documents.workOrder.tax')}</span>
                  <span className="text-pp-fg tabular-nums"><bdi dir="ltr">{formatting.formatMoney(totals.exclusiveTax, { symbol: false })}</bdi></span>
                </div>
                <div className="border-t border-pp-border pt-2 mt-2">
                  <div className="flex justify-between text-base font-bold">
                    <span className="text-pp-fg">{t('workOrder.detail.labels.total')}</span>
                    <span className="text-pp-fg tabular-nums"><bdi dir="ltr">{formatting.formatMoney(totals.total, { symbol: false })}</bdi></span>
                  </div>
                </div>
              </div>
            </div>

            {/* Details */}
            {!isCreateMode && workOrder && (
              <div className="bg-pp-surface rounded border border-pp-border p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-pp-fg-muted mb-3">{t('workOrder.detail.sections.details')}</h3>
                <div className="space-y-2.5 text-sm">
                  <div className="flex justify-between">
                    <span className="text-pp-fg-muted">{t('workOrder.detail.labels.status')}</span>
                    <span className={`px-2 py-0.5 text-xs font-medium rounded-full ${statusColors[workOrder.status]}`}>
                      {displayLabel(workOrder.status, statusLabelKeys)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-pp-fg-muted">{t('workOrder.detail.labels.priority')}</span>
                    <span className="capitalize text-pp-fg">{displayLabel(workOrder.priority, priorityDisplayLabelKeys)}</span>
                  </div>
                  {workOrder.assignedUser && (
                    <div className="flex justify-between">
                      <span className="text-pp-fg-muted">{t('workOrder.detail.labels.assigned')}</span>
                      <span className="text-pp-fg">{workOrder.assignedUser.fullName}</span>
                    </div>
                  )}
                  {workOrder.warehouse && (
                    <div className="flex justify-between">
                      <span className="text-pp-fg-muted">{t('workOrder.detail.labels.warehouse')}</span>
                      <span className="text-pp-fg">{workOrder.warehouse.name}</span>
                    </div>
                  )}
                  {workOrder.saleId && (
                    <div className="flex justify-between">
                      <span className="text-pp-fg-muted">{t('workOrder.detail.labels.invoice')}</span>
                      <Link href={`/c/${slug}/sales/${workOrder.saleId}`} className="text-pp-accent hover:underline text-xs">{t('workOrder.detail.actions.viewInvoice')}</Link>
                    </div>
                  )}
                  <div className="border-t border-pp-border pt-2 mt-2 space-y-1.5">
                    <div className="flex justify-between text-xs">
                      <span className="text-pp-fg-muted">{t('workOrder.detail.labels.created')}</span>
                      <span className="text-pp-fg-muted">
                        {workOrder.createdByUser
                          ? t('workOrder.detail.labels.createdBy', { date: formatting.formatCivilDate(workOrder.createdAt), name: workOrder.createdByUser.fullName })
                          : formatting.formatCivilDate(workOrder.createdAt)}
                      </span>
                    </div>
                    {workOrder.updatedAt && (
                      <div className="flex justify-between text-xs">
                        <span className="text-pp-fg-muted">{t('workOrder.detail.labels.modified')}</span>
                        <span className="text-pp-fg-muted">{formatting.formatCivilDate(workOrder.updatedAt)}</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Inspections (sidebar - compact) */}
            {!isCreateMode && formData.vehicleId && (
              <div className="bg-pp-surface rounded border border-pp-border p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-pp-fg-muted mb-3 flex items-center gap-2">
                  <ClipboardCheck size={14} />
                  {t('workOrder.detail.sections.inspections')}
                </h3>
                {inspections.length === 0 ? (
                  <div className="space-y-2">
                    <p className="text-xs text-pp-fg-muted">{t('workOrder.detail.empty.inspections')}</p>
                    {canModify && (
                      <button
                        onClick={() => openInspectionModal('check_in')}
                        className="min-h-[44px] xl:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs bg-pp-success text-pp-primary-fg rounded hover:opacity-90"
                      >
                        <Plus size={14} />
                        {t('workOrder.detail.actions.startCheckIn')}
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {inspections.map((inspection) => (
                      <InspectionSummaryCard
                        key={inspection.id}
                        inspection={inspection}
                        workOrderId={workOrder!.id}
                        totalChecklistItems={totalChecklistItems}
                        canModify={canModify || false}
                        onView={() => openInspectionModal(inspection.inspectionType, inspection.id)}
                        onEdit={() => openInspectionModal(inspection.inspectionType, inspection.id)}
                        onDelete={() => setDeleteInspectionConfirm({ open: true, id: inspection.id, type: inspection.inspectionType === 'check_in' ? 'Check-in' : 'Check-out' })}
                      />
                    ))}
                    {canModify && inspections.some(i => i.inspectionType === 'check_in' && i.status === 'completed') && !inspections.some(i => i.inspectionType === 'check_out') && (
                      <button
                        onClick={() => openInspectionModal('check_out')}
                        className="min-h-[44px] xl:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover w-full justify-center"
                      >
                        <Plus size={14} />
                        {t('workOrder.detail.actions.startCheckOut')}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Service History (sidebar - collapsible) */}
            {!isCreateMode && formData.vehicleId && (
              <div className="bg-pp-surface rounded border border-pp-border">
                <button
                  onClick={() => {
                    if (!showServiceHistory && serviceHistory.length === 0) {
                      fetchServiceHistory(formData.vehicleId)
                    }
                    setShowServiceHistory(!showServiceHistory)
                  }}
                  className="min-h-[44px] xl:min-h-0 w-full px-4 py-3 flex justify-between items-center hover:bg-pp-surface-2 rounded"
                >
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-pp-fg-muted flex items-center gap-2">
                    <Clock size={14} />
                    {t('workOrder.detail.sections.serviceHistory')}
                  </h3>
                  <span className="text-xs text-pp-fg-muted">{showServiceHistory ? t('workOrder.detail.actions.hide') : t('workOrder.detail.actions.show')}</span>
                </button>
                {showServiceHistory && (
                  <div className="border-t border-pp-border p-3 max-h-64 overflow-y-auto">
                    {serviceHistory.length === 0 ? (
                      <p className="text-xs text-pp-fg-muted">{t('workOrder.detail.empty.serviceHistory')}</p>
                    ) : (
                      <div className="space-y-2">
                        {serviceHistory.map((entry) => (
                          <Link key={entry.id} href={`/c/${slug}/work-orders/${entry.id}`} className="block p-2.5 border border-pp-border rounded hover:bg-pp-surface-2">
                            <div className="flex justify-between items-start mb-1">
                              <span className="text-xs font-medium text-pp-accent"><bdi dir="ltr">{entry.orderNo}</bdi></span>
                              <span className={`text-[10px] px-1.5 py-0.5 rounded ${
                                entry.status === 'invoiced' ? 'bg-pp-success-soft text-pp-success' :
                                entry.status === 'cancelled' ? 'bg-pp-danger-soft text-pp-danger' :
                                'bg-pp-warning-soft text-pp-warning'
                              }`}>{displayLabel(entry.status, historyStatusLabelKeys)}</span>
                            </div>
                            <div className="text-xs text-pp-fg-muted">
                              {formatting.formatCivilDate(entry.createdAt)}
                              {entry.odometerIn && t('workOrder.detail.labels.historyMileage', { distance: formatting.formatCount(entry.odometerIn) })}
                              {' - '}
                              <bdi>{formatCurrencyWithSymbol(entry.total, currency, moneyLocale)}</bdi>
                            </div>
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ===================== ACTIONS BAR ===================== */}
      <DetailPageActions actions={(() => {
        const a: ActionConfig[] = []

        // Left side actions
        if (!isCreateMode && hasDirtyChanges) {
          a.push({
            key: 'discard',
            label: t('workOrder.detail.actions.discard'),
            icon: <RotateCcw size={14} />,
            variant: 'outline',
            position: 'left',
            disabled: saving,
            onClick: handleDiscardChanges,
          })
        }
        if (!isCreateMode && allowedTransitions.includes('cancelled')) {
          a.push({
            key: 'cancel',
            label: t('shared.cancel'),
            variant: 'danger',
            position: 'left',
            disabled: saving,
            onClick: () => setShowCancellationModal(true),
          })
        }
        if (!isCreateMode) {
          a.push({
            key: 'print',
            label: tPrint('action.print'),
            icon: <Printer size={14} />,
            variant: 'outline',
            position: 'left',
            onClick: openPrintPreview,
          })
        }

        // Right side actions
        if (isCreateMode) {
          a.push({
            key: 'create',
            label: t('workOrder.detail.actions.create'),
            icon: <Save size={14} />,
            variant: 'primary',
            loading: saving,
            onClick: handleSave,
          })
        }
        if (!isCreateMode && workOrder?.status === 'draft' && hasDirtyChanges) {
          a.push({
            key: 'save',
            label: t('workOrder.detail.actions.save'),
            icon: <Save size={14} />,
            variant: 'primary',
            loading: saving,
            onClick: handleSave,
          })
        }
        if (!isCreateMode && workOrder?.status === 'draft' && !hasDirtyChanges) {
          a.push({
            key: 'submit',
            label: t('workOrder.detail.actions.submit'),
            icon: <CheckCircle size={14} />,
            variant: 'success',
            loading: saving,
            disabled: workOrder.services.length === 0 && workOrder.parts.length === 0,
            onClick: handleSubmit,
            confirmation: {
              title: t('workOrder.detail.dialogs.submitTitle'),
              message: t('workOrder.detail.dialogs.submitMessage'),
              variant: 'default',
              confirmText: t('workOrder.detail.dialogs.submitConfirm'),
            },
          })
        }
        if (!isCreateMode && workOrder?.status === 'invoiced') {
          a.push({
            key: 'payment',
            label: t('workOrder.detail.actions.getPayment'),
            icon: <CreditCard size={14} />,
            variant: 'success',
            loading: saving,
            onClick: navigateToPaymentEntry,
          })
        }

        return a
      })()} />

      {/* ===================== MODALS (unchanged) ===================== */}
      <ServiceTypeModal
        isOpen={showServiceTypeModal}
        onClose={() => { setShowServiceTypeModal(false); setPendingServiceTypeName('') }}
        onCreated={(serviceType) => {
          setServiceTypes([...serviceTypes, serviceType])
        }}
        initialName={pendingServiceTypeName}
      />

      <ItemModal
        isOpen={showItemModal}
        onClose={() => { setShowItemModal(false); setPendingItemName('') }}
        onCreated={() => { fetchItems() }}
        categories={categories}
        onCategoriesUpdated={fetchCategories}
        initialName={pendingItemName}
      />

      <CustomerFormModal
        isOpen={showCustomerModal}
        onClose={() => { setShowCustomerModal(false); setPendingCustomerName('') }}
        onSaved={handleCustomerCreated}
        initialName={pendingCustomerName}
      />

      <VehicleModal
        isOpen={showVehicleModal}
        onClose={() => setShowVehicleModal(false)}
        onCreated={handleVehicleCreated}
        customers={customers}
        makes={makes}
        onMakesUpdated={fetchMakes}
        onCustomersUpdated={fetchCustomers}
        selectedCustomerId={formData.customerId}
      />

      <CancellationReasonModal
        isOpen={showCancellationModal}
        onClose={() => { setShowCancellationModal(false); setEstimateAction(''); setAppointmentAction('') }}
        onConfirm={(reason) => updateStatus('cancelled', reason)}
        title={t('workOrder.detail.dialogs.cancelTitle')}
        itemName={workOrder ? t('workOrder.detail.dialogs.orderName', { number: workOrder.orderNo }) : undefined}
        processing={saving}
        warningMessage={workOrder?.status === 'invoiced' ? t('workOrder.detail.dialogs.voidWarning') : undefined}
        confirmDisabled={Boolean((linkedEstimate && !estimateAction) || (linkedAppointment && !appointmentAction))}
        documentType="work_order"
      >
        {linkedEstimate && (
          <div className="p-3 bg-pp-info-soft border border-pp-info rounded">
            <p className="text-pp-info text-sm font-medium mb-3">
              {t.rich('workOrder.detail.dialogs.linkedEstimate', {
                number: linkedEstimate.estimateNo,
                identifier: (chunks) => <span className="font-bold"><bdi dir="ltr">{chunks}</bdi></span>,
              })} <span className="text-pp-danger">*</span>
            </p>
            <div className="space-y-2">
              <label className="flex items-start gap-2 p-2 rounded border border-pp-border cursor-pointer hover:bg-pp-surface-2">
                <input type="radio" name="estimateAction" value="revert" checked={estimateAction === 'revert'} onChange={() => setEstimateAction('revert')} className="mt-1" />
                <div>
                  <span className="font-medium text-pp-fg">{t('workOrder.detail.dialogs.revertEstimate')}</span>
                  <p className="text-xs text-pp-fg-soft">{t('workOrder.detail.dialogs.revertEstimateHint')}</p>
                </div>
              </label>
              <label className="flex items-start gap-2 p-2 rounded border border-pp-border cursor-pointer hover:bg-pp-surface-2">
                <input type="radio" name="estimateAction" value="cancel" checked={estimateAction === 'cancel'} onChange={() => setEstimateAction('cancel')} className="mt-1" />
                <div>
                  <span className="font-medium text-pp-fg">{t('workOrder.detail.dialogs.cancelEstimate')}</span>
                  <p className="text-xs text-pp-fg-soft">{t('workOrder.detail.dialogs.cancelBoth')}</p>
                </div>
              </label>
            </div>
          </div>
        )}
        {linkedAppointment && (
          <div className="p-3 bg-pp-info-soft border border-pp-info rounded">
            <p className="text-pp-info text-sm font-medium mb-3">
              {t.rich('workOrder.detail.dialogs.linkedAppointment', {
                date: linkedAppointment.scheduledDate,
                identifier: (chunks) => <span className="font-bold"><bdi dir="ltr">{chunks}</bdi></span>,
              })} <span className="text-pp-danger">*</span>
            </p>
            <div className="space-y-2">
              <label className="flex items-start gap-2 p-2 rounded border border-pp-border cursor-pointer hover:bg-pp-surface-2">
                <input type="radio" name="appointmentAction" value="revert" checked={appointmentAction === 'revert'} onChange={() => setAppointmentAction('revert')} className="mt-1" />
                <div>
                  <span className="font-medium text-pp-fg">{t('workOrder.detail.dialogs.revertAppointment')}</span>
                  <p className="text-xs text-pp-fg-soft">{t('workOrder.detail.dialogs.revertAppointmentHint')}</p>
                </div>
              </label>
              <label className="flex items-start gap-2 p-2 rounded border border-pp-border cursor-pointer hover:bg-pp-surface-2">
                <input type="radio" name="appointmentAction" value="cancel" checked={appointmentAction === 'cancel'} onChange={() => setAppointmentAction('cancel')} className="mt-1" />
                <div>
                  <span className="font-medium text-pp-fg">{t('workOrder.detail.dialogs.cancelAppointment')}</span>
                  <p className="text-xs text-pp-fg-soft">{t('workOrder.detail.dialogs.cancelBoth')}</p>
                </div>
              </label>
            </div>
          </div>
        )}
      </CancellationReasonModal>


      <ConfirmModal
        isOpen={deleteInspectionConfirm.open}
        onClose={() => setDeleteInspectionConfirm({ open: false, id: null, type: '' })}
        onConfirm={handleDeleteInspection}
        title={t('workOrder.detail.dialogs.deleteInspection')}
        message={t('workOrder.detail.dialogs.deleteInspectionMessage', { type: displayLabel(deleteInspectionConfirm.type, inspectionTypeLabelKeys) })}
        confirmText={t('shared.delete')}
        variant="danger"
      />

      <AlertModal
        isOpen={alertModal.open}
        onClose={() => setAlertModal({ ...alertModal, open: false })}
        title={alertModal.title}
        message={alertModal.message}
        variant={alertModal.variant}
      />

      {/* Inspection Modal */}
      {!isCreateMode && workOrder && (
        <InspectionModal
          isOpen={inspectionModal.isOpen}
          onClose={closeInspectionModal}
          workOrder={{
            id: workOrder.id,
            orderNo: workOrder.orderNo,
            status: workOrder.status,
            vehicleId: workOrder.vehicleId,
            vehicle: workOrder.vehicle ? {
              id: workOrder.vehicle.id,
              make: workOrder.vehicle.make,
              model: workOrder.vehicle.model,
              year: workOrder.vehicle.year,
              licensePlate: workOrder.vehicle.licensePlate,
              vehicleTypeId: workOrder.vehicle.vehicleTypeId,
              vehicleType: workOrder.vehicle.vehicleType
            } : null
          }}
          inspectionType={inspectionModal.type}
          existingInspectionId={inspectionModal.existingId}
          onInspectionChange={fetchInspections}
        />
      )}

      {/* Comments & Activity */}
      {!isCreateMode && workOrder && (
        <DocumentCommentsAndActivity
          documentType="work_order"
          documentId={id}
          entityType="work-order"
        />
      )}

      {/* Print Preview */}
      {!isCreateMode && workOrder && (
        <PrintPreview
          isOpen={showPrintPreview}
          onClose={() => setShowPrintPreview(false)}
          documentType="work_order"
          title={printSnapshot?.title ?? ''}
          locale={printSnapshot?.locale}
          branchTimeZone={workOrder.branchTimeZone}
          currencyCode={workOrder.currencyCode}
        >
          <WorkOrderTemplate
            workOrder={{
              workOrderNo: workOrder.orderNo,
              status: workOrder.status,
              priority: workOrder.priority,
              createdAt: workOrder.createdAt,
              scheduledDate: null,
              completedAt: null,
              notes: workOrder.customerComplaint,
              internalNotes: workOrder.diagnosis,
              subtotal: workOrder.subtotal,
              taxAmount: workOrder.taxAmount,
              total: workOrder.total,
              customer: workOrder.customer ? {
                name: workOrder.customer.name,
                phone: workOrder.customer.phone,
                email: workOrder.customer.email,
                address: null,
              } : null,
              vehicle: workOrder.vehicle ? {
                make: workOrder.vehicle.make,
                model: workOrder.vehicle.model,
                year: workOrder.vehicle.year,
                plateNumber: workOrder.vehicle.licensePlate || '',
                color: null,
                vin: null,
                currentMileage: workOrder.vehicle.currentMileage,
              } : null,
              services: workOrder.services.map(s => ({
                id: s.id,
                description: s.description,
                hours: s.hours ? parseFloat(s.hours) : null,
                rate: s.rate,
                amount: s.amount,
                status: 'completed',
                serviceType: s.serviceType ? { name: s.serviceType.name } : null,
                technician: s.technician ? { name: s.technician.fullName } : null,
              })),
              parts: workOrder.parts.map(p => ({
                id: p.id,
                quantity: p.quantity,
                unitPrice: p.unitPrice,
                totalPrice: p.total,
                partName: null,
                item: p.item ? { name: p.item.name, sku: null } : null,
              })),
            }}
            settings={DEFAULT_PRINT_SETTINGS.work_order}
            businessName={tenantName}
          />
        </PrintPreview>
      )}
    </div>
  )
}
