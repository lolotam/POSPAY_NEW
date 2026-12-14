'use client'

import { useLocale, useTranslations } from 'next-intl'
import { documentStatusKeys, documentTypeKeys, paymentDirectionKeys, paymentMethodKeys, paymentTypeKeys, enumLabel, localizeApiError } from '../../_components/dealership-labels'
import { useFormatting } from '@/hooks/useFormatting'

import { useState, useCallback, use } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  Home, ChevronRight, ArrowLeft, Pencil, Building2,
  CreditCard, FileText, DollarSign, Clock, Users,
  Phone, Mail, MapPin, Calendar, Shield, Upload
} from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useRealtimeData } from '@/hooks'
import { PageLoading } from '@/components/ui/loading-spinner'
import { toast } from '@/components/ui/toast'
import { DocumentCommentsAndActivity } from '@/components/ui/document-comments'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { vehicleTitle } from '@/lib/dealership/vehicle-names'
import { DealerCreateForm } from '../_components/DealerCreateForm'

interface Dealer {
  id: string
  name: string
  code: string
  type: string | null
  contactPerson: string | null
  email: string | null
  phone: string | null
  address: string | null
  warehouseId: string | null
  territory: string | null
  commissionRate: string | null
  creditLimit: string | null
  currentBalance: string | null
  paymentTermDays: number | null
  status: string | null
  contractStartDate: string | null
  contractEndDate: string | null
  notes: string | null
  isActive: boolean
  createdAt: string
  updatedAt: string
}

interface DealerAllocation {
  id: string
  dealerId: string
  vehicleInventoryId: string
  status: string
  askingPrice: string | null
  minimumPrice: string | null
  allocatedDate: string | null
  notes: string | null
  createdAt: string
  vehicleInventory?: {
    id: string
    stockNo: string
    make: string | null
    model: string | null
    makeName?: string | null
    modelName?: string | null
    year: number | null
    vin: string | null
    status: string
  }
}

interface DealerPayment {
  id: string
  paymentNo: string
  type: string
  direction: string
  amount: string
  paymentMethod: string | null
  referenceNo: string | null
  status: string
  paymentDate: string | null
  balanceBefore: string | null
  balanceAfter: string | null
  notes: string | null
  createdAt: string
}

interface StatementEntry extends DealerPayment {
  runningBalance: string
}

interface Statement {
  dealer: {
    id: string
    name: string
    code: string
    currentBalance: string | null
    creditLimit: string | null
  }
  openingBalance: string
  closingBalance: string
  entries: StatementEntry[]
  meta: {
    totalEntries: number
    startDate: string | null
    endDate: string | null
  }
}

interface VehicleDocument {
  id: string
  documentType: string
  name: string
  description: string | null
  fileUrl: string | null
  documentNo: string | null
  status: string
  isExpired: boolean
  issueDate: string | null
  expiryDate: string | null
  createdAt: string
}

const statusColors: Record<string, string> = {
  active: 'bg-pp-success-soft text-pp-success',
  suspended: 'bg-pp-warning-soft text-pp-warning',
  inactive: 'bg-pp-danger-soft text-pp-danger',
}

const typeLabels = {
  authorized: 'dealersDetail.authorizedDealer',
  sub_dealer: 'dealersDetail.subDealer',
  agent: 'dealersDetail.agent',
  franchise: 'dealersDetail.franchise',
} as const

const dealerStatusKeys = { active: 'shared.active', suspended: 'dealers.suspended', inactive: 'shared.inactive' } as const
const allocationStatusKeys = { allocated: 'allocations.allocated', returned: 'allocations.returned', sold: 'shared.sold' } as const
const paymentStatusKeys = { pending: 'shared.pending', confirmed: 'payments.confirmed', cancelled: 'shared.cancelled' } as const

const paymentStatusColors: Record<string, string> = {
  pending: 'bg-pp-warning-soft text-pp-warning',
  confirmed: 'bg-pp-success-soft text-pp-success',
  cancelled: 'bg-pp-danger-soft text-pp-danger',
}

function DealerDetailPageInner({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const t = useTranslations('dealership')
  const { id } = use(params)
  const router = useRouter()
  const { tenantSlug, currency } = useCompany()

  const [dealer, setDealer] = useState<Dealer | null>(null)
  const [allocations, setAllocations] = useState<DealerAllocation[]>([])
  const [payments, setPayments] = useState<DealerPayment[]>([])
  const [statement, setStatement] = useState<Statement | null>(null)
  const [documents, setDocuments] = useState<VehicleDocument[]>([])
  const [loading, setLoading] = useState(true)
  const [activeTab, setActiveTab] = useState('overview')

  const tabs = [
    { id: 'overview', label: t('dealersDetail.overview') },
    { id: 'inventory', label: t('dealersDetail.inventory') },
    { id: 'payments', label: t('dealersDetail.payments') },
    { id: 'statement', label: t('dealersDetail.statement') },
    { id: 'documents', label: t('dealersDetail.documents') },
  ]

  const isNew = id === 'new'

  const fetchDealer = useCallback(async () => {
    if (isNew) return
    try {
      const res = await fetch(`/api/dealers/${id}`)
      if (res.ok) {
        const d = await res.json()
        setDealer(d)
      } else {
        toast.error(t('dealersDetail.dealerNotFound'))
        router.push(`/c/${tenantSlug}/dealership/dealers`)
      }
    } catch (error) {
      console.error('Failed to fetch dealer:', error)
      toast.error(t('dealersDetail.errorLoadingDealer'))
    } finally {
      setLoading(false)
    }
  }, [id, isNew, router, t, tenantSlug])

  const fetchAllocations = useCallback(async () => {
    if (isNew) return
    try {
      const res = await fetch(`/api/dealer-allocations?dealerId=${id}&all=true`)
      if (res.ok) {
        const d = await res.json()
        setAllocations(Array.isArray(d) ? d : d.data || [])
      }
    } catch (error) {
      console.error('Failed to fetch allocations:', error)
    }
  }, [id, isNew])

  const fetchPayments = useCallback(async () => {
    if (isNew) return
    try {
      const res = await fetch(`/api/dealer-payments?dealerId=${id}&all=true`)
      if (res.ok) {
        const d = await res.json()
        setPayments(Array.isArray(d) ? d : d.data || [])
      }
    } catch (error) {
      console.error('Failed to fetch payments:', error)
    }
  }, [id, isNew])

  const fetchStatement = useCallback(async () => {
    if (isNew) return
    try {
      const res = await fetch(`/api/dealers/${id}/statement`)
      if (res.ok) {
        const d = await res.json()
        setStatement(d)
      }
    } catch (error) {
      console.error('Failed to fetch statement:', error)
    }
  }, [id, isNew])

  const fetchDocuments = useCallback(async () => {
    if (isNew) return
    try {
      const res = await fetch(`/api/vehicle-documents?dealerId=${id}&all=true`)
      if (res.ok) {
        const d = await res.json()
        setDocuments(Array.isArray(d) ? d : d.data || [])
      }
    } catch (error) {
      console.error('Failed to fetch documents:', error)
    }
  }, [id, isNew])

  useRealtimeData(fetchDealer, { entityType: 'dealer', enabled: !isNew })
  useRealtimeData(fetchAllocations, { entityType: 'dealer-allocation', enabled: !isNew })
  useRealtimeData(fetchPayments, { entityType: 'dealer-payment', enabled: !isNew })
  useRealtimeData(fetchStatement, { entityType: 'dealer-payment', enabled: !isNew })
  useRealtimeData(fetchDocuments, { entityType: 'vehicle-document', enabled: !isNew })

  // The route "new" is the create form: there is no dealer to read, so the
  // screen never waits for a read that would never come.
  if (isNew) {
    return <DealerCreateForm tenantSlug={tenantSlug} />
  }

  if (loading) {
    return <PageLoading text={t('dealersDetail.loadingDealerDetails')} />
  }

  if (!dealer) {
    return (
      <div className="flex items-center justify-center h-64">
        <p className="text-pp-fg-muted">{t('dealersDetail.dealerNotFound')}</p>
      </div>
    )
  }

  const balance = parseFloat(dealer.currentBalance || '0')
  const creditLimit = parseFloat(dealer.creditLimit || '0')

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-sm text-pp-fg-muted">
        <Link href={`/c/${tenantSlug}/dashboard`} className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 hover:text-pp-accent" aria-label={t('shared.dashboard')}>
          <Home size={14} />
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <Link href={`/c/${tenantSlug}/dealership/dealers`} className="hover:text-pp-accent">
          {t('dealersDetail.dealers')}
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <span className="text-pp-fg font-medium">{dealer.name}</span>
      </div>

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <button
            onClick={() => router.push(`/c/${tenantSlug}/dealership/dealers`)}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg-muted hover:text-pp-fg-soft hover:bg-pp-surface-2 rounded"
          >
            <ArrowLeft size={20} className="rtl:-scale-x-100" />
          </button>
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-bold text-pp-fg">{dealer.name}</h1>
              <span className={`px-2.5 py-1 rounded-full text-xs font-medium ${statusColors[dealer.status || 'active'] || 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                {enumLabel(t, dealerStatusKeys, dealer.status || 'active')}
              </span>
            </div>
            <p className="text-sm text-pp-fg-muted mt-1">
              <bdi dir="ltr">{dealer.code}</bdi>
              {dealer.type ? t('dealersDetail.detailSeparator', { value: enumLabel(t, typeLabels, dealer.type) }) : ''}
              {dealer.territory ? ` | ${dealer.territory}` : ''}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => router.push(`/c/${tenantSlug}/dealership/dealers`)}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-fg-soft bg-pp-surface border border-pp-border-strong rounded hover:bg-pp-surface-2"
          >
            <Pencil size={16} />
            {t('shared.edit')}
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="border-b border-pp-border">
        <nav className="flex gap-4 -mb-px overflow-x-auto">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[44px] xl:min-h-0 pb-3 px-1 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
                activeTab === tab.id
                  ? 'border-pp-accent text-pp-accent'
                  : 'border-transparent text-pp-fg-muted hover:text-pp-fg-soft'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </div>

      {/* Tab Content */}
      {activeTab === 'overview' && <OverviewTab dealer={dealer} balance={balance} creditLimit={creditLimit} currency={currency} />}
      {activeTab === 'inventory' && <InventoryTab allocations={allocations} tenantSlug={tenantSlug} currency={currency} />}
      {activeTab === 'payments' && <PaymentsTab payments={payments} currency={currency} />}
      {activeTab === 'statement' && <StatementTab statement={statement} currency={currency} />}
      {activeTab === 'documents' && <DocumentsTab documents={documents} dealerId={id} />}

      <DocumentCommentsAndActivity
        documentType="dealer"
        documentId={id}
        entityType="dealer"
      />
    </div>
  )
}

// --- Overview Tab ---
function OverviewTab({ dealer, balance, creditLimit, currency }: { dealer: Dealer; balance: number; creditLimit: number; currency: string }) {
  const t = useTranslations('dealership')
  const formatting = useFormatting()
  const commissionRate = parseFloat(dealer.commissionRate || '0')

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* Left Column */}
      <div className="space-y-6">
        {/* Dealer Info */}
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="px-4 py-3 border-b border-pp-border flex items-center gap-2">
            <Building2 size={18} className="text-pp-info" />
            <h2 className="text-base font-semibold text-pp-fg">{t('dealersDetail.dealerInformation')}</h2>
          </div>
          <div className="p-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <InfoField label={t('shared.name')} value={dealer.name} />
              <InfoField label={t('shared.code')} value={dealer.code} mono />
              <InfoField label={t('shared.type')} value={dealer.type ? enumLabel(t, typeLabels, dealer.type) : null} />
              <InfoField label={t('shared.territory')} value={dealer.territory} icon={<MapPin size={14} />} />
              <InfoField label={t('dealersDetail.paymentTerms')} value={dealer.paymentTermDays ? t('dealersDetail.paymentDays', { count: dealer.paymentTermDays, number: formatting.formatCount(dealer.paymentTermDays) }) : null} />
              <InfoField label={t('shared.active')} value={dealer.isActive ? t('shared.yes') : t('shared.no')} />
            </div>
          </div>
        </div>

        {/* Contact */}
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="px-4 py-3 border-b border-pp-border flex items-center gap-2">
            <Users size={18} className="text-pp-info" />
            <h2 className="text-base font-semibold text-pp-fg">{t('dealersDetail.contactDetails')}</h2>
          </div>
          <div className="p-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <InfoField label={t('dealersDetail.contactPerson')} value={dealer.contactPerson} />
              <InfoField label={t('shared.email')} value={dealer.email} ltr icon={<Mail size={14} />} />
              <InfoField label={t('shared.phone')} value={dealer.phone} ltr icon={<Phone size={14} />} />
            </div>
            {dealer.address && (
              <>
                <hr className="border-pp-border my-3" />
                <div>
                  <span className="text-xs font-medium text-pp-fg-muted uppercase tracking-wider flex items-center gap-1">
                    <MapPin size={14} />
                    {t('dealersDetail.address')}
                  </span>
                  <p className="mt-0.5 text-sm text-pp-fg whitespace-pre-wrap">{dealer.address}</p>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Contract */}
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="px-4 py-3 border-b border-pp-border flex items-center gap-2">
            <Shield size={18} className="text-pp-warning" />
            <h2 className="text-base font-semibold text-pp-fg">{t('dealersDetail.contract')}</h2>
          </div>
          <div className="p-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <InfoField label={t('dealersDetail.contractStart')} value={dealer.contractStartDate ? (formatting.context.locale === 'en' ? dealer.contractStartDate : formatting.formatCivilDate(dealer.contractStartDate)) : null} icon={<Calendar size={14} />} />
              <InfoField label={t('dealersDetail.contractEnd')} value={dealer.contractEndDate ? (formatting.context.locale === 'en' ? dealer.contractEndDate : formatting.formatCivilDate(dealer.contractEndDate)) : null} icon={<Calendar size={14} />} />
            </div>
          </div>
        </div>
      </div>

      {/* Right Column */}
      <div className="space-y-6">
        {/* Financial Summary */}
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="px-4 py-3 border-b border-pp-border flex items-center gap-2">
            <DollarSign size={18} className="text-pp-success" />
            <h2 className="text-base font-semibold text-pp-fg">{t('dealersDetail.financialSummary')}</h2>
          </div>
          <div className="p-4 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="bg-pp-info-soft rounded p-3">
                <div className="text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('dealersDetail.commissionRate')}</div>
                <div className="text-lg font-bold text-pp-info mt-1 tabular-nums">
                  {commissionRate > 0 ? formatting.formatPercent(dealer.commissionRate) : '-'}
                </div>
              </div>
              <div className="bg-pp-info-soft rounded p-3">
                <div className="text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('shared.creditLimit')}</div>
                <div className="text-lg font-bold text-pp-info mt-1 tabular-nums">
                  {creditLimit > 0 ? <bdi dir="ltr">{formatting.formatMoney(dealer.creditLimit || '0', { currency, symbol: false })}</bdi> : '-'}
                </div>
              </div>
            </div>
            <div className={`rounded p-4 border ${
              balance > 0
                ? 'bg-pp-danger-soft border-pp-danger'
                : balance < 0
                  ? 'bg-pp-success-soft border-pp-success'
                  : 'bg-pp-surface-2 border-pp-border'
            }`}>
              <div className="text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('dealersDetail.currentBalance')}</div>
              <div className={`text-2xl font-bold mt-1 tabular-nums ${
                balance > 0
                  ? 'text-pp-danger'
                  : balance < 0
                    ? 'text-pp-success'
                    : 'text-pp-fg'
              }`}>
                <bdi dir="ltr">{formatting.formatMoney(dealer.currentBalance || '0', { currency, symbol: false })}</bdi>
              </div>
              {balance > 0 && (
                <p className="text-xs text-pp-danger mt-1">{t('dealersDetail.outstandingAmountOwed')}</p>
              )}
              {balance < 0 && (
                <p className="text-xs text-pp-success mt-1">{t('dealersDetail.creditOverpayment')}</p>
              )}
            </div>
            {creditLimit > 0 && (
              <div>
                <div className="flex justify-between text-xs text-pp-fg-muted mb-1">
                  <span>{t('dealersDetail.creditUsed')}</span>
                  <span className="tabular-nums">{formatting.formatPercent(balance > 0 ? balance / creditLimit * 100 : 0, { maximumFractionDigits: 1 })}</span>
                </div>
                <div className="w-full bg-pp-surface-3 rounded-full h-2">
                  <div
                    className={`h-2 rounded-full transition-all ${
                      balance / creditLimit > 0.9 ? 'bg-pp-danger' : balance / creditLimit > 0.7 ? 'bg-pp-warning' : 'bg-pp-info'
                    }`}
                    style={{ width: `${Math.min((balance > 0 ? balance : 0) / creditLimit * 100, 100)}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Notes */}
        {dealer.notes && (
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border">
              <h2 className="text-base font-semibold text-pp-fg">{t('shared.notes')}</h2>
            </div>
            <div className="p-4">
              <p className="text-sm text-pp-fg-soft whitespace-pre-wrap">{dealer.notes}</p>
            </div>
          </div>
        )}

        {/* Timestamps */}
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="px-4 py-3 border-b border-pp-border flex items-center gap-2">
            <Clock size={18} className="text-pp-fg-muted" />
            <h2 className="text-base font-semibold text-pp-fg">{t('dealersDetail.recordInfo')}</h2>
          </div>
          <div className="p-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <InfoField label={t('shared.created')} value={formatting.formatInstant(dealer.createdAt)} />
              <InfoField label={t('shared.lastUpdated')} value={formatting.formatInstant(dealer.updatedAt)} />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

// --- Inventory Tab ---
function InventoryTab({ allocations, tenantSlug, currency }: { allocations: DealerAllocation[]; tenantSlug: string; currency: string }) {
  const t = useTranslations('dealership')
  const formatting = useFormatting()
  const allocationStatusColors: Record<string, string> = {
    allocated: 'bg-pp-info-soft text-pp-info',
    sold: 'bg-pp-success-soft text-pp-success',
    returned: 'bg-pp-warning-soft text-pp-warning',
    cancelled: 'bg-pp-danger-soft text-pp-danger',
  }

  if (allocations.length === 0) {
    return (
      <div className="bg-pp-surface rounded border border-pp-border p-8 text-center">
        <CreditCard size={36} className="mx-auto text-pp-fg-muted mb-3" />
        <p className="text-sm text-pp-fg-muted">{t('dealersDetail.noVehiclesAllocatedToThisDealer')}</p>
      </div>
    )
  }

  return (
    <div className="bg-pp-surface rounded border border-pp-border overflow-x-auto">
      <table className="w-full text-xs sm:text-sm">
        <thead className="bg-pp-surface-2 table-sticky-header">
          <tr className="border-b border-pp-border">
            <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('shared.vehicle')}</th>
            <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('shared.stockNo')}</th>
            <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('shared.status')}</th>
            <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('shared.askingPrice')}</th>
            <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('shared.date')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-pp-border">
          {allocations.map((alloc) => {
            const vehicle = alloc.vehicleInventory
            const askingPrice = parseFloat(alloc.askingPrice || '0')

            return (
              <tr key={alloc.id} className="hover:bg-pp-surface-2">
                <td className="px-4 py-3">
                  {vehicle ? (
                    <Link
                      href={`/c/${tenantSlug}/dealership/inventory/${vehicle.id}`}
                      className="text-xs sm:text-sm font-medium text-pp-accent hover:underline"
                    >
                      {vehicle.year ? `${vehicle.year} ` : ''}
                      {vehicleTitle(vehicle) || vehicle.stockNo}
                    </Link>
                  ) : (
                    <span className="text-xs sm:text-sm text-pp-fg-muted">-</span>
                  )}
                </td>
                <td className="px-4 py-3 text-xs sm:text-sm text-pp-fg-soft font-mono">
                  {vehicle?.stockNo ? <bdi dir="ltr">{vehicle.stockNo}</bdi> : '-'}
                </td>
                <td className="px-4 py-3">
                  <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${allocationStatusColors[alloc.status] || 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                    {enumLabel(t, allocationStatusKeys, alloc.status)}
                  </span>
                </td>
                <td className="px-4 py-3 text-xs sm:text-sm text-end text-pp-fg font-medium tabular-nums">
                  {askingPrice > 0 ? <bdi dir="ltr">{formatting.formatMoney(alloc.askingPrice, { currency, symbol: false })}</bdi> : '-'}
                </td>
                <td className="px-4 py-3 text-xs sm:text-sm text-pp-fg-muted">
                  {formatting.formatCivilDate(alloc.createdAt)}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

// --- Payments Tab ---
function PaymentsTab({ payments, currency }: { payments: DealerPayment[]; currency: string }) {
  const t = useTranslations('dealership')
  const formatting = useFormatting()
  if (payments.length === 0) {
    return (
      <div className="bg-pp-surface rounded border border-pp-border p-8 text-center">
        <CreditCard size={36} className="mx-auto text-pp-fg-muted mb-3" />
        <p className="text-sm text-pp-fg-muted">{t('dealersDetail.noPaymentHistoryForThisDealer')}</p>
      </div>
    )
  }

  return (
    <div className="bg-pp-surface rounded border border-pp-border overflow-x-auto">
      <table className="w-full text-xs sm:text-sm">
        <thead className="bg-pp-surface-2 table-sticky-header">
          <tr className="border-b border-pp-border">
            <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('dealersDetail.paymentNo')}</th>
            <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('shared.type')}</th>
            <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('dealersDetail.direction')}</th>
            <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('shared.amount')}</th>
            <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('dealersDetail.method')}</th>
            <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('shared.status')}</th>
            <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('shared.date')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-pp-border">
          {payments.map((payment) => {


            return (
              <tr key={payment.id} className="hover:bg-pp-surface-2">
                <td className="px-4 py-3 text-xs sm:text-sm font-mono text-pp-fg"><bdi dir="ltr">{payment.paymentNo}</bdi></td>
                <td className="px-4 py-3 text-xs sm:text-sm text-pp-fg-soft capitalize">{enumLabel(t, paymentTypeKeys, payment.type)}</td>
                <td className="px-4 py-3">
                  <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${
                    payment.direction === 'inbound'
                      ? 'bg-pp-success-soft text-pp-success'
                      : 'bg-pp-danger-soft text-pp-danger'
                  }`}>
                    {payment.direction === 'inbound' ? t('dealersDetail.inbound') : t('dealersDetail.outbound')}
                  </span>
                </td>
                <td className="px-4 py-3 text-xs sm:text-sm text-end font-medium text-pp-fg tabular-nums">
                  <bdi dir="ltr">{formatting.formatMoney(payment.amount || '0', { currency, symbol: false })}</bdi>
                </td>
                <td className="px-4 py-3 text-xs sm:text-sm text-pp-fg-soft capitalize">
                  {payment.paymentMethod ? enumLabel(t, paymentMethodKeys, payment.paymentMethod) : '-'}
                </td>
                <td className="px-4 py-3">
                  <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${paymentStatusColors[payment.status] || 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                    {enumLabel(t, paymentStatusKeys, payment.status)}
                  </span>
                </td>
                <td className="px-4 py-3 text-xs sm:text-sm text-pp-fg-muted">
                  {formatting.formatCivilDate(payment.paymentDate || payment.createdAt)}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

// --- Statement Tab ---
function StatementTab({ statement, currency }: { statement: Statement | null; currency: string }) {
  const t = useTranslations('dealership')
  const formatting = useFormatting()
  if (!statement) {
    return (
      <div className="bg-pp-surface rounded border border-pp-border p-8 text-center">
        <FileText size={36} className="mx-auto text-pp-fg-muted mb-3" />
        <p className="text-sm text-pp-fg-muted">{t('dealersDetail.loadingStatement')}</p>
      </div>
    )
  }

  const closingBalance = parseFloat(statement.closingBalance || '0')

  return (
    <div className="space-y-4">
      {/* Balance Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="bg-pp-surface rounded border border-pp-border p-4">
          <div className="text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('dealersDetail.openingBalance')}</div>
          <div className="text-xl font-bold text-pp-fg mt-1 tabular-nums">
            <bdi dir="ltr">{formatting.formatMoney(statement.openingBalance || '0', { currency, symbol: false })}</bdi>
          </div>
        </div>
        <div className={`rounded border p-4 ${
          closingBalance > 0
            ? 'bg-pp-danger-soft border-pp-danger'
            : 'bg-pp-success-soft border-pp-success'
        }`}>
          <div className="text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('dealersDetail.closingBalance')}</div>
          <div className={`text-xl font-bold mt-1 tabular-nums ${
            closingBalance > 0 ? 'text-pp-danger' : 'text-pp-success'
          }`}>
            <bdi dir="ltr">{formatting.formatMoney(statement.closingBalance || '0', { currency, symbol: false })}</bdi>
          </div>
        </div>
      </div>

      {/* Statement entries */}
      {statement.entries.length === 0 ? (
        <div className="bg-pp-surface rounded border border-pp-border p-8 text-center">
          <p className="text-sm text-pp-fg-muted">{t('dealersDetail.noTransactionsFound')}</p>
        </div>
      ) : (
        <div className="bg-pp-surface rounded border border-pp-border overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead className="bg-pp-surface-2 table-sticky-header">
              <tr className="border-b border-pp-border">
                <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('shared.date')}</th>
                <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('dealersDetail.paymentNo')}</th>
                <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('shared.description')}</th>
                <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('dealersDetail.debit')}</th>
                <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('dealersDetail.credit')}</th>
                <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('shared.balance')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pp-border">
              {statement.entries.map((entry) => {

                const runBal = parseFloat(entry.runningBalance || '0')
                const isDebit = entry.direction === 'outbound'

                return (
                  <tr key={entry.id} className="hover:bg-pp-surface-2">
                    <td className="px-4 py-3 text-xs sm:text-sm text-pp-fg-muted">
                      {formatting.formatCivilDate(entry.paymentDate || entry.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-xs sm:text-sm font-mono text-pp-fg"><bdi dir="ltr">{entry.paymentNo}</bdi></td>
                    <td className="px-4 py-3 text-xs sm:text-sm text-pp-fg-soft capitalize">
                      {t('dealersDetail.statementEntry', {
                        type: enumLabel(t, paymentTypeKeys, entry.type),
                        direction: enumLabel(t, paymentDirectionKeys, entry.direction),
                      })}
                      {entry.notes && <span className="text-pp-fg-muted"> - {entry.notes}</span>}
                    </td>
                    <td className="px-4 py-3 text-xs sm:text-sm text-end font-medium text-pp-danger tabular-nums">
                      {isDebit ? <bdi dir="ltr">{formatting.formatMoney(entry.amount || '0', { currency, symbol: false })}</bdi> : ''}
                    </td>
                    <td className="px-4 py-3 text-xs sm:text-sm text-end font-medium text-pp-success tabular-nums">
                      {!isDebit ? <bdi dir="ltr">{formatting.formatMoney(entry.amount || '0', { currency, symbol: false })}</bdi> : ''}
                    </td>
                    <td className={`px-4 py-3 text-xs sm:text-sm text-end font-bold tabular-nums ${
                      runBal > 0 ? 'text-pp-danger' : 'text-pp-success'
                    }`}>
                      <bdi dir="ltr">{formatting.formatMoney(entry.runningBalance || '0', { currency, symbol: false })}</bdi>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// --- Documents Tab ---
function DocumentsTab({ documents, dealerId }: { documents: VehicleDocument[]; dealerId: string }) {
  const t = useTranslations('dealership')
  const locale = useLocale()
  const formatting = useFormatting()
  const [uploading, setUploading] = useState(false)

  async function handleDocumentUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const uploadFiles = e.target.files
    if (!uploadFiles?.length) return
    setUploading(true)
    try {
      for (const file of Array.from(uploadFiles)) {
        const formData = new FormData()
        formData.append('file', file)
        formData.append('attachedToType', 'dealer')
        formData.append('attachedToId', dealerId)
        const res = await fetch('/api/files', {
          method: 'POST',
          body: formData,
        })
        if (!res.ok) {
          const data = await res.json()
          toast.error(localizeApiError(locale, data.error, t) || t('dealersDetail.failedToUpload', { name: file.name }))
        }
      }
      toast.success(t('dealersDetail.documentUploadedSuccessfully'))
    } catch (error) {
      console.error('Error uploading document:', error)
      toast.error(t('dealersDetail.failedToUploadDocument'))
    } finally {
      setUploading(false)
      e.target.value = ''
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-pp-fg-soft">
          {t('shared.documentsAttached', {
            count: documents.length,
            number: locale === 'en' ? String(documents.length) : formatting.formatCount(documents.length),
          })}
        </h3>
        <label
          className={`min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-accent bg-pp-accent-soft border border-pp-accent/30 rounded hover:bg-pp-accent-soft/80 cursor-pointer ${uploading ? 'opacity-50 cursor-not-allowed' : ''}`}
        >
          <input type="file" multiple className="hidden" onChange={handleDocumentUpload} disabled={uploading} />
          <Upload size={16} />
          {uploading ? t('shared.uploading') : t('shared.uploadDocument')}
        </label>
      </div>

      {documents.length === 0 ? (
        <div className="bg-pp-surface rounded border border-pp-border p-8 text-center">
          <FileText size={36} className="mx-auto text-pp-fg-muted mb-3" />
          <p className="text-sm text-pp-fg-muted">{t('dealersDetail.noDocumentsLinkedToThisDealer')}</p>
          <p className="text-xs text-pp-fg-muted mt-1">
            {t('dealersDetail.uploadContractsLicensesAndOtherDealerRelated')}
          </p>
        </div>
      ) : (
        <div className="bg-pp-surface rounded border border-pp-border overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead className="bg-pp-surface-2 table-sticky-header">
              <tr className="border-b border-pp-border">
                <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('shared.document')}</th>
                <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('shared.type')}</th>
                <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('shared.docNo')}</th>
                <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('shared.status')}</th>
                <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('dealersDetail.expiry')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pp-border">
              {documents.map((doc) => (
                <tr key={doc.id} className="hover:bg-pp-surface-2">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <FileText size={16} className="text-pp-fg-muted flex-shrink-0" />
                      <div>
                        <p className="text-xs sm:text-sm font-medium text-pp-fg">{doc.name}</p>
                        {doc.description && (
                          <p className="text-xs text-pp-fg-muted">{doc.description}</p>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs sm:text-sm text-pp-fg-soft capitalize">
                    {enumLabel(t, documentTypeKeys, doc.documentType)}
                  </td>
                  <td className="px-4 py-3 text-xs sm:text-sm text-pp-fg-soft font-mono">
                    {doc.documentNo ? <bdi dir="ltr">{doc.documentNo}</bdi> : '-'}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${
                      doc.isExpired
                        ? 'bg-pp-danger-soft text-pp-danger'
                        : doc.status === 'valid'
                          ? 'bg-pp-success-soft text-pp-success'
                          : 'bg-pp-surface-2 text-pp-fg-soft'
                    }`}>
                      {doc.isExpired ? t('dealersDetail.expired') : doc.status ? enumLabel(t, documentStatusKeys, doc.status) : doc.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs sm:text-sm text-pp-fg-muted">
                    {(doc.expiryDate ? (formatting.context.locale === 'en' ? doc.expiryDate : formatting.formatCivilDate(doc.expiryDate)) : null) || '-'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// --- Shared Components ---
function InfoField({
  label,
  value,
  mono,
  ltr,
  icon,
}: {
  label: string
  value: string | null | undefined
  mono?: boolean
  ltr?: boolean
  icon?: React.ReactNode
}) {
  return (
    <div>
      <span className="text-xs font-medium text-pp-fg-muted uppercase tracking-wider flex items-center gap-1">
        {icon}
        {label}
      </span>
      <p className={`mt-0.5 text-sm text-pp-fg ${mono ? 'font-mono' : ''}`}>
        {value ? (mono || ltr ? <bdi dir="ltr">{value}</bdi> : value) : <span className="text-pp-fg-muted">-</span>}
      </p>
    </div>
  )
}

/**
 * The dealer is a company-level record: a branch-limited person gets the
 * company-only screen and the page is never mounted, so the refused request
 * for the dealer is not even made (station 1.9c, part C, R-C4, R-C6).
 */
export default function DealerDetailPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  return (
    <CompanyScopeGuard>
      <DealerDetailPageInner params={params} />
    </CompanyScopeGuard>
  )
}
