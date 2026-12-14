'use client'

import { useTranslations } from 'next-intl'
import { useFormatting } from '@/hooks/useFormatting'
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams, useRouter, useParams } from 'next/navigation'
import { Car, FileText, Clock, CheckCircle, XCircle, AlertCircle, X } from 'lucide-react'
import { usePaginatedData } from '@/hooks'
import { displayMoney } from '@/lib/utils/money-values'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money/currencies'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Pagination } from '@/components/ui/pagination'
import { ListPageLayout } from '@/components/layout/ListPageLayout'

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

interface InsuranceCompany {
  id: string
  name: string
  shortName: string | null
}

interface EstimateItem {
  id: string
  status: string
}

interface InsuranceEstimate {
  id: string
  estimateNo: string
  estimateType: 'insurance' | 'direct'
  status: string
  revisionNumber: number
  policyNumber: string | null
  claimNumber: string | null
  incidentDate: string | null
  originalTotal: string
  approvedTotal: string
  createdAt: string
  cancellationReason: string | null
  customer: Customer | null
  vehicle: Vehicle | null
  insuranceCompany: InsuranceCompany | null
  items: EstimateItem[]
}

const statusConfig = {
  draft: { color: 'bg-pp-surface-2 text-pp-fg-soft', icon: FileText, labelKey: 'shared.estimateStatus.draft' },
  submitted: { color: 'bg-pp-info-soft text-pp-info', icon: Clock, labelKey: 'shared.estimateStatus.submitted' },
  under_review: { color: 'bg-pp-warning-soft text-pp-warning', icon: AlertCircle, labelKey: 'shared.estimateStatus.under_review' },
  approved: { color: 'bg-pp-success-soft text-pp-success', icon: CheckCircle, labelKey: 'shared.estimateStatus.approved' },
  partially_approved: { color: 'bg-pp-warning-soft text-pp-warning border border-pp-warning', icon: AlertCircle, labelKey: 'shared.estimateStatus.partially_approved' },
  rejected: { color: 'bg-pp-danger-soft text-pp-danger', icon: XCircle, labelKey: 'shared.estimateStatus.rejected' },
  work_order_created: { color: 'bg-pp-primary text-pp-primary-fg', icon: CheckCircle, labelKey: 'shared.estimateStatus.work_order_created' },
  cancelled: { color: 'bg-pp-danger-soft text-pp-danger', icon: XCircle, labelKey: 'shared.estimateStatus.cancelled' },
} as const

const estimateTypeLabelKeys = {
  insurance: 'shared.estimateType.insurance',
  direct: 'shared.estimateType.direct',
} as const

export default function InsuranceEstimatesPage() {
  const t = useTranslations('autoService')
  const formatting = useFormatting()
  const company = useCompanyOptional()
  const currency = company?.currency ?? DEFAULT_CURRENCY_CODE
  const searchParams = useSearchParams()
  const router = useRouter()
  const params = useParams()
  const slug = params.slug as string
  const urlStatus = searchParams.get('status')

  const [statusFilter, setStatusFilter] = useState(urlStatus || '')
  const [insuranceFilter, setInsuranceFilter] = useState('')
  const [insuranceCompanies, setInsuranceCompanies] = useState<InsuranceCompany[]>([])

  // Fetch insurance companies for filter dropdown
  useEffect(() => {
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
    fetchInsuranceCompanies()
  }, [])

  // Build additional params for server-side filtering
  const additionalParams = useMemo(() => {
    const params: Record<string, string> = {}
    if (statusFilter && statusFilter !== 'awaiting_review') params.status = statusFilter
    if (insuranceFilter) params.insuranceCompanyId = insuranceFilter
    return params
  }, [statusFilter, insuranceFilter])

  // Paginated estimates data
  const {
    data: estimates,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<InsuranceEstimate>({
    endpoint: '/api/insurance-estimates',
    entityType: 'estimate',
    storageKey: 'insurance-estimates-page-size',
    additionalParams,
  })

  // Filter estimates client-side for special 'awaiting_review' filter
  const filteredEstimates = useMemo(() => {
    if (statusFilter === 'awaiting_review') {
      return estimates.filter(est => est.status === 'submitted' || est.status === 'under_review')
    }
    return estimates
  }, [estimates, statusFilter])

  // Handle row click - navigate to detail page
  function handleRowClick(estimateId: string) {
    router.push(`/c/${slug}/insurance-estimates/${estimateId}`)
  }

  // Stats
  const stats = useMemo(() => {
    const counts: Record<string, number> = {}
    estimates.forEach(est => {
      counts[est.status] = (counts[est.status] || 0) + 1
    })
    return counts
  }, [estimates])

  if (loading && estimates.length === 0) {
    return <PageLoading text={t('insurance.list.loading')} />
  }

  const hasFilters = !!statusFilter || !!insuranceFilter

  function clearAllFilters() {
    setStatusFilter('')
    setInsuranceFilter('')
    setPage(1)
  }

  return (
    <ListPageLayout
      module={t('shared.module')}
      moduleHref="/auto-service"
      title={t('insurance.list.title')}
      actionButton={{ label: t('insurance.list.new'), onClick: () => router.push(`/c/${slug}/insurance-estimates/new`) }}
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('insurance.list.search')}
      filterContent={
        <>
          <select
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPage(1) }}
            className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm border border-pp-border-strong rounded focus:outline-none focus:ring-1 focus:ring-pp-ring bg-pp-surface text-pp-fg"
          >
            <option value="">{t('shared.allStatuses')}</option>
            {([
              ['awaiting_review', 'shared.estimateStatus.awaiting_review'],
              ['draft', 'shared.estimateStatus.draft'],
              ['submitted', 'shared.estimateStatus.submitted'],
              ['under_review', 'shared.estimateStatus.under_review'],
              ['approved', 'shared.estimateStatus.approved'],
              ['partially_approved', 'shared.estimateStatus.partially_approved'],
              ['rejected', 'shared.estimateStatus.rejected'],
              ['work_order_created', 'shared.estimateStatus.work_order_created'],
              ['cancelled', 'shared.estimateStatus.cancelled'],
            ] as const).map(([value, labelKey]) => (
              <option key={value} value={value}>{t(labelKey)}</option>
            ))}
          </select>
          <select
            value={insuranceFilter}
            onChange={(e) => { setInsuranceFilter(e.target.value); setPage(1) }}
            className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm border border-pp-border-strong rounded focus:outline-none focus:ring-1 focus:ring-pp-ring bg-pp-surface text-pp-fg"
          >
            <option value="">{t('insurance.list.allCompanies')}</option>
            {insuranceCompanies.map(ic => (
              <option key={ic.id} value={ic.id}>{ic.shortName || ic.name}</option>
            ))}
          </select>
          {hasFilters && (
            <button onClick={clearAllFilters} className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center text-xs text-pp-fg-muted hover:text-pp-danger px-2 py-1.5">
              <X size={14} />
            </button>
          )}
        </>
      }
    >
      {/* Stats Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 mb-4 px-4 pt-4">
        <div className="bg-pp-surface p-4 rounded border border-pp-border">
          <div className="text-sm text-pp-fg-muted">{t('insurance.list.stats.drafts')}</div>
          <div className="text-2xl font-bold text-pp-fg tabular-nums">{formatting.formatCount(stats.draft || 0)}</div>
        </div>
        <div className="bg-pp-surface p-4 rounded border border-pp-border">
          <div className="text-sm text-pp-fg-muted">{t('insurance.list.stats.pendingReview')}</div>
          <div className="text-2xl font-bold text-pp-warning tabular-nums">
            {formatting.formatCount((stats.submitted || 0) + (stats.under_review || 0))}
          </div>
        </div>
        <div className="bg-pp-surface p-4 rounded border border-pp-border">
          <div className="text-sm text-pp-fg-muted">{t('insurance.list.stats.approved')}</div>
          <div className="text-2xl font-bold text-pp-success tabular-nums">
            {formatting.formatCount((stats.approved || 0) + (stats.partially_approved || 0))}
          </div>
        </div>
        <div className="bg-pp-surface p-4 rounded border border-pp-border">
          <div className="text-sm text-pp-fg-muted">{t('insurance.list.stats.converted')}</div>
          <div className="text-2xl font-bold text-pp-info tabular-nums">{formatting.formatCount(stats.work_order_created || 0)}</div>
        </div>
      </div>

      {/* Table */}
      <div className="bg-pp-surface rounded border border-pp-border overflow-x-auto mx-4">
        <table className="w-full text-xs sm:text-sm">
          <caption className="sr-only">{t('insurance.list.caption')}</caption>
          <thead className="bg-pp-surface-2">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase">{t('insurance.list.columns.number')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase">{t('shared.columns.status')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase">{t('shared.columns.customer')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase">{t('shared.columns.vehicle')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase">{t('insurance.list.columns.insurance')}</th>
              <th scope="col" className="px-4 py-3 text-end text-xs font-medium text-pp-fg-muted uppercase">{t('insurance.list.columns.original')}</th>
              <th scope="col" className="px-4 py-3 text-end text-xs font-medium text-pp-fg-muted uppercase">{t('insurance.list.columns.approved')}</th>
            </tr>
          </thead>
          <tbody>
            {filteredEstimates.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-pp-fg-muted">
                  {search || statusFilter || insuranceFilter
                    ? t('insurance.list.noResults')
                    : t('insurance.list.empty')}
                </td>
              </tr>
            ) : (
              filteredEstimates.map((est) => {
                const config = statusConfig[est.status as keyof typeof statusConfig] || statusConfig.draft
                const StatusIcon = config.icon
                return (
                  <tr
                    key={est.id}
                    className="border-t border-pp-border hover:bg-pp-surface-2 cursor-pointer"
                    onClick={() => handleRowClick(est.id)}
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-pp-accent">
                          <bdi dir="ltr">{est.estimateNo}</bdi>
                        </span>
                        <span className={`text-xs px-1.5 py-0.5 rounded ${est.estimateType === 'insurance' ? 'bg-pp-info-soft text-pp-info' : 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                          {t(estimateTypeLabelKeys[est.estimateType])}
                        </span>
                        {est.revisionNumber > 1 && (
                          <span className="text-xs text-pp-fg-muted">{t('insurance.list.revision', { number: est.revisionNumber })}</span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-full ${config.color}`}>
                        <StatusIcon size={12} />
                        {t(config.labelKey)}
                      </span>
                      {est.status === 'cancelled' && est.cancellationReason && (
                        <p className="text-xs text-pp-danger mt-1" title={est.cancellationReason}>
                          {est.cancellationReason.length > 30 ? `${est.cancellationReason.slice(0, 30)}...` : est.cancellationReason}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-pp-fg-soft">
                      {est.customer?.name || '-'}
                    </td>
                    <td className="px-4 py-3">
                      {est.vehicle ? (
                        <div className="flex items-center gap-2">
                          <Car size={16} className="text-pp-fg-muted" />
                          <span className="text-pp-fg-soft">
                            {est.vehicle.licensePlate && <span className="font-medium">[<bdi dir="ltr">{est.vehicle.licensePlate}</bdi>]</span>}{' '}
                            {est.vehicle.year ? `${est.vehicle.year} ` : ''}{est.vehicle.make} {est.vehicle.model}
                          </span>
                        </div>
                      ) : '-'}
                    </td>
                    <td className="px-4 py-3 text-pp-fg-soft">
                      {est.insuranceCompany?.shortName || est.insuranceCompany?.name || '-'}
                    </td>
                    <td className="px-4 py-3 text-end font-medium text-pp-fg tabular-nums">
                      {currency} <bdi dir="ltr">{displayMoney(est.originalTotal, currency)}</bdi>
                    </td>
                    <td className="px-4 py-3 text-end font-medium tabular-nums">
                      {parseFloat(est.approvedTotal) > 0 ? (
                        <span className="text-pp-success">
                          {currency} <bdi dir="ltr">{displayMoney(est.approvedTotal, currency)}</bdi>
                        </span>
                      ) : (
                        <span className="text-pp-fg-muted">-</span>
                      )}
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>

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
    </ListPageLayout>
  )
}
