'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { Plus, FileSpreadsheet } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useParams, useRouter } from 'next/navigation'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { usePaginatedData } from '@/hooks'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Pagination, StatusBadge } from '@/components/ui'

interface Budget {
  id: string
  name: string
  status: 'draft' | 'active' | 'cancelled'
  createdAt: string
  updatedAt: string
  fiscalYear?: {
    id: string
    name: string
  } | null
  costCenter?: {
    id: string
    name: string
  } | null
}

function BudgetsPageInner() {
  const t = useTranslations('accounting')
  const params = useParams()
  const slug = params.slug as string
  const router = useRouter()

  const {
    data: budgets,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<Budget>({
    endpoint: '/api/accounting/budgets',
    entityType: 'budget',
    storageKey: 'budgets-page-size',
  })

  function formatDate(dateStr: string) {
    if (!dateStr) return '-'
    return new Date(dateStr).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    })
  }

  if (loading && budgets.length === 0) {
    return <PageLoading text={t('budgets.loading')} />
  }

  return (
    <ListPageLayout
      module={t('common.module')}
      moduleHref="/accounting"
      title={t('budgets.title')}
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('budgets.searchPlaceholder')}
      actionContent={
        <button
          onClick={() => router.push(`/c/${slug}/accounting/budgets/new`)}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          {t('budgets.addBudget')}
        </button>
      }
    >
      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">{t('budgets.caption')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('budgets.nameColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('budgets.fiscalYearColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('budgets.costCenterColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-center text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('budgets.statusColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('budgets.createdColumn')}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-pp-border">
            {budgets.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-12 text-center text-pp-fg-muted">
                  <div className="flex flex-col items-center gap-2">
                    <FileSpreadsheet size={32} className="text-pp-fg-muted" />
                    <p>{t('budgets.empty')}</p>
                  </div>
                </td>
              </tr>
            ) : (
              budgets.map((budget) => (
                <tr
                  key={budget.id}
                  onClick={() => router.push(`/c/${slug}/accounting/budgets/${budget.id}`)}
                  className="hover:bg-pp-surface-2 cursor-pointer transition-colors"
                >
                  <td className="px-3 py-2.5 text-[12px] whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                    <span className="font-medium text-pp-fg">
                      {budget.name}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-[12px] whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft">
                    {budget.fiscalYear?.name || '-'}
                  </td>
                  <td className="px-3 py-2.5 text-[12px] whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft">
                    {budget.costCenter?.name || '-'}
                  </td>
                  <td className="px-3 py-2.5 text-center text-[12px] whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                    <StatusBadge status={budget.status} size="sm" />
                  </td>
                  <td className="px-3 py-2.5 text-[12px] whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft">
                    <bdi dir="ltr">{formatDate(budget.createdAt)}</bdi>
                  </td>
                </tr>
              ))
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
          className="border-t border-pp-border px-4 pagination-sticky"
        />
      </div>
    </ListPageLayout>
  )
}

export default function BudgetsPage() {
  return (
    <CompanyScopeGuard>
      <BudgetsPageInner />
    </CompanyScopeGuard>
  )
}