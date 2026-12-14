'use client'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useCallback, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { moneyInputStep } from '@/lib/money'
import { absMoney, balanceDifference, compareMoney, isBalancedAmounts, isPositiveAmount, isZeroMoney, sumAmounts } from '@/lib/money'
import { displayMoney, moneyText } from '@/lib/utils/money-values'
import { useFormatting } from '@/hooks/useFormatting'
import { useParams } from 'next/navigation'
import { Upload, FileText, Plus, Trash2, Loader2, AlertTriangle } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { useRealtimeData, useCurrency } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { errorContractHeaders } from '@/lib/errors/contract'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { Check, ChevronDown } from 'lucide-react'

interface Account {
  id: string
  accountNumber: string
  accountName: string
  rootType: string
}

interface DataSummary {
  totalReceivables: number
  totalPayables: number
  totalInventoryValue: number
}

interface BalanceRow {
  accountId: string
  debit: string
  credit: string
}

function OpeningBalancesPageInner() {
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('accounting')
  const { describe, describeNetwork } = useErrorDisplay()
  const params = useParams()
  const _slug = params.slug as string
  const { currency } = useCurrency()
  // Station 2.7f: the totals and the balance of the entries are money, and
  // the formatting layer of the screen writes them.
  const formatting = useFormatting()

  const [summary, setSummary] = useState<DataSummary | null>(null)
  const [loadingSummary, setLoadingSummary] = useState(true)
  const [importDate, setImportDate] = useState('')
  const [importing, setImporting] = useState(false)

  // Manual opening balances
  const [accounts, setAccounts] = useState<Account[]>([])
  // The accounts of the chart, each with the label of the screen.
  const accountItems = accounts.map((acc) => ({
    value: acc.id,
    label: `${acc.accountNumber} - ${acc.accountName}`,
  }))
  const [loadingAccounts, setLoadingAccounts] = useState(true)
  const [rows, setRows] = useState<BalanceRow[]>([{ accountId: '', debit: '', credit: '' }])
  const [postingDate, setPostingDate] = useState('')
  const [posting, setPosting] = useState(false)

  const fetchSummary = useCallback(async () => {
    try {
      const res = await fetch('/api/accounting/opening-balances')
      if (res.ok) {
        const data = await res.json()
        setSummary(data)
      }
    } catch {
      // Summary not available
    } finally {
      setLoadingSummary(false)
    }
  }, [])

  const fetchAccounts = useCallback(async () => {
    try {
      const res = await fetch('/api/accounting/accounts?all=true')
      if (res.ok) {
        const data = await res.json()
        const allAccounts = Array.isArray(data) ? data : data.data || []
        setAccounts(allAccounts.filter((a: { isGroup?: boolean }) => !a.isGroup))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setLoadingAccounts(false)
    }
  }, [describeNetwork])

  useEffect(() => {
    fetchAccounts()
  }, [fetchAccounts])

  useRealtimeData(fetchSummary, { entityType: 'gl-entry' })

  // The totals are money: they are summed by the money module, at the
  // decimals of the currency, and the balance is the rule of the route that
  // posts these entries: a difference the currency cannot hold is no
  // difference at all.
  // The lines that are totalled are the lines that are posted: a row with no
  // account, or with no amount, is not a line of the entry.
  const postableRows = rows.filter(
    (row) => row.accountId && (isPositiveAmount(row.debit, currency) || isPositiveAmount(row.credit, currency)),
  )
  const totalDebit = sumAmounts(postableRows.map((row) => row.debit), currency)
  const totalCredit = sumAmounts(postableRows.map((row) => row.credit), currency)
  const difference = balanceDifference(
    postableRows.map((row) => row.debit),
    postableRows.map((row) => row.credit),
    currency,
  )
  const isBalanced = isBalancedAmounts(
    postableRows.map((row) => row.debit),
    postableRows.map((row) => row.credit),
    currency,
  )
  const hasAmounts =
    compareMoney(totalDebit, '0', currency) > 0 || compareMoney(totalCredit, '0', currency) > 0

  function addRow() {
    setRows([...rows, { accountId: '', debit: '', credit: '' }])
  }

  function removeRow(index: number) {
    if (rows.length <= 1) return
    setRows(rows.filter((_, i) => i !== index))
  }

  function updateRow(index: number, field: keyof BalanceRow, value: string) {
    const updated = [...rows]
    updated[index] = { ...updated[index], [field]: value }
    setRows(updated)
  }

  async function handleImport() {
    if (!importDate) {
      toast.error(t('openingBalances.selectPostingDateForImport'))
      return
    }

    setImporting(true)
    try {
      const res = await fetch('/api/accounting/opening-balances', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: JSON.stringify({
          importFromExisting: true,
          postingDate: importDate,
        }),
      })

      if (res.ok) {
        const data = await res.json()
        toast.success(data.message || t('openingBalances.importSuccess'))
        fetchSummary()
      } else {
        const data = await res.json().catch(() => null)
        const descriptor = resolveErrorDescriptor(data)
        toast.error(descriptor ? describe(descriptor) : t('openingBalances.importFailed'))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setImporting(false)
    }
  }

  async function handlePost() {
    if (!postingDate) {
      toast.error(t('openingBalances.selectPostingDate'))
      return
    }

    const validRows = postableRows
    if (validRows.length === 0) {
      toast.error(t('openingBalances.entryRequired'))
      return
    }

    if (!isBalanced) {
      toast.error(t('openingBalances.unbalanced'))
      return
    }

    setPosting(true)
    try {
      const res = await fetch('/api/accounting/opening-balances', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: JSON.stringify({
          postingDate,
          entries: validRows.map((r) => ({
            accountId: r.accountId,
            debit: parseFloat(r.debit) || 0,
            credit: parseFloat(r.credit) || 0,
          })),
        }),
      })

      if (res.ok) {
        const data = await res.json()
        toast.success(data.message || t('openingBalances.postSuccess'))
        setRows([{ accountId: '', debit: '', credit: '' }])
        setPostingDate('')
        fetchSummary()
      } else {
        const data = await res.json().catch(() => null)
        const descriptor = resolveErrorDescriptor(data)
        toast.error(descriptor ? describe(descriptor) : t('openingBalances.postFailed'))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setPosting(false)
    }
  }

  if (loadingSummary && loadingAccounts) {
    return <PageLoading text={t('openingBalances.loading')} />
  }

  const inputClass =
    'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-primary'

  return (
    <ListPageLayout
      module={t('common.module')}
      moduleHref="/accounting"
      title={t('openingBalances.title')}
    >
      <div className="p-4 space-y-6 max-w-5xl mx-auto overflow-y-auto" style={{ maxHeight: 'calc(100dvh - 10rem)' }}>
        {/* Section 1: Import from Existing Data */}
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="px-4 py-3 border-b border-pp-border bg-pp-info-soft rounded-t-lg">
            <div className="flex items-center gap-2">
              <Upload size={16} className="text-pp-primary" />
              <h2 className="text-sm font-semibold text-pp-info">{t('openingBalances.importSection')}</h2>
            </div>
          </div>
          <div className="p-4 space-y-4">
            <p className="text-sm text-pp-fg-soft">
              {t('openingBalances.importHint')}
            </p>

            {summary && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="bg-pp-surface-2 rounded p-3">
                  <p className="text-xs text-pp-fg-muted mb-1">{t('openingBalances.customerReceivables')}</p>
                  <p className="text-lg font-semibold text-pp-fg font-mono tabular-nums">
                    <bdi dir="ltr">{displayMoney(summary.totalReceivables, currency, { symbol: true, locale: moneyLocale })}</bdi>
                  </p>
                </div>
                <div className="bg-pp-surface-2 rounded p-3">
                  <p className="text-xs text-pp-fg-muted mb-1">{t('openingBalances.supplierPayables')}</p>
                  <p className="text-lg font-semibold text-pp-fg font-mono tabular-nums">
                    <bdi dir="ltr">{displayMoney(summary.totalPayables, currency, { symbol: true, locale: moneyLocale })}</bdi>
                  </p>
                </div>
                <div className="bg-pp-surface-2 rounded p-3">
                  <p className="text-xs text-pp-fg-muted mb-1">{t('openingBalances.inventoryValue')}</p>
                  <p className="text-lg font-semibold text-pp-fg font-mono tabular-nums">
                    <bdi dir="ltr">{displayMoney(summary.totalInventoryValue, currency, { symbol: true, locale: moneyLocale })}</bdi>
                  </p>
                </div>
              </div>
            )}

            <div className="flex items-end gap-4 flex-wrap">
              <div className="flex-1 min-w-[200px]">
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('openingBalances.postingDateLabel')}
                </label>
                <Input
                  type="date"
                  value={importDate}
                  onChange={(e) => setImportDate(e.target.value)}
                  className={inputClass}
                />
              </div>
              <Button
                type="button"
                variant="default"
                onClick={handleImport}
                disabled={importing || !importDate}
                className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {importing ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                {t('openingBalances.importButton')}
              </Button>
            </div>
          </div>
        </div>

        {/* Section 2: Manual Opening Balances */}
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="px-4 py-3 border-b border-pp-border bg-pp-success-soft rounded-t-lg">
            <div className="flex items-center gap-2">
              <FileText size={16} className="text-pp-success" />
              <h2 className="text-sm font-semibold text-pp-success">{t('openingBalances.manualSection')}</h2>
            </div>
          </div>
          <div className="p-4 space-y-4">
            <p className="text-sm text-pp-fg-soft">
              {t('openingBalances.manualHint')}
            </p>

            <div className="flex-1 min-w-[200px] max-w-xs">
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                {t('openingBalances.postingDateLabel')}
              </label>
              <Input
                type="date"
                value={postingDate}
                onChange={(e) => setPostingDate(e.target.value)}
                className={inputClass}
              />
            </div>

            {/* Balance Entry Rows */}
            <div className="overflow-x-auto">
              <table className="w-full">
                <caption className="sr-only">{t('openingBalances.caption')}</caption>
                <thead className="bg-pp-surface-2">
                  <tr>
                    <th scope="col" className="px-3 py-2 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:text-sm">
                      {t('openingBalances.accountColumn')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:text-sm w-40">
                      {t('openingBalances.debitColumn')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:text-sm w-40">
                      {t('openingBalances.creditColumn')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-center text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:text-sm w-16">
                      &nbsp;
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, index) => (
                    <tr key={index} className="border-t border-pp-border">
                      <td className="px-3 py-2">
                        <Select<string>
                          items={accountItems}
                          value={row.accountId}
                          onValueChange={(value) =>
                            updateRow(index, 'accountId', value ?? '')
                          }
                        >
                          <SelectTrigger
                            aria-label={t('openingBalances.accountColumn')}
                            className={`${inputClass} flex items-center justify-between gap-2`}
                          >
                            <SelectValue placeholder={t('openingBalances.selectAccount')} className="truncate" />
                            <ChevronDown size={16} className="text-pp-fg-muted flex-shrink-0" aria-hidden="true" />
                          </SelectTrigger>
                          <SelectContent
                            side="bottom"
                            align="start"
                            sideOffset={4}
                            className="z-50 min-w-[var(--anchor-width)] max-w-[calc(100dvw-1rem)] [--list-h:var(--available-height)] max-h-[min(var(--list-h,15rem),15rem)] overflow-y-auto bg-pp-surface border border-pp-border rounded-pp-lg shadow-pp-md text-pp-fg"
                          >
                            {accountItems.map(item => (
                              <SelectItem
                                key={item.value}
                                value={item.value}
                                className="w-full px-3 py-2 min-h-[44px] xl:min-h-0 text-start flex items-center gap-2 cursor-pointer outline-none transition-colors data-highlighted:bg-pp-surface-2"
                              >
                                <span className="w-4 flex-shrink-0">
                                  <SelectItemIndicator className="text-pp-accent">
                                    <Check size={14} aria-hidden="true" />
                                  </SelectItemIndicator>
                                </span>
                                <span className="flex-1 truncate">{item.label}</span>
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          type="number"
                          step={moneyInputStep(currency)}
                          min="0"
                          value={row.debit}
                          onChange={(e) => updateRow(index, 'debit', e.target.value)}
                          className={`${inputClass} text-end font-mono`}
                          placeholder={moneyText(0, currency)}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          type="number"
                          step={moneyInputStep(currency)}
                          min="0"
                          value={row.credit}
                          onChange={(e) => updateRow(index, 'credit', e.target.value)}
                          className={`${inputClass} text-end font-mono`}
                          placeholder={moneyText(0, currency)}
                        />
                      </td>
                      <td className="px-3 py-2 text-center">
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => removeRow(index)}
                          disabled={rows.length <= 1}
                          aria-label={t('openingBalances.removeRow')}
                          className="h-auto min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-fg-muted hover:text-pp-danger disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                          title={t('openingBalances.removeRow')}
                        >
                          <Trash2 size={14} />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-pp-border bg-pp-surface-2">
                    <td className="px-3 py-2.5 text-[12px] sm:text-sm font-semibold text-pp-fg text-end">
                      {t('openingBalances.totalsLabel')}
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:text-sm font-semibold text-end font-mono tabular-nums text-pp-fg whitespace-nowrap">
                      <bdi dir="ltr">{formatting.formatMoney(totalDebit, { symbol: true })}</bdi>
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:text-sm font-semibold text-end font-mono tabular-nums text-pp-fg whitespace-nowrap">
                      <bdi dir="ltr">{formatting.formatMoney(totalCredit, { symbol: true })}</bdi>
                    </td>
                    <td className="px-3 py-2.5">&nbsp;</td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Balance warning */}
            {hasAmounts && !isBalanced && (
              <div className="flex items-center gap-2 px-3 py-2 bg-pp-warning-soft border border-pp-warning rounded text-sm text-pp-warning">
                <AlertTriangle size={14} className="shrink-0" />
                <span>
                  {t('openingBalances.differenceWarning', {
                    amount: formatting.formatMoney(absMoney(difference, currency), { symbol: true }),
                  })}
                </span>
              </div>
            )}

            {hasAmounts && isBalanced && (
              <div className="flex items-center gap-2 px-3 py-2 bg-pp-success-soft border border-pp-success rounded text-sm text-pp-success">
                <span>{t('openingBalances.balancedMessage')}</span>
              </div>
            )}

            <div className="flex items-center justify-between pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={addRow}
                className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-fg-soft bg-pp-surface border border-pp-border rounded hover:bg-pp-surface-2 transition-colors"
              >
                <Plus size={14} />
                {t('openingBalances.addRow')}
              </Button>
              <Button
                type="button"
                variant="success"
                onClick={handlePost}
                disabled={posting || !isBalanced || isZeroMoney(totalDebit, currency) || !postingDate}
                className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-success text-pp-primary-fg text-sm font-medium rounded hover:brightness-95 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {posting ? <Loader2 size={14} className="animate-spin" /> : <FileText size={14} />}
                {t('openingBalances.postButton')}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </ListPageLayout>
  )
}

export default function OpeningBalancesPage() {
  return (
    <CompanyScopeGuard>
      <OpeningBalancesPageInner />
    </CompanyScopeGuard>
  )
}