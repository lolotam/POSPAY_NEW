'use client'

import { useTranslations } from 'next-intl'
import { useFormatting } from '@/hooks/useFormatting'
import { usePaginatedData } from '@/hooks'
import { displayMoney } from '@/lib/utils/money-values'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { Pagination } from '@/components/ui/pagination'
import { Breadcrumb } from '@/components/ui/page-header'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useStaffStatusLabel } from '@/app/c/[slug]/hr/_shared/staff-i18n'
import { Loader2, DollarSign } from 'lucide-react'

interface MyCommission {
  id: string
  saleId: string | null
  workOrderId: string | null
  amount: string
  status: string
  createdAt: string
  description: string | null
}

function fmt(val: string | number | null, currency: string) {
  if (val == null) return '—'
  return displayMoney(val, currency)
}

const statusColors: Record<string, string> = {
  pending: 'bg-pp-warning-soft text-pp-warning',
  approved: 'bg-pp-info-soft text-pp-info',
  paid: 'bg-pp-success-soft text-pp-success',
  cancelled: 'bg-pp-danger-soft text-pp-danger',
}

export default function MyCommissionsPage() {
  const t = useTranslations('staff')
  const formatting = useFormatting()
  const statusLabel = useStaffStatusLabel()
  const { tenantSlug: slug, currency } = useCompany()

  const {
    data: commissions,
    pagination,
    loading,
    setPage,
    setPageSize,
  } = usePaginatedData<MyCommission>({
    endpoint: '/api/my/commissions',
    entityType: 'commission',
    storageKey: 'my-commissions-page-size',
  })

  return (
    <PermissionGuard permission="viewOwnCommissions">
      <div className="p-6 space-y-6">
        <Breadcrumb
          items={[
            { label: t('myPortal.title'), href: `/c/${slug}/my` },
            { label: t('myCommissions.title') },
          ]}
        />

        <h2 className="text-lg font-semibold">{t('myCommissions.title')}</h2>

        <div className="bg-pp-surface rounded border border-pp-border">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="w-6 h-6 animate-spin text-pp-fg-muted" />
            </div>
          ) : commissions.length === 0 ? (
            <div className="text-center py-12 text-pp-fg-muted">
              <DollarSign className="w-12 h-12 mx-auto mb-3 text-pp-fg-muted" />
              <p>{t('myCommissions.empty')}</p>
              <p className="text-sm mt-1">{t('myCommissions.emptyHint')}</p>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="table-sticky-header">
                    <tr className="border-b border-pp-border text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                      <th className="px-4 py-3">{t('myCommissions.columns.date')}</th>
                      <th className="px-4 py-3">{t('myCommissions.columns.description')}</th>
                      <th className="px-4 py-3 text-end">{t('myCommissions.columns.amount')}</th>
                      <th className="px-4 py-3">{t('myCommissions.columns.status')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-pp-border">
                    {commissions.map((c) => (
                      <tr key={c.id} className="hover:bg-pp-surface-2">
                        <td className="px-4 py-3 text-sm">
                          <bdi dir="ltr">{formatting.formatCivilDate(c.createdAt)}</bdi>
                        </td>
                        <td className="px-4 py-3 text-sm">
                          {c.description ||
                            (c.saleId
                              ? t('myCommissions.saleCommission')
                              : c.workOrderId
                                ? t('myCommissions.serviceCommission')
                                : t('myCommissions.commission'))}
                        </td>
                        <td className="px-4 py-3 text-sm text-end font-medium">{fmt(c.amount, currency)}</td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex px-2 py-0.5 text-xs font-medium rounded-full ${statusColors[c.status] || 'bg-pp-surface-2 text-pp-fg'}`}>
                            {statusLabel(c.status)}
                          </span>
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
