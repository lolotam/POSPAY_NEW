'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useEffect, useCallback, useMemo } from 'react'
import { useTranslations } from 'next-intl'
import { useFormatting } from '@/hooks/useFormatting'
import { compareMoneyExact } from '@/lib/money'
import { useSearchParams } from 'next/navigation'
import { ChevronDown, X } from 'lucide-react'
import { Select, SelectContent, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@ui-sdk/react/select'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { usePaginatedData, useRealtimeData } from '@/hooks'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Pagination } from '@/components/ui'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface Account {
  id: string
  accountNumber: string
  name: string
  isGroup: boolean
}

interface GLEntry {
  id: string
  postingDate: string
  accountId: string
  accountNumber: string
  accountName: string
  debit: string
  credit: string
  voucherType: string
  voucherNumber: string | null
  remarks: string | null
  lineKind: string | null
  createdAt: string
}

function GeneralLedgerPageInner() {
  const t = useTranslations('accountingDocs')
  const formatting = useFormatting()
  const searchParams = useSearchParams()
  const [accounts, setAccounts] = useState<Account[]>([])
  const [costCenterId, setCostCenterId] = useState('')
  const [costCentersList, setCostCentersList] = useState<{ id: string; name: string }[]>([])
  const [accountFilter, setAccountFilter] = useState(searchParams.get('accountId') || '')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [voucherId, setVoucherId] = useState(searchParams.get('voucherId') || '')
  const [voucherType, setVoucherType] = useState('')
  // Fetch accounts for filter dropdown - refreshes when accounts change
  const loadAccounts = useCallback(async () => {
    try {
      const res = await fetch('/api/accounting/accounts?all=true')
      if (res.ok) {
        const data = await res.json()
        const list = Array.isArray(data) ? data : data.data || []
        setAccounts(list.filter((a: Account) => !a.isGroup))
      }
    } catch {
      // Silently fail - filter will just have no options
    }
  }, [])

  useRealtimeData(loadAccounts, { entityType: 'account' })

  // Fetch cost centers for filter dropdown
  useEffect(() => {
    async function loadCostCenters() {
      try {
        const res = await fetch('/api/accounting/cost-centers?all=true')
        if (res.ok) {
          const data = await res.json()
          setCostCentersList(Array.isArray(data) ? data : data.data || [])
        }
      } catch {
        // Silently fail
      }
    }
    loadCostCenters()
  }, [])

  const additionalParams = useMemo(() => {
    const params: Record<string, string> = {}
    if (accountFilter) params.accountId = accountFilter
    if (fromDate) params.fromDate = fromDate
    if (toDate) params.toDate = toDate
    if (voucherId) params.voucherId = voucherId
    if (voucherType) params.voucherType = voucherType
    if (costCenterId) params.costCenterId = costCenterId
    return params
  }, [accountFilter, fromDate, toDate, voucherType, voucherId, costCenterId])

  const {
    data: entries,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<GLEntry>({
    endpoint: '/api/accounting/gl-entries',
    entityType: 'gl-entry',
    storageKey: 'gl-entries-page-size',
    additionalParams,
  })

  function clearFilters() {
    setAccountFilter('')
    setCostCenterId('')
    setFromDate('')
    setToDate('')
    setVoucherType('')
    setVoucherId('')
  }

  const hasFilters = !!voucherId || !!accountFilter || !!fromDate || !!toDate || !!voucherType || !!costCenterId

  // The stored voucher type code stays untouched; only its display label is translated.
  const voucherTypeLabels: Record<string, string> = {
    sale: t('voucherTypes.sale'),
    purchase: t('voucherTypes.purchase'),
    payment: t('voucherTypes.payment'),
    payment_entry: t('voucherTypes.payment_entry'),
    refund: t('voucherTypes.refund'),
    journal_entry: t('voucherTypes.journal_entry'),
    opening: t('voucherTypes.opening'),
    stock_adjustment: t('voucherTypes.stock_adjustment'),
    stock_transfer: t('voucherTypes.stock_transfer'),
    work_order_part: t('voucherTypes.work_order_part'),
    work_order_invoice: t('voucherTypes.work_order_invoice'),
    period_closing: t('voucherTypes.period_closing'),
    payroll: t('voucherTypes.payroll'),
  }

  // The stored line kind stays intact; only the display label is translated.
  function lineKindLabel(lineKind: string | null): string {
    if (lineKind === 'service_charge') return t('generalLedger.lineKinds.serviceCharge')
    if (lineKind === 'goods') return t('generalLedger.lineKinds.goods')
    return '-'
  }

  const voucherTypeOptions = [
    { value: 'sale', label: t('voucherTypes.sale') },
    { value: 'purchase', label: t('voucherTypes.purchase') },
    { value: 'payment', label: t('voucherTypes.payment') },
    { value: 'payment_entry', label: t('voucherTypes.payment_entry') },
    { value: 'refund', label: t('voucherTypes.refund') },
    { value: 'journal_entry', label: t('voucherTypes.journal_entry') },
    { value: 'opening', label: t('voucherTypes.opening') },
    { value: 'stock_adjustment', label: t('voucherTypes.stock_adjustment') },
    { value: 'stock_transfer', label: t('voucherTypes.stock_transfer') },
    { value: 'work_order_part', label: t('voucherTypes.work_order_part') },
    { value: 'work_order_invoice', label: t('voucherTypes.work_order_invoice') },
    { value: 'period_closing', label: t('voucherTypes.period_closing') },
    { value: 'payroll', label: t('voucherTypes.payroll') },
  ]
  const filters = [
    {
      label: t('generalLedger.allAccounts'),
      value: accountFilter,
      setValue: setAccountFilter,
      options: accounts.map(a => ({ value: a.id, label: `${a.accountNumber} - ${a.name}` })),
    },
    {
      label: t('common.allTypes'),
      value: voucherType,
      setValue: setVoucherType,
      options: voucherTypeOptions,
    },
    {
      label: t('generalLedger.allCostCenters'),
      value: costCenterId,
      setValue: setCostCenterId,
      options: costCentersList.map(cc => ({ value: cc.id, label: cc.name })),
    },
  ]

  if (loading && entries.length === 0 && !search && !hasFilters) {
    return <PageLoading text={t('generalLedger.loading')} />
  }

  const [accountSelect, ...otherSelects] = filters.map(({ label, value, setValue, options }) => {
    const items = [{ value: 'all', label }, ...options]
    return (
      <Select key={label} items={items} value={value || 'all'} onValueChange={(next) => {
        if (typeof next === 'string') setValue(next === 'all' ? '' : next)
      }}>
        <SelectLabel className="sr-only">{label}</SelectLabel>
        <SelectTrigger className="inline-flex max-w-full items-center gap-2 rounded border border-pp-border-strong px-3 py-1.5 text-sm min-h-[44px] xl:min-h-0">
          <SelectValue />
          <ChevronDown className="size-4 shrink-0" aria-hidden="true" />
        </SelectTrigger>
        <SelectContent className="z-50 max-h-64 overflow-auto rounded border border-pp-border bg-pp-surface shadow-lg">
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value} className="flex items-center px-3 py-1.5 text-sm data-highlighted:bg-pp-surface-2 min-h-[44px] xl:min-h-0">
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    )
  })

  return (
    <ListPageLayout
      module={t('common.module')}
      moduleHref="/accounting"
      title={t('generalLedger.title')}
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('generalLedger.searchPlaceholder')}
      filterContent={
        <>
          {accountSelect}
          <Input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            aria-label={t('common.from')}
            className="w-auto min-h-[44px] xl:min-h-0"
          />
          <Input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            aria-label={t('common.to')}
            className="w-auto min-h-[44px] xl:min-h-0"
          />
          {otherSelects}
          {voucherId && <bdi dir="ltr" className="break-all text-sm">{voucherId}</bdi>}
          {hasFilters && (
            <Button
              type="button"
              variant="ghost"
              onClick={clearFilters}
              title={t('generalLedger.clearFilters')}
              aria-label={t('generalLedger.clearFilters')}
              className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center text-xs text-pp-fg-muted hover:text-pp-danger px-2 py-1.5"
            >
              <X size={14} aria-hidden="true" />
            </Button>
          )}
        </>
      }
    >
      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">{t('generalLedger.caption')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('generalLedger.dateColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('generalLedger.accountColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('generalLedger.classificationColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('generalLedger.debitColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('generalLedger.creditColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('generalLedger.voucherTypeColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('generalLedger.voucherNoColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('generalLedger.remarksColumn')}
              </th>
            </tr>
          </thead>
          <tbody>
            {entries.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-12 text-center text-pp-fg-muted">
                  {search || hasFilters
                    ? t('generalLedger.noMatch')
                    : t('generalLedger.empty')}
                </td>
              </tr>
            ) : (
              entries.map((entry) => {
                const debit = entry.debit || '0'
                const credit = entry.credit || '0'
                return (
                  <tr
                    key={entry.id}
                    className="border-t border-pp-border hover:bg-pp-surface-2"
                  >
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft whitespace-nowrap">
                      <bdi dir="ltr">{formatting.formatCivilDate(entry.postingDate)}</bdi>
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                      <div className="font-medium text-pp-fg">
                        {entry.accountName}
                      </div>
                      <div className="text-xs text-pp-fg-muted font-mono">
                        <bdi dir="ltr">{entry.accountNumber}</bdi>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft whitespace-nowrap">
                      {lineKindLabel(entry.lineKind)}
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end font-mono tabular-nums">
                      {compareMoneyExact(debit, '0') !== 0 ? (
                        <bdi dir="ltr" className="text-pp-fg">{formatting.formatMoney(debit, { symbol: false })}</bdi>
                      ) : (
                        <span className="text-pp-fg-muted">-</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end font-mono tabular-nums">
                      {compareMoneyExact(credit, '0') !== 0 ? (
                        <bdi dir="ltr" className="text-pp-fg">{formatting.formatMoney(credit, { symbol: false })}</bdi>
                      ) : (
                        <span className="text-pp-fg-muted">-</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft">
                      {entry.voucherType ? (voucherTypeLabels[entry.voucherType] ?? entry.voucherType) : '-'}
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft font-mono">
                      <bdi dir="ltr">{entry.voucherNumber || '-'}</bdi>
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-muted max-w-[200px] truncate">
                      {entry.remarks || '-'}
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

export default function GeneralLedgerPage() {
  return (
    <CompanyScopeGuard>
      <GeneralLedgerPageInner />
    </CompanyScopeGuard>
  )
}
