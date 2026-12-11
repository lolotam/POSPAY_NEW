'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { usePaginatedData } from '@/hooks'
import { Pagination } from '@/components/ui/pagination'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { Breadcrumb } from '@/components/ui/page-header'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { Input } from '@/components/ui/input'
import { useStaffStatusLabel } from '@/app/c/[slug]/hr/_shared/staff-i18n'
import { Banknote, Loader2, Search, Eye, Plus } from 'lucide-react'
import Link from 'next/link'

interface EmployeeAdvance {
  id: string
  advanceNo: string
  employeeName: string
  requestedAmount: string
  approvedAmount: string | null
  disbursedAmount: string | null
  recoveredAmount: string
  balanceAmount: string
  status: string
  createdAt: string
}

const statusColors: Record<string, string> = {
  draft: 'bg-pp-surface-2 text-pp-fg',
  pending_approval: 'bg-pp-warning-soft text-pp-warning',
  approved: 'bg-pp-info-soft text-pp-info',
  disbursed: 'border border-pp-info text-pp-info',
  partially_recovered: 'border border-pp-warning text-pp-warning',
  fully_recovered: 'bg-pp-success-soft text-pp-success',
  cancelled: 'bg-pp-danger-soft text-pp-danger',
}

function fmt(val: string | number | null, currency: string) {
  if (val == null) return '—'
  return displayMoney(val, currency)
}

function EmployeeAdvancesPageInner() {
  const t = useTranslations('staff')
  const statusLabel = useStaffStatusLabel()
  const { tenantSlug: slug, currency } = useCompany()
  const [statusFilter, setStatusFilter] = useState('')

  const {
    data: advances,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
  } = usePaginatedData<EmployeeAdvance>({
    endpoint: '/api/employee-advances',
    entityType: 'employee-advance',
    storageKey: 'employee-advances-page-size',
    additionalParams: statusFilter ? { status: statusFilter } : undefined,
  })

  return (
    <PermissionGuard permission="approveAdvances">
      <div className="p-6 space-y-6">
        <Breadcrumb
          items={[
            { label: t('common.breadcrumb.hr') },
            { label: t('advances.title') },
          ]}
        />

        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3 flex-1 flex-wrap">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-pp-fg-muted pointer-events-none" />
              <Input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('advances.searchPlaceholder')}
                aria-label={t('advances.searchPlaceholder')}
                className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 w-full ps-10 pe-4 py-2 border border-pp-border-strong rounded text-sm bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted"
              />
            </div>
            <select
              value={statusFilter}
              aria-label={t('advances.columns.status')}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong rounded text-sm bg-pp-surface text-pp-fg"
            >
              <option value="">{t('advances.allStatus')}</option>
              <option value="draft">{t('common.status.draft')}</option>
              <option value="pending_approval">{t('common.status.pendingApproval')}</option>
              <option value="approved">{t('common.status.approved')}</option>
              <option value="disbursed">{t('common.status.disbursed')}</option>
              <option value="partially_recovered">{t('common.status.partiallyRecovered')}</option>
              <option value="fully_recovered">{t('common.status.fullyRecovered')}</option>
              <option value="cancelled">{t('common.status.cancelled')}</option>
            </select>
          </div>
          <Link
            href={`/c/${slug}/hr/employee-advances/new`}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded text-sm font-medium hover:bg-pp-primary-hover"
          >
            <Plus className="w-4 h-4" />
            {t('advances.newAdvance')}
          </Link>
        </div>

        <div className="bg-pp-surface rounded border border-pp-border">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="w-6 h-6 animate-spin text-pp-fg-muted" />
            </div>
          ) : advances.length === 0 ? (
            <div className="text-center py-12 text-pp-fg-muted">
              <Banknote className="w-12 h-12 mx-auto mb-3 text-pp-fg-muted" />
              <p>{t('advances.empty')}</p>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="table-sticky-header">
                    <tr className="border-b border-pp-border text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                      <th className="px-4 py-3">{t('advances.columns.advanceNo')}</th>
                      <th className="px-4 py-3">{t('advances.columns.employee')}</th>
                      <th className="px-4 py-3 text-end">{t('advances.columns.requested')}</th>
                      <th className="px-4 py-3 text-end">{t('advances.columns.approved')}</th>
                      <th className="px-4 py-3 text-end">{t('advances.columns.balance')}</th>
                      <th className="px-4 py-3">{t('advances.columns.status')}</th>
                      <th className="px-4 py-3 w-16"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-pp-border">
                    {advances.map((adv) => (
                      <tr key={adv.id} className="hover:bg-pp-surface-2">
                        <td className="px-4 py-3 text-sm font-mono">
                          <bdi dir="ltr">{adv.advanceNo}</bdi>
                        </td>
                        <td className="px-4 py-3 text-sm font-medium">{adv.employeeName}</td>
                        <td className="px-4 py-3 text-sm text-end">{fmt(adv.requestedAmount, currency)}</td>
                        <td className="px-4 py-3 text-sm text-end">{fmt(adv.approvedAmount, currency)}</td>
                        <td className="px-4 py-3 text-sm text-end font-medium">
                          {Number(adv.balanceAmount) > 0 ? fmt(adv.balanceAmount, currency) : '—'}
                        </td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex px-2 py-0.5 text-xs font-medium rounded-full ${statusColors[adv.status] || ''}`}>
                            {statusLabel(adv.status)}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <Link
                            href={`/c/${slug}/hr/employee-advances/${adv.id}`}
                            aria-label={t('advances.viewAdvance')}
                            title={t('advances.viewAdvance')}
                            className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 p-1 text-pp-fg-muted hover:text-pp-primary inline-flex items-center justify-center xl:inline-block"
                          >
                            <Eye className="w-4 h-4" />
                          </Link>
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
                onPageSizeChange={setPageSize}
                className="border-t border-pp-border px-4"
              />
            </>
          )}
        </div>
      </div>
    </PermissionGuard>
  )
}

export default function EmployeeAdvancesPage() {
  return (
    <CompanyScopeGuard>
      <EmployeeAdvancesPageInner />
    </CompanyScopeGuard>
  )
}