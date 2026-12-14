'use client'

import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import React, { useState, useEffect, useCallback, useRef, useMemo, use } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { DEFAULT_LOCALE, toAppLocale, type AppLocale } from '@/i18n/config'
import { compareMoney, moneyInputStep, mulDivMoney, mulMoney, subMoney, sumMoney } from '@/lib/money'
import { attachmentUrlOf } from '@/lib/files/attachment-url'
import { amountTextOf, displayMoney, moneyText } from '@/lib/utils/money-values'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  ArrowLeft, Plus, Trash2, CheckCircle, XCircle, AlertCircle, Clock, FileText,
  Send, Wrench, Car, User, Building2, Phone, Mail, ChevronDown, ChevronUp,
  Printer, Image as ImageIcon, Upload, X, FolderSearch, Shield, AlertTriangle
} from 'lucide-react'
import { CancellationReasonModal, ServiceTypeModal, ItemModal, StockAdjustmentModal, CustomerFormModal, VehicleModal } from '@/components/modals'
import type { StockIssueItem, ItemAdjustment } from '@/components/modals'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DetailPageActions, type ActionConfig } from '@/components/ui/detail-page-actions'
import { useDocumentViewer } from '@/components/ui/document-viewer-context'
import { RevisionComparisonModal, AttachmentBrowserModal } from '@/components/estimates'
import { CreatableSelect } from '@/components/ui/creatable-select'
import { LinkField } from '@/components/ui/link-field'
import { WarehouseSelector } from '@/components/ui/warehouse-selector'
import { useRealtimeDataMultiple } from '@/hooks/useRealtimeData'
import { errorContractHeaders } from '@/lib/errors/contract'
import { fieldIssueOf } from '@/lib/errors/field-issues'
import { missingEstimateCreateField, type EstimateCreateField } from '@/lib/insurance/estimate-create-validation'
import { useFormatting } from '@/hooks/useFormatting'
import { PageLoading } from '@/components/ui/loading-spinner'
import { toast } from '@/components/ui/toast'
import { isValidPositiveNumber, isValidStrictlyPositiveNumber, isValidQuantity } from '@/lib/utils/validation'
import { formatCurrencyWithSymbol } from '@/lib/utils/currency'
import { PrintPreview, EstimateTemplate } from '@/components/print'
import { DEFAULT_PRINT_SETTINGS } from '@/lib/print/types'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { formatItemLabel, buildItemSearchOption } from '@/lib/utils/item-display'
import { DocumentCommentsAndActivity } from '@/components/ui/document-comments'

interface Category {
  id: string
  name: string
}

interface ServiceType {
  id: string
  name: string
  defaultHours: string | null
  defaultRate: string | null
}

interface Item {
  id: string
  name: string
  barcode?: string | null
  sku?: string | null
  oemPartNumber?: string | null
  pluCode?: string | null
  sellingPrice: string
  currentStock: string
  availableStock: string
  trackStock: boolean
}

interface EstimateItem {
  id: string
  itemType: 'service' | 'part'
  serviceTypeId: string | null
  description: string | null
  hours: string | null
  rate: string | null
  itemId: string | null
  partName: string | null
  quantity: string | null
  unitPrice: string | null
  originalAmount: string
  approvedAmount: string | null
  status: 'pending' | 'approved' | 'price_adjusted' | 'rejected' | 'requires_reinspection'
  rejectionReason: string | null
  assessorNotes: string | null
  convertedToWorkOrderId: string | null
  conversionSkippedReason: string | null
  serviceType?: { name: string } | null
  item?: { name: string } | null
}

interface InsuranceAssessor {
  id: string
  name: string
  phone: string | null
  email: string | null
  insuranceCompanyId: string | null
}

// Create mode interfaces
interface CreateCustomer {
  id: string
  name: string
  phone: string | null
}

interface CreateVehicle {
  id: string
  make: string
  model: string
  year: number | null
  licensePlate: string | null
  customerId: string | null
}

interface VehicleMake {
  id: string
  name: string
}

interface CreateInsuranceCompany {
  id: string
  name: string
  shortName: string | null
}

interface Revision {
  id: string
  revisionNumber: number
  changeReason: string | null
  createdAt: string
  changedByUser?: { fullName: string } | null
}

interface InsuranceEstimate {
  id: string
  branchTimeZone?: string | null
  currencyCode?: string
  estimateNo: string
  estimateType: 'insurance' | 'direct'
  status: string
  revisionNumber: number
  policyNumber: string | null
  claimNumber: string | null
  assessorName: string | null
  assessorPhone: string | null
  assessorEmail: string | null
  incidentDate: string | null
  incidentDescription: string | null
  odometerIn: number | null
  originalSubtotal: string
  originalTaxAmount: string
  originalTotal: string
  approvedSubtotal: string
  approvedTaxAmount: string
  approvedTotal: string
  insuranceRemarks: string | null
  reviewedAt: string | null
  workOrderId: string | null
  cancellationReason: string | null
  holdStock: boolean
  createdAt: string
  customer: { id: string; name: string; phone: string | null; balance: string } | null
  vehicle: { id: string; make: string; model: string; year: number | null; licensePlate: string | null } | null
  insuranceCompany: { id: string; name: string; shortName: string | null; phone: string | null; email: string | null } | null
  workOrder: { id: string; orderNo: string } | null
  assessorId: string | null
  assessor: InsuranceAssessor | null
  items: EstimateItem[]
  revisions: Revision[]
}

type AutoServiceKey = Parameters<ReturnType<typeof useTranslations<'autoService'>>>[0]

const statusConfig: Record<string, { color: string; bgColor: string; icon: React.ComponentType<{ size?: number }>; labelKey: AutoServiceKey }> = {
  draft: { color: 'text-pp-fg-soft', bgColor: 'bg-pp-surface-2', icon: FileText, labelKey: 'insurance.detail.status.draft' },
  submitted: { color: 'text-pp-info', bgColor: 'bg-pp-info-soft', icon: Clock, labelKey: 'insurance.detail.status.submitted' },
  under_review: { color: 'text-pp-warning', bgColor: 'bg-pp-warning-soft', icon: AlertCircle, labelKey: 'insurance.detail.status.under_review' },
  approved: { color: 'text-pp-success', bgColor: 'bg-pp-success-soft', icon: CheckCircle, labelKey: 'insurance.detail.status.approved' },
  partially_approved: { color: 'text-pp-warning', bgColor: 'bg-pp-warning-soft border border-pp-warning', icon: AlertCircle, labelKey: 'insurance.detail.status.partially_approved' },
  rejected: { color: 'text-pp-danger', bgColor: 'bg-pp-danger-soft', icon: XCircle, labelKey: 'insurance.detail.status.rejected' },
  work_order_created: { color: 'text-pp-primary-fg', bgColor: 'bg-pp-primary', icon: CheckCircle, labelKey: 'insurance.detail.status.work_order_created' },
  cancelled: { color: 'text-pp-danger', bgColor: 'bg-pp-danger-soft', icon: XCircle, labelKey: 'insurance.detail.status.cancelled' },
}

const itemStatusColors: Record<string, string> = {
  pending: 'bg-pp-surface-2 text-pp-fg-soft',
  approved: 'bg-pp-success-soft text-pp-success',
  price_adjusted: 'bg-pp-warning-soft text-pp-warning',
  rejected: 'bg-pp-danger-soft text-pp-danger',
  requires_reinspection: 'bg-pp-info-soft text-pp-info',
}

const itemStatusKeys: Record<string, AutoServiceKey> = {
  pending: 'insurance.detail.itemStatus.pending',
  approved: 'insurance.detail.itemStatus.approved',
  price_adjusted: 'insurance.detail.itemStatus.price_adjusted',
  rejected: 'insurance.detail.itemStatus.rejected',
  requires_reinspection: 'insurance.detail.itemStatus.requires_reinspection',
}

const reviewStatusKeys: Record<string, AutoServiceKey> = {
  approved: 'insurance.detail.reviewStatus.approved',
  partially_approved: 'insurance.detail.reviewStatus.partially_approved',
  rejected: 'insurance.detail.reviewStatus.rejected',
}

const estimateTypeKeys: Record<string, AutoServiceKey> = {
  insurance: 'insurance.detail.type.insurance',
  direct: 'insurance.detail.type.direct',
}

export default function InsuranceEstimateDetailPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id: estimateId } = use(params)
  const router = useRouter()
  const { tenantSlug, businessType, currency, tenantName } = useCompany()
  // Station 2.7d: the dates of the estimate are read through the shared
  // formatting layer, and the money of the estimate is computed by the money
  // module.
  const formatting = useFormatting()
  const locale = useLocale()
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('autoService')
  const tPrint = useTranslations('print')

  // Keep the ungrouped English counts and revision numbers shown before localization.
  const formatInteger = (value: number) => locale === 'en' ? String(value) : formatting.formatCount(value)
  const countValues = (count: number) => ({ count, number: formatInteger(count) })
  const itemStatusLabel = (status: string) => Object.hasOwn(itemStatusKeys, status) ? t(itemStatusKeys[status]) : status
  const reviewStatusLabel = (status: string) => Object.hasOwn(reviewStatusKeys, status) ? t(reviewStatusKeys[status]) : status
  const isCreateMode = estimateId === 'new'

  const [estimate, setEstimate] = useState<InsuranceEstimate | null>(null)
  const [serviceTypes, setServiceTypes] = useState<ServiceType[]>([])
  const [items, setItems] = useState<Item[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [assessors, setAssessors] = useState<InsuranceAssessor[]>([])
  const [loading, setLoading] = useState(!isCreateMode)
  const [processing, setProcessing] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [justSaved, setJustSaved] = useState(false)
  const [showRevisions, setShowRevisions] = useState(false)

  // ===== CREATE MODE STATE =====
  const [customers, setCustomers] = useState<CreateCustomer[]>([])
  const [vehicles, setVehicles] = useState<CreateVehicle[]>([])
  const [makes, setMakes] = useState<VehicleMake[]>([])
  const [insuranceCompanies, setInsuranceCompanies] = useState<CreateInsuranceCompany[]>([])
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState('')

  // Create form data
  const [createFormData, setCreateFormData] = useState({
    estimateType: 'insurance' as 'insurance' | 'direct',
    vehicleId: '',
    customerId: '',
    odometerIn: '',
    insuranceCompanyId: '',
    policyNumber: '',
    claimNumber: '',
    incidentDate: '',
    incidentDescription: '',
    assessorId: '',
    assessorName: '',
    assessorPhone: '',
    assessorEmail: '',
  })
  const [createWarehouseId, setCreateWarehouseId] = useState<string | null>(null)

  // Create modal states
  const [showCreateCustomerModal, setShowCreateCustomerModal] = useState(false)
  const [pendingNewCustomerName, setPendingNewCustomerName] = useState('')
  const [showCreateVehicleModal, setShowCreateVehicleModal] = useState(false)

  // Customer mismatch confirmation for create mode
  const [showCreateMismatchDialog, setShowCreateMismatchDialog] = useState(false)
  const [createMismatchInfo, setCreateMismatchInfo] = useState<{ vehicleOwnerName: string; vehicleOwnerId: string } | null>(null)

  // Trigger save animation
  function triggerSaveAnimation() {
    setJustSaved(true)
    setTimeout(() => setJustSaved(false), 1500)
  }
  const [editingAssessor, setEditingAssessor] = useState(false)
  const [editingDescription, setEditingDescription] = useState(false)
  const [descriptionValue, setDescriptionValue] = useState('')
  const editedApprovalInputs = useRef(new WeakSet<HTMLInputElement>())
  const assessorNameInputRef = useRef<HTMLInputElement>(null)
  const [assessorForm, setAssessorForm] = useState({
    assessorId: '',
    assessorName: '',
    assessorPhone: '',
    assessorEmail: '',
  })

  // Service form state
  const [showServiceForm, setShowServiceForm] = useState(false)
  const [serviceFormData, setServiceFormData] = useState({
    serviceTypeId: '',
    description: '',
    hours: '',
    rate: '',
  })

  // Part form state
  const [showPartForm, setShowPartForm] = useState(false)
  const [partFormData, setPartFormData] = useState({
    itemId: '',
    quantity: '1',
    unitPrice: '',
  })
  // Selected option for async dropdowns (to display labels)
  const [selectedServiceOption, setSelectedServiceOption] = useState<{ value: string; label: string; data?: Record<string, unknown> } | null>(null)
  const [selectedItemOption, setSelectedItemOption] = useState<{ value: string; label: string; data?: Record<string, unknown> } | null>(null)

  // Create modals
  const [showServiceTypeModal, setShowServiceTypeModal] = useState(false)
  const [showItemModal, setShowItemModal] = useState(false)
  const [pendingServiceTypeName, setPendingServiceTypeName] = useState('')
  const [pendingItemName, setPendingItemName] = useState('')

  // Confirm modals
  const [showCancellationModal, setShowCancellationModal] = useState(false)
  const [removeItemConfirm, setRemoveItemConfirm] = useState<{ open: boolean; id: string | null }>({ open: false, id: null })
  const [completeReviewConfirm, setCompleteReviewConfirm] = useState<{ open: boolean; status: 'approved' | 'partially_approved' | 'rejected' | '' }>({ open: false, status: '' })

  // Stock adjustment modal
  const [showStockAdjustmentModal, setShowStockAdjustmentModal] = useState(false)
  const [stockIssueItems, setStockIssueItems] = useState<StockIssueItem[]>([])

  // Review mode state
  const [showCompleteReviewModal, setShowCompleteReviewModal] = useState(false)
  const [reviewRemarks, setReviewRemarks] = useState('')
  const [itemReviewUpdates, setItemReviewUpdates] = useState<Record<string, {
    status?: string
    approvedAmount?: string
    rejectionReason?: string
    assessorNotes?: string
  }>>({})

  // Print preview state
  const [showPrintPreview, setShowPrintPreview] = useState(false)
  // The language and the title of the printed document, captured when the
  // preview opens, so a language switch does not change the open document.
  // The rest of the context of the document — the date pattern, the clock,
  // the zone and the currency — is captured by the preview itself, when it
  // opens (station 2.7h), and the template reads that captured context.
  const [printSnapshot, setPrintSnapshot] = useState<{ locale: AppLocale; title: string } | null>(null)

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
      title: tPrint('titles.estimate', { estimateNo: estimate?.estimateNo ?? '' }),
    })
    setShowPrintPreview(true)
  }, [locale, tPrint, estimate?.estimateNo])

  // E24: Revision comparison state
  const [showRevisionComparison, setShowRevisionComparison] = useState(false)

  // E25: Estimate templates state
  const [templates, setTemplates] = useState<Array<{
    id: string
    name: string
    description: string | null
    itemsTemplate: unknown[]
  }>>([])
  const [applyingTemplate, setApplyingTemplate] = useState(false)

  // E23: Photo attachments state
  const [attachments, setAttachments] = useState<Array<{
    id: string
    fileName: string
    fileType: string
    fileSize: number
    contentUrl?: string | null
    filePath?: string | null
    category: string | null
    description: string | null
    createdAt: string
    uploadedByUser?: { fullName: string } | null
  }>>([])
  const [uploadingAttachment, setUploadingAttachment] = useState(false)
  const [showAttachmentBrowser, setShowAttachmentBrowser] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Global document viewer
  const { openViewer } = useDocumentViewer()

  const routerRef = useRef(router)
  routerRef.current = router

  const translationsRef = useRef(t)
  translationsRef.current = t

  const fetchEstimate = useCallback(async () => {
    // The create screen has no estimate to read: the route of a new estimate
    // would refuse the path, and the screen would show a refusal of nothing.
    if (isCreateMode) return
    try {
      const res = await fetch(`/api/insurance-estimates/${estimateId}`)
      if (res.ok) {
        const data = await res.json()
        setEstimate(data)
      } else {
        const errorData = await res.json().catch(() => ({}))
        console.error('Failed to fetch estimate:', res.status, errorData)
        // Only redirect for 404 (not found), show error for other cases
        if (res.status === 404) {
          toast.error(translationsRef.current('insurance.detail.feedback.notFound'))
          routerRef.current.push('/insurance-estimates')
        } else {
          toast.error(errorData.error || translationsRef.current('insurance.detail.feedback.loadFailed'))
          setEstimate(null)
        }
      }
    } catch (error) {
      console.error('Error fetching estimate:', error)
    } finally {
      setLoading(false)
    }
  }, [estimateId, isCreateMode])

  useEffect(() => {
    if (isCreateMode) {
      // Create mode - fetch dropdown data
      fetchCustomers()
      fetchVehicles()
      fetchMakes()
      fetchInsuranceCompanies()
      fetchAssessors()
    } else {
      // Edit mode - fetch estimate and related data
      fetchEstimate()
      fetchServiceTypes()
      fetchItems()
      fetchCategories()
      fetchAssessors()
      fetchAttachments() // E23
      fetchTemplates() // E25
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchEstimate, isCreateMode])

  // ===== CREATE MODE DATA FETCHING =====
  async function fetchCustomers() {
    try {
      const res = await fetch('/api/customers?all=true')
      if (res.ok) {
        const data = await res.json()
        setCustomers(data)
      }
    } catch (error) {
      console.error('Error fetching customers:', error)
    }
  }

  async function fetchVehicles() {
    try {
      const res = await fetch('/api/vehicles?all=true')
      if (res.ok) {
        const data = await res.json()
        setVehicles(data)
      }
    } catch (error) {
      console.error('Error fetching vehicles:', error)
    }
  }

  async function fetchMakes() {
    try {
      const res = await fetch('/api/vehicle-makes')
      if (res.ok) {
        const data = await res.json()
        setMakes(data)
      }
    } catch (error) {
      console.error('Error fetching makes:', error)
    }
  }

  async function fetchInsuranceCompanies() {
    try {
      const res = await fetch('/api/insurance-companies?all=true')
      if (res.ok) {
        const data = await res.json()
        setInsuranceCompanies(data)
      }
    } catch (error) {
      console.error('Error fetching insurance companies:', error)
    }
  }

  // ===== CREATE MODE HANDLERS =====
  // Filter vehicles by selected customer
  const filteredCreateVehicles = useMemo(() => {
    if (!createFormData.customerId) return vehicles
    const customerVehicles = vehicles.filter(v => v.customerId === createFormData.customerId)
    const otherVehicles = vehicles.filter(v => v.customerId !== createFormData.customerId)
    return [...customerVehicles, ...otherVehicles]
  }, [vehicles, createFormData.customerId])

  // Filter customers by selected vehicle
  const filteredCreateCustomers = useMemo(() => {
    if (!createFormData.vehicleId) return customers
    const selectedVehicle = vehicles.find(v => v.id === createFormData.vehicleId)
    if (!selectedVehicle?.customerId) return customers
    const ownerCustomer = customers.filter(c => c.id === selectedVehicle.customerId)
    const otherCustomers = customers.filter(c => c.id !== selectedVehicle.customerId)
    return [...ownerCustomer, ...otherCustomers]
  }, [customers, vehicles, createFormData.vehicleId])

  // Filter assessors by insurance company
  const filteredCreateAssessors = useMemo(() => {
    if (!createFormData.insuranceCompanyId) return assessors
    return assessors.filter(a => !a.insuranceCompanyId || a.insuranceCompanyId === createFormData.insuranceCompanyId)
  }, [assessors, createFormData.insuranceCompanyId])

  // Check for customer-vehicle mismatch in create mode
  const hasCreateMismatch = useMemo(() => {
    if (!createFormData.vehicleId || !createFormData.customerId) return false
    const vehicle = vehicles.find(v => v.id === createFormData.vehicleId)
    return vehicle?.customerId && vehicle.customerId !== createFormData.customerId
  }, [vehicles, createFormData.vehicleId, createFormData.customerId])

  function handleCreateVehicleChange(vehicleId: string) {
    const vehicle = vehicles.find(v => v.id === vehicleId)
    setCreateFormData(prev => ({
      ...prev,
      vehicleId,
      customerId: (!prev.customerId && vehicle?.customerId) ? vehicle.customerId : prev.customerId
    }))
  }

  function handleCreateAssessorSelect(assessorId: string) {
    if (!assessorId) {
      setCreateFormData(prev => ({
        ...prev,
        assessorId: '',
        assessorName: '',
        assessorPhone: '',
        assessorEmail: '',
      }))
      return
    }
    const assessor = assessors.find(a => a.id === assessorId)
    if (assessor) {
      setCreateFormData(prev => ({
        ...prev,
        assessorId: assessor.id,
        assessorName: assessor.name,
        assessorPhone: assessor.phone || '',
        assessorEmail: assessor.email || '',
      }))
    }
  }

  function handleCreateCustomerCreated(customer: { id: string; name: string; phone: string | null }) {
    setCustomers(prev => [...prev, customer])
    setCreateFormData(prev => ({ ...prev, customerId: customer.id }))
  }

  function handleCreateVehicleCreated(vehicle: CreateVehicle) {
    fetchVehicles()
    setCreateFormData(prev => ({
      ...prev,
      vehicleId: vehicle.id,
      customerId: vehicle.customerId || prev.customerId
    }))
  }

  /** The sentence of a field the form refuses to send. */
  function createFieldMessage(field: EstimateCreateField): string {
    switch (field) {
      case 'vehicleId':
        return t('insurance.detail.validation.vehicleRequired')
      case 'customerId':
        return t('insurance.detail.validation.customerRequired')
      case 'odometerIn':
        return t('insurance.detail.validation.odometerRequired')
      case 'warehouseId':
        return t('insurance.detail.validation.warehouseRequired')
      case 'insuranceCompanyId':
        return t('insurance.detail.validation.insurerRequired')
      case 'incidentDate':
        return t('insurance.detail.validation.incidentDateRequired')
    }
  }

  /**
   * The sentence of the refusal of the server for the date of the incident.
   *
   * The server refuses a date of the future in its own words: the display
   * side shows the sentence of that refusal in the language of the screen,
   * and not the sentence of a field that is missing.
   */
  function incidentDateServerMessage(code: string): string {
    if (code === 'DATE_IN_FUTURE') {
      return t('insurance.detail.validation.incidentDateInFuture')
    }
    return t('insurance.detail.validation.incidentDateRequired')
  }

  async function handleCreateEstimate(confirmMismatch = false) {
    // Validate required fields
    const missingField = missingEstimateCreateField(createFormData, createWarehouseId)
    if (missingField) {
      setCreateError(createFieldMessage(missingField))
      return
    }

    setCreating(true)
    setCreateError('')

    try {
      let assessorId = createFormData.assessorId

      // If no existing assessor selected but name provided, create a new one
      if (!assessorId && createFormData.assessorName && createFormData.estimateType === 'insurance') {
        const createRes = await fetch('/api/insurance-assessors', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            insuranceCompanyId: createFormData.insuranceCompanyId || null,
            name: createFormData.assessorName,
            phone: createFormData.assessorPhone || null,
            email: createFormData.assessorEmail || null,
          }),
        })

        if (createRes.ok) {
          const newAssessor = await createRes.json()
          assessorId = newAssessor.id
          fetchAssessors()
        } else {
          const errData = await createRes.json()
          setCreateError(errData.error || t('insurance.detail.feedback.createAssessorFailed'))
          setCreating(false)
          return
        }
      }

      const res = await fetch('/api/insurance-estimates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: JSON.stringify({
          estimateType: createFormData.estimateType,
          customerId: createFormData.customerId || null,
          vehicleId: createFormData.vehicleId || null,
          warehouseId: createWarehouseId || null,
          odometerIn: createFormData.odometerIn || null,
          insuranceCompanyId: createFormData.estimateType === 'insurance' ? (createFormData.insuranceCompanyId || null) : null,
          policyNumber: createFormData.estimateType === 'insurance' ? createFormData.policyNumber : null,
          claimNumber: createFormData.estimateType === 'insurance' ? createFormData.claimNumber : null,
          incidentDate: createFormData.estimateType === 'insurance' ? createFormData.incidentDate : null,
          incidentDescription: createFormData.incidentDescription || null,
          assessorId: createFormData.estimateType === 'insurance' ? (assessorId || null) : null,
          confirmCustomerMismatch: confirmMismatch,
        }),
      })

      if (res.ok) {
        const savedEstimate = await res.json()
        toast.success(t('insurance.detail.feedback.created', { estimateNo: savedEstimate.estimateNo }))
        router.replace(`/c/${slug}/insurance-estimates/${savedEstimate.id}`)
      } else if (res.status === 409) {
        const data = await res.json()
        if (data.error === 'CUSTOMER_VEHICLE_MISMATCH') {
          setCreateMismatchInfo({ vehicleOwnerName: data.vehicleOwnerName, vehicleOwnerId: data.vehicleOwnerId })
          setShowCreateMismatchDialog(true)
        } else {
          setCreateError(data.message || t('insurance.detail.feedback.createFailed'))
        }
      } else {
        const data = await res.json().catch(() => null)
        // The refusal of a field of the request is shown on the field itself,
        // in the language of the screen.
        const incidentDateIssue = fieldIssueOf(data, 'incidentDate')
        if (incidentDateIssue) {
          setCreateError(incidentDateServerMessage(incidentDateIssue.code))
        } else {
          setCreateError(data?.error || t('insurance.detail.feedback.createFailed'))
        }
      }
    } catch (err) {
      console.error('Error creating estimate:', err)
      setCreateError(t('insurance.detail.feedback.createFailed'))
    } finally {
      setCreating(false)
    }
  }

  function handleCreateMismatchConfirm() {
    setShowCreateMismatchDialog(false)
    handleCreateEstimate(true)
    setCreateMismatchInfo(null)
  }

  function handleCreateMismatchUseOwner() {
    if (createMismatchInfo) {
      setCreateFormData(prev => ({ ...prev, customerId: createMismatchInfo.vehicleOwnerId }))
    }
    setShowCreateMismatchDialog(false)
    setCreateMismatchInfo(null)
  }

  // Seed the assessor form from the estimate, but not while the user is editing it: a background
  // refresh (realtime event or polling) replaces `estimate` and would wipe what they typed.
  useEffect(() => {
    if (estimate && !editingAssessor) {
      setAssessorForm({
        assessorId: estimate.assessorId || '',
        assessorName: estimate.assessorName || '',
        assessorPhone: estimate.assessorPhone || '',
        assessorEmail: estimate.assessorEmail || '',
      })
    }
  }, [estimate, editingAssessor])

  // Get parts from estimate items
  const parts = useMemo(() => estimate?.items.filter(i => i.itemType === 'part') || [], [estimate])

  // Real-time updates for estimate and related data via WebSocket (with polling fallback)
  // This ensures new items/services created by other users appear in dropdowns while searching
  useRealtimeDataMultiple([fetchEstimate, fetchItems, fetchServiceTypes], { entityType: ['estimate', 'item', 'service', 'estimate-template'], refreshOnMount: false })

  async function fetchServiceTypes() {
    try {
      const res = await fetch('/api/service-types?all=true')
      if (res.ok) {
        const data = await res.json()
        setServiceTypes(Array.isArray(data) ? data : [])
      }
    } catch (error) {
      console.error('Error fetching service types:', error)
    }
  }

  async function fetchItems() {
    try {
      const res = await fetch('/api/items?all=true')
      if (res.ok) {
        const data = await res.json()
        setItems(Array.isArray(data) ? data : [])
      }
    } catch (error) {
      console.error('Error fetching items:', error)
    }
  }

  // Async search function for items dropdown (server-side search)
  async function searchItems(search: string) {
    try {
      const params = new URLSearchParams({ pageSize: '15' })
      if (search) params.set('search', search)
      const res = await fetch(`/api/items?${params}`)
      if (res.ok) {
        const result = await res.json()
        const data: Item[] = result.data || result
        return data.map((item) => buildItemSearchOption(item, businessType, { showStock: true, formatStock: formatting.formatQuantity }))
      }
      return []
    } catch (error) {
      console.error('Error searching items:', error)
      return []
    }
  }

  // Async search function for service types dropdown (server-side search)
  async function searchServiceTypes(search: string) {
    try {
      const params = new URLSearchParams({ pageSize: '15' })
      if (search) params.set('search', search)
      const res = await fetch(`/api/service-types?${params}`)
      if (res.ok) {
        const result = await res.json()
        const data = result.data || result
        return data.map((st: ServiceType) => ({
          value: st.id,
          label: st.name,
          data: { defaultHours: st.defaultHours, defaultRate: st.defaultRate }
        }))
      }
      return []
    } catch (error) {
      console.error('Error searching service types:', error)
      return []
    }
  }

  async function fetchAssessors() {
    try {
      const res = await fetch('/api/insurance-assessors?all=true')
      if (res.ok) {
        const data = await res.json()
        setAssessors(Array.isArray(data) ? data : [])
      }
    } catch (error) {
      console.error('Error fetching assessors:', error)
    }
  }

  // E23: Fetch attachments
  async function fetchAttachments() {
    try {
      const res = await fetch(`/api/insurance-estimates/${estimateId}/attachments`)
      if (res.ok) {
        const data = await res.json()
        setAttachments(Array.isArray(data) ? data : [])
      }
    } catch (error) {
      console.error('Error fetching attachments:', error)
    }
  }

  // E25: Fetch templates
  async function fetchTemplates() {
    try {
      const res = await fetch('/api/estimate-templates?all=true')
      if (res.ok) {
        const data = await res.json()
        setTemplates(Array.isArray(data) ? data : [])
      }
    } catch (error) {
      console.error('Error fetching templates:', error)
    }
  }

  // E25: Apply template to estimate
  async function handleApplyTemplate(templateId: string) {
    if (!estimate || estimate.status !== 'draft') return

    setApplyingTemplate(true)
    try {
      const res = await fetch(`/api/insurance-estimates/${estimateId}/apply-template`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ templateId }),
      })

      if (res.ok) {
        const data = await res.json()
        toast.success(t('insurance.detail.template.applied', { name: data.templateName, ...countValues(data.itemsAdded) }))
        await fetchEstimate()
      } else {
        const data = await res.json()
        toast.error(data.error || t('insurance.detail.feedback.applyTemplateFailed'))
      }
    } catch (error) {
      console.error('Error applying template:', error)
      toast.error(t('insurance.detail.feedback.applyTemplateFailed'))
    } finally {
      setApplyingTemplate(false)
    }
  }

  async function fetchCategories() {
    try {
      const res = await fetch('/api/categories?all=true')
      if (res.ok) {
        const data = await res.json()
        setCategories(Array.isArray(data) ? data : [])
      }
    } catch (error) {
      console.error('Error fetching categories:', error)
    }
  }

  function handleAssessorSelect(assessorId: string) {
    if (!assessorId) {
      setAssessorForm({
        assessorId: '',
        assessorName: '',
        assessorPhone: '',
        assessorEmail: '',
      })
      return
    }
    const assessor = assessors.find(a => a.id === assessorId)
    if (assessor) {
      setAssessorForm({
        assessorId: assessor.id,
        assessorName: assessor.name,
        assessorPhone: assessor.phone || '',
        assessorEmail: assessor.email || '',
      })
    }
  }

  async function handleSaveAssessor() {
    if (!estimate || !assessorForm.assessorName) {
      toast.error(t('insurance.detail.validation.assessorRequired'))
      return
    }

    setProcessing(true)
    try {
      let assessorId = assessorForm.assessorId

      // If no existing assessor selected, create a new one
      if (!assessorId && assessorForm.assessorName) {
        const createRes = await fetch('/api/insurance-assessors', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            insuranceCompanyId: estimate.insuranceCompany?.id || null,
            name: assessorForm.assessorName,
            phone: assessorForm.assessorPhone || null,
            email: assessorForm.assessorEmail || null,
          }),
        })

        if (createRes.ok) {
          const newAssessor = await createRes.json()
          assessorId = newAssessor.id
          await fetchAssessors() // Refresh assessors list
        } else {
          const errData = await createRes.json()
          toast.error(errData.error || t('insurance.detail.feedback.saveAssessorFailed'))
          setProcessing(false)
          return
        }
      }

      // Update the estimate with the assessor
      const updateRes = await fetch(`/api/insurance-estimates/${estimateId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assessorId: assessorId || null,
          assessorName: assessorForm.assessorName,
          assessorPhone: assessorForm.assessorPhone || null,
          assessorEmail: assessorForm.assessorEmail || null,
        }),
      })

      if (updateRes.ok) {
        await fetchEstimate()
        setEditingAssessor(false)
        toast.success(t('insurance.detail.feedback.assessorSaved'))
      } else {
        const errData = await updateRes.json()
        toast.error(errData.error || t('insurance.detail.feedback.updateFailed'))
      }
    } catch (error) {
      console.error('Error saving assessor:', error)
      toast.error(t('insurance.detail.feedback.saveAssessorFailed'))
    } finally {
      setProcessing(false)
    }
  }

  // Update incident description
  async function handleSaveDescription() {
    if (!estimate) return
    setProcessing(true)
    try {
      const res = await fetch(`/api/insurance-estimates/${estimateId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          incidentDescription: descriptionValue || null,
        }),
      })
      if (res.ok) {
        await fetchEstimate()
        setEditingDescription(false)
        toast.success(t('insurance.detail.feedback.descriptionSaved'))
      } else {
        const errData = await res.json()
        toast.error(errData.error || t('insurance.detail.feedback.updateDescriptionFailed'))
      }
    } catch (error) {
      console.error('Error saving description:', error)
      toast.error(t('insurance.detail.feedback.saveDescriptionFailed'))
    } finally {
      setProcessing(false)
    }
  }

  function handleServiceTypeChange(serviceTypeId: string, option?: { value: string; label: string; data?: Record<string, unknown> }) {
    const data = option?.data
    const st = data ? null : serviceTypes.find(s => s.id === serviceTypeId)
    setServiceFormData({
      ...serviceFormData,
      serviceTypeId,
      description: option?.label || st?.name || '',
      hours: (data?.defaultHours as string) || st?.defaultHours || '',
      rate: (data?.defaultRate as string) || st?.defaultRate || '',
    })
    setSelectedServiceOption(option || null)
  }

  function handleItemChange(itemId: string, option?: { value: string; label: string; data?: Record<string, unknown> }) {
    const data = option?.data
    const item = data ? null : items.find(i => i.id === itemId)
    setPartFormData({
      ...partFormData,
      itemId,
      unitPrice: (data?.sellingPrice as string) || item?.sellingPrice || '',
    })
    setSelectedItemOption(option || null)
  }

  // E23: Handle attachment upload
  async function handleAttachmentUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files
    if (!files || files.length === 0) return

    setUploadingAttachment(true)
    try {
      for (const file of Array.from(files)) {
        const formData = new FormData()
        formData.append('file', file)
        formData.append('category', 'damage')

        const res = await fetch(`/api/insurance-estimates/${estimateId}/attachments`, {
          method: 'POST',
          body: formData,
        })

        const data = await res.json()

        if (res.ok) {
          // Check if file was linked from another estimate
          if (data.linkedFrom) {
            toast.success(t('insurance.detail.attachments.linkedFrom', { name: file.name, source: data.linkedFrom }))
          } else {
            toast.success(t('insurance.detail.attachments.uploaded', { name: file.name }))
          }
        } else if (res.status === 409 && data.duplicate) {
          // Duplicate file in same estimate
          toast.error(t('insurance.detail.attachments.duplicate', { name: file.name }))
        } else {
          toast.error(data.error || t('insurance.detail.attachments.uploadFailed', { name: file.name }))
        }
      }
      await fetchAttachments()
    } catch (error) {
      console.error('Error uploading attachments:', error)
      toast.error(t('insurance.detail.feedback.uploadFilesFailed'))
    } finally {
      setUploadingAttachment(false)
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
    }
  }

  // E23: Handle attachment deletion
  async function handleDeleteAttachment(attachmentId: string) {
    try {
      const res = await fetch(`/api/insurance-estimates/${estimateId}/attachments?attachmentId=${attachmentId}`, {
        method: 'DELETE',
      })

      if (res.ok) {
        setAttachments(attachments.filter(a => a.id !== attachmentId))
        toast.success(t('insurance.detail.feedback.attachmentDeleted'))
      } else {
        const data = await res.json()
        toast.error(data.error || t('insurance.detail.feedback.deleteAttachmentFailed'))
      }
    } catch (error) {
      console.error('Error deleting attachment:', error)
      toast.error(t('insurance.detail.feedback.deleteAttachmentFailed'))
    }
  }

  // Handle linking existing attachments from other estimates
  async function handleLinkAttachments(attachmentIds: string[]) {
    try {
      const res = await fetch(`/api/insurance-estimates/${estimateId}/attachments/link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ attachmentIds }),
      })

      const data = await res.json()
      if (res.ok) {
        toast.success(data.message || t('insurance.detail.attachments.linked', countValues(data.linked)))
        // Refresh attachments list
        fetchAttachments()
      } else {
        toast.error(data.error || t('insurance.detail.feedback.linkAttachmentsFailed'))
      }
    } catch (error) {
      console.error('Error linking attachments:', error)
      toast.error(t('insurance.detail.feedback.linkAttachmentsFailed'))
    }
  }

  async function handleAddService(e: React.FormEvent) {
    e.preventDefault()
    if (!estimate) return

    if (!isValidStrictlyPositiveNumber(serviceFormData.hours)) {
      toast.error(t('insurance.detail.validation.hours'))
      return
    }
    if (!isValidPositiveNumber(serviceFormData.rate)) {
      toast.error(t('insurance.detail.validation.rate'))
      return
    }

    setUpdating(true)
    try {
      const res = await fetch(`/api/insurance-estimates/${estimateId}/items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          itemType: 'service',
          serviceTypeId: serviceFormData.serviceTypeId || null,
          description: serviceFormData.description || null,
          hours: parseFloat(serviceFormData.hours),
          rate: parseFloat(serviceFormData.rate),
        }),
      })

      if (res.ok) {
        await fetchEstimate()
        setShowServiceForm(false)
        setServiceFormData({ serviceTypeId: '', description: '', hours: '', rate: '' })
        setSelectedServiceOption(null)
        triggerSaveAnimation()
      } else {
        const data = await res.json()
        toast.error(data.error || t('insurance.detail.feedback.addServiceFailed'))
      }
    } catch (error) {
      console.error('Error adding service:', error)
      toast.error(t('insurance.detail.feedback.addServiceFailed'))
    } finally {
      setUpdating(false)
    }
  }

  async function handleAddPart(e: React.FormEvent) {
    e.preventDefault()
    if (!estimate) return

    if (!isValidQuantity(partFormData.quantity)) {
      toast.error(t('insurance.detail.validation.quantity'))
      return
    }
    if (!isValidPositiveNumber(partFormData.unitPrice)) {
      toast.error(t('insurance.detail.validation.unitPrice'))
      return
    }

    const item = items.find(i => i.id === partFormData.itemId)

    setUpdating(true)
    try {
      const res = await fetch(`/api/insurance-estimates/${estimateId}/items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          itemType: 'part',
          itemId: partFormData.itemId || null,
          partName: item?.name || null,
          quantity: parseFloat(partFormData.quantity),
          unitPrice: parseFloat(partFormData.unitPrice),
        }),
      })

      if (res.ok) {
        const data = await res.json()
        await fetchEstimate()
        setShowPartForm(false)
        setPartFormData({ itemId: '', quantity: '1', unitPrice: '' })
        setSelectedItemOption(null)
        triggerSaveAnimation()

        // Show stock warning if applicable
        if (data.stockWarning) {
          toast.error(t('insurance.detail.feedback.stockWarning', { warning: data.stockWarning }))
        } else if (data.stockWarnings && data.stockWarnings.length > 0) {
          toast.error(t('insurance.detail.feedback.stockWarnings', { warnings: data.stockWarnings.join(', ') }))
        }
      } else {
        const data = await res.json()
        toast.error(data.error || t('insurance.detail.feedback.addPartFailed'))
      }
    } catch (error) {
      console.error('Error adding part:', error)
      toast.error(t('insurance.detail.feedback.addPartFailed'))
    } finally {
      setUpdating(false)
    }
  }

  async function handleRemoveItem() {
    if (!removeItemConfirm.id) return
    setUpdating(true)
    try {
      const res = await fetch(`/api/insurance-estimates/${estimateId}/items?itemId=${removeItemConfirm.id}`, {
        method: 'DELETE',
      })

      if (res.ok) {
        await fetchEstimate()
        triggerSaveAnimation()
      } else {
        const data = await res.json()
        toast.error(data.error || t('insurance.detail.feedback.removeItemFailed'))
      }
    } catch (error) {
      console.error('Error removing item:', error)
      toast.error(t('insurance.detail.feedback.removeItemFailed'))
    } finally {
      setUpdating(false)
      setRemoveItemConfirm({ open: false, id: null })
    }
  }

  async function handleUpdateItem(itemId: string, updates: { hours?: number; rate?: number; quantity?: number; unitPrice?: number }) {
    setUpdating(true)
    try {
      const res = await fetch(`/api/insurance-estimates/${estimateId}/items`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId, ...updates }),
      })

      if (res.ok) {
        await fetchEstimate()
        triggerSaveAnimation()
      } else {
        const data = await res.json()
        toast.error(data.error || t('insurance.detail.feedback.updateItemFailed'))
      }
    } catch (error) {
      console.error('Error updating item:', error)
    } finally {
      setUpdating(false)
    }
  }

  async function handleSubmit() {
    const res = await fetch(`/api/insurance-estimates/${estimateId}/submit`, {
      method: 'POST',
    })

    if (res.ok) {
      await fetchEstimate()
      toast.success(t('insurance.detail.feedback.submitted'))
    } else {
      const data = await res.json()
      toast.error(data.error || t('insurance.detail.feedback.submitFailed'))
    }
  }

  async function handleCancel(reason: string) {
    setProcessing(true)
    try {
      const res = await fetch(`/api/insurance-estimates/${estimateId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'cancelled', cancellationReason: reason }),
      })

      if (res.ok) {
        await fetchEstimate()
        toast.success(t('insurance.detail.feedback.cancelled'))
        setShowCancellationModal(false)
      } else {
        const data = await res.json()
        toast.error(data.error || t('insurance.detail.feedback.cancelFailed'))
      }
    } catch (error) {
      console.error('Error cancelling estimate:', error)
      toast.error(t('insurance.detail.feedback.cancelFailed'))
    } finally {
      setProcessing(false)
    }
  }

  async function handleConvert() {
    setProcessing(true)
    try {
      // First, check for stock issues
      const checkRes = await fetch(`/api/insurance-estimates/${estimateId}/convert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ checkOnly: true }),
      })

      const checkData = await checkRes.json()

      if (!checkRes.ok) {
        toast.error(checkData.error || t('insurance.detail.feedback.checkStockFailed'))
        return
      }

      // If there are stock issues, show the adjustment modal
      if (checkData.hasStockIssues && checkData.itemsWithStockIssues.length > 0) {
        setStockIssueItems(checkData.itemsWithStockIssues)
        setShowStockAdjustmentModal(true)
        setProcessing(false)
        return
      }

      // No stock issues, proceed with conversion
      await executeConversion([])
    } catch (error) {
      console.error('Error converting estimate:', error)
      toast.error(t('insurance.detail.feedback.convertFailed'))
      setProcessing(false)
    }
  }

  async function executeConversion(itemAdjustments: ItemAdjustment[]) {
    setProcessing(true)
    try {
      const res = await fetch(`/api/insurance-estimates/${estimateId}/convert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemAdjustments }),
      })

      const data = await res.json()
      if (res.ok) {
        toast.success(data.message || t('insurance.detail.feedback.workOrderCreated'))
        // Show warnings about skipped items
        if (data.warnings && data.warnings.length > 0) {
          data.warnings.forEach((warning: string) => toast.warning(warning))
        }
        // Show conversion summary
        if (data.converted) {
          const { services, parts, partialParts } = data.converted
          const { noStock, noInventoryLink, byUser } = data.skipped || { noStock: 0, noInventoryLink: 0, byUser: 0 }
          const skippedTotal = noStock + noInventoryLink + byUser
          if (skippedTotal > 0 || partialParts > 0) {
            toast.info(t('insurance.detail.conversion.summary', {
              services,
              serviceCount: formatInteger(services),
              parts,
              partCount: formatInteger(parts),
              hasPartial: partialParts > 0 ? 'yes' : 'no',
              partialCount: formatInteger(partialParts),
              hasSkipped: skippedTotal > 0 ? 'yes' : 'no',
              skipped: skippedTotal,
              skippedCount: formatInteger(skippedTotal),
            }))
          }
        }
        setShowStockAdjustmentModal(false)
        // Navigate to the newly created work order
        if (data.workOrder?.id) {
          router.push(`/c/${tenantSlug}/work-orders/${data.workOrder.id}`)
        }
      } else {
        toast.error(data.error || t('insurance.detail.feedback.convertFailed'))
      }
    } catch (error) {
      console.error('Error converting estimate:', error)
      toast.error(t('insurance.detail.feedback.convertFailed'))
    } finally {
      setProcessing(false)
    }
  }

  function handleStockAdjustmentConfirm(adjustments: ItemAdjustment[]) {
    executeConversion(adjustments)
  }

  async function handleAssessorVisit() {
    // Check if assessor info is entered
    if (!estimate?.assessorName) {
      setEditingAssessor(true)
      // Focus on assessor name input after state update
      setTimeout(() => {
        assessorNameInputRef.current?.focus()
      }, 100)
      toast.error(t('insurance.detail.validation.enterAssessorFirst'))
      return
    }

    setProcessing(true)
    try {
      const res = await fetch(`/api/insurance-estimates/${estimateId}/review`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'under_review' }),
      })

      if (res.ok) {
        await fetchEstimate()
        toast.success(t('insurance.detail.feedback.assessorVisitRecorded'))
      } else {
        const data = await res.json()
        toast.error(data.error || t('insurance.detail.feedback.updateStatusFailed'))
      }
    } catch (error) {
      console.error('Error updating status:', error)
      toast.error(t('insurance.detail.feedback.updateStatusFailed'))
    } finally {
      setProcessing(false)
    }
  }

  function handleItemReviewChange(itemId: string, field: string, value: string) {
    setItemReviewUpdates(prev => ({
      ...prev,
      [itemId]: {
        ...prev[itemId],
        [field]: value,
      },
    }))
  }

  async function handleSaveItemReview(itemId: string, directUpdates?: { status?: string; approvedAmount?: string; assessorNotes?: string }) {
    // Use direct updates if provided (for immediate saves like status change), otherwise use state
    const updates = directUpdates || itemReviewUpdates[itemId]
    if (!updates || Object.keys(updates).length === 0) return

    // Find the item to check for unchanged values
    const item = estimate?.items.find(i => i.id === itemId)
    if (!item) return

    // The approval is saved only when it is another amount than the approval
    // that is saved now (review round 2, P2-8). The guard used to compare
    // with the original amount, so a markdown of 0% after a saved markdown
    // was dropped: the amount of the original is another amount than the
    // approval that is saved, and the approval of the original is what the
    // assessor asked for.
    if (updates.approvedAmount && !updates.status && !updates.assessorNotes) {
      const newAmount = parseFloat(updates.approvedAmount)
      const currentAmount = parseFloat(item.approvedAmount || item.originalAmount)
      if (newAmount === currentAmount) return
    }

    setUpdating(true)
    try {
      const res = await fetch(`/api/insurance-estimates/${estimateId}/review`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'under_review',
          items: [{
            id: itemId,
            status: updates.status,
            approvedAmount: updates.approvedAmount ? parseFloat(updates.approvedAmount) : undefined,
            assessorNotes: updates.assessorNotes,
          }],
        }),
      })

      if (res.ok) {
        await fetchEstimate()
        // Clear this item's pending updates
        setItemReviewUpdates(prev =>
          Object.fromEntries(Object.entries(prev).filter(([key]) => key !== itemId))
        )
        triggerSaveAnimation()
      } else {
        const data = await res.json()
        toast.error(data.error || t('insurance.detail.feedback.saveItemReviewFailed'))
      }
    } catch (error) {
      console.error('Error saving item review:', error)
      toast.error(t('insurance.detail.feedback.saveItemReviewFailed'))
    } finally {
      setUpdating(false)
    }
  }

  async function handleCompleteReview(finalStatus: 'approved' | 'partially_approved' | 'rejected') {
    setProcessing(true)
    try {
      const res = await fetch(`/api/insurance-estimates/${estimateId}/review`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: finalStatus,
          insuranceRemarks: reviewRemarks || null,
        }),
      })

      if (res.ok) {
        await fetchEstimate()
        setShowCompleteReviewModal(false)
        setReviewRemarks('')
        toast.success(t('insurance.detail.review.marked', { status: reviewStatusLabel(finalStatus) }))
      } else {
        const data = await res.json()
        toast.error(data.error || t('insurance.detail.feedback.completeReviewFailed'))
      }
    } catch (error) {
      console.error('Error completing review:', error)
      toast.error(t('insurance.detail.feedback.completeReviewFailed'))
    } finally {
      setProcessing(false)
    }
  }

  // E27: Bulk approve/reject all pending items
  async function handleBulkItemAction(action: 'approve' | 'reject') {
    if (!estimate) return
    const pendingItems = estimate.items.filter(i => i.status === 'pending')
    if (pendingItems.length === 0) {
      toast.info(t('insurance.detail.feedback.noPendingItems'))
      return
    }

    setProcessing(true)
    let successCount = 0
    let errorCount = 0

    for (const item of pendingItems) {
      try {
        const res = await fetch(`/api/insurance-estimates/${estimateId}/items`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            itemId: item.id,
            status: action === 'approve' ? 'approved' : 'rejected',
            approvedAmount: action === 'approve' ? item.originalAmount : null,
          }),
        })
        if (res.ok) {
          successCount++
        } else {
          errorCount++
        }
      } catch {
        errorCount++
      }
    }

    await fetchEstimate()
    setProcessing(false)

    if (errorCount === 0) {
      toast.success(t(action === 'approve' ? 'insurance.detail.review.bulkApproved' : 'insurance.detail.review.bulkRejected', countValues(successCount)))
    } else {
      toast.warning(t('insurance.detail.review.bulkResult', { succeeded: formatInteger(successCount), failed: formatInteger(errorCount) }))
    }
  }

  if (loading) {
    return <PageLoading text={t('insurance.detail.loading')} />
  }

  // ===== CREATE MODE UI =====
  if (isCreateMode) {
    const selectedVehicle = vehicles.find(v => v.id === createFormData.vehicleId)
    const selectedCustomer = customers.find(c => c.id === createFormData.customerId)

    return (
      <div>
        {/* Header */}
        <div className="mb-6">
          <Link href={`/c/${slug}/insurance-estimates`} className="inline-flex items-center gap-2 min-h-[44px] xl:min-h-0 text-pp-fg-soft hover:text-pp-fg mb-4">
            <ArrowLeft size={20} className="rtl:-scale-x-100" />
            {t('insurance.detail.back')}
          </Link>
          <h1 className="text-2xl font-bold text-pp-fg">{t('insurance.detail.create.title')}</h1>
        </div>

        {createError && (
          <div className="mb-4 p-3 bg-pp-danger-soft text-pp-danger rounded text-sm flex items-center gap-2">
            <AlertTriangle size={16} />
            {createError}
          </div>
        )}

        <div className="bg-pp-surface rounded border border-pp-border p-4 sm:p-6 space-y-6">
          {/* Estimate Type */}
          <div>
            <h3 className="text-sm font-medium text-pp-fg-soft mb-3">{t('insurance.detail.create.type')}</h3>
            <div className="flex flex-col sm:flex-row gap-4">
              <label
                className={`flex items-center gap-3 px-4 py-3 border rounded cursor-pointer transition-colors flex-1 ${
                  createFormData.estimateType === 'insurance'
                    ? 'border-pp-accent bg-pp-accent-soft'
                    : 'border-pp-border hover:bg-pp-surface-2'
                }`}
              >
                <input
                  type="radio"
                  name="estimateType"
                  value="insurance"
                  checked={createFormData.estimateType === 'insurance'}
                  onChange={(e) => setCreateFormData(prev => ({ ...prev, estimateType: e.target.value as 'insurance' | 'direct' }))}
                  className="text-pp-accent"
                />
                <div className="flex items-center gap-2">
                  <Shield size={18} className="text-pp-accent" />
                  <div>
                    <span className="font-medium text-pp-fg">{t('insurance.detail.create.insuranceClaim')}</span>
                    <p className="text-xs text-pp-fg-muted">{t('insurance.detail.create.insuranceHelp')}</p>
                  </div>
                </div>
              </label>
              <label
                className={`flex items-center gap-3 px-4 py-3 border rounded cursor-pointer transition-colors flex-1 ${
                  createFormData.estimateType === 'direct'
                    ? 'border-pp-accent bg-pp-accent-soft'
                    : 'border-pp-border hover:bg-pp-surface-2'
                }`}
              >
                <input
                  type="radio"
                  name="estimateType"
                  value="direct"
                  checked={createFormData.estimateType === 'direct'}
                  onChange={(e) => setCreateFormData(prev => ({ ...prev, estimateType: e.target.value as 'insurance' | 'direct' }))}
                  className="text-pp-accent"
                />
                <div className="flex items-center gap-2">
                  <FileText size={18} className="text-pp-fg-soft" />
                  <div>
                    <span className="font-medium text-pp-fg">{t('insurance.detail.create.directEstimate')}</span>
                    <p className="text-xs text-pp-fg-muted">{t('insurance.detail.create.directHelp')}</p>
                  </div>
                </div>
              </label>
            </div>
          </div>

          {/* Vehicle & Customer */}
          <div>
            <h3 className="text-sm font-medium text-pp-fg-soft mb-3">{t('insurance.detail.create.vehicleAndCustomer')}</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('insurance.detail.vehicle')} <span className="text-pp-danger">*</span>
                </label>
                <CreatableSelect
                  options={filteredCreateVehicles.map(v => {
                    const vehicle = `${v.licensePlate ? `[${v.licensePlate}] ` : ''}${v.year ? `${v.year} ` : ''}${v.make} ${v.model}`
                    const label = createFormData.customerId && v.customerId !== createFormData.customerId
                      ? t('insurance.detail.create.otherOwner', { vehicle })
                      : vehicle
                    return { value: v.id, label }
                  })}
                  value={createFormData.vehicleId}
                  onChange={handleCreateVehicleChange}
                  onCreateNew={() => setShowCreateVehicleModal(true)}
                  placeholder={t('insurance.detail.create.vehicleSearch')}
                  createLabel={t('insurance.detail.create.addVehicle')}
                />
                {selectedVehicle && (
                  <p className="text-xs text-pp-fg-muted mt-1">
                    {selectedVehicle.year} {selectedVehicle.make} {selectedVehicle.model}
                    {selectedVehicle.licensePlate && <> • <bdi dir="ltr">{selectedVehicle.licensePlate}</bdi></>}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('insurance.detail.customer')} <span className="text-pp-danger">*</span>
                </label>
                <CreatableSelect
                  options={filteredCreateCustomers.map(c => {
                    const vehicle = vehicles.find(v => v.id === createFormData.vehicleId)
                    const isNotOwner = createFormData.vehicleId && vehicle?.customerId && vehicle.customerId !== c.id
                    return { value: c.id, label: isNotOwner ? t('insurance.detail.create.notOwner', { customer: c.name }) : c.name }
                  })}
                  value={createFormData.customerId}
                  onChange={(customerId) => setCreateFormData(prev => ({ ...prev, customerId }))}
                  onCreateNew={(name) => {
                    setPendingNewCustomerName(name)
                    setShowCreateCustomerModal(true)
                  }}
                  placeholder={t('insurance.detail.create.customerSearch')}
                  createLabel={t('insurance.detail.create.addCustomer')}
                />
                {selectedCustomer && (
                  <p className="text-xs text-pp-fg-muted mt-1">
                    {selectedCustomer.phone ? <bdi dir="ltr">{selectedCustomer.phone}</bdi> : t('insurance.detail.create.noPhone')}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('insurance.detail.create.odometerIn')} <span className="text-pp-danger">*</span>
                </label>
                <input
                  type="number"
                  min="1"
                  value={createFormData.odometerIn}
                  onChange={(e) => setCreateFormData(prev => ({ ...prev, odometerIn: e.target.value }))}
                  className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring placeholder:text-pp-fg-muted"
                  placeholder={t('insurance.detail.create.odometerPlaceholder')}
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('insurance.detail.create.warehouse')} <span className="text-pp-danger">*</span>
                </label>
                <WarehouseSelector
                  value={createWarehouseId}
                  onChange={setCreateWarehouseId}
                  userOnly={true}
                  placeholder={t('insurance.detail.create.selectWarehouse')}
                  required={true}
                />
              </div>
            </div>

            {hasCreateMismatch && (
              <div className="mt-4 p-3 bg-pp-warning-soft border border-pp-warning rounded text-sm text-pp-warning flex items-start gap-2">
                <AlertTriangle size={16} className="mt-0.5 flex-shrink-0" />
                <span>
                  {t('insurance.detail.create.ownerWarning')}
                </span>
              </div>
            )}
          </div>

          {/* Insurance Details - only for insurance estimates */}
          {createFormData.estimateType === 'insurance' && (
            <div>
              <h3 className="text-sm font-medium text-pp-fg-soft mb-3">{t('insurance.detail.insuranceDetails')}</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                    {t('insurance.detail.create.insuranceCompany')} <span className="text-pp-danger">*</span>
                  </label>
                  <select
                    value={createFormData.insuranceCompanyId}
                    onChange={(e) => setCreateFormData(prev => ({ ...prev, insuranceCompanyId: e.target.value }))}
                    className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring"
                  >
                    <option value="">{t('insurance.detail.create.selectInsurer')}</option>
                    {insuranceCompanies.map(ic => (
                      <option key={ic.id} value={ic.id}>
                        {ic.shortName ? `${ic.shortName} - ${ic.name}` : ic.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                    {t('insurance.detail.incidentDate')} <span className="text-pp-danger">*</span>
                  </label>
                  <input
                    type="date"
                    value={createFormData.incidentDate}
                    onChange={(e) => setCreateFormData(prev => ({ ...prev, incidentDate: e.target.value }))}
                    className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('insurance.detail.create.policyNumber')}</label>
                  <input
                    type="text"
                    value={createFormData.policyNumber}
                    onChange={(e) => setCreateFormData(prev => ({ ...prev, policyNumber: e.target.value }))}
                    className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring placeholder:text-pp-fg-muted"
                    placeholder={t('insurance.detail.create.policyPlaceholder')}
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('insurance.detail.create.claimNumber')}</label>
                  <input
                    type="text"
                    value={createFormData.claimNumber}
                    onChange={(e) => setCreateFormData(prev => ({ ...prev, claimNumber: e.target.value }))}
                    className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring placeholder:text-pp-fg-muted"
                    placeholder={t('insurance.detail.create.claimPlaceholder')}
                  />
                </div>
              </div>

              {/* Assessor Section */}
              <div className="mt-4 border-t border-pp-border pt-4">
                <h4 className="text-sm font-medium mb-3 text-pp-fg-soft">{t('insurance.detail.create.assessorOptional')}</h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('insurance.detail.create.selectAssessor')}</label>
                    <select
                      value={createFormData.assessorId}
                      onChange={(e) => handleCreateAssessorSelect(e.target.value)}
                      className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring"
                    >
                      <option value="">{t('insurance.detail.assessor.new')}</option>
                      {filteredCreateAssessors.map(a => (
                        <option key={a.id} value={a.id}>{a.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('insurance.detail.assessor.name')}</label>
                    <input
                      type="text"
                      value={createFormData.assessorName}
                      onChange={(e) => setCreateFormData(prev => ({ ...prev, assessorName: e.target.value, assessorId: '' }))}
                      className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring placeholder:text-pp-fg-muted"
                      placeholder={t('insurance.detail.assessor.namePlaceholder')}
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('insurance.detail.assessor.phone')}</label>
                    <input
                      type="tel"
                      value={createFormData.assessorPhone}
                      onChange={(e) => setCreateFormData(prev => ({ ...prev, assessorPhone: e.target.value }))}
                      className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring placeholder:text-pp-fg-muted"
                      placeholder={t('insurance.detail.assessor.phonePlaceholder')}
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('insurance.detail.assessor.email')}</label>
                    <input
                      type="email"
                      value={createFormData.assessorEmail}
                      onChange={(e) => setCreateFormData(prev => ({ ...prev, assessorEmail: e.target.value }))}
                      className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring placeholder:text-pp-fg-muted"
                      placeholder={t('insurance.detail.assessor.emailPlaceholder')}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Notes / Incident Description */}
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              {createFormData.estimateType === 'insurance' ? t('insurance.detail.incidentDescription') : t('insurance.detail.notes')}
            </label>
            <textarea
              value={createFormData.incidentDescription}
              onChange={(e) => setCreateFormData(prev => ({ ...prev, incidentDescription: e.target.value }))}
              className="w-full px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring placeholder:text-pp-fg-muted"
              rows={4}
              placeholder={createFormData.estimateType === 'insurance' ? t('insurance.detail.describeIncident') : t('insurance.detail.create.notesPlaceholder')}
            />
          </div>

          {/* Info box */}
          <div className="bg-pp-info-soft border border-pp-info rounded p-3">
            <p className="text-sm text-pp-info">
              {t('insurance.detail.create.itemsHelp')}
            </p>
          </div>

          {/* Actions */}
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-4 border-t border-pp-border">
            <Link
              href={`/c/${slug}/insurance-estimates`}
              className="min-h-[44px] xl:min-h-0 inline-flex items-center justify-center px-4 py-2 border border-pp-border-strong rounded text-pp-fg-soft hover:bg-pp-surface-2"
            >
              {t('insurance.detail.action.cancel')}
            </Link>
            <button
              type="button"
              onClick={() => handleCreateEstimate()}
              disabled={creating}
              className="min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50"
            >
              {creating ? t('insurance.detail.create.creating') : t('insurance.detail.create.create')}
            </button>
          </div>
        </div>

        {/* Customer-Vehicle Mismatch Dialog */}
        <Modal
          isOpen={showCreateMismatchDialog && !!createMismatchInfo}
          onClose={() => {
            setShowCreateMismatchDialog(false)
            setCreateMismatchInfo(null)
          }}
          title={
            <span className="flex items-center gap-2 text-pp-warning">
              <AlertTriangle size={20} />
              {t('insurance.detail.create.ownershipMismatch')}
            </span>
          }
          size="sm"
        >
          {createMismatchInfo && (
            <>
              <p className="text-pp-fg-soft mb-4">
                {t.rich('insurance.detail.create.belongsToOwner', { name: createMismatchInfo.vehicleOwnerName, owner: (chunks) => <strong>{chunks}</strong> })}
              </p>
              <p className="text-sm text-pp-fg-muted mb-6">
                {t('insurance.detail.create.ownershipQuestion')}
              </p>
              <div className="flex flex-col gap-2">
                <Button
                  type="button"
                  variant="default"
                  onClick={handleCreateMismatchConfirm}
                  className="h-auto min-h-[44px] xl:min-h-0 w-full px-4 py-2 bg-pp-warning text-pp-primary-fg hover:bg-pp-warning active:bg-pp-warning"
                >
                  {t('insurance.detail.create.proceedWithCustomer')}
                </Button>
                <Button
                  type="button"
                  variant="default"
                  onClick={handleCreateMismatchUseOwner}
                  className="h-auto min-h-[44px] xl:min-h-0 w-full px-4 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
                >
                  {t('insurance.detail.create.useOwner', { name: createMismatchInfo.vehicleOwnerName })}
                </Button>
                <Button
                  type="button"
                  variant="default"
                  onClick={() => {
                    setShowCreateMismatchDialog(false)
                    setCreateMismatchInfo(null)
                  }}
                  className="h-auto min-h-[44px] xl:min-h-0 w-full px-4 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg-soft shadow-none hover:bg-pp-surface-2 active:bg-pp-surface-3"
                >
                  {t('insurance.detail.action.cancel')}
                </Button>
              </div>
            </>
          )}
        </Modal>

        {/* Inline creation modals */}
        <CustomerFormModal
          isOpen={showCreateCustomerModal}
          onClose={() => {
            setShowCreateCustomerModal(false)
            setPendingNewCustomerName('')
          }}
          onSaved={handleCreateCustomerCreated}
          initialName={pendingNewCustomerName}
        />

        <VehicleModal
          isOpen={showCreateVehicleModal}
          onClose={() => setShowCreateVehicleModal(false)}
          onCreated={handleCreateVehicleCreated}
          customers={customers}
          makes={makes}
          onMakesUpdated={fetchMakes}
          onCustomersUpdated={fetchCustomers}
          selectedCustomerId={createFormData.customerId}
        />
      </div>
    )
  }

  if (!estimate) {
    return <div className="text-center py-8 text-pp-fg-muted">{t('insurance.detail.feedback.notFound')}</div>
  }

  const config = Object.hasOwn(statusConfig, estimate.status) ? statusConfig[estimate.status] : statusConfig.draft
  const StatusIcon = config.icon
  const isInsuranceEstimate = estimate.estimateType === 'insurance'
  const hasUnreviewedItems = estimate.items.some(i => i.status === 'requires_reinspection' || i.status === 'pending')
  const canEdit = ['draft'].includes(estimate.status)

  const canEditAssessor = isInsuranceEstimate && estimate.status !== 'work_order_created'
  const canEditDescription = estimate.status !== 'work_order_created' && estimate.status !== 'cancelled'
  // Insurance: submit to insurance company; Direct: not applicable
  const canSubmit = isInsuranceEstimate && estimate.status === 'draft' && estimate.items.length > 0 && estimate.insuranceCompany
  // Check for remaining items that can be converted (approved/price_adjusted but not yet converted)
  const remainingItemsToConvert = estimate.items.filter(i =>
    ['approved', 'price_adjusted'].includes(i.status) && !i.convertedToWorkOrderId
  ).length
  // Insurance: convert after approval; Direct: convert directly from draft
  // Also allow converting remaining items when status is work_order_created or reverted to approved
  const canConvert = isInsuranceEstimate
    ? ((['approved', 'partially_approved', 'work_order_created'].includes(estimate.status) && remainingItemsToConvert > 0 && !hasUnreviewedItems))
    : ((estimate.status === 'draft' && estimate.items.length > 0) ||
       (['work_order_created', 'approved', 'partially_approved'].includes(estimate.status) && remainingItemsToConvert > 0))
  const canCancel = !estimate.workOrder && estimate.status !== 'work_order_created' && estimate.status !== 'cancelled'
  const canMarkUnderReview = isInsuranceEstimate && estimate.status === 'submitted'
  const canReviewItems = isInsuranceEstimate && estimate.status === 'under_review'
  const canCompleteReview = isInsuranceEstimate && estimate.status === 'under_review'
  // After review is complete, allow editing only re-inspection/pending items
  const canReviewUnreviewedOnly = isInsuranceEstimate && ['approved', 'partially_approved', 'rejected'].includes(estimate.status) && hasUnreviewedItems
  // Show approved column for completed estimates (insurance only)
  const isCompletedEstimate = isInsuranceEstimate && ['approved', 'partially_approved', 'rejected', 'work_order_created'].includes(estimate.status) && !hasUnreviewedItems
  const showApprovedColumn = canReviewItems || canReviewUnreviewedOnly || isCompletedEstimate

  // Station 2.7d: the totals and the variance of the estimate are computed
  // by the money module, never as floats.
  /**
   * The share of the original amount that the markdown takes, in percent.
   *
   * The share is computed by the money module, so it never carries the noise
   * of a float division.
   */
  const markdownPercent = (
    approved: string | null | undefined,
    original: string | null | undefined,
  ): string => {
    if (compareMoney(original ?? '0', '0', currency) === 0) return '0'
    if (!approved) return '100'
    return subMoney('100', mulDivMoney(approved, '100', original as string, currency), currency)
  }

  const originalTotal = estimate.originalTotal
  const approvedTotal = estimate.approvedTotal
  const variance = compareMoney(approvedTotal, '0', currency) > 0
    && compareMoney(originalTotal, '0', currency) > 0
    ? mulDivMoney(subMoney(approvedTotal, originalTotal, currency), '100', originalTotal, currency)
    : null

  return (
    <div>
      {/* Header */}
      <div className="mb-6">
        <Link href={`/c/${tenantSlug}/insurance-estimates`} className="inline-flex items-center gap-2 min-h-[44px] xl:min-h-0 text-pp-fg-soft hover:text-pp-fg mb-4">
          <ArrowLeft size={20} className="rtl:-scale-x-100" />
          {t('insurance.detail.back')}
        </Link>

        <div className="flex flex-col sm:flex-row sm:justify-between sm:items-start gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-bold text-pp-fg"><bdi dir="ltr">{estimate.estimateNo}</bdi></h1>
              <span className={`text-xs px-2 py-0.5 rounded ${isInsuranceEstimate ? 'bg-pp-info-soft text-pp-info' : 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                {Object.hasOwn(estimateTypeKeys, estimate.estimateType) ? t(estimateTypeKeys[estimate.estimateType]) : estimate.estimateType}
              </span>
              {estimate.revisionNumber > 1 && (
                <span className="text-sm bg-pp-info-soft text-pp-info px-2.5 py-1 rounded-full font-medium flex items-center gap-1">
                  <FileText size={12} />
                  {t('insurance.detail.revision.number', { number: formatInteger(estimate.revisionNumber) })}
                </span>
              )}
            </div>
            <p className="text-pp-fg-muted text-sm mt-1">
              {t('insurance.detail.created', { date: formatting.formatDateTime(estimate.createdAt) })}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            {(canEdit || canReviewItems || canReviewUnreviewedOnly) && (
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-full transition-all duration-300 ${
                  updating
                    ? 'bg-pp-info-soft text-pp-info'
                    : justSaved
                    ? 'bg-pp-success text-pp-primary-fg'
                    : 'bg-pp-success-soft text-pp-success'
                }`}
              >
                {updating ? (
                  <><div className="w-3 h-3 border-2 border-pp-info border-t-transparent rounded-full animate-spin" /> {t('insurance.detail.saving')}</>
                ) : (
                  <><CheckCircle size={12} className={justSaved ? 'animate-bounce' : ''} />
                    {justSaved ? t('insurance.detail.saved') : canReviewItems || canReviewUnreviewedOnly ? t('insurance.detail.reviewSaved') : t('insurance.detail.draftSaved')}</>
                )}
              </span>
            )}
            <span className={`inline-flex items-center gap-1 px-3 py-1 text-sm font-medium rounded-full ${config.bgColor} ${config.color}`}>
              <StatusIcon size={14} />
              {Object.hasOwn(statusConfig, estimate.status) ? t(config.labelKey) : estimate.status}
            </span>
          </div>
        </div>
        {estimate.status === 'cancelled' && estimate.cancellationReason && (
          <div className="mt-2 p-3 bg-pp-danger-soft border border-pp-danger rounded">
            <p className="text-sm text-pp-danger">
              <span className="font-medium">{t('insurance.detail.cancellationReason')}</span> {estimate.cancellationReason}
            </p>
          </div>
        )}
      </div>

      {/* Work Order Link Banner */}
      {estimate.workOrder && (
        <div className="mb-6 p-4 bg-pp-info-soft border border-pp-info rounded">
          <div className="flex items-center gap-3">
            <Wrench className="text-pp-info shrink-0" size={20} />
            <span className="text-pp-info">
              {t.rich('insurance.detail.conversion.workOrderLink', {
                order: () => (
                  <Link href={`/c/${tenantSlug}/work-orders/${estimate.workOrder!.id}`} className="font-medium underline hover:text-pp-fg">
                    <bdi dir="ltr">{estimate.workOrder!.orderNo}</bdi>
                  </Link>
                ),
              })}
            </span>
          </div>
        </div>
      )}

      {/* Unreviewed Items Warning Banner */}
      {canReviewUnreviewedOnly && (
        <div className="mb-6 p-4 bg-pp-warning-soft border border-pp-warning rounded">
          <div className="flex items-center gap-3">
            <AlertCircle className="text-pp-warning shrink-0" size={20} />
            <div>
              <span className="text-pp-warning font-medium">
                {t('insurance.detail.review.stillNeedReview', countValues(estimate.items.filter(i => i.status === 'requires_reinspection' || i.status === 'pending').length))}
              </span>
              <p className="text-pp-warning text-sm mt-1">
                {t('insurance.detail.review.updateUnreviewed')}
              </p>
            </div>
          </div>
        </div>
      )}


      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column */}
        <div className="lg:col-span-2 space-y-6 min-w-0">
          {/* Customer & Vehicle Info */}
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <h3 className="text-sm font-medium text-pp-fg-muted mb-2 flex items-center gap-2">
                  <User size={16} />
                  {t('insurance.detail.customer')}
                </h3>
                {estimate.customer ? (
                  <div>
                    <p className="font-medium text-pp-fg">{estimate.customer.name}</p>
                    {estimate.customer.phone && <p className="text-sm text-pp-fg-soft"><bdi dir="ltr">{estimate.customer.phone}</bdi></p>}
                    {/* X5: Show customer credit balance */}
                    {parseFloat(estimate.customer.balance || '0') !== 0 && (
                      <p className={`text-sm font-medium ${parseFloat(estimate.customer.balance || '0') > 0 ? 'text-pp-success' : 'text-pp-danger'}`}>
                        {t.rich('insurance.detail.credit', { value: formatCurrencyWithSymbol(estimate.customer.balance || '0', currency, moneyLocale), amount: (chunks) => <bdi>{chunks}</bdi> })}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-pp-fg-muted">{t('insurance.detail.noCustomer')}</p>
                )}
              </div>
              <div>
                <h3 className="text-sm font-medium text-pp-fg-muted mb-2 flex items-center gap-2">
                  <Car size={16} />
                  {t('insurance.detail.vehicle')}
                </h3>
                {estimate.vehicle ? (
                  <div>
                    <p className="font-medium text-pp-fg">
                      {estimate.vehicle.licensePlate && <span className="text-pp-accent">[<bdi dir="ltr">{estimate.vehicle.licensePlate}</bdi>]</span>}{' '}
                      {estimate.vehicle.year ? `${estimate.vehicle.year} ` : ''}
                      {estimate.vehicle.make} {estimate.vehicle.model}
                    </p>
                    {estimate.odometerIn && (
                      <p className="text-sm text-pp-fg-soft">{t.rich('insurance.detail.odometer', { number: formatting.formatQuantity(estimate.odometerIn), distance: (chunks) => <bdi>{chunks}</bdi> })}</p>
                    )}
                  </div>
                ) : (
                  <p className="text-pp-fg-muted">{t('insurance.detail.noVehicle')}</p>
                )}
              </div>
            </div>
            {(estimate.incidentDescription || canEditDescription) && (
              <div className="mt-4 pt-4 border-t border-pp-border">
                <h3 className="text-sm font-medium text-pp-fg-muted mb-1 flex items-center justify-between">
                  {estimate.estimateType === 'direct' ? t('insurance.detail.notes') : t('insurance.detail.incidentDescription')}
                  {canEditDescription && !editingDescription && (
                    <button
                      onClick={() => {
                        setDescriptionValue(estimate.incidentDescription || '')
                        setEditingDescription(true)
                      }}
                      className="min-h-[44px] xl:min-h-0 px-2 text-xs text-pp-accent hover:text-pp-accent-hover"
                    >
                      {estimate.incidentDescription ? t('insurance.detail.action.edit') : t('insurance.detail.action.add')}
                    </button>
                  )}
                </h3>
                {editingDescription ? (
                  <div className="space-y-2">
                    <textarea
                      value={descriptionValue}
                      onChange={(e) => setDescriptionValue(e.target.value)}
                      className="w-full px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded text-sm focus:outline-none focus:ring-2 focus:ring-pp-ring placeholder:text-pp-fg-muted"
                      rows={3}
                      placeholder={estimate.estimateType === 'direct' ? t('insurance.detail.enterNotes') : t('insurance.detail.describeIncident')}
                    />
                    <div className="flex gap-2">
                      <button
                        onClick={handleSaveDescription}
                        disabled={processing}
                        className="min-h-[44px] xl:min-h-0 px-3 py-1 bg-pp-primary text-pp-primary-fg rounded text-sm hover:bg-pp-primary-hover disabled:opacity-50"
                      >
                        {t('insurance.detail.action.save')}
                      </button>
                      <button
                        onClick={() => setEditingDescription(false)}
                        className="min-h-[44px] xl:min-h-0 px-3 py-1 border border-pp-border-strong text-pp-fg-soft rounded text-sm hover:bg-pp-surface-2"
                      >
                        {t('insurance.detail.action.cancel')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-pp-fg-soft">{estimate.incidentDescription || <span className="text-pp-fg-muted">{t('insurance.detail.noDescription')}</span>}</p>
                )}
              </div>
            )}
          </div>

          {/* E25: Apply Template - only for draft estimates */}
          {estimate.status === 'draft' && templates.length > 0 && (
            <div className="bg-pp-info-soft border border-pp-info rounded p-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h3 className="font-medium text-pp-info">{t('insurance.detail.template.title')}</h3>
                  <p className="text-sm text-pp-info">{t('insurance.detail.template.help')}</p>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    onChange={(e) => {
                      if (e.target.value) {
                        handleApplyTemplate(e.target.value)
                        e.target.value = ''
                      }
                    }}
                    disabled={applyingTemplate}
                    className="min-h-[44px] xl:min-h-0 w-full sm:w-auto px-3 py-2 border border-pp-border-strong rounded bg-pp-surface text-pp-fg text-sm focus:outline-none focus:ring-2 focus:ring-pp-ring"
                  >
                    <option value="">{t('insurance.detail.template.select')}</option>
                    {templates.map((template) => (
                      <option key={template.id} value={template.id}>
                        {t('insurance.detail.template.option', { name: template.name, ...countValues((template.itemsTemplate as unknown[]).length) })}
                      </option>
                    ))}
                  </select>
                  {applyingTemplate && (
                    <span className="text-sm text-pp-info">{t('insurance.detail.template.applying')}</span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Services Section */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="p-4 border-b border-pp-border flex flex-wrap justify-between items-center gap-2 bg-pp-surface">
              <h3 className="font-medium text-pp-fg flex items-center gap-2">
                <Wrench size={18} />
                {t('insurance.detail.services.title')}
              </h3>
              {canEdit && (
                <button
                  onClick={() => setShowServiceForm(!showServiceForm)}
                  className="min-h-[44px] xl:min-h-0 text-sm text-pp-accent hover:text-pp-accent-hover flex items-center gap-1"
                >
                  <Plus size={16} />
                  {t('insurance.detail.services.add')}
                </button>
              )}
            </div>

            {showServiceForm && (
              <div className="p-4 bg-pp-surface-2 border-b border-pp-border">
                <form onSubmit={handleAddService} className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  <div className="md:col-span-2">
                    <LinkField
                      value={serviceFormData.serviceTypeId}
                      onChange={(value, option) => handleServiceTypeChange(value, option)}
                      fetchOptions={searchServiceTypes}
                      onCreateNew={(name) => {
                        setPendingServiceTypeName(name)
                        setShowServiceTypeModal(true)
                      }}
                      placeholder={t('insurance.detail.services.search')}
                      createLabel={t('insurance.detail.services.addType')}
                      displayValue={selectedServiceOption?.label || serviceFormData.description || ''}
                    />
                  </div>
                  <div>
                    <input
                      type="number"
                      step="0.25"
                      min="0"
                      placeholder={t('insurance.detail.services.hours')}
                      value={serviceFormData.hours}
                      onChange={(e) => setServiceFormData({ ...serviceFormData, hours: e.target.value })}
                      className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded text-sm placeholder:text-pp-fg-muted"
                      required
                    />
                  </div>
                  <div>
                    <input
                      type="number"
                      step={moneyInputStep(currency)}
                      min="0"
                      placeholder={t('insurance.detail.services.rate')}
                      value={serviceFormData.rate}
                      onChange={(e) => setServiceFormData({ ...serviceFormData, rate: e.target.value })}
                      className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded text-sm placeholder:text-pp-fg-muted"
                      required
                    />
                  </div>
                  <div className="md:col-span-4 flex gap-2">
                    <button
                      type="submit"
                      disabled={processing}
                      className="min-h-[44px] xl:min-h-0 px-3 py-1 bg-pp-primary text-pp-primary-fg rounded text-sm hover:bg-pp-primary-hover disabled:opacity-50"
                    >
                      {t('insurance.detail.action.add')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowServiceForm(false)
                        setSelectedServiceOption(null)
                      }}
                      className="min-h-[44px] xl:min-h-0 px-3 py-1 border border-pp-border-strong text-pp-fg-soft rounded text-sm hover:bg-pp-surface-2"
                    >
                      {t('insurance.detail.action.cancel')}
                    </button>
                  </div>
                </form>
              </div>
            )}

            <div className="overflow-x-auto max-h-[340px] overflow-y-auto">
            <table className="w-full text-xs sm:text-sm">
              <caption className="sr-only">{t('insurance.detail.services.caption')}</caption>
              <thead className="bg-pp-surface-2 sticky top-0 z-10">
                <tr>
                  <th scope="col" className="px-4 py-2 text-start text-xs sm:text-sm font-medium text-pp-fg-soft">{t('insurance.detail.services.service')}</th>
                  <th scope="col" className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-soft">{t('insurance.detail.services.hours')}</th>
                  <th scope="col" className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-soft">{t('insurance.detail.services.rate')}</th>
                  <th scope="col" className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-soft">{t('insurance.detail.columns.amount')}</th>
                  <th scope="col" className="px-4 py-2 text-center text-xs sm:text-sm font-medium text-pp-fg-soft">{t('insurance.detail.columns.status')}</th>
                  {showApprovedColumn && <th scope="col" className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-soft">{t('insurance.detail.columns.approved')}</th>}
                  {(canEdit || canReviewItems || canReviewUnreviewedOnly) && <th scope="col" className="px-4 py-2 w-10"><span className="sr-only">{t('insurance.detail.columns.actions')}</span></th>}
                </tr>
              </thead>
              <tbody>
                {estimate.items.filter(i => i.itemType === 'service').length === 0 ? (
                  <tr>
                    <td colSpan={showApprovedColumn ? 7 : canEdit ? 6 : 5} className="px-4 py-4 text-center text-pp-fg-muted">
                      {t('insurance.detail.services.empty')}
                    </td>
                  </tr>
                ) : (
                  estimate.items.filter(i => i.itemType === 'service').map((item) => {
                    const pendingUpdate = itemReviewUpdates[item.id]
                    const currentStatus = pendingUpdate?.status || item.status
                    const isUnreviewedItem = item.status === 'requires_reinspection' || item.status === 'pending' || item.status === 'price_adjusted'
                    const canReviewThisItem = canReviewItems || (canReviewUnreviewedOnly && isUnreviewedItem)
                    return (
                    <tr key={item.id} className={`border-t border-pp-border ${canReviewUnreviewedOnly && isUnreviewedItem ? 'bg-pp-info-soft' : ''} ${item.convertedToWorkOrderId ? 'bg-pp-success-soft' : ''}`}>
                      <td className="px-4 py-2">
                        <div>
                          <div className="flex items-center gap-2">
                            {item.serviceType?.name || item.description || t('insurance.detail.services.service')}
                            {item.convertedToWorkOrderId && (
                              <span className="px-1.5 py-0.5 text-xs bg-pp-success-soft text-pp-success rounded">{t('insurance.detail.conversion.converted')}</span>
                            )}
                            {item.conversionSkippedReason && !item.convertedToWorkOrderId && (
                              <span className="px-1.5 py-0.5 text-xs bg-pp-warning-soft text-pp-warning rounded" title={item.conversionSkippedReason}>{t('insurance.detail.itemStatus.pending')}</span>
                            )}
                          </div>
                          {item.conversionSkippedReason && !item.convertedToWorkOrderId && (
                            <p className="text-xs text-pp-warning mt-1">{item.conversionSkippedReason}</p>
                          )}
                          {canReviewThisItem && (
                            <div className="mt-1">
                              <input
                                type="text"
                                placeholder={currentStatus === 'rejected' ? t('insurance.detail.review.rejectionPlaceholder') : t('insurance.detail.review.assessorNotesPlaceholder')}
                                defaultValue={item.assessorNotes || ''}
                                onChange={(e) => handleItemReviewChange(item.id, 'assessorNotes', e.target.value)}
                                onBlur={() => handleSaveItemReview(item.id)}
                                className={`w-full px-2 py-1 border rounded text-xs ${currentStatus === 'rejected' ? 'border-pp-danger bg-pp-danger-soft text-pp-fg' : 'border-pp-border-strong bg-pp-surface text-pp-fg'}`}
                              />
                            </div>
                          )}
                          {!canReviewThisItem && item.assessorNotes && (
                            <p className={`text-xs mt-1 ${item.status === 'rejected' ? 'text-pp-danger' : 'text-pp-info'}`}>
                              {t(item.status === 'rejected' ? 'insurance.detail.review.reason' : 'insurance.detail.review.note', { note: item.assessorNotes })}
                            </p>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-2 text-end">
                        {canEdit ? (
                          <input
                            key={`hours-${item.id}-${item.hours}`}
                            type="number"
                            step="0.25"
                            min="0"
                            defaultValue={parseFloat(item.hours || '0').toFixed(2)}
                            onBlur={(e) => {
                              if (!isValidPositiveNumber(e.target.value)) {
                                e.target.value = parseFloat(item.hours || '0').toFixed(2)
                                return
                              }
                              const newHours = parseFloat(e.target.value)
                              if (newHours !== parseFloat(item.hours || '0')) {
                                handleUpdateItem(item.id, { hours: newHours, rate: parseFloat(item.rate || '0') })
                              }
                            }}
                            className="w-20 px-2 py-1 border border-pp-border-strong bg-pp-surface text-pp-fg rounded text-end text-sm"
                          />
                        ) : (
                          <bdi>{formatting.formatQuantity(item.hours || '0', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</bdi>
                        )}
                      </td>
                      <td className="px-4 py-2 text-end">
                        {canEdit ? (
                          <input
                            key={`rate-${item.id}-${item.rate}`}
                            type="number"
                            step={moneyInputStep(currency)}
                            min="0"
                            defaultValue={moneyText(parseFloat(item.rate || '0'), currency)}
                            onBlur={(e) => {
                              if (!isValidPositiveNumber(e.target.value)) {
                                e.target.value = moneyText(parseFloat(item.rate || '0'), currency)
                                return
                              }
                              const newRate = parseFloat(e.target.value)
                              if (newRate !== parseFloat(item.rate || '0')) {
                                handleUpdateItem(item.id, { hours: parseFloat(item.hours || '0'), rate: newRate })
                              }
                            }}
                            className="w-24 px-2 py-1 border border-pp-border-strong bg-pp-surface text-pp-fg rounded text-end text-sm"
                          />
                        ) : (
                          <bdi>{displayMoney(parseFloat(item.rate || '0'), currency)}</bdi>
                        )}
                      </td>
                      <td className="px-4 py-2 text-end font-medium">
                        <bdi>{displayMoney(item.originalAmount, currency)}</bdi>
                      </td>
                      <td className="px-4 py-2 text-center">
                        {canReviewThisItem ? (
                          <select
                            value={currentStatus}
                            onChange={(e) => {
                              const newStatus = e.target.value
                              // Clear approvedAmount when switching to price_adjusted, set to original when approved
                              const approvedAmount = newStatus === 'approved' ? item.originalAmount :
                                                    newStatus === 'price_adjusted' ? '' : undefined
                              handleSaveItemReview(item.id, { status: newStatus, approvedAmount })
                            }}
                            className={`px-2 py-1 text-xs font-medium rounded border border-pp-border-strong ${itemStatusColors[currentStatus]}`}
                          >
                            {!Object.hasOwn(itemStatusKeys, currentStatus) && <option value={currentStatus}>{currentStatus}</option>}
                            {canReviewUnreviewedOnly ? (
                              <>
                                <option value="requires_reinspection">{t('insurance.detail.itemStatus.requires_reinspection')}</option>
                                <option value="approved">{t('insurance.detail.itemStatus.approved')}</option>
                                <option value="price_adjusted">{t('insurance.detail.itemStatus.price_adjusted')}</option>
                                <option value="rejected">{t('insurance.detail.itemStatus.rejected')}</option>
                              </>
                            ) : (
                              <>
                                <option value="pending">{t('insurance.detail.itemStatus.pending')}</option>
                                <option value="approved">{t('insurance.detail.itemStatus.approved')}</option>
                                <option value="price_adjusted">{t('insurance.detail.itemStatus.price_adjusted')}</option>
                                <option value="rejected">{t('insurance.detail.itemStatus.rejected')}</option>
                                <option value="requires_reinspection">{t('insurance.detail.itemStatus.requires_reinspection')}</option>
                              </>
                            )}
                          </select>
                        ) : (
                          <span className={`px-2 py-1 text-xs font-medium rounded-full ${itemStatusColors[item.status]}`}>
                            {itemStatusLabel(item.status)}
                          </span>
                        )}
                      </td>
                      {showApprovedColumn && (
                        <td className="px-4 py-2 text-end min-w-[140px]">
                          {canReviewThisItem && currentStatus === 'price_adjusted' && (
                            <div className="space-y-2">
                              <div className="flex items-center justify-end gap-1">
                                <input
                                  key={`markdown-${item.id}-${item.approvedAmount}`}
                                  type="number"
                                  step="1"
                                  min="0"
                                  max="100"
                                  placeholder="0"
                                  autoFocus={!item.approvedAmount}
                                  defaultValue={item.approvedAmount
                                    ? Number(formatting.formatQuantity(markdownPercent(item.approvedAmount, item.originalAmount), { maximumFractionDigits: 0 }))
                                    : ''
                                  }
                                  onChange={(e) => { editedApprovalInputs.current.add(e.currentTarget) }}
                                  onBlur={(e) => {
                                    if (!editedApprovalInputs.current.delete(e.currentTarget)) return
                                    const markdown = e.currentTarget.valueAsNumber
                                    if (!(markdown >= 0 && markdown <= 100)) return
                                    // The routes of the labour and of the parts store the amount at
                                    // the decimals of the currency, so the screen computes it the
                                    // same way: a markdown of 0 leaves 1.234 as 1.234.
                                    const newTotal = mulDivMoney(item.originalAmount, subMoney('100', amountTextOf(markdown), currency), '100', currency)
                                    // The guard compares with the approval that is
                                    // saved, not with the original: a markdown of
                                    // 0% after a saved markdown clears the
                                    // approval.
                                    if (moneyText(newTotal, currency) !== moneyText(item.approvedAmount || item.originalAmount, currency)) {
                                      handleSaveItemReview(item.id, { approvedAmount: newTotal })
                                    }
                                  }}
                                  className={`w-12 px-1 py-1 border rounded text-end text-xs ${!item.approvedAmount ? 'border-pp-danger bg-pp-danger-soft text-pp-fg' : 'border-pp-border-strong bg-pp-surface text-pp-fg'}`}
                                />
                                <span className="text-xs text-pp-fg-muted w-10">{t('insurance.detail.discountUnit')}</span>
                              </div>
                              <div className="flex items-center justify-end gap-1">
                                <input
                                  key={`amount-adj-${item.id}-${item.approvedAmount}`}
                                  type="number"
                                  step={moneyInputStep(currency)}
                                  min="0"
                                  placeholder="0"
                                  defaultValue={item.approvedAmount || ''}
                                  onBlur={(e) => {
                                    const newTotal = parseFloat(e.target.value) || 0
                                    // The guard compares with the approval that is
                                    // saved (review round 2, P2-8): leaving the
                                    // field without touching it never changes the
                                    // approval.
                                    if (newTotal > 0 && moneyText(newTotal, currency) !== moneyText(item.approvedAmount || item.originalAmount, currency)) {
                                      handleSaveItemReview(item.id, { approvedAmount: moneyText(newTotal, currency) })
                                    }
                                  }}
                                  className={`w-24 px-1 py-1 border rounded text-end text-xs ${!item.approvedAmount ? 'border-pp-danger bg-pp-danger-soft text-pp-fg' : 'border-pp-border-strong bg-pp-surface text-pp-fg'}`}
                                />
                                <span className="text-xs text-pp-fg-muted">{t('insurance.detail.columns.total')}</span>
                              </div>
                            </div>
                          )}
                          {(canReviewThisItem && currentStatus === 'approved') || (!canReviewThisItem && ['approved', 'price_adjusted'].includes(item.status)) ? (
                            <div className="text-end">
                              {item.status === 'price_adjusted' && item.approvedAmount && (
                                <span className="text-xs text-pp-warning block">
                                  {t('insurance.detail.discount', { number: formatting.formatQuantity(markdownPercent(item.approvedAmount, item.originalAmount), { maximumFractionDigits: 0 }) })}
                                </span>
                              )}
                              <span className="text-pp-success text-sm"><bdi>{displayMoney(item.approvedAmount || item.originalAmount, currency)}</bdi></span>
                            </div>
                          ) : null}
                        </td>
                      )}
                      {canEdit && (
                        <td className="px-4 py-2">
                          <button
                            onClick={() => setRemoveItemConfirm({ open: true, id: item.id })}
                            aria-label={item.serviceType?.name ? t('insurance.detail.services.remove', { name: item.serviceType.name }) : t('insurance.detail.services.removeUnnamed')}
                            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-danger hover:bg-pp-danger-soft rounded"
                          >
                            <Trash2 size={16} />
                          </button>
                        </td>
                      )}
                      {(canReviewItems || canReviewUnreviewedOnly) && !canEdit && <td className="px-4 py-2"></td>}
                    </tr>
                  )})
                )}
              </tbody>
            </table>
            </div>
          </div>

          {/* Parts Section */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="p-4 border-b border-pp-border flex flex-wrap justify-between items-center gap-2 bg-pp-surface">
              <div className="flex flex-wrap items-center gap-4">
                <h3 className="font-medium text-pp-fg flex items-center gap-2">
                  <FileText size={18} />
                  {t('insurance.detail.parts.title')}
                </h3>
                {/* Hold Stock checkbox - only show when editable */}
                {!['work_order_created', 'cancelled'].includes(estimate.status) && (
                  <label className="flex items-center gap-2 text-sm text-pp-fg-soft">
                    <input
                      type="checkbox"
                      checked={estimate.holdStock}
                      onChange={async (e) => {
                        const newHoldStock = e.target.checked
                        try {
                          const res = await fetch(`/api/insurance-estimates/${estimate.id}`, {
                            method: 'PUT',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ holdStock: newHoldStock }),
                          })
                          const data = await res.json()
                          if (!res.ok) {
                            // Show error message from API (e.g., insufficient stock)
                            toast.error(data.error || t('insurance.detail.feedback.updateStockHoldFailed'))
                            return
                          }
                          setEstimate({ ...estimate, holdStock: newHoldStock })
                          toast.success(newHoldStock ? t('insurance.detail.feedback.stockReserved') : t('insurance.detail.feedback.stockReleased'))
                        } catch {
                          toast.error(t('insurance.detail.feedback.updateStockHoldFailed'))
                        }
                      }}
                      className="w-4 h-4 rounded border-pp-border-strong text-pp-accent focus:ring-pp-ring"
                    />
                    <span>{t('insurance.detail.parts.reserve')}</span>
                    <span className="text-pp-fg-muted text-xs" title={t('insurance.detail.parts.reserveHelp')}>{t('insurance.detail.parts.reserveIndicator')}</span>
                  </label>
                )}
              </div>
              {canEdit && (
                <button
                  onClick={() => setShowPartForm(!showPartForm)}
                  className="min-h-[44px] xl:min-h-0 text-sm text-pp-accent hover:text-pp-accent-hover flex items-center gap-1"
                >
                  <Plus size={16} />
                  {t('insurance.detail.parts.add')}
                </button>
              )}
            </div>

            {showPartForm && (
              <div className="p-4 bg-pp-surface-2 border-b border-pp-border">
                <form onSubmit={handleAddPart} className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  <div className="md:col-span-2">
                    <LinkField
                      value={partFormData.itemId}
                      onChange={(value, option) => handleItemChange(value, option)}
                      fetchOptions={searchItems}
                      onCreateNew={(name) => {
                        setPendingItemName(name)
                        setShowItemModal(true)
                      }}
                      placeholder={t('insurance.detail.parts.search')}
                      createLabel={t('insurance.detail.parts.addItem')}
                      displayValue={selectedItemOption?.label || ''}
                    />
                  </div>
                  <div>
                    <input
                      type="number"
                      step="0.001"
                      min="0.001"
                      placeholder={t('insurance.detail.parts.quantity')}
                      value={partFormData.quantity}
                      onChange={(e) => setPartFormData({ ...partFormData, quantity: e.target.value })}
                      className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded text-sm placeholder:text-pp-fg-muted"
                      required
                    />
                  </div>
                  <div>
                    <input
                      type="number"
                      step={moneyInputStep(currency)}
                      min="0"
                      placeholder={t('insurance.detail.parts.unitPrice')}
                      value={partFormData.unitPrice}
                      onChange={(e) => setPartFormData({ ...partFormData, unitPrice: e.target.value })}
                      className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded text-sm placeholder:text-pp-fg-muted"
                      required
                    />
                  </div>
                  <div className="md:col-span-4 flex gap-2">
                    <button
                      type="submit"
                      disabled={processing}
                      className="min-h-[44px] xl:min-h-0 px-3 py-1 bg-pp-primary text-pp-primary-fg rounded text-sm hover:bg-pp-primary-hover disabled:opacity-50"
                    >
                      {t('insurance.detail.action.add')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowPartForm(false)
                        setSelectedItemOption(null)
                      }}
                      className="min-h-[44px] xl:min-h-0 px-3 py-1 border border-pp-border-strong text-pp-fg-soft rounded text-sm hover:bg-pp-surface-2"
                    >
                      {t('insurance.detail.action.cancel')}
                    </button>
                  </div>
                </form>
              </div>
            )}

            <div className="overflow-x-auto max-h-[340px] overflow-y-auto">
            <table className="w-full text-xs sm:text-sm">
              <caption className="sr-only">{t('insurance.detail.parts.caption')}</caption>
              <thead className="bg-pp-surface-2 sticky top-0 z-10">
                <tr>
                  <th scope="col" className="px-4 py-2 text-start text-xs sm:text-sm font-medium text-pp-fg-soft">{t('insurance.detail.parts.part')}</th>
                  <th scope="col" className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-soft">{t('insurance.detail.parts.quantity')}</th>
                  <th scope="col" className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-soft">{t('insurance.detail.parts.price')}</th>
                  <th scope="col" className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-soft">{t('insurance.detail.columns.total')}</th>
                  <th scope="col" className="px-4 py-2 text-center text-xs sm:text-sm font-medium text-pp-fg-soft">{t('insurance.detail.columns.status')}</th>
                  {showApprovedColumn && <th scope="col" className="px-4 py-2 text-end text-xs sm:text-sm font-medium text-pp-fg-soft">{t('insurance.detail.columns.approved')}</th>}
                  {(canEdit || canReviewItems || canReviewUnreviewedOnly) && <th scope="col" className="px-4 py-2 w-10"><span className="sr-only">{t('insurance.detail.columns.actions')}</span></th>}
                </tr>
              </thead>
              <tbody>
                {parts.length === 0 ? (
                  <tr>
                    <td colSpan={showApprovedColumn ? 7 : canEdit ? 6 : 5} className="px-4 py-4 text-center text-pp-fg-muted">
                      {t('insurance.detail.parts.empty')}
                    </td>
                  </tr>
                ) : (
                  parts.map((item) => {
                    const pendingUpdate = itemReviewUpdates[item.id]
                    const currentStatus = pendingUpdate?.status || item.status
                    const isUnreviewedItem = item.status === 'requires_reinspection' || item.status === 'pending' || item.status === 'price_adjusted'
                    const canReviewThisItem = canReviewItems || (canReviewUnreviewedOnly && isUnreviewedItem)
                    return (
                      <tr key={item.id} className={`border-t border-pp-border ${canReviewUnreviewedOnly && isUnreviewedItem ? 'bg-pp-info-soft' : ''} ${item.convertedToWorkOrderId ? 'bg-pp-success-soft' : ''}`}>
                        <td className="px-4 py-2">
                          <div>
                            <div className="flex items-center gap-2">
                              {item.item ? formatItemLabel(item.item, businessType) : (item.partName || t('insurance.detail.parts.part'))}
                              {item.convertedToWorkOrderId && (
                                <span className="px-1.5 py-0.5 text-xs bg-pp-success-soft text-pp-success rounded">{t('insurance.detail.conversion.converted')}</span>
                              )}
                              {item.conversionSkippedReason && !item.convertedToWorkOrderId && (
                                <span className="px-1.5 py-0.5 text-xs bg-pp-warning-soft text-pp-warning rounded" title={item.conversionSkippedReason}>{t('insurance.detail.itemStatus.pending')}</span>
                              )}
                            </div>
                            {item.conversionSkippedReason && !item.convertedToWorkOrderId && (
                              <p className="text-xs text-pp-warning mt-1">{item.conversionSkippedReason}</p>
                            )}
                            {canReviewThisItem && (
                              <div className="mt-1">
                                <input
                                  type="text"
                                  placeholder={currentStatus === 'rejected' ? t('insurance.detail.review.rejectionPlaceholder') : t('insurance.detail.review.assessorNotesPlaceholder')}
                                  defaultValue={item.assessorNotes || ''}
                                  onChange={(e) => handleItemReviewChange(item.id, 'assessorNotes', e.target.value)}
                                  onBlur={() => handleSaveItemReview(item.id)}
                                  className={`w-full px-2 py-1 border rounded text-xs ${currentStatus === 'rejected' ? 'border-pp-danger bg-pp-danger-soft text-pp-fg' : 'border-pp-border-strong bg-pp-surface text-pp-fg'}`}
                                />
                              </div>
                            )}
                            {!canReviewThisItem && item.assessorNotes && (
                              <p className={`text-xs mt-1 ${item.status === 'rejected' ? 'text-pp-danger' : 'text-pp-info'}`}>
                                {t(item.status === 'rejected' ? 'insurance.detail.review.reason' : 'insurance.detail.review.note', { note: item.assessorNotes })}
                              </p>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-2 text-end">
                          {canEdit ? (
                            <Input
                              key={`qty-${item.id}-${item.quantity}`}
                              type="number"
                              step="0.001"
                              min="0.001"
                              defaultValue={item.quantity ?? '0'}
                              onBlur={(e) => {
                                if (!isValidQuantity(e.target.value)) {
                                  e.target.value = item.quantity ?? '0'
                                  return
                                }
                                const newQty = parseFloat(e.target.value)
                                if (newQty !== parseFloat(item.quantity || '0')) {
                                  handleUpdateItem(item.id, { quantity: newQty, unitPrice: parseFloat(item.unitPrice || '0') })
                                }
                              }}
                              className="w-24 min-h-[44px] xl:min-h-0 px-2 py-1 border border-pp-border-strong bg-pp-surface text-pp-fg rounded text-end text-sm"
                            />
                          ) : (
                            <bdi dir="ltr">{formatting.formatQuantity(item.quantity ?? '0')}</bdi>
                          )}
                        </td>
                        <td className="px-4 py-2 text-end">
                          {canEdit ? (
                            <input
                              key={`price-${item.id}-${item.unitPrice}`}
                              type="number"
                              step={moneyInputStep(currency)}
                              min="0"
                              defaultValue={moneyText(parseFloat(item.unitPrice || '0'), currency)}
                              onBlur={(e) => {
                                if (!isValidPositiveNumber(e.target.value)) {
                                  e.target.value = moneyText(parseFloat(item.unitPrice || '0'), currency)
                                  return
                                }
                                const newPrice = parseFloat(e.target.value)
                                if (newPrice !== parseFloat(item.unitPrice || '0')) {
                                  handleUpdateItem(item.id, { quantity: parseFloat(item.quantity || '0'), unitPrice: newPrice })
                                }
                              }}
                              className="w-24 px-2 py-1 border border-pp-border-strong bg-pp-surface text-pp-fg rounded text-end text-sm"
                            />
                          ) : (
                            <bdi>{displayMoney(parseFloat(item.unitPrice || '0'), currency)}</bdi>
                          )}
                        </td>
                        <td className="px-4 py-2 text-end font-medium">
                          <bdi>{displayMoney(item.originalAmount, currency)}</bdi>
                        </td>
                        <td className="px-4 py-2 text-center">
                          {canReviewThisItem ? (
                            <select
                              value={currentStatus}
                              onChange={(e) => {
                                const newStatus = e.target.value
                                const approvedAmount = newStatus === 'approved' ? item.originalAmount :
                                                      newStatus === 'price_adjusted' ? '' : undefined
                                handleSaveItemReview(item.id, { status: newStatus, approvedAmount })
                              }}
                              className={`px-2 py-1 text-xs font-medium rounded border border-pp-border-strong ${itemStatusColors[currentStatus]}`}
                            >
                              {!Object.hasOwn(itemStatusKeys, currentStatus) && <option value={currentStatus}>{currentStatus}</option>}
                              {canReviewUnreviewedOnly ? (
                                <>
                                  <option value="requires_reinspection">{t('insurance.detail.itemStatus.requires_reinspection')}</option>
                                  <option value="approved">{t('insurance.detail.itemStatus.approved')}</option>
                                  <option value="price_adjusted">{t('insurance.detail.itemStatus.price_adjusted')}</option>
                                  <option value="rejected">{t('insurance.detail.itemStatus.rejected')}</option>
                                </>
                              ) : (
                                <>
                                  <option value="pending">{t('insurance.detail.itemStatus.pending')}</option>
                                  <option value="approved">{t('insurance.detail.itemStatus.approved')}</option>
                                  <option value="price_adjusted">{t('insurance.detail.itemStatus.price_adjusted')}</option>
                                  <option value="rejected">{t('insurance.detail.itemStatus.rejected')}</option>
                                  <option value="requires_reinspection">{t('insurance.detail.itemStatus.requires_reinspection')}</option>
                                </>
                              )}
                            </select>
                          ) : (
                            <span className={`px-2 py-1 text-xs font-medium rounded-full ${itemStatusColors[item.status]}`}>
                              {itemStatusLabel(item.status)}
                            </span>
                          )}
                        </td>
                        {showApprovedColumn && (
                          <td className="px-4 py-2 text-end min-w-[140px]">
                            {canReviewThisItem && currentStatus === 'price_adjusted' && (
                              <div className="space-y-2">
                                <div className="flex items-center justify-end gap-1">
                                  <input
                                    key={`markdown-part-${item.id}-${item.approvedAmount}`}
                                    type="number"
                                    step="1"
                                    min="0"
                                    max="100"
                                    placeholder="0"
                                    autoFocus={!item.approvedAmount}
                                    defaultValue={item.approvedAmount
                                      ? Math.round((1 - parseFloat(item.approvedAmount) / parseFloat(item.originalAmount)) * 100)
                                      : ''
                                    }
                                    onChange={(e) => { editedApprovalInputs.current.add(e.currentTarget) }}
                                    onBlur={(e) => {
                                      if (!editedApprovalInputs.current.delete(e.currentTarget)) return
                                      const markdown = e.currentTarget.valueAsNumber
                                      if (!(markdown >= 0 && markdown <= 100)) return
                                      // The route of the parts stores the amount at the decimals of
                                      // the currency, so the screen computes it the same way: a
                                      // markdown of 0 leaves 1.234 as 1.234.
                                      const newTotal = mulDivMoney(item.originalAmount, subMoney('100', amountTextOf(markdown), currency), '100', currency)
                                      // The guard compares with the approval that is
                                      // saved, not with the original: a markdown of
                                      // 0% after a saved markdown clears the
                                      // approval.
                                      if (moneyText(newTotal, currency) !== moneyText(item.approvedAmount || item.originalAmount, currency)) {
                                        handleSaveItemReview(item.id, { approvedAmount: newTotal })
                                      }
                                    }}
                                    className={`w-12 px-1 py-1 border rounded text-end text-xs ${!item.approvedAmount ? 'border-pp-danger bg-pp-danger-soft text-pp-fg' : 'border-pp-border-strong bg-pp-surface text-pp-fg'}`}
                                  />
                                  <span className="text-xs text-pp-fg-muted w-10">{t('insurance.detail.discountUnit')}</span>
                                </div>
                                <div className="flex items-center justify-end gap-1">
                                  <input
                                    key={`price-adj-${item.id}-${item.approvedAmount}`}
                                    type="number"
                                    step={moneyInputStep(currency)}
                                    min="0"
                                    placeholder="0"
                                    defaultValue={item.approvedAmount
                                      ? moneyText(mulDivMoney(item.approvedAmount, '1', item.quantity || '1', currency), currency)
                                      : ''
                                    }
                                    onChange={(e) => { editedApprovalInputs.current.add(e.currentTarget) }}
                                    onBlur={(e) => {
                                      if (!editedApprovalInputs.current.delete(e.currentTarget)) return
                                      const newPrice = e.currentTarget.valueAsNumber
                                      if (!Number.isFinite(newPrice) || newPrice <= 0) return
                                      const qty = parseFloat(item.quantity || '1')
                                      const newTotal = moneyText(
                                        mulMoney(amountTextOf(newPrice), amountTextOf(qty), currency),
                                        currency,
                                      )
                                      // The guard compares with the approval that is
                                      // saved (review round 2, P2-8): leaving the
                                      // field without touching it never changes the
                                      // approval.
                                      if (compareMoney(newTotal, '0', currency) > 0 &&
                                          newTotal !== moneyText(item.approvedAmount || item.originalAmount, currency)) {
                                        handleSaveItemReview(item.id, { approvedAmount: newTotal })
                                      }
                                    }}
                                    className={`w-20 px-1 py-1 border rounded text-end text-xs ${!item.approvedAmount ? 'border-pp-danger bg-pp-danger-soft text-pp-fg' : 'border-pp-border-strong bg-pp-surface text-pp-fg'}`}
                                  />
                                  <span className="text-xs text-pp-fg-muted w-6">{t('insurance.detail.parts.perUnit')}</span>
                                </div>
                              </div>
                            )}
                            {(canReviewThisItem && currentStatus === 'approved') || (!canReviewThisItem && ['approved', 'price_adjusted'].includes(item.status)) ? (
                              <div className="text-end">
                                {item.status === 'price_adjusted' && item.approvedAmount && (
                                  <span className="text-xs text-pp-warning block">
                                    {t('insurance.detail.discount', { number: Math.round((1 - parseFloat(item.approvedAmount) / parseFloat(item.originalAmount)) * 100) })}
                                  </span>
                                )}
                                <span className="text-pp-success text-sm"><bdi>{displayMoney(item.approvedAmount || item.originalAmount, currency)}</bdi></span>
                              </div>
                            ) : null}
                          </td>
                        )}
                        {canEdit && (
                          <td className="px-4 py-2">
                            <button
                              onClick={() => setRemoveItemConfirm({ open: true, id: item.id })}
                              aria-label={item.item?.name ? t('insurance.detail.parts.remove', { name: item.item.name }) : t('insurance.detail.parts.removeUnnamed')}
                              className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-danger hover:bg-pp-danger-soft rounded"
                            >
                              <Trash2 size={16} />
                            </button>
                          </td>
                        )}
                        {(canReviewItems || canReviewUnreviewedOnly) && !canEdit && <td className="px-4 py-2"></td>}
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
            </div>
          </div>

          {/* Insurance Remarks - Insurance Only */}
          {isInsuranceEstimate && estimate.insuranceRemarks && (
            <div className="bg-pp-warning-soft border border-pp-warning rounded p-4">
              <h3 className="font-medium text-pp-warning mb-2">{t('insurance.detail.review.insuranceRemarks')}</h3>
              <p className="text-pp-warning whitespace-pre-wrap">{estimate.insuranceRemarks}</p>
            </div>
          )}
        </div>

        {/* Right Column */}
        <div className="space-y-6 min-w-0">
          {/* Assessor Details Card - Insurance Only */}
          {isInsuranceEstimate && (
            <div className="bg-pp-surface rounded border border-pp-border p-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-medium text-pp-fg flex items-center gap-2">
                  <User size={16} />
                  {t('insurance.detail.assessor.title')}
                </h3>
                {canEditAssessor && !editingAssessor && (
                  <button
                    onClick={() => setEditingAssessor(true)}
                    className="min-h-[44px] xl:min-h-0 px-2 text-xs text-pp-accent hover:text-pp-accent-hover"
                  >
                    {estimate.assessorName ? t('insurance.detail.action.edit') : t('insurance.detail.action.add')}
                  </button>
                )}
              </div>

              {editingAssessor ? (
                <div className="space-y-2">
                  <select
                    value={assessorForm.assessorId}
                    onChange={(e) => handleAssessorSelect(e.target.value)}
                    className="w-full min-h-[44px] xl:min-h-0 px-2 py-1.5 border border-pp-border-strong bg-pp-surface text-pp-fg rounded text-sm"
                  >
                    <option value="">{t('insurance.detail.assessor.new')}</option>
                    {assessors
                      .filter(a => !estimate.insuranceCompany?.id || a.insuranceCompanyId === estimate.insuranceCompany.id || !a.insuranceCompanyId)
                      .map(a => (
                        <option key={a.id} value={a.id}>{a.name}</option>
                      ))
                    }
                  </select>
                  <input
                    ref={assessorNameInputRef}
                    type="text"
                    value={assessorForm.assessorName}
                    onChange={(e) => setAssessorForm({ ...assessorForm, assessorName: e.target.value })}
                    placeholder={t('insurance.detail.assessor.nameRequired')}
                    className="w-full min-h-[44px] xl:min-h-0 px-2 py-1.5 border border-pp-border-strong bg-pp-surface text-pp-fg rounded text-sm placeholder:text-pp-fg-muted"
                  />
                  <input
                    type="tel"
                    value={assessorForm.assessorPhone}
                    onChange={(e) => setAssessorForm({ ...assessorForm, assessorPhone: e.target.value })}
                    placeholder={t('insurance.detail.assessor.phone')}
                    className="w-full min-h-[44px] xl:min-h-0 px-2 py-1.5 border border-pp-border-strong bg-pp-surface text-pp-fg rounded text-sm placeholder:text-pp-fg-muted"
                  />
                  <input
                    type="email"
                    value={assessorForm.assessorEmail}
                    onChange={(e) => setAssessorForm({ ...assessorForm, assessorEmail: e.target.value })}
                    placeholder={t('insurance.detail.assessor.email')}
                    className="w-full min-h-[44px] xl:min-h-0 px-2 py-1.5 border border-pp-border-strong bg-pp-surface text-pp-fg rounded text-sm placeholder:text-pp-fg-muted"
                  />
                  <div className="flex gap-2">
                    <button
                      onClick={handleSaveAssessor}
                      disabled={processing || !assessorForm.assessorName}
                      className="min-h-[44px] xl:min-h-0 flex-1 px-2 py-1.5 bg-pp-primary text-pp-primary-fg text-xs rounded hover:bg-pp-primary-hover disabled:opacity-50"
                    >
                      {assessorForm.assessorId ? t('insurance.detail.action.save') : t('insurance.detail.assessor.saveAndCreate')}
                    </button>
                    <button
                      onClick={() => {
                        setEditingAssessor(false)
                        setAssessorForm({
                          assessorId: estimate.assessorId || '',
                          assessorName: estimate.assessorName || '',
                          assessorPhone: estimate.assessorPhone || '',
                          assessorEmail: estimate.assessorEmail || '',
                        })
                      }}
                      className="min-h-[44px] xl:min-h-0 px-2 py-1.5 border border-pp-border-strong text-pp-fg-soft text-xs rounded hover:bg-pp-surface-2"
                    >
                      {t('insurance.detail.action.cancel')}
                    </button>
                  </div>
                </div>
              ) : (
                estimate.assessorName ? (
                  <div className="text-sm space-y-1">
                    <p className="font-medium text-pp-fg flex items-center gap-1">
                      <User size={12} />
                      {estimate.assessorName}
                    </p>
                    {estimate.assessorPhone && (
                      <p className="text-pp-fg-soft flex items-center gap-1">
                        <Phone size={12} />
                        <bdi dir="ltr">{estimate.assessorPhone}</bdi>
                      </p>
                    )}
                    {estimate.assessorEmail && (
                      <p className="text-pp-fg-soft flex items-center gap-1">
                        <Mail size={12} />
                        <bdi dir="ltr">{estimate.assessorEmail}</bdi>
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-sm text-pp-fg-muted">{t('insurance.detail.assessor.empty')}</p>
                )
              )}
            </div>
          )}

          {/* Insurance Details Card - Insurance Only */}
          {isInsuranceEstimate && (
            <div className="bg-pp-surface rounded border border-pp-border p-4">
              <h3 className="font-medium text-pp-fg mb-3 flex items-center gap-2">
                <Building2 size={16} />
                {t('insurance.detail.insuranceDetails')}
              </h3>
              <div className="space-y-2 text-sm">
                <div>
                  <label className="text-pp-fg-muted">{t('insurance.detail.company')}</label>
                  <p className="font-medium text-pp-fg">
                    {estimate.insuranceCompany?.name || <span className="text-pp-fg-muted">{t('insurance.detail.companyNotSelected')}</span>}
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-pp-fg-muted">{t('insurance.detail.policyNumber')}</label>
                    <p className="font-medium text-pp-fg">{estimate.policyNumber ? <bdi dir="ltr">{estimate.policyNumber}</bdi> : '-'}</p>
                  </div>
                  <div>
                    <label className="text-pp-fg-muted">{t('insurance.detail.claimNumber')}</label>
                    <p className="font-medium text-pp-fg">{estimate.claimNumber ? <bdi dir="ltr">{estimate.claimNumber}</bdi> : '-'}</p>
                  </div>
                </div>
                <div>
                  <label className="text-pp-fg-muted">{t('insurance.detail.incidentDate')}</label>
                  <p className="font-medium text-pp-fg">
                    {estimate.incidentDate ? formatting.formatCivilDate(estimate.incidentDate) : '-'}
                  </p>
                </div>
                <div>
                  <label className="text-pp-fg-muted">{t('insurance.detail.odometerIn')}</label>
                  <p className="font-medium text-pp-fg">
                    {estimate.odometerIn ? t.rich('insurance.detail.distance', { number: formatting.formatCount(estimate.odometerIn), distance: (chunks) => <bdi>{chunks}</bdi> }) : '-'}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Estimate Summary */}
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <h3 className="font-medium text-pp-fg mb-4">{t('insurance.detail.summary.title')}</h3>

            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-pp-fg-muted">{t('insurance.detail.summary.serviceCount', { number: formatInteger(estimate.items.filter(i => i.itemType === 'service').length) })}</span>
                <span className="tabular-nums"><bdi>{formatCurrencyWithSymbol(sumMoney(estimate.items.filter(i => i.itemType === 'service').map(i => i.originalAmount), currency), currency, moneyLocale)}</bdi></span>
              </div>
              <div className="flex justify-between">
                <span className="text-pp-fg-muted">{t('insurance.detail.summary.partCount', { number: formatInteger(estimate.items.filter(i => i.itemType === 'part').length) })}</span>
                <span className="tabular-nums"><bdi>{formatCurrencyWithSymbol(sumMoney(estimate.items.filter(i => i.itemType === 'part').map(i => i.originalAmount), currency), currency, moneyLocale)}</bdi></span>
              </div>
              <div className="border-t border-pp-border pt-2 mt-2">
                <div className="flex justify-between font-medium text-pp-fg">
                  <span>{t('insurance.detail.summary.originalTotal')}</span>
                  <span className="tabular-nums"><bdi>{formatCurrencyWithSymbol(originalTotal, currency, moneyLocale)}</bdi></span>
                </div>
              </div>

              {compareMoney(approvedTotal, '0', currency) > 0 && (
                <>
                  <div className="border-t border-pp-border pt-2 mt-2">
                    <div className="flex justify-between text-pp-success font-medium">
                      <span>{t('insurance.detail.summary.approvedTotal')}</span>
                      <span className="tabular-nums"><bdi>{formatCurrencyWithSymbol(approvedTotal, currency, moneyLocale)}</bdi></span>
                    </div>
                    {variance && (
                      <div className="flex justify-between text-xs mt-1">
                        <span className="text-pp-fg-muted">{t('insurance.detail.summary.variance')}</span>
                        <span className={compareMoney(variance ?? '0', '0', currency) < 0 ? 'text-pp-danger' : 'text-pp-success'}>
                          {compareMoney(variance ?? '0', '0', currency) > 0 ? '+' : ''}{formatting.formatQuantity(variance ?? '0', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%
                        </span>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Item Status Breakdown */}
          {estimate.items.length > 0 && (
            <div className="bg-pp-surface rounded border border-pp-border p-4">
              <h3 className="font-medium text-pp-fg mb-3">{t('insurance.detail.summary.itemStatus')}</h3>
              <div className="space-y-2 text-sm">
                {['pending', 'approved', 'price_adjusted', 'rejected', 'requires_reinspection'].map(status => {
                  const count = estimate.items.filter(i => i.status === status).length
                  if (count === 0) return null
                  return (
                    <div key={status} className="flex justify-between items-center">
                      <span className={`px-2 py-0.5 text-xs rounded-full ${itemStatusColors[status]}`}>
                        {itemStatusLabel(status)}
                      </span>
                      <span className="text-pp-fg-soft">{t('insurance.detail.summary.itemCount', countValues(count))}</span>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* E23: Photo Attachments */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="p-4 border-b border-pp-border flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ImageIcon size={20} className="text-pp-fg-muted" />
                <h3 className="font-medium text-pp-fg">{t('insurance.detail.attachments.title')}</h3>
                {attachments.length > 0 && (
                  <span className="text-xs bg-pp-info-soft text-pp-info px-2 py-0.5 rounded-full font-medium">
                    {attachments.length}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => setShowAttachmentBrowser(true)}
                  className="min-h-[44px] xl:min-h-0 flex items-center gap-1 px-3 py-1.5 text-sm border border-pp-border-strong text-pp-fg-soft rounded cursor-pointer hover:bg-pp-surface-2"
                >
                  <FolderSearch size={16} />
                  {t('insurance.detail.attachments.browse')}
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,application/pdf"
                  multiple
                  onChange={handleAttachmentUpload}
                  className="hidden"
                  id="attachment-upload"
                />
                <label
                  htmlFor="attachment-upload"
                  className={`min-h-[44px] xl:min-h-0 flex items-center gap-1 px-3 py-1.5 text-sm border border-pp-border-strong text-pp-fg-soft rounded cursor-pointer hover:bg-pp-surface-2 ${
                    uploadingAttachment ? 'opacity-50 cursor-not-allowed' : ''
                  }`}
                >
                  <Upload size={16} />
                  {uploadingAttachment ? t('insurance.detail.attachments.uploading') : t('insurance.detail.attachments.upload')}
                </label>
              </div>
            </div>
            <div className="p-4">
              {attachments.length === 0 ? (
                <p className="text-sm text-pp-fg-muted text-center py-4">
                  {t('insurance.detail.attachments.empty')}
                </p>
              ) : (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  {attachments.map((attachment, index) => (
                    <div key={attachment.id} className="relative group">
                      <button
                        onClick={() => openViewer(
                          attachments.map((a) => ({ ...a, contentUrl: attachmentUrlOf(a) ?? '' })),
                          index
                        )}
                        className="w-full text-start"
                      >
                        {attachment.fileType.startsWith('image/') ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={attachmentUrlOf(attachment) ?? undefined}
                            alt={attachment.fileName}
                            className="w-full h-32 object-cover rounded border border-pp-border hover:opacity-90 cursor-pointer"
                          />
                        ) : (
                          <div className="flex items-center justify-center w-full h-32 bg-pp-surface-2 rounded border border-pp-border hover:bg-pp-surface-3 cursor-pointer">
                            <FileText size={32} className="text-pp-fg-muted" />
                          </div>
                        )}
                      </button>
                      <button
                        onClick={() => handleDeleteAttachment(attachment.id)}
                        className="absolute top-1 end-1 p-1 bg-pp-danger text-pp-primary-fg rounded-full opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity hover:bg-pp-danger"
                        title={t('insurance.detail.attachments.delete')}
                        aria-label={t('insurance.detail.attachments.deleteNamed', { name: attachment.fileName })}
                      >
                        <X size={14} />
                      </button>
                      <p className="mt-1 text-xs text-pp-fg-muted truncate" title={attachment.fileName}>
                        {attachment.fileName}
                      </p>
                      {attachment.category && (
                        <span className="inline-block mt-0.5 px-1.5 py-0.5 bg-pp-info-soft text-pp-info text-xs rounded">
                          {attachment.category}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Revision History */}
          {estimate.revisions.length > 0 && (
            <div className="bg-pp-surface rounded border border-pp-border">
              <div className="p-4 flex flex-wrap items-center justify-between gap-2">
                <button
                  onClick={() => setShowRevisions(!showRevisions)}
                  className="min-h-[44px] xl:min-h-0 flex items-center gap-2 text-pp-fg"
                >
                  <h3 className="font-medium">{t('insurance.detail.revision.history')}</h3>
                  <span className="text-xs bg-pp-info-soft text-pp-info px-2 py-0.5 rounded-full font-medium">
                    {formatInteger(estimate.revisions.length)}
                  </span>
                  {showRevisions ? <ChevronUp size={20} /> : <ChevronDown size={20} />}
                </button>
                {/* E24: Compare button */}
                {estimate.revisions.length >= 2 && (
                  <button
                    onClick={() => setShowRevisionComparison(true)}
                    className="min-h-[44px] xl:min-h-0 px-3 py-1 text-sm text-pp-accent hover:bg-pp-accent-soft rounded"
                  >
                    {t('insurance.detail.revision.compare')}
                  </button>
                )}
              </div>

              {showRevisions && (
                <div className="border-t border-pp-border p-4">
                  <div className="relative">
                    {/* Timeline line */}
                    <div className="absolute start-3 top-2 bottom-2 w-0.5 bg-pp-border" />
                    <div className="space-y-4">
                      {estimate.revisions.map((rev, index) => (
                        <div key={rev.id} className="relative ps-8">
                          {/* Timeline dot */}
                          <div className={`absolute start-1.5 top-1.5 w-3 h-3 rounded-full border-2 ${
                            index === 0 ? 'bg-pp-accent border-pp-accent' : 'bg-pp-surface border-pp-border-strong'
                          }`} />
                          <div className="text-sm">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className={`font-semibold ${index === 0 ? 'text-pp-accent' : 'text-pp-fg-soft'}`}>
                                {t('insurance.detail.revision.shortNumber', { number: formatInteger(rev.revisionNumber) })}
                              </span>
                              <span className="text-pp-fg-muted">•</span>
                              <span className="text-pp-fg-muted">
                                {formatting.formatDateTime(rev.createdAt)}
                              </span>
                              {rev.changedByUser && (
                                <>
                                  <span className="text-pp-fg-muted">•</span>
                                  <span className="text-pp-fg-muted text-xs">{t('insurance.detail.revision.changedBy', { name: rev.changedByUser.fullName })}</span>
                                </>
                              )}
                            </div>
                            {rev.changeReason && (
                              <p className="text-pp-fg-soft mt-1 bg-pp-surface-2 px-2 py-1 rounded text-xs">
                                {rev.changeReason}
                              </p>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ===================== ACTIONS BAR ===================== */}
      <DetailPageActions actions={(() => {
        const a: ActionConfig[] = []
        const pendingCount = estimate.items.filter(i => i.status === 'pending').length

        // Left side actions
        if (canCancel) {
          a.push({
            key: 'cancel',
            label: t('insurance.detail.action.cancelEstimate'),
            variant: 'danger',
            position: 'left',
            disabled: processing,
            onClick: () => setShowCancellationModal(true),
          })
        }
        a.push({
          key: 'print',
          label: tPrint('action.print'),
          icon: <Printer size={14} />,
          variant: 'outline',
          position: 'left',
          onClick: openPrintPreview,
        })

        // Right side actions
        if (canMarkUnderReview) {
          a.push({
            key: 'assessor-visit',
            label: t('insurance.detail.action.assessorVisit'),
            icon: <User size={14} />,
            variant: 'warning',
            disabled: processing,
            onClick: handleAssessorVisit,
          })
        }
        if (canCompleteReview) {
          a.push({
            key: 'complete-review',
            label: t('insurance.detail.action.completeReview'),
            icon: <CheckCircle size={14} />,
            variant: 'primary',
            disabled: processing,
            onClick: () => setShowCompleteReviewModal(true),
          })
        }
        if ((canReviewItems || canReviewUnreviewedOnly) && pendingCount > 0) {
          a.push({
            key: 'approve-all',
            label: t('insurance.detail.action.approveAllCount', { number: formatInteger(pendingCount) }),
            icon: <CheckCircle size={14} />,
            variant: 'success',
            disabled: processing,
            onClick: () => handleBulkItemAction('approve'),
            confirmation: {
              title: t('insurance.detail.review.approveAllPending'),
              message: t('insurance.detail.review.approveAllMessage', countValues(pendingCount)),
              variant: 'default',
              confirmText: t('insurance.detail.action.approveAll'),
            },
          })
          a.push({
            key: 'reject-all',
            label: t('insurance.detail.action.rejectAllCount', { number: formatInteger(pendingCount) }),
            icon: <XCircle size={14} />,
            variant: 'danger',
            disabled: processing,
            onClick: () => handleBulkItemAction('reject'),
            confirmation: {
              title: t('insurance.detail.review.rejectAllPending'),
              message: t('insurance.detail.review.rejectAllMessage', countValues(pendingCount)),
              variant: 'danger',
              confirmText: t('insurance.detail.action.rejectAll'),
            },
          })
        }
        if (canSubmit) {
          a.push({
            key: 'submit',
            label: t('insurance.detail.action.submitToInsurance'),
            icon: <Send size={14} />,
            variant: 'primary',
            disabled: processing,
            onClick: handleSubmit,
            confirmation: {
              title: t('insurance.detail.action.submitEstimate'),
              message: t('insurance.detail.review.submitMessage', { estimateNo: estimate.estimateNo, company: String(estimate.insuranceCompany?.name) }),
              variant: 'default',
              confirmText: t('insurance.detail.action.submit'),
            },
          })
        }
        if (canConvert) {
          a.push({
            key: 'convert',
            label: estimate.status === 'work_order_created' ? t('insurance.detail.conversion.remainingCount', { number: formatInteger(remainingItemsToConvert) }) : t('insurance.detail.action.createWorkOrder'),
            icon: <Wrench size={14} />,
            variant: 'success',
            disabled: processing,
            onClick: handleConvert,
            confirmation: {
              title: estimate.status === 'work_order_created' ? t('insurance.detail.conversion.remainingTitle') : t('insurance.detail.conversion.title'),
              message: estimate.status === 'work_order_created'
                ? t('insurance.detail.conversion.remainingMessage')
                : t('insurance.detail.conversion.message', countValues(estimate.items.filter(i => ['approved', 'price_adjusted'].includes(i.status) && !i.convertedToWorkOrderId).length)),
              variant: 'default',
              confirmText: estimate.status === 'work_order_created' ? t('insurance.detail.conversion.remaining') : t('insurance.detail.action.createWorkOrder'),
            },
          })
        }

        return a
      })()} />

      {/* Modals */}
      <CancellationReasonModal
        isOpen={showCancellationModal}
        onClose={() => setShowCancellationModal(false)}
        onConfirm={handleCancel}
        title={t('insurance.detail.action.cancelEstimate')}
        itemName={t('insurance.detail.estimateNumber', { estimateNo: estimate.estimateNo })}
        processing={processing}
        documentType="estimate"
      />

      <StockAdjustmentModal
        isOpen={showStockAdjustmentModal}
        onClose={() => setShowStockAdjustmentModal(false)}
        onConfirm={handleStockAdjustmentConfirm}
        items={stockIssueItems}
        processing={processing}
      />

      <ConfirmModal
        isOpen={removeItemConfirm.open}
        onClose={() => setRemoveItemConfirm({ open: false, id: null })}
        onConfirm={handleRemoveItem}
        title={t('insurance.detail.action.removeItem')}
        message={t('insurance.detail.review.removeItemMessage')}
        confirmText={t('insurance.detail.action.remove')}
        variant="danger"
      />

      {completeReviewConfirm.status && (
        <ConfirmModal
          isOpen={completeReviewConfirm.open}
          onClose={() => setCompleteReviewConfirm({ open: false, status: '' })}
          onConfirm={() => {
            handleCompleteReview(completeReviewConfirm.status as 'approved' | 'partially_approved' | 'rejected')
            setCompleteReviewConfirm({ open: false, status: '' })
          }}
          title={t('insurance.detail.action.completeReview')}
          message={t('insurance.detail.review.completeMessage', { status: reviewStatusLabel(completeReviewConfirm.status) })}
          confirmText={t('insurance.detail.action.completeReview')}
          variant="warning"
        />
      )}

      <ServiceTypeModal
        isOpen={showServiceTypeModal}
        onClose={() => {
          setShowServiceTypeModal(false)
          setPendingServiceTypeName('')
        }}
        onCreated={(serviceType) => {
          // LinkField auto-refreshes
          setServiceTypes([...serviceTypes, serviceType])
          const option = {
            value: serviceType.id,
            label: serviceType.name,
            data: { defaultHours: serviceType.defaultHours, defaultRate: serviceType.defaultRate }
          }
          handleServiceTypeChange(serviceType.id, option)
        }}
        initialName={pendingServiceTypeName}
      />

      <ItemModal
        isOpen={showItemModal}
        onClose={() => {
          setShowItemModal(false)
          setPendingItemName('')
        }}
        onCreated={(item) => {
          // LinkField auto-refreshes
          fetchItems()
          const option = {
            value: item.id,
            label: item.name,
            data: { sellingPrice: item.sellingPrice }
          }
          handleItemChange(item.id, option)
        }}
        categories={categories}
        onCategoriesUpdated={fetchCategories}
        initialName={pendingItemName}
      />

      {/* Complete Review Modal */}
      <Modal
        isOpen={showCompleteReviewModal}
        onClose={() => {
          if (processing) return
          setShowCompleteReviewModal(false)
          setReviewRemarks('')
        }}
        title={t('insurance.detail.review.completeInsuranceReview')}
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="default"
              disabled={processing}
              onClick={() => {
                setShowCompleteReviewModal(false)
                setReviewRemarks('')
              }}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg-soft shadow-none hover:bg-pp-surface-2 active:bg-pp-surface-3"
            >
              {t('insurance.detail.action.cancel')}
            </Button>
            {(() => {
              const hasReinspection = estimate.items.some(i => i.status === 'requires_reinspection')
              const hasPending = estimate.items.some(i => i.status === 'pending')
              const cannotComplete = hasReinspection || hasPending
              const allApprovedOrAdjusted = estimate.items.every(i => ['approved', 'price_adjusted'].includes(i.status))
              const hasRejected = estimate.items.some(i => i.status === 'rejected')

              // Determine final status automatically
              const finalStatus = allApprovedOrAdjusted ? 'approved' :
                                 hasRejected ? 'partially_approved' : 'rejected'

              if (cannotComplete) return null

              // E2: Show appropriate button text and color based on actual final status
              const buttonConfig = {
                approved: { text: t('insurance.detail.action.approveAll'), color: 'bg-pp-success hover:bg-pp-success active:bg-pp-success' },
                partially_approved: { text: t('insurance.detail.review.markPartiallyApproved'), color: 'bg-pp-warning hover:bg-pp-warning active:bg-pp-warning' },
                rejected: { text: t('insurance.detail.action.rejectAll'), color: 'bg-pp-danger hover:bg-pp-danger active:bg-pp-danger' },
              }
              const config = buttonConfig[finalStatus as keyof typeof buttonConfig] || buttonConfig.approved

              return (
                <Button
                  type="button"
                  variant="default"
                  onClick={() => {
                    // One dialog at a time: the sheet of the review closes
                    // before the confirmation opens.
                    setShowCompleteReviewModal(false)
                    setCompleteReviewConfirm({ open: true, status: finalStatus })
                  }}
                  disabled={processing}
                  className={`h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-pp-primary-fg rounded disabled:opacity-50 flex items-center gap-2 ${config.color}`}
                >
                  <CheckCircle size={18} />
                  {processing ? t('insurance.detail.processing') : config.text}
                </Button>
              )
            })()}
          </div>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-pp-fg-soft">
            {t('insurance.detail.review.instructions')}
          </p>

          {/* Item Status Summary */}
          <div className="bg-pp-surface-2 rounded p-3">
            <h3 className="text-sm font-medium text-pp-fg-soft mb-2">{t('insurance.detail.review.summary')}</h3>
            <div className="grid grid-cols-2 gap-2 text-sm">
              <div className="flex justify-between">
                <span className="text-pp-success">{t('insurance.detail.review.summaryApproved')}</span>
                <span>{formatInteger(estimate.items.filter(i => i.status === 'approved').length)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-pp-warning">{t('insurance.detail.review.summaryAdjusted')}</span>
                <span>{formatInteger(estimate.items.filter(i => i.status === 'price_adjusted').length)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-pp-danger">{t('insurance.detail.review.summaryRejected')}</span>
                <span>{formatInteger(estimate.items.filter(i => i.status === 'rejected').length)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-pp-info">{t('insurance.detail.review.summaryReinspection')}</span>
                <span>{formatInteger(estimate.items.filter(i => i.status === 'requires_reinspection').length)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-pp-fg-soft">{t('insurance.detail.review.summaryPending')}</span>
                <span>{formatInteger(estimate.items.filter(i => i.status === 'pending').length)}</span>
              </div>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              {t('insurance.detail.review.remarksOptional')}
            </label>
            <textarea
              value={reviewRemarks}
              onChange={(e) => setReviewRemarks(e.target.value)}
              placeholder={t('insurance.detail.review.remarksPlaceholder')}
              rows={3}
              className="w-full px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded text-sm focus:outline-none focus:ring-2 focus:ring-pp-ring placeholder:text-pp-fg-muted"
            />
          </div>

          {(() => {
            const hasReinspection = estimate.items.some(i => i.status === 'requires_reinspection')
            const hasPending = estimate.items.some(i => i.status === 'pending')
            const cannotComplete = hasReinspection || hasPending

            if (cannotComplete) {
              return (
                <div className="bg-pp-warning-soft border border-pp-warning rounded p-4 text-center">
                  <AlertCircle className="mx-auto text-pp-warning mb-2" size={24} />
                  <p className="text-pp-warning font-medium">{t('insurance.detail.review.cannotComplete')}</p>
                  <p className="text-pp-warning text-sm mt-1">
                    {hasReinspection && t('insurance.detail.review.needsReinspection', countValues(estimate.items.filter(i => i.status === 'requires_reinspection').length))}
                    {hasPending && t('insurance.detail.review.stillPending', countValues(estimate.items.filter(i => i.status === 'pending').length))}
                    {t('insurance.detail.review.reviewAllFirst')}
                  </p>
                </div>
              )
            }
            return null
          })()}
        </div>
      </Modal>

      {/* Print Preview */}
      <PrintPreview
        isOpen={showPrintPreview}
        onClose={() => setShowPrintPreview(false)}
        documentType="estimate"
        title={printSnapshot?.title ?? ''}
        locale={printSnapshot?.locale}
        branchTimeZone={estimate.branchTimeZone}
        currencyCode={estimate.currencyCode}
      >
        <EstimateTemplate
          estimate={{
            estimateNo: estimate.estimateNo,
            estimateType: estimate.estimateType,
            status: estimate.status,
            createdAt: estimate.createdAt,
            incidentDate: estimate.incidentDate,
            incidentDescription: estimate.incidentDescription,
            policyNumber: estimate.policyNumber,
            claimNumber: estimate.claimNumber,
            assessorName: estimate.assessorName,
            insuranceRemarks: estimate.insuranceRemarks,
            originalSubtotal: estimate.originalSubtotal,
            originalTaxAmount: estimate.originalTaxAmount,
            originalTotal: estimate.originalTotal,
            approvedSubtotal: estimate.approvedSubtotal,
            approvedTaxAmount: estimate.approvedTaxAmount,
            approvedTotal: estimate.approvedTotal,
            customer: estimate.customer ? {
              name: estimate.customer.name,
              phone: estimate.customer.phone,
              email: null,
              address: null,
            } : null,
            vehicle: estimate.vehicle ? {
              make: estimate.vehicle.make,
              model: estimate.vehicle.model,
              year: estimate.vehicle.year,
              plateNumber: estimate.vehicle.licensePlate || '',
              color: null,
              vin: null,
            } : null,
            insuranceCompany: estimate.insuranceCompany,
            items: estimate.items.map(item => ({
              id: item.id,
              itemType: item.itemType,
              description: item.description,
              hours: item.hours ? parseFloat(item.hours) : null,
              rate: item.rate,
              partName: item.partName || item.item?.name || null,
              quantity: item.quantity ? parseFloat(item.quantity) : null,
              unitPrice: item.unitPrice,
              originalAmount: item.originalAmount,
              approvedAmount: item.approvedAmount,
              status: item.status,
            })),
          }}
          settings={DEFAULT_PRINT_SETTINGS.estimate}
          businessName={tenantName}
        />
      </PrintPreview>

      {/* E24: Revision Comparison Modal */}
      <RevisionComparisonModal
        isOpen={showRevisionComparison}
        onClose={() => setShowRevisionComparison(false)}
        revisions={estimate.revisions}
        estimateId={estimateId}
      />

      <AttachmentBrowserModal
        isOpen={showAttachmentBrowser}
        onClose={() => setShowAttachmentBrowser(false)}
        estimateId={estimateId}
        onLink={handleLinkAttachments}
      />

      {/* Comments & Activity */}
      {!isCreateMode && estimate && (
        <DocumentCommentsAndActivity
          documentType="insurance_estimate"
          documentId={estimateId}
          entityType="estimate"
        />
      )}
    </div>
  )
}
