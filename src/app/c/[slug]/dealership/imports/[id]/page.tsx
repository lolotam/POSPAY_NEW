'use client'

import { useState, useCallback, use } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  Home, ChevronRight, ArrowLeft, Trash2, Ship,
  FileText, DollarSign, Clock, Upload, Calendar,
  MapPin, Hash, FileCheck, AlertCircle
} from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useCurrency, useRealtimeData } from '@/hooks'
import { DetailPageActions, type ActionConfig } from '@/components/ui/detail-page-actions'
import { PageLoading } from '@/components/ui/loading-spinner'
import { toast } from '@/components/ui/toast'
import { DocumentCommentsAndActivity } from '@/components/ui/document-comments'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { compareMoneyExact, formatMoney, sumMoney } from '@/lib/money'
import { formatImportMoney } from '@/lib/dealership/import-currencies'
import { useFormatting } from '@/hooks/useFormatting'
import {
  isLegacySriLankanImport,
  type LegacySriLankanTaxColumns,
} from '@/lib/dealership/import-tax-calculator'

interface VehicleImport extends LegacySriLankanTaxColumns {
  id: string
  importNo: string
  vehicleInventoryId: string | null
  supplierId: string | null
  purchaseOrderId: string | null
  fobValue: string | null
  freightCost: string | null
  insuranceCost: string | null
  cifValue: string | null
  cifCurrency: string | null
  exchangeRate: string | null
  cifValueLocal: string | null
  customsImportDuty: string | null
  customsImportDutyRate: string | null
  totalTaxes: string | null
  totalLandedCost: string | null
  hsCode: string | null
  engineCapacityCc: number | null
  enginePowerKw: string | null
  importCountry: string | null
  yearOfManufacture: number | null
  billOfLadingNo: string | null
  lcNo: string | null
  customsDeclarationNo: string | null
  portOfEntry: string | null
  arrivalDate: string | null
  clearanceDate: string | null
  registrationNo: string | null
  status: string
  notes: string | null
  additionalCosts: string | null
  additionalCostsBreakdown: unknown[]
  documents: unknown[]
  createdAt: string
  updatedAt: string | null
}

interface VehicleDocument {
  id: string
  documentType: string
  name: string
  description: string | null
  fileUrl: string | null
  fileType: string | null
  fileSize: number | null
  issueDate: string | null
  expiryDate: string | null
  isExpired: boolean
  documentNo: string | null
  status: string
  createdAt: string
}

const statusColors: Record<string, string> = {
  pending: 'bg-pp-warning-soft text-pp-warning',
  in_transit: 'bg-pp-info-soft text-pp-info',
  at_port: 'bg-pp-surface text-pp-info border border-pp-info',
  customs_clearing: 'bg-pp-surface text-pp-warning border border-pp-warning',
  cleared: 'bg-pp-success-soft text-pp-success',
  registered: 'bg-pp-surface text-pp-success border border-pp-success',
}

const statusLabels: Record<string, string> = {
  pending: 'Pending',
  in_transit: 'In Transit',
  at_port: 'At Port',
  customs_clearing: 'Customs Clearing',
  cleared: 'Cleared',
  registered: 'Registered',
}

function ImportDetailPageInner({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { id } = use(params)
  const router = useRouter()
  const { tenantSlug } = useCompany()
  const { currency } = useCurrency()

  const [data, setData] = useState<VehicleImport | null>(null)
  const [documents, setDocuments] = useState<VehicleDocument[]>([])
  const [loading, setLoading] = useState(true)
  const [activeTab, setActiveTab] = useState('overview')

  const tabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'documents', label: 'Documents' },
    { id: 'timeline', label: 'Timeline' },
  ]

  const fetchData = useCallback(async () => {
    try {
      const res = await fetch(`/api/vehicle-imports/${id}`)
      if (res.ok) {
        const d = await res.json()
        setData(d)
      } else {
        toast.error('Import record not found')
        router.push(`/c/${tenantSlug}/dealership/imports`)
      }
    } catch (error) {
      console.error('Failed to fetch import:', error)
      toast.error('Error loading import record')
    } finally {
      setLoading(false)
    }
  }, [id, router, tenantSlug])

  const fetchDocuments = useCallback(async () => {
    try {
      const res = await fetch(`/api/vehicle-documents?vehicleImportId=${id}&all=true`)
      if (res.ok) {
        const d = await res.json()
        setDocuments(Array.isArray(d) ? d : d.data || [])
      }
    } catch (error) {
      console.error('Failed to fetch documents:', error)
    }
  }, [id])

  useRealtimeData(fetchData, { entityType: 'vehicle-import' })
  useRealtimeData(fetchDocuments, { entityType: 'vehicle-document' })

  async function handleDelete() {
    const res = await fetch(`/api/vehicle-imports/${id}`, { method: 'DELETE' })
    if (res.ok) {
      toast.success('Import record deleted')
      router.push(`/c/${tenantSlug}/dealership/imports`)
    } else {
      const err = await res.json()
      toast.error(err.error || 'Failed to delete import')
    }
  }

  if (loading) {
    return <PageLoading text="Loading import details..." />
  }

  if (!data) {
    return (
      <div className="flex items-center justify-center h-64">
        <p className="text-pp-fg-muted">Import record not found</p>
      </div>
    )
  }

  const canDelete = data.status !== 'cleared' && data.status !== 'registered'

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-sm text-pp-fg-muted flex-wrap">
        <Link href={`/c/${tenantSlug}/dashboard`} className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 hover:text-pp-accent" aria-label="Dashboard">
          <Home size={14} />
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <Link href={`/c/${tenantSlug}/dealership/imports`} className="hover:text-pp-accent">
          Vehicle Imports
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <span className="text-pp-fg font-medium"><bdi dir="ltr">{data.importNo}</bdi></span>
      </div>

      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <button
            onClick={() => router.push(`/c/${tenantSlug}/dealership/imports`)}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg-muted hover:text-pp-fg hover:bg-pp-surface-2 rounded"
          >
            <ArrowLeft size={20} className="rtl:-scale-x-100" />
          </button>
          <div>
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-2xl font-bold text-pp-fg"><bdi dir="ltr">{data.importNo}</bdi></h1>
              <span className={`px-2.5 py-1 rounded-full text-xs font-medium ${statusColors[data.status] || 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                {statusLabels[data.status] || data.status}
              </span>
            </div>
            <p className="text-sm text-pp-fg-muted mt-1">
              {data.importCountry ? `From ${data.importCountry}` : 'Vehicle Import Record'}
              {data.portOfEntry ? ` via ${data.portOfEntry}` : ''}
            </p>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="border-b border-pp-border overflow-x-auto">
        <nav className="flex gap-4 -mb-px">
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
      {activeTab === 'overview' && <OverviewTab data={data} companyCurrency={currency} />}
      {activeTab === 'documents' && <DocumentsTab documents={documents} importId={id} tenantSlug={tenantSlug} />}
      {activeTab === 'timeline' && <TimelineTab data={data} />}

      <DocumentCommentsAndActivity
        documentType="vehicle_import"
        documentId={id}
        entityType="vehicle-import"
      />

      <DetailPageActions actions={(() => {
        const a: ActionConfig[] = []
        if (canDelete) {
          a.push({
            key: 'delete',
            label: 'Delete',
            icon: <Trash2 size={14} />,
            variant: 'danger',
            position: 'left',
            onClick: handleDelete,
            confirmation: {
              title: 'Delete Import Record',
              message: `Are you sure you want to delete import ${data.importNo}? This action cannot be undone.`,
              variant: 'danger',
              confirmText: 'Delete',
            },
          })
        }
        return a
      })()} />
    </div>
  )
}

// --- Overview Tab ---
function OverviewTab({
  data,
  companyCurrency,
}: {
  data: VehicleImport
  companyCurrency: string
}) {
  // The formatting of the screen: the instant of the import is read in the
  // effective zone of the tenant. The amounts of the import keep the
  // currency path of PM3: they are the money of the import, not the money of
  // the tenant.
  const formatting = useFormatting()
  const cifCurrency = data.cifCurrency || 'USD'
  const isLegacy = isLegacySriLankanImport(data)
  const localCurrency = isLegacy ? 'LKR' : companyCurrency
  const hasCalculation =
    data.totalLandedCost != null || data.customsImportDuty != null || data.totalTaxes != null
  const otherLegacyTaxes = isLegacy
    ? sumMoney(
        [
          data.surcharge ?? '0',
          data.exciseDuty ?? '0',
          data.luxuryTax ?? '0',
          data.vatAmount ?? '0',
          data.palCharge ?? '0',
          data.cessFee ?? '0',
        ],
        localCurrency,
      )
    : null

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {isLegacy && (
        <div className="lg:col-span-2 p-4 bg-pp-warning-soft border border-pp-warning/40 rounded flex items-start gap-3">
          <AlertCircle size={18} className="text-pp-warning shrink-0 mt-0.5" />
          <div className="text-sm text-pp-fg">
            <p className="font-semibold">Legacy Sri Lankan calculation (LKR)</p>
            <p className="text-pp-fg-soft mt-0.5">
              These stored local figures are historical LKR amounts from before the GCC customs update. Recalculate with a new exchange rate to convert them into {companyCurrency}.
            </p>
          </div>
        </div>
      )}
      {/* Left Column */}
      <div className="space-y-6">
        {/* CIF Breakdown */}
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="px-4 py-3 border-b border-pp-border flex items-center gap-2">
            <DollarSign size={18} className="text-pp-success" />
            <h2 className="text-base font-semibold text-pp-fg">CIF Breakdown</h2>
          </div>
          <div className="p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <ValueCard label="FOB Value" value={data.fobValue} currency={cifCurrency} />
              <ValueCard label="Freight" value={data.freightCost} currency={cifCurrency} />
              <ValueCard label="Insurance" value={data.insuranceCost} currency={cifCurrency} />
            </div>
            <hr className="border-pp-border" />
            <div className="flex justify-between items-center">
              <span className="text-sm text-pp-fg-muted">CIF Value ({cifCurrency})</span>
              <span className="font-semibold text-pp-fg tabular-nums">
                {data.cifValue != null
                  ? <bdi dir="ltr">{formatImportMoney(data.cifValue, cifCurrency)}</bdi>
                  : '-'}
              </span>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-sm text-pp-fg-muted">
                Exchange rate (to {localCurrency})
              </span>
              <span className="text-sm text-pp-fg-soft tabular-nums">
                {data.exchangeRate != null
                  ? <>1 {cifCurrency} = {localCurrency} <bdi dir="ltr">{data.exchangeRate}</bdi></>
                  : '-'}
              </span>
            </div>
            <div className="p-3 bg-pp-info-soft rounded border border-pp-info/30">
              <div className="flex justify-between items-center">
                <span className="text-sm font-medium text-pp-fg-soft">CIF Value ({localCurrency})</span>
                <span className="text-lg font-bold text-pp-info tabular-nums">
                  {data.cifValueLocal != null
                    ? <bdi dir="ltr">{formatMoney(data.cifValueLocal, localCurrency)}</bdi>
                    : '-'}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Tracking Info */}
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="px-4 py-3 border-b border-pp-border flex items-center gap-2">
            <Ship size={18} className="text-pp-info" />
            <h2 className="text-base font-semibold text-pp-fg">Tracking Information</h2>
          </div>
          <div className="p-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <InfoField label="Bill of Lading No" value={data.billOfLadingNo} icon={<Hash size={14} />} mono />
              <InfoField label="LC No" value={data.lcNo} icon={<FileCheck size={14} />} mono />
              <InfoField label="Customs Declaration No" value={data.customsDeclarationNo} icon={<FileText size={14} />} mono />
              <InfoField label="Port of Entry" value={data.portOfEntry} icon={<MapPin size={14} />} />
              <InfoField label="Import Country" value={data.importCountry} />
              <InfoField label="Registration No" value={data.registrationNo} mono />
              <InfoField label="Arrival Date" value={data.arrivalDate} icon={<Calendar size={14} />} />
              <InfoField label="Clearance Date" value={data.clearanceDate} icon={<Calendar size={14} />} />
            </div>
          </div>
        </div>

        {/* Vehicle Specs */}
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="px-4 py-3 border-b border-pp-border flex items-center gap-2">
            <FileText size={18} className="text-pp-fg-muted" />
            <h2 className="text-base font-semibold text-pp-fg">Vehicle Specifications</h2>
          </div>
          <div className="p-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <InfoField label="Year of Manufacture" value={data.yearOfManufacture?.toString()} />
              <InfoField label="Engine Capacity" value={data.engineCapacityCc ? `${data.engineCapacityCc} cc` : null} />
              <InfoField label="Engine Power" value={data.enginePowerKw ? `${data.enginePowerKw} kW` : null} />
              <InfoField label="HS Code" value={data.hsCode} mono />
            </div>
          </div>
        </div>
      </div>

      {/* Right Column */}
      <div className="space-y-6">
        {/* Customs Breakdown */}
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="px-4 py-3 border-b border-pp-border flex items-center gap-2">
            <FileText size={18} className="text-pp-warning" />
            <h2 className="text-base font-semibold text-pp-fg">Customs Breakdown</h2>
          </div>
          <div className="p-4">
            {hasCalculation ? (
              <div className="space-y-3">
                <div className="flex justify-between items-center text-sm">
                  <span className="text-pp-fg-soft">CIF ({localCurrency})</span>
                  <span className="text-pp-fg font-medium tabular-nums">
                    {data.cifValueLocal != null
                      ? <bdi dir="ltr">{formatMoney(data.cifValueLocal, localCurrency)}</bdi>
                      : '-'}
                  </span>
                </div>
                <div className="flex justify-between items-center text-sm">
                  <span className="text-pp-fg-soft">
                    Customs Duty
                    {data.customsImportDutyRate != null && (
                      <span className="ms-1 text-xs text-pp-fg-muted">
                        ({data.customsImportDutyRate}%)
                      </span>
                    )}
                  </span>
                  <span className="text-pp-fg font-medium tabular-nums">
                    {data.customsImportDuty != null
                      ? <bdi dir="ltr">{formatMoney(data.customsImportDuty, localCurrency)}</bdi>
                      : '-'}
                  </span>
                </div>
                {isLegacy && otherLegacyTaxes != null && (
                  <div className="flex justify-between items-center text-sm">
                    <span className="text-pp-fg-soft">Other legacy taxes</span>
                    <span className="text-pp-fg font-medium tabular-nums">
                      <bdi dir="ltr">{formatMoney(otherLegacyTaxes, localCurrency)}</bdi>
                    </span>
                  </div>
                )}
                <div className="flex justify-between items-center text-sm">
                  <span className="text-pp-fg-soft">Additional Costs</span>
                  <span className="text-pp-fg font-medium tabular-nums">
                    {data.additionalCosts != null
                      ? <bdi dir="ltr">{formatMoney(data.additionalCosts, localCurrency)}</bdi>
                      : '-'}
                  </span>
                </div>

                <hr className="border-pp-border" />
                <div className="flex justify-between items-center font-semibold text-sm">
                  <span className="text-pp-fg-soft">Total Taxes</span>
                  <span className="text-pp-danger tabular-nums">
                    {data.totalTaxes != null
                      ? <bdi dir="ltr">{formatMoney(data.totalTaxes, localCurrency)}</bdi>
                      : '-'}
                  </span>
                </div>
              </div>
            ) : (
              <div className="text-center py-6">
                <AlertCircle size={32} className="mx-auto text-pp-fg-muted mb-2" />
                <p className="text-sm text-pp-fg-muted">
                  Taxes have not been calculated yet
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Total Landed Cost */}
        <div className="bg-pp-success-soft rounded border border-pp-success/30 p-6">
          <div className="text-center">
            <p className="text-sm font-medium text-pp-fg-muted uppercase tracking-wider">Total Landed Cost</p>
            <p className="text-3xl font-bold text-pp-success mt-2 tabular-nums">
              {data.totalLandedCost != null
                ? <bdi dir="ltr">{formatMoney(data.totalLandedCost, localCurrency)}</bdi>
                : '-'}
            </p>
            {data.cifValueLocal != null && hasCalculation && (
              <p className="text-xs text-pp-fg-muted mt-2" dir="ltr">
                CIF <bdi dir="ltr">{formatMoney(data.cifValueLocal, localCurrency)}</bdi>
                {data.customsImportDuty != null && (
                  <> + Customs Duty <bdi dir="ltr">{formatMoney(data.customsImportDuty, localCurrency)}</bdi></>
                )}
                {isLegacy && otherLegacyTaxes != null && (
                  <> + Other legacy taxes <bdi dir="ltr">{formatMoney(otherLegacyTaxes, localCurrency)}</bdi></>
                )}
                {data.additionalCosts != null && (
                  <> + Additional Costs <bdi dir="ltr">{formatMoney(data.additionalCosts, localCurrency)}</bdi></>
                )}
              </p>
            )}
          </div>
        </div>

        {/* Notes */}
        {data.notes && (
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border">
              <h2 className="text-base font-semibold text-pp-fg">Notes</h2>
            </div>
            <div className="p-4">
              <p className="text-sm text-pp-fg-soft whitespace-pre-wrap">{data.notes}</p>
            </div>
          </div>
        )}

        {/* Timestamps */}
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="px-4 py-3 border-b border-pp-border flex items-center gap-2">
            <Clock size={18} className="text-pp-fg-muted" />
            <h2 className="text-base font-semibold text-pp-fg">Record Info</h2>
          </div>
          <div className="p-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <InfoField
                label="Created"
                value={data.createdAt ? formatting.formatDateTime(data.createdAt) : null}
              />
              <InfoField
                label="Last Updated"
                value={data.updatedAt ? formatting.formatDateTime(data.updatedAt) : null}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

// --- Documents Tab ---
function DocumentsTab({ documents, importId, tenantSlug: _tenantSlug }: { documents: VehicleDocument[]; importId: string; tenantSlug: string }) {
  // The formatting of the screen: the day of a document is the civil day it
  // names.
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
        formData.append('attachedToType', 'vehicle_import')
        formData.append('attachedToId', importId)
        const res = await fetch('/api/files', {
          method: 'POST',
          body: formData,
        })
        if (!res.ok) {
          const data = await res.json()
          toast.error(data.error || `Failed to upload ${file.name}`)
        }
      }
      toast.success('Document uploaded successfully')
    } catch (error) {
      console.error('Error uploading document:', error)
      toast.error('Failed to upload document')
    } finally {
      setUploading(false)
      e.target.value = ''
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="text-sm font-medium text-pp-fg-soft">
          {documents.length} document{documents.length !== 1 ? 's' : ''} attached
        </h3>
        <label
          className={`min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-accent bg-pp-accent-soft border border-pp-accent/30 rounded hover:bg-pp-accent-soft/80 cursor-pointer ${uploading ? 'opacity-50 cursor-not-allowed' : ''}`}
        >
          <input type="file" multiple className="hidden" onChange={handleDocumentUpload} disabled={uploading} />
          <Upload size={16} />
          {uploading ? 'Uploading...' : 'Upload Document'}
        </label>
      </div>

      {documents.length === 0 ? (
        <div className="bg-pp-surface rounded border border-pp-border p-8 text-center">
          <FileText size={36} className="mx-auto text-pp-fg-muted mb-3" />
          <p className="text-sm text-pp-fg-muted">No documents attached to this import record</p>
          <p className="text-xs text-pp-fg-muted mt-1">
            Upload bills of lading, customs declarations, invoices, and other related documents
          </p>
        </div>
      ) : (
        <div className="bg-pp-surface rounded border border-pp-border overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead className="bg-pp-surface-2 table-sticky-header">
              <tr className="border-b border-pp-border">
                <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">Document</th>
                <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">Type</th>
                <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">Doc No</th>
                <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">Status</th>
                <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pp-border">
              {documents.map((doc) => (
                <tr key={doc.id} className="hover:bg-pp-surface-2">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <FileText size={16} className="text-pp-fg-muted" />
                      <div>
                        <p className="text-sm font-medium text-pp-fg">{doc.name}</p>
                        {doc.description && (
                          <p className="text-xs text-pp-fg-muted">{doc.description}</p>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <span className="text-sm text-pp-fg-soft capitalize">
                      {doc.documentType.replace(/_/g, ' ')}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className="text-sm text-pp-fg-soft font-mono">
                      {doc.documentNo ? <bdi dir="ltr">{doc.documentNo}</bdi> : '-'}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${
                      doc.isExpired
                        ? 'bg-pp-danger-soft text-pp-danger'
                        : doc.status === 'valid'
                          ? 'bg-pp-success-soft text-pp-success'
                          : 'bg-pp-surface-2 text-pp-fg-soft'
                    }`}>
                      {doc.isExpired ? 'Expired' : doc.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-sm text-pp-fg-muted">
                    {doc.issueDate || formatting.formatCivilDate(doc.createdAt)}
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

// --- Timeline Tab ---
function TimelineTab({ data }: { data: VehicleImport }) {
  const steps = [
    { status: 'pending', label: 'Pending', description: 'Import record created' },
    { status: 'in_transit', label: 'In Transit', description: 'Vehicle is being shipped' },
    { status: 'at_port', label: 'At Port', description: 'Vehicle arrived at port' },
    { status: 'customs_clearing', label: 'Customs Clearing', description: 'Undergoing customs clearance' },
    { status: 'cleared', label: 'Cleared', description: 'Customs clearance completed' },
    { status: 'registered', label: 'Registered', description: 'Vehicle registration completed' },
  ]

  const currentIndex = steps.findIndex(s => s.status === data.status)

  return (
    <div className="bg-pp-surface rounded border border-pp-border p-6">
      <div className="space-y-0">
        {steps.map((step, index) => {
          const isCompleted = index < currentIndex
          const isCurrent = index === currentIndex
          const isFuture = index > currentIndex

          return (
            <div key={step.status} className="flex gap-4">
              {/* Timeline line & dot */}
              <div className="flex flex-col items-center">
                <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                  isCompleted
                    ? 'bg-pp-success-soft'
                    : isCurrent
                      ? 'bg-pp-info-soft ring-2 ring-pp-ring'
                      : 'bg-pp-surface-2'
                }`}>
                  {isCompleted ? (
                    <svg className="w-4 h-4 text-pp-success" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                  ) : (
                    <div className={`w-2.5 h-2.5 rounded-full ${
                      isCurrent ? 'bg-pp-info' : 'bg-pp-fg-muted'
                    }`} />
                  )}
                </div>
                {index < steps.length - 1 && (
                  <div className={`w-0.5 h-12 ${
                    isCompleted ? 'bg-pp-success/40' : 'bg-pp-border'
                  }`} />
                )}
              </div>
              {/* Content */}
              <div className="pb-8">
                <p className={`text-sm font-medium ${
                  isFuture ? 'text-pp-fg-muted' : 'text-pp-fg'
                }`}>
                  {step.label}
                </p>
                <p className={`text-xs mt-0.5 ${
                  isFuture ? 'text-pp-fg-muted' : 'text-pp-fg-soft'
                }`}>
                  {step.description}
                </p>
                {isCurrent && (
                  <span className="inline-flex mt-1.5 px-2 py-0.5 rounded-full text-xs font-medium bg-pp-info-soft text-pp-info">
                    Current Status
                  </span>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// --- Shared Components ---
function InfoField({
  label,
  value,
  mono,
  icon,
}: {
  label: string
  value: string | null | undefined
  mono?: boolean
  icon?: React.ReactNode
}) {
  return (
    <div>
      <span className="text-xs font-medium text-pp-fg-muted uppercase tracking-wider flex items-center gap-1">
        {icon}
        {label}
      </span>
      <p className={`mt-0.5 text-sm text-pp-fg ${mono ? 'font-mono' : ''}`}>
        {value ? (mono ? <bdi dir="ltr">{value}</bdi> : value) : <span className="text-pp-fg-muted">-</span>}
      </p>
    </div>
  )
}

/**
 * The import record is a company-level record: a branch-limited person gets
 * the company-only screen and the page is never mounted, so the refused
 * request for the record is not even made (station 1.9c, part C, R-C4, R-C6).
 */
export default function ImportDetailPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  return (
    <CompanyScopeGuard>
      <ImportDetailPageInner params={params} />
    </CompanyScopeGuard>
  )
}

function ValueCard({ label, value, currency }: { label: string; value: string | null; currency: string }) {
  const hasPositiveValue = value != null && value !== '' && compareMoneyExact(value, '0') > 0
  return (
    <div className="bg-pp-surface-2 rounded p-3">
      <div className="text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{label}</div>
      <div className="text-sm font-bold text-pp-fg mt-1 tabular-nums">
        {hasPositiveValue
          ? <bdi dir="ltr">{formatImportMoney(value, currency)}</bdi>
          : '-'
        }
      </div>
    </div>
  )
}
