'use client'

import { NoShowAttention } from '@/components/appointments/NoShowAttention'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useState, useEffect, useCallback, useRef } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { Plus, Pencil, Trash2, Car, ShoppingCart, Wrench, FileText, X, ExternalLink, Download, Upload } from 'lucide-react'
import { usePaginatedData } from '@/hooks'
import { FINAL_ATTEMPT_TIMEOUT_MS, STALE_REQUEST_RECOVERY_MS } from '@/hooks/usePaginatedData'
import { useFormatting } from '@/hooks/useFormatting'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { CustomerFormModal } from '@/components/modals'
import { ExportDialog } from '@/components/import-export/ExportDialog'
import { ImportWizard } from '@/components/import-export/ImportWizard'
import { useExport } from '@/hooks/useExport'
import { useImport } from '@/hooks/useImport'
import {
  Pagination,
  SectionCard,
  Field,
  FieldGrid,
  StatusBadge,
  LabelBadge,
  EmptyState,
  Button,
} from '@/components/ui'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { errorContractHeaders } from '@/lib/errors/contract'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { useErrorDisplay } from '@/lib/errors/adapter'

interface Customer {
  id: string
  name: string
  firstName: string | null
  lastName: string | null
  companyName: string | null
  email: string | null
  phone: string | null
  mobilePhone: string | null
  alternatePhone: string | null
  addressLine1: string | null
  addressLine2: string | null
  city: string | null
  state: string | null
  postalCode: string | null
  country: string | null
  useSameBillingAddress: boolean
  billingAddressLine1: string | null
  billingAddressLine2: string | null
  billingCity: string | null
  billingState: string | null
  billingPostalCode: string | null
  billingCountry: string | null
  taxId: string | null
  taxExempt: boolean
  businessType: 'individual' | 'company'
  creditLimit: string | null
  paymentTerms: string | null
  defaultPaymentMethod: string | null
  customerType: 'retail' | 'wholesale' | 'vip'
  referralSource: string | null
  marketingOptIn: boolean
  birthday: string | null
  notes: string | null
  specialInstructions: string | null
  driverLicenseNumber: string | null
  paymentTermsTemplateId: string | null
  createdAt: string
}

interface Vehicle {
  id: string
  make: string | null
  model: string | null
  year: number | null
  licensePlate: string | null
  vin: string | null
  color: string | null
}

interface Sale {
  id: string
  invoiceNo: string
  total: string
  status: string
  createdAt: string
}

interface WorkOrder {
  id: string
  orderNo: string
  status: string
  grandTotal: string
  createdAt: string
  vehiclePlate: string | null
}

interface Estimate {
  id: string
  estimateNo: string
  status: string
  grandTotal: string
  createdAt: string
}

type RelatedSectionKey = 'vehicles' | 'sales' | 'workOrders' | 'estimates'

const RELATED_SECTION_TIMEOUT_MS =
  STALE_REQUEST_RECOVERY_MS * 2 + FINAL_ATTEMPT_TIMEOUT_MS

interface RelatedData {
  customerId: string
  vehicles: Vehicle[]
  sales: Sale[]
  workOrders: WorkOrder[]
  estimates: Estimate[]
  loading: Record<RelatedSectionKey, boolean>
  failed: Record<RelatedSectionKey, boolean>
}

function relatedSectionUrl(key: RelatedSectionKey, customerId: string): string {
  const path = {
    vehicles: '/api/vehicles',
    sales: '/api/sales',
    workOrders: '/api/work-orders',
    estimates: '/api/insurance-estimates',
  }[key]
  return `${path}?customerId=${customerId}&all=true`
}

// Customer type badge colors
const customerTypeColors: Record<string, 'gray' | 'blue' | 'purple'> = {
  retail: 'gray',
  wholesale: 'blue',
  vip: 'purple',
}

export default function CustomersPage() {
  const t = useTranslations('sales')
  const tErrors = useTranslations('errors')
  const locale = useLocale()
  const moneyLocale = useMoneyLocale()
  const company = useCompany()
  const { tenantSlug, currency, businessType } = company
  const { describe, describeStatus, describeNetwork } = useErrorDisplay()
  // The business-type customer terms keep the English contract of
  // `src/lib/terminology.ts` and are translated at this render site.
  // The terms of the salon travel with the company context
  // (settings.salonTerms), so they win over the terms of the other business
  // types: the sidebar says "the clients" and the page says the same word.
  const customerTerm =
    company.terms?.customer ??
    (businessType === 'restaurant' ? t('business.restaurant.customer')
      : businessType === 'supermarket' ? t('business.supermarket.customer')
        : businessType === 'auto_service' ? t('business.auto_service.customer')
          : businessType === 'dealership' ? t('business.dealership.customer')
            : t('business.retail.customer'))
  const customersTerm =
    company.terms?.customers ??
    (businessType === 'restaurant' ? t('business.restaurant.customers')
      : businessType === 'supermarket' ? t('business.supermarket.customers')
        : businessType === 'auto_service' ? t('business.auto_service.customers')
          : businessType === 'dealership' ? t('business.dealership.customers')
            : t('business.retail.customers'))
  const newCustomerTerm =
    company.terms?.newCustomer ??
    (businessType === 'restaurant' ? t('business.restaurant.newCustomer')
      : businessType === 'supermarket' ? t('business.supermarket.newCustomer')
        : businessType === 'auto_service' ? t('business.auto_service.newCustomer')
          : businessType === 'dealership' ? t('business.dealership.newCustomer')
            : t('business.retail.newCustomer'))
  const sellingModuleTerm =
    company.terms?.sellingModule ??
    (businessType === 'restaurant' ? t('business.restaurant.sellingModule')
      : businessType === 'supermarket' ? t('business.supermarket.sellingModule')
        : businessType === 'auto_service' ? t('business.auto_service.sellingModule')
          : businessType === 'dealership' ? t('business.dealership.sellingModule')
            : t('business.retail.sellingModule'))
  // The English contract lowercases the plural term; Arabic has no case.
  const customersLabel = locale === 'ar' ? customersTerm : customersTerm.toLowerCase()
  const customerTypeLabel = (type?: Customer['customerType']) =>
    t(type === 'wholesale' ? 'customers.customerTypeWholesale' : type === 'vip' ? 'customers.customerTypeVip' : 'customers.customerTypeRetail')
  // Station 2.7d: the dates of the customer are read through the shared
  // formatting layer.
  const formatting = useFormatting()
  const { showExportDialog, openExport, closeExport } = useExport()
  const { showImportWizard, openImport, closeImport } = useImport()
  const [showModal, setShowModal] = useState(false)
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState<{ open: boolean; id: string | null; name: string }>({ open: false, id: null, name: '' })
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null)

  // Related data for the selected customer, kept under the customer it was read
  // for so rows of a previous customer are never rendered under the new one.
  const [relatedData, setRelatedData] = useState<RelatedData | null>(null)

  const {
    data: customers,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<Customer>({
    endpoint: '/api/customers',
    entityType: 'customer',
    storageKey: 'customers-page-size',
  })

  const relatedFetchControllerRef = useRef<AbortController | null>(null)
  const relatedRetryRef = useRef<(key: RelatedSectionKey) => void>(() => {})

  // Fetch related data when customer is selected
  const fetchRelatedData = useCallback(async (customerId: string) => {
    relatedFetchControllerRef.current?.abort()
    const controller = new AbortController()
    relatedFetchControllerRef.current = controller

    const isCurrent = () =>
      !controller.signal.aborted && relatedFetchControllerRef.current === controller

    const rowsFrom = <T,>(data: unknown): T[] => {
      if (Array.isArray(data)) return data as T[]
      if (data && typeof data === 'object' && Array.isArray((data as { data?: unknown }).data)) {
        return (data as { data: T[] }).data
      }
      return []
    }

    const sectionControllers = new Set<AbortController>()
    const sectionTimerCleanups = new Set<() => void>()
    const sectionAttempts: Record<RelatedSectionKey, number> = {
      vehicles: 0,
      sales: 0,
      workOrders: 0,
      estimates: 0,
    }
    let resolveParentAborted!: () => void
    const parentAborted = new Promise<void>((resolve) => {
      resolveParentAborted = resolve
    })
    controller.signal.addEventListener('abort', () => {
      for (const sectionController of sectionControllers) sectionController.abort()
      for (const cleanup of sectionTimerCleanups) cleanup()
      sectionTimerCleanups.clear()
      resolveParentAborted()
    }, { once: true })

    const publishSection = <T,>(key: RelatedSectionKey, rows: T[]) => {
      if (!isCurrent()) return
      setRelatedData((previous) => {
        if (!previous || previous.customerId !== customerId) return previous
        return {
          ...previous,
          [key]: rows,
          loading: { ...previous.loading, [key]: false },
          failed: { ...previous.failed, [key]: false },
        } as RelatedData
      })
    }

    const publishFailure = (key: RelatedSectionKey) => {
      if (!isCurrent()) return
      setRelatedData((previous) => {
        if (!previous || previous.customerId !== customerId) return previous
        return {
          ...previous,
          [key]: [],
          loading: { ...previous.loading, [key]: false },
          failed: { ...previous.failed, [key]: true },
        } as RelatedData
      })
    }

    const markSectionLoading = (key: RelatedSectionKey) => {
      if (!isCurrent()) return
      setRelatedData((previous) => {
        if (!previous || previous.customerId !== customerId) return previous
        return {
          ...previous,
          loading: { ...previous.loading, [key]: true },
          failed: { ...previous.failed, [key]: false },
        }
      })
    }

    // Each section owns its fetch, body read, timer and abort path. A timeout
    // or failure yields no rows for that section and leaves healthy sections.
    const readSection = async <T,>(key: RelatedSectionKey, url: string): Promise<void> => {
      const attempt = ++sectionAttempts[key]
      const sectionController = new AbortController()
      sectionControllers.add(sectionController)
      if (controller.signal.aborted) sectionController.abort()

      let timer: ReturnType<typeof setTimeout> | null = null
      let timedOut = false
      let resolveTimeout!: () => void
      const timeoutPromise = new Promise<void>((resolve) => {
        resolveTimeout = resolve
      })
      const clearTimer = () => {
        if (timer !== null) {
          clearTimeout(timer)
          timer = null
        }
      }
      sectionTimerCleanups.add(clearTimer)
      timer = setTimeout(() => {
        clearTimer()
        timedOut = true
        sectionController.abort()
        resolveTimeout()
      }, RELATED_SECTION_TIMEOUT_MS)

      const current = () =>
        isCurrent() && sectionAttempts[key] === attempt && !timedOut

      const work = (async (): Promise<
        { kind: 'rows'; rows: T[] } | { kind: 'failed'; error?: unknown } | { kind: 'stale' }
      > => {
        try {
          const response = await fetch(url, { signal: sectionController.signal })
          if (!current()) return { kind: 'stale' as const }
          if (!response.ok) return { kind: 'failed' as const }
          const data = await response.json()
          if (!current()) return { kind: 'stale' as const }
          return { kind: 'rows' as const, rows: rowsFrom<T>(data) }
        } catch (error) {
          if (!current()) return { kind: 'stale' as const }
          return { kind: 'failed' as const, error }
        }
      })()

      const result = await Promise.race([
        work,
        timeoutPromise.then(() => ({ kind: 'timeout' as const })),
        parentAborted.then(() => ({ kind: 'stale' as const })),
      ])
      clearTimer()
      sectionTimerCleanups.delete(clearTimer)
      sectionControllers.delete(sectionController)

      if (!isCurrent() || sectionAttempts[key] !== attempt) return
      if (result.kind === 'timeout' || timedOut) {
        publishFailure(key)
        return
      }
      if (result.kind === 'rows') {
        publishSection(key, result.rows)
        return
      }
      if (result.kind === 'failed') {
        if ('error' in result && result.error !== undefined) {
          console.error('Error fetching related data:', result.error)
        }
        publishFailure(key)
      }
    }

    const readSectionFor = (key: RelatedSectionKey, url: string): Promise<void> => {
      switch (key) {
        case 'vehicles': return readSection<Vehicle>(key, url)
        case 'sales': return readSection<Sale>(key, url)
        case 'workOrders': return readSection<WorkOrder>(key, url)
        case 'estimates': return readSection<Estimate>(key, url)
      }
    }

    relatedRetryRef.current = (key) => {
      if (!isCurrent()) return
      markSectionLoading(key)
      void readSectionFor(key, relatedSectionUrl(key, customerId))
    }

    setRelatedData({
      customerId,
      vehicles: [],
      sales: [],
      workOrders: [],
      estimates: [],
      loading: { vehicles: true, sales: true, workOrders: true, estimates: true },
      failed: { vehicles: false, sales: false, workOrders: false, estimates: false },
    })
    await Promise.all([
      readSectionFor('vehicles', relatedSectionUrl('vehicles', customerId)),
      readSectionFor('sales', relatedSectionUrl('sales', customerId)),
      readSectionFor('workOrders', relatedSectionUrl('workOrders', customerId)),
      readSectionFor('estimates', relatedSectionUrl('estimates', customerId)),
    ])
  }, [])

  useEffect(() => {
    if (selectedCustomer) {
      fetchRelatedData(selectedCustomer.id)
    } else {
      relatedFetchControllerRef.current?.abort()
      relatedFetchControllerRef.current = null
      relatedRetryRef.current = () => {}
      setRelatedData(null)
    }
  }, [selectedCustomer, fetchRelatedData])

  // Only rows read for the customer on screen are rendered.
  const selectedCustomerId = selectedCustomer?.id ?? null
  const related = relatedData && relatedData.customerId === selectedCustomerId ? relatedData : null
  const vehicles = related?.vehicles ?? []
  const sales = related?.sales ?? []
  const workOrders = related?.workOrders ?? []
  const estimates = related?.estimates ?? []
  const sectionLoading = (key: RelatedSectionKey) =>
    selectedCustomerId !== null && (related === null || related.loading[key])
  const sectionFailed = (key: RelatedSectionKey) =>
    selectedCustomerId !== null && related?.failed[key] === true
  const sectionSpinner = (
    <div className="flex items-center justify-center py-8">
      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-pp-primary"></div>
    </div>
  )
  const sectionTitle = (key: RelatedSectionKey) => {
    switch (key) {
      case 'vehicles': return t('customers.vehicles')
      case 'sales': return t('customers.posSales')
      case 'workOrders': return t('customers.workOrders')
      case 'estimates': return t('customers.insuranceEstimates')
    }
  }
  const sectionFailure = (key: RelatedSectionKey) => (
    <div className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm text-pp-fg-soft">
      <div role="alert">
        <span className="sr-only">{sectionTitle(key)}: </span>
        <span>{tErrors('fallback.unknown')}</span>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => relatedRetryRef.current(key)}
        className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0"
      >
        {tErrors('actions.retry')}
      </Button>
    </div>
  )

  useEffect(() => {
    return () => {
      relatedFetchControllerRef.current?.abort()
      relatedFetchControllerRef.current = null
      relatedRetryRef.current = () => {}
    }
  }, [])

  async function handleDelete() {
    if (!deleteConfirm.id) return

    try {
      // The first-party client asks for the new representation of the error,
      // so the toast shows the translated outcome and not the prose of the server.
      const res = await fetch(`/api/customers/${deleteConfirm.id}`, {
        method: 'DELETE',
        headers: errorContractHeaders(),
      })
      if (res.ok) {
        refresh()
        if (selectedCustomer?.id === deleteConfirm.id) {
          setSelectedCustomer(null)
        }
        // A customer with history is archived and not removed: say which.
        const result = await res.json().catch(() => null)
        toast.success(t(result?.archived === true ? 'customers.customerArchived' : 'customers.customerDeleted'))
      } else {
        const body = await res.json().catch(() => null)
        const descriptor = resolveErrorDescriptor(body)
        toast.error(descriptor ? describe(descriptor) : describeStatus(res.status))
      }
    } catch (error) {
      console.error('Error deleting customer:', error)
      toast.error(describeNetwork())
    } finally {
      setDeleteConfirm({ open: false, id: null, name: '' })
    }
  }

  function handleEdit(customer: Customer) {
    setEditingCustomer(customer)
    setShowModal(true)
  }

  function handleCloseModal() {
    setShowModal(false)
    setEditingCustomer(null)
  }

  function handleSelectCustomer(customer: Customer) {
    setSelectedCustomer(customer)
  }

  if (loading && customers.length === 0) {
    return <PageLoading text={t('customers.loading', { customers: customersLabel })} />
  }

  return (
    <ListPageLayout
      module={sellingModuleTerm}
      moduleHref="/selling"
      title={customerTerm}
      actionContent={
        <div className="flex items-center gap-2">
          <button
            onClick={openImport}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-fg-soft bg-pp-surface border border-pp-border rounded-pp-sm hover:bg-pp-surface-2"
          >
            <Upload size={16} />
            {t('customers.import')}
          </button>
          <button
            onClick={openExport}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-fg-soft bg-pp-surface border border-pp-border rounded-pp-sm hover:bg-pp-surface-2"
          >
            <Download size={16} />
            {t('customers.export')}
          </button>
          <button
            onClick={() => setShowModal(true)}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded-pp-sm hover:bg-pp-primary-hover transition-colors"
          >
            <Plus size={16} />
            {newCustomerTerm}
          </button>
        </div>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('customers.searchPlaceholder')}
    >
      <div className="flex gap-6 h-full p-4">
      {/* Left Column - Customer List */}
      <div className={`${selectedCustomer ? 'w-1/2' : 'w-full'} flex flex-col transition-all duration-300`}>
        <div className="bg-pp-surface rounded-pp-sm border border-pp-border flex-1 overflow-hidden flex flex-col">
          <div className="overflow-x-auto flex-1">
            <table className="w-full text-[12px] md:text-[13px]">
              <caption className="sr-only">{t('customers.listCaption', { customers: customersLabel })}</caption>
              <thead className="bg-pp-surface-2 table-sticky-header">
                <tr>
                  <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('customers.nameColumn')}</th>
                  <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('customers.typeColumn')}</th>
                  <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('customers.phoneColumn')}</th>
                  <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('customers.cityColumn')}</th>
                  <th scope="col" className="px-4 py-3 text-end text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('customers.actionsColumn')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pp-border">
                {customers.length === 0 ? (
                  <tr>
                    <td colSpan={5}>
                      <EmptyState
                        title={search ? t('customers.noMatch', { customers: customersLabel }) : t('customers.empty', { customers: customersLabel })}
                        description={search ? t('customers.searchHint') : t('customers.firstCustomerHint')}
                        action={
                          !search && (
                            <Button onClick={() => setShowModal(true)} size="sm">
                              <Plus size={16} className="me-1" />
                              {newCustomerTerm}
                            </Button>
                          )
                        }
                      />
                    </td>
                  </tr>
                ) : (
                  customers.map((customer) => (
                    <tr
                      key={customer.id}
                      className={`hover:bg-pp-surface-2 cursor-pointer transition-colors ${selectedCustomer?.id === customer.id ? 'bg-pp-info-soft' : ''}`}
                      onClick={() => handleSelectCustomer(customer)}
                    >
                      <td className="px-4 py-3">
                        <span className="font-medium text-pp-fg">{customer.name}</span>
                      </td>
                      <td className="px-4 py-3">
                        <LabelBadge color={customerTypeColors[customer.customerType || 'retail']}>
                          {customerTypeLabel(customer.customerType)}
                        </LabelBadge>
                      </td>
                      <td className="px-4 py-3 text-[12px] md:text-sm text-pp-fg-soft">
                        {customer.phone ? <bdi dir="ltr">{customer.phone}</bdi> : '-'}
                      </td>
                      <td className="px-4 py-3 text-[12px] md:text-sm text-pp-fg-soft">{customer.city || '-'}</td>
                      <td className="px-4 py-3 text-end" onClick={(e) => e.stopPropagation()}>
                        <button
                          onClick={() => handleEdit(customer)}
                          aria-label={t('customers.editCustomer', { name: customer.name })}
                          className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1.5 text-pp-fg-muted hover:text-pp-primary hover:bg-pp-info-soft rounded-pp-sm transition-colors"
                        >
                          <Pencil size={16} />
                        </button>
                        <button
                          onClick={() => setDeleteConfirm({ open: true, id: customer.id, name: customer.name })}
                          aria-label={t('customers.deleteCustomer', { name: customer.name })}
                          className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1.5 text-pp-fg-muted hover:text-pp-danger hover:bg-pp-danger-soft rounded-pp-sm ms-1 transition-colors"
                        >
                          <Trash2 size={16} />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <Pagination
            page={pagination.page}
            pageSize={pagination.pageSize}
            total={pagination.total}
            totalPages={pagination.totalPages}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            className="border-t border-pp-border px-4"
          />
        </div>
      </div>

      {/* Right Column - Customer Details */}
      {selectedCustomer && (
        <div className="w-1/2 flex flex-col bg-pp-surface rounded-pp-sm border border-pp-border overflow-hidden">
          {/* Header */}
          <div className="p-4 border-b border-pp-border bg-pp-surface-2 flex justify-between items-start">
            <div>
              <div className="flex items-center gap-3">
                <h2 className="text-lg font-semibold text-pp-fg">{selectedCustomer.name}</h2>
                <NoShowAttention key={selectedCustomer.id} customerId={selectedCustomer.id} />
                <LabelBadge color={customerTypeColors[selectedCustomer.customerType || 'retail']}>
                  {customerTypeLabel(selectedCustomer.customerType)}
                </LabelBadge>
              </div>
              <div className="mt-1 text-sm text-pp-fg-muted">
                {selectedCustomer.email && <span className="me-4"><bdi dir="ltr">{selectedCustomer.email}</bdi></span>}
                {selectedCustomer.phone && <span><bdi dir="ltr">{selectedCustomer.phone}</bdi></span>}
              </div>
            </div>
            <button
              onClick={() => setSelectedCustomer(null)}
              className="p-1.5 hover:bg-pp-surface-3 rounded-pp-sm transition-colors text-pp-fg-muted"
            >
              <X size={18} />
            </button>
          </div>

          {/* Content */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            <>
                {/* Customer Info */}
                <SectionCard key={`contact-${selectedCustomer.id}`} title={t('customers.contactInformation')} icon={<Car size={16} />} collapsible defaultCollapsed>
                  <FieldGrid columns={2}>
                    <Field label={t('customers.emailLabel')} value={selectedCustomer.email} copyable valueDir="ltr" />
                    <Field label={t('customers.phoneLabel')} value={selectedCustomer.phone} copyable valueDir="ltr" />
                    <Field label={t('customers.mobileLabel')} value={selectedCustomer.mobilePhone} valueDir="ltr" />
                    <Field label={t('customers.cityLabel')} value={selectedCustomer.city} />
                    <Field label={t('customers.taxIdLabel')} value={selectedCustomer.taxId} valueDir="ltr" />
                    <Field label={t('customers.creditLimitLabel')} value={selectedCustomer.creditLimit ? displayMoney(selectedCustomer.creditLimit, currency, { symbol: true, locale: moneyLocale }) : null} />
                  </FieldGrid>
                </SectionCard>

                {/* Vehicles */}
                <SectionCard
                  key={`vehicles-${selectedCustomer.id}`}
                  title={t('customers.vehicles')}
                  icon={<Car size={16} />}
                  actions={<span className="text-sm text-pp-fg-muted">{vehicles.length}</span>}
                >
                  {sectionLoading('vehicles') ? sectionSpinner : sectionFailed('vehicles') ? sectionFailure('vehicles') : vehicles.length === 0 ? (
                    <p className="text-sm text-pp-fg-muted py-2">{t('customers.noVehicles')}</p>
                  ) : (
                    <div className="space-y-2">
                      {vehicles.map((vehicle) => (
                        <a
                          key={vehicle.id}
                          href={`/c/${tenantSlug}/vehicles?search=${vehicle.licensePlate || vehicle.vin || ''}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between p-3 bg-pp-surface-2 rounded-pp-sm hover:bg-pp-surface-3 group transition-colors"
                        >
                          <div>
                            <span className="font-medium text-pp-fg">
                              {[vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(' ') || t('customers.unknownVehicle')}
                            </span>
                            {vehicle.licensePlate && (
                              <span className="ms-2 text-sm text-pp-fg-muted">{vehicle.licensePlate}</span>
                            )}
                            {vehicle.color && (
                              <span className="ms-2 text-sm text-pp-fg-muted">({vehicle.color})</span>
                            )}
                          </div>
                          <ExternalLink size={14} className="text-pp-fg-muted opacity-0 group-hover:opacity-100 transition-opacity" />
                        </a>
                      ))}
                    </div>
                  )}
                </SectionCard>

                {/* POS Sales */}
                <SectionCard
                  key={`sales-${selectedCustomer.id}`}
                  title={t('customers.posSales')}
                  icon={<ShoppingCart size={16} />}
                  actions={<span className="text-sm text-pp-fg-muted">{sales.length}</span>}
                >
                  {sectionLoading('sales') ? sectionSpinner : sectionFailed('sales') ? sectionFailure('sales') : sales.length === 0 ? (
                    <p className="text-sm text-pp-fg-muted py-2">{t('customers.noSales')}</p>
                  ) : (
                    <div className="space-y-2">
                      {sales.slice(0, 10).map((sale) => (
                        <a
                          key={sale.id}
                          href={`/c/${tenantSlug}/sales?search=${sale.invoiceNo}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between p-3 bg-pp-surface-2 rounded-pp-sm hover:bg-pp-surface-3 group transition-colors"
                        >
                          <div className="flex items-center gap-3">
                            <span className="font-medium text-pp-fg">{sale.invoiceNo}</span>
                            <StatusBadge status={sale.status} size="sm" />
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="font-medium text-pp-fg">{displayMoney(sale.total, currency, { symbol: true, locale: moneyLocale })}</span>
                            <span className="text-xs text-pp-fg-muted">
                              {formatting.formatCivilDate(sale.createdAt)}
                            </span>
                            <ExternalLink size={14} className="text-pp-fg-muted opacity-0 group-hover:opacity-100 transition-opacity" />
                          </div>
                        </a>
                      ))}
                      {sales.length > 10 && (
                        <p className="text-sm text-pp-fg-muted text-center py-2">
                          {t('customers.moreSales', { count: sales.length - 10 })}
                        </p>
                      )}
                    </div>
                  )}
                </SectionCard>

                {/* Work Orders */}
                <SectionCard
                  key={`work-orders-${selectedCustomer.id}`}
                  title={t('customers.workOrders')}
                  icon={<Wrench size={16} />}
                  actions={<span className="text-sm text-pp-fg-muted">{workOrders.length}</span>}
                >
                  {sectionLoading('workOrders') ? sectionSpinner : sectionFailed('workOrders') ? sectionFailure('workOrders') : workOrders.length === 0 ? (
                    <p className="text-sm text-pp-fg-muted py-2">{t('customers.noWorkOrders')}</p>
                  ) : (
                    <div className="space-y-2">
                      {workOrders.slice(0, 10).map((wo) => (
                        <a
                          key={wo.id}
                          href={`/c/${tenantSlug}/work-orders/${wo.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between p-3 bg-pp-surface-2 rounded-pp-sm hover:bg-pp-surface-3 group transition-colors"
                        >
                          <div className="flex items-center gap-3">
                            <span className="font-medium text-pp-fg">{wo.orderNo}</span>
                            {wo.vehiclePlate && (
                              <span className="text-sm text-pp-fg-muted">{wo.vehiclePlate}</span>
                            )}
                            <StatusBadge status={wo.status} size="sm" />
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="font-medium text-pp-fg">{displayMoney(wo.grandTotal || '0', currency, { symbol: true, locale: moneyLocale })}</span>
                            <span className="text-xs text-pp-fg-muted">
                              {formatting.formatCivilDate(wo.createdAt)}
                            </span>
                            <ExternalLink size={14} className="text-pp-fg-muted opacity-0 group-hover:opacity-100 transition-opacity" />
                          </div>
                        </a>
                      ))}
                      {workOrders.length > 10 && (
                        <p className="text-sm text-pp-fg-muted text-center py-2">
                          {t('customers.moreWorkOrders', { count: workOrders.length - 10 })}
                        </p>
                      )}
                    </div>
                  )}
                </SectionCard>

                {/* Insurance Estimates */}
                <SectionCard
                  key={`estimates-${selectedCustomer.id}`}
                  title={t('customers.insuranceEstimates')}
                  icon={<FileText size={16} />}
                  actions={<span className="text-sm text-pp-fg-muted">{estimates.length}</span>}
                >
                  {sectionLoading('estimates') ? sectionSpinner : sectionFailed('estimates') ? sectionFailure('estimates') : estimates.length === 0 ? (
                    <p className="text-sm text-pp-fg-muted py-2">{t('customers.noEstimates')}</p>
                  ) : (
                    <div className="space-y-2">
                      {estimates.slice(0, 10).map((est) => (
                        <a
                          key={est.id}
                          href={`/c/${tenantSlug}/insurance-estimates/${est.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between p-3 bg-pp-surface-2 rounded-pp-sm hover:bg-pp-surface-3 group transition-colors"
                        >
                          <div className="flex items-center gap-3">
                            <span className="font-medium text-pp-fg">{est.estimateNo}</span>
                            <StatusBadge status={est.status} size="sm" />
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="font-medium text-pp-fg">{displayMoney(est.grandTotal || '0', currency, { symbol: true, locale: moneyLocale })}</span>
                            <span className="text-xs text-pp-fg-muted">
                              {formatting.formatCivilDate(est.createdAt)}
                            </span>
                            <ExternalLink size={14} className="text-pp-fg-muted opacity-0 group-hover:opacity-100 transition-opacity" />
                          </div>
                        </a>
                      ))}
                      {estimates.length > 10 && (
                        <p className="text-sm text-pp-fg-muted text-center py-2">
                          {t('customers.moreEstimates', { count: estimates.length - 10 })}
                        </p>
                      )}
                    </div>
                  )}
                </SectionCard>
            </>
          </div>
        </div>
      )}

      {/* Customer Form Modal */}
      <CustomerFormModal
        isOpen={showModal}
        onClose={handleCloseModal}
        onSaved={() => {
          refresh()
          handleCloseModal()
        }}
        editCustomer={editingCustomer}
      />

      <ConfirmModal
        isOpen={deleteConfirm.open}
        onClose={() => setDeleteConfirm({ open: false, id: null, name: '' })}
        onConfirm={handleDelete}
        title={businessType === 'restaurant'
          ? t('customers.deleteGuestConfirmTitle')
          : t('customers.deleteConfirmTitle', { customer: company.terms?.customer ?? t('customers.customerSingular') })}
        message={t('customers.deleteConfirmMessage', { name: deleteConfirm.name })}
        confirmText={t('customers.deleteConfirmText')}
        variant="danger"
      />

      <ExportDialog
        isOpen={showExportDialog}
        onClose={closeExport}
        entity="customers"
        currentFilters={{ search }}
      />

      <ImportWizard
        isOpen={showImportWizard}
        onClose={closeImport}
        defaultEntity="customers"
        onComplete={() => refresh()}
      />
      </div>
    </ListPageLayout>
  )
}
