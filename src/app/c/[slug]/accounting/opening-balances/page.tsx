'use client'

import { useState, useCallback, useEffect } from 'react'
import { moneyInputStep } from '@/lib/money'
import { displayMoney, moneyText } from '@/lib/utils/money-values'
import { useParams } from 'next/navigation'
import { Upload, FileText, Plus, Trash2, Loader2, AlertTriangle } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { useRealtimeData, useCurrency } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'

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

export default function OpeningBalancesPage() {
  const params = useParams()
  const _slug = params.slug as string
  const { currency } = useCurrency()

  const [summary, setSummary] = useState<DataSummary | null>(null)
  const [loadingSummary, setLoadingSummary] = useState(true)
  const [importDate, setImportDate] = useState('')
  const [importing, setImporting] = useState(false)

  // Manual opening balances
  const [accounts, setAccounts] = useState<Account[]>([])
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
      toast.error('Failed to load accounts')
    } finally {
      setLoadingAccounts(false)
    }
  }, [])

  useEffect(() => {
    fetchAccounts()
  }, [fetchAccounts])

  useRealtimeData(fetchSummary, { entityType: 'gl-entry' })

  // Calculate totals for manual rows
  const totalDebit = rows.reduce((sum, row) => sum + (parseFloat(row.debit) || 0), 0)
  const totalCredit = rows.reduce((sum, row) => sum + (parseFloat(row.credit) || 0), 0)
  const isBalanced = Math.abs(totalDebit - totalCredit) < 0.01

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
      toast.error('Please select a posting date for import')
      return
    }

    setImporting(true)
    try {
      const res = await fetch('/api/accounting/opening-balances', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          importFromExisting: true,
          postingDate: importDate,
        }),
      })

      if (res.ok) {
        const data = await res.json()
        toast.success(data.message || 'Opening balances imported successfully')
        fetchSummary()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to import opening balances')
      }
    } catch {
      toast.error('Error importing opening balances')
    } finally {
      setImporting(false)
    }
  }

  async function handlePost() {
    if (!postingDate) {
      toast.error('Please select a posting date')
      return
    }

    const validRows = rows.filter((r) => r.accountId && (parseFloat(r.debit) > 0 || parseFloat(r.credit) > 0))
    if (validRows.length === 0) {
      toast.error('Please add at least one balance entry')
      return
    }

    if (!isBalanced) {
      toast.error('Total debits must equal total credits')
      return
    }

    setPosting(true)
    try {
      const res = await fetch('/api/accounting/opening-balances', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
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
        toast.success(data.message || 'Opening balances posted successfully')
        setRows([{ accountId: '', debit: '', credit: '' }])
        setPostingDate('')
        fetchSummary()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to post opening balances')
      }
    } catch {
      toast.error('Error posting opening balances')
    } finally {
      setPosting(false)
    }
  }

  if (loadingSummary && loadingAccounts) {
    return <PageLoading text="Loading opening balances..." />
  }

  const inputClass =
    'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-primary'

  return (
    <ListPageLayout
      module="Accounting"
      moduleHref="/accounting"
      title="Opening Balances"
    >
      <div className="p-4 space-y-6 max-w-5xl mx-auto overflow-y-auto" style={{ maxHeight: 'calc(100dvh - 10rem)' }}>
        {/* Section 1: Import from Existing Data */}
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="px-4 py-3 border-b border-pp-border bg-pp-info-soft rounded-t-lg">
            <div className="flex items-center gap-2">
              <Upload size={16} className="text-pp-primary" />
              <h2 className="text-sm font-semibold text-pp-info">Import from Existing Data</h2>
            </div>
          </div>
          <div className="p-4 space-y-4">
            <p className="text-sm text-pp-fg-soft">
              Automatically calculate opening balances from your existing customer receivables, supplier payables, and inventory data.
            </p>

            {summary && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="bg-pp-surface-2 rounded p-3">
                  <p className="text-xs text-pp-fg-muted mb-1">Customer Receivables</p>
                  <p className="text-lg font-semibold text-pp-fg font-mono tabular-nums">
                    {displayMoney(summary.totalReceivables, currency, { symbol: true })}
                  </p>
                </div>
                <div className="bg-pp-surface-2 rounded p-3">
                  <p className="text-xs text-pp-fg-muted mb-1">Supplier Payables</p>
                  <p className="text-lg font-semibold text-pp-fg font-mono tabular-nums">
                    {displayMoney(summary.totalPayables, currency, { symbol: true })}
                  </p>
                </div>
                <div className="bg-pp-surface-2 rounded p-3">
                  <p className="text-xs text-pp-fg-muted mb-1">Inventory Value</p>
                  <p className="text-lg font-semibold text-pp-fg font-mono tabular-nums">
                    {displayMoney(summary.totalInventoryValue, currency, { symbol: true })}
                  </p>
                </div>
              </div>
            )}

            <div className="flex items-end gap-4 flex-wrap">
              <div className="flex-1 min-w-[200px]">
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  Posting Date *
                </label>
                <input
                  type="date"
                  value={importDate}
                  onChange={(e) => setImportDate(e.target.value)}
                  className={inputClass}
                />
              </div>
              <button
                onClick={handleImport}
                disabled={importing || !importDate}
                className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {importing ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                Import Opening Balances
              </button>
            </div>
          </div>
        </div>

        {/* Section 2: Manual Opening Balances */}
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="px-4 py-3 border-b border-pp-border bg-pp-success-soft rounded-t-lg">
            <div className="flex items-center gap-2">
              <FileText size={16} className="text-pp-success" />
              <h2 className="text-sm font-semibold text-pp-success">Manual Opening Balances</h2>
            </div>
          </div>
          <div className="p-4 space-y-4">
            <p className="text-sm text-pp-fg-soft">
              Manually enter opening balances for each account. Total debits must equal total credits.
            </p>

            <div className="flex-1 min-w-[200px] max-w-xs">
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                Posting Date *
              </label>
              <input
                type="date"
                value={postingDate}
                onChange={(e) => setPostingDate(e.target.value)}
                className={inputClass}
              />
            </div>

            {/* Balance Entry Rows */}
            <div className="overflow-x-auto">
              <table className="w-full">
                <caption className="sr-only">Manual opening balance entries</caption>
                <thead className="bg-pp-surface-2">
                  <tr>
                    <th scope="col" className="px-3 py-2 text-start text-sm font-medium text-pp-fg-soft">
                      Account
                    </th>
                    <th scope="col" className="px-3 py-2 text-end text-sm font-medium text-pp-fg-soft w-40">
                      Debit
                    </th>
                    <th scope="col" className="px-3 py-2 text-end text-sm font-medium text-pp-fg-soft w-40">
                      Credit
                    </th>
                    <th scope="col" className="px-3 py-2 text-center text-sm font-medium text-pp-fg-soft w-16">
                      &nbsp;
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, index) => (
                    <tr key={index} className="border-t border-pp-border">
                      <td className="px-3 py-2">
                        <select
                          value={row.accountId}
                          onChange={(e) => updateRow(index, 'accountId', e.target.value)}
                          className={inputClass}
                        >
                          <option value="">Select account</option>
                          {accounts.map((acc) => (
                            <option key={acc.id} value={acc.id}>
                              {acc.accountNumber} - {acc.accountName}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-2">
                        <input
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
                        <input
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
                        <button
                          onClick={() => removeRow(index)}
                          disabled={rows.length <= 1}
                          className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-fg-muted hover:text-pp-danger disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                          title="Remove row"
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-pp-border bg-pp-surface-2">
                    <td className="px-3 py-2.5 text-sm font-semibold text-pp-fg text-end">
                      Totals
                    </td>
                    <td className="px-3 py-2.5 text-sm font-semibold text-end font-mono tabular-nums text-pp-fg">
                      {displayMoney(totalDebit, currency, { symbol: true })}
                    </td>
                    <td className="px-3 py-2.5 text-sm font-semibold text-end font-mono tabular-nums text-pp-fg">
                      {displayMoney(totalCredit, currency, { symbol: true })}
                    </td>
                    <td className="px-3 py-2.5">&nbsp;</td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Balance warning */}
            {(totalDebit > 0 || totalCredit > 0) && !isBalanced && (
              <div className="flex items-center gap-2 px-3 py-2 bg-pp-warning-soft border border-pp-warning rounded text-sm text-pp-warning">
                <AlertTriangle size={14} className="shrink-0" />
                <span>
                  Difference of {displayMoney(Math.abs(totalDebit - totalCredit), currency, { symbol: true })} &mdash; debits and credits must be equal to post.
                </span>
              </div>
            )}

            {(totalDebit > 0 || totalCredit > 0) && isBalanced && (
              <div className="flex items-center gap-2 px-3 py-2 bg-pp-success-soft border border-pp-success rounded text-sm text-pp-success">
                <span>Balanced &mdash; debits equal credits.</span>
              </div>
            )}

            <div className="flex items-center justify-between pt-2">
              <button
                onClick={addRow}
                className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-fg-soft bg-pp-surface border border-pp-border rounded hover:bg-pp-surface-2 transition-colors"
              >
                <Plus size={14} />
                Add Row
              </button>
              <button
                onClick={handlePost}
                disabled={posting || !isBalanced || totalDebit === 0 || !postingDate}
                className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 bg-pp-success text-pp-primary-fg text-sm font-medium rounded hover:brightness-95 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {posting ? <Loader2 size={14} className="animate-spin" /> : <FileText size={14} />}
                Post Opening Balances
              </button>
            </div>
          </div>
        </div>
      </div>
    </ListPageLayout>
  )
}
