'use client'

import { useState, useEffect, useCallback } from 'react'
import { moneyInputStep } from '@/lib/money'
import { displayMoney, moneyText } from '@/lib/utils/money-values'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Home, ChevronRight, Plus, X, Loader2, Save } from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useCurrency } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { AsyncCreatableSelect, AsyncSelectOption } from '@/components/ui/async-creatable-select'

interface Account {
  id: string
  accountNumber: string
  name: string
  rootType: string
  accountType: string
  isGroup: boolean
}

interface CostCenter {
  id: string
  name: string
  isGroup: boolean
}

interface LineItem {
  id: string
  accountId: string
  debit: string
  credit: string
  partyType: string
  partyId: string
  costCenterId: string
  remarks: string
}

let lineCounter = 0
function newLineItem(): LineItem {
  lineCounter++
  return {
    id: `line-${lineCounter}-${Date.now()}`,
    accountId: '',
    debit: '',
    credit: '',
    partyType: '',
    partyId: '',
    costCenterId: '',
    remarks: '',
  }
}

const entryTypes = [
  { value: 'journal', label: 'Journal' },
  { value: 'opening', label: 'Opening' },
  { value: 'adjustment', label: 'Adjustment' },
  { value: 'depreciation', label: 'Depreciation' },
  { value: 'closing', label: 'Closing' },
]

const recurrencePatterns = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'yearly', label: 'Yearly' },
]

const partyTypes = [
  { value: '', label: 'None' },
  { value: 'customer', label: 'Customer' },
  { value: 'supplier', label: 'Supplier' },
  { value: 'employee', label: 'Employee' },
]

export default function NewRecurringEntryPage() {
  const { tenantSlug } = useCompany()
  const { currency } = useCurrency()
  const router = useRouter()
  const [accounts, setAccounts] = useState<Account[]>([])
  const [costCenters, setCostCenters] = useState<CostCenter[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const [name, setName] = useState('')
  const [entryType, setEntryType] = useState('journal')
  const [recurrencePattern, setRecurrencePattern] = useState('monthly')
  const [startDate, setStartDate] = useState(() => {
    const today = new Date()
    return today.toISOString().split('T')[0]
  })
  const [endDate, setEndDate] = useState('')
  const [remarks, setRemarks] = useState('')
  const [lines, setLines] = useState<LineItem[]>([newLineItem(), newLineItem()])
  const [partyOptions, setPartyOptions] = useState<Record<string, AsyncSelectOption>>({})

  // Async search functions for party dropdowns
  const searchCustomers = useCallback(async (search: string): Promise<AsyncSelectOption[]> => {
    const params = new URLSearchParams({ pageSize: '15' })
    if (search) params.set('search', search)
    const res = await fetch(`/api/customers?${params}`)
    const result = await res.json()
    const data = Array.isArray(result) ? result : result.data || []
    return data.map((c: { id: string; name: string }) => ({
      value: c.id,
      label: c.name,
    }))
  }, [])

  const searchSuppliers = useCallback(async (search: string): Promise<AsyncSelectOption[]> => {
    const params = new URLSearchParams()
    if (search) params.set('search', search)
    const res = await fetch(`/api/suppliers/options?${params}`)
    const result = await res.json()
    const data = Array.isArray(result) ? result : result.data || []
    return data.map((s: { id: string; name: string }) => ({
      value: s.id,
      label: s.name,
    }))
  }, [])

  useEffect(() => {
    async function loadData() {
      try {
        const [accountsRes, costCentersRes] = await Promise.all([
          fetch('/api/accounting/accounts?all=true').then((r) => r.json()),
          fetch('/api/accounting/cost-centers?all=true').then((r) => r.json()),
        ])

        const accountList = Array.isArray(accountsRes) ? accountsRes : accountsRes.data || []
        setAccounts(accountList.filter((a: Account) => !a.isGroup))

        const costCenterList = Array.isArray(costCentersRes) ? costCentersRes : costCentersRes.data || []
        setCostCenters(costCenterList.filter((c: CostCenter) => !c.isGroup))
      } catch {
        toast.error('Failed to load data')
      } finally {
        setLoading(false)
      }
    }
    loadData()
  }, [])

  const totalDebit = lines.reduce((sum, l) => sum + (parseFloat(l.debit) || 0), 0)
  const totalCredit = lines.reduce((sum, l) => sum + (parseFloat(l.credit) || 0), 0)
  const difference = totalDebit - totalCredit

  function addRow() {
    setLines([...lines, newLineItem()])
  }

  function removeRow(id: string) {
    if (lines.length <= 2) {
      toast.error('A template must have at least 2 lines')
      return
    }
    setLines(lines.filter((l) => l.id !== id))
  }

  function updateLine(id: string, field: keyof LineItem, value: string) {
    setLines(lines.map((l) => (l.id === id ? { ...l, [field]: value } : l)))
  }

  function getAccountType(accountId: string): string {
    const account = accounts.find((a) => a.id === accountId)
    return account?.accountType || ''
  }

  function isPartyAccount(accountId: string): boolean {
    const type = getAccountType(accountId)
    return type === 'receivable' || type === 'payable'
  }

  function isIncomeOrExpenseAccount(accountId: string): boolean {
    const type = getAccountType(accountId)
    return type === 'income_account' || type === 'expense_account'
  }

  function handleAccountChange(lineId: string, accountId: string) {
    const account = accounts.find((a) => a.id === accountId)
    const updates: Partial<LineItem> = { accountId }

    if (account?.accountType === 'receivable') {
      updates.partyType = 'customer'
      updates.partyId = ''
    } else if (account?.accountType === 'payable') {
      updates.partyType = 'supplier'
      updates.partyId = ''
    } else {
      updates.partyType = ''
      updates.partyId = ''
    }

    setLines(lines.map((l) => (l.id === lineId ? { ...l, ...updates } : l)))
  }

  function getPartySearchFn(partyType: string) {
    if (partyType === 'customer') return searchCustomers
    if (partyType === 'supplier') return searchSuppliers
    return null
  }

  function validate(): boolean {
    if (!name.trim()) {
      toast.error('Name is required')
      return false
    }

    if (!startDate) {
      toast.error('Start date is required')
      return false
    }

    if (endDate && endDate < startDate) {
      toast.error('End date must be after start date')
      return false
    }

    const validLines = lines.filter((l) => l.accountId && (parseFloat(l.debit) || parseFloat(l.credit)))
    if (validLines.length < 2) {
      toast.error('At least 2 line items with accounts and amounts are required')
      return false
    }

    const lineDebit = validLines.reduce((sum, l) => sum + (parseFloat(l.debit) || 0), 0)
    const lineCredit = validLines.reduce((sum, l) => sum + (parseFloat(l.credit) || 0), 0)
    if (Math.round((lineDebit - lineCredit) * 100) / 100 !== 0) {
      toast.error('Total debits must equal total credits')
      return false
    }

    for (const line of validLines) {
      if (parseFloat(line.debit) && parseFloat(line.credit)) {
        toast.error('A line item cannot have both debit and credit amounts')
        return false
      }
    }

    // Validate party required for receivable/payable accounts
    for (const line of validLines) {
      const accountType = getAccountType(line.accountId)
      if ((accountType === 'receivable' || accountType === 'payable') && !line.partyId) {
        const account = accounts.find((a) => a.id === line.accountId)
        toast.error(`Party is required for account "${account?.name || 'Unknown'}" (${accountType})`)
        return false
      }
    }

    // Validate cost center required for income/expense accounts
    if (costCenters.length > 0) {
      for (const line of validLines) {
        if (isIncomeOrExpenseAccount(line.accountId) && !line.costCenterId) {
          const account = accounts.find((a) => a.id === line.accountId)
          toast.error(`Cost Center is required for account "${account?.name || 'Unknown'}" (${getAccountType(line.accountId)})`)
          return false
        }
      }
    }

    return true
  }

  async function handleSave() {
    if (!validate()) return

    setSaving(true)
    try {
      const validLines = lines
        .filter((l) => l.accountId && (parseFloat(l.debit) || parseFloat(l.credit)))
        .map((l) => ({
          accountId: l.accountId,
          debit: parseFloat(l.debit) || 0,
          credit: parseFloat(l.credit) || 0,
          partyType: l.partyType || null,
          partyId: l.partyId || null,
          costCenterId: l.costCenterId || null,
          remarks: l.remarks || null,
        }))

      const body = {
        name: name.trim(),
        entryType,
        recurrencePattern,
        startDate,
        endDate: endDate || null,
        remarks: remarks || null,
        items: validLines,
      }

      const res = await fetch('/api/accounting/recurring-entries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

      if (!res.ok) {
        const data = await res.json()
        toast.error(data.error || 'Failed to create recurring entry template')
        return
      }

      const created = await res.json()
      toast.success('Recurring entry template created')
      router.push(`/c/${tenantSlug}/accounting/recurring-entries/${created.id}`)
    } catch {
      toast.error('Error creating recurring entry template')
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return <PageLoading text="Loading..." />
  }

  const inputClass =
    'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring focus:border-pp-primary'
  const selectClass =
    'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring focus:border-pp-primary'

  return (
    <div className="space-y-4 p-4 max-w-7xl mx-auto">
      {/* Breadcrumb */}
      <div className="text-sm text-pp-fg-muted flex items-center gap-2">
        <Link href={`/c/${tenantSlug}/dashboard`} className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center hover:text-pp-primary">
          <Home size={14} />
        </Link>
        <ChevronRight className="rtl:-scale-x-100" size={14} />
        <Link href={`/c/${tenantSlug}/accounting`} className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center hover:text-pp-primary">
          Accounting
        </Link>
        <ChevronRight className="rtl:-scale-x-100" size={14} />
        <Link href={`/c/${tenantSlug}/accounting/recurring-entries`} className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center hover:text-pp-primary">
          Recurring Entries
        </Link>
        <ChevronRight className="rtl:-scale-x-100" size={14} />
        <span className="text-pp-fg font-medium">New</span>
      </div>

      {/* Title */}
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-pp-fg">New Recurring Entry Template</h1>
      </div>

      {/* Header Fields */}
      <div className="bg-pp-surface rounded border border-pp-border p-4">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              Template Name *
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={inputClass}
              placeholder="e.g., Monthly Rent, Quarterly Depreciation"
              required
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              Entry Type
            </label>
            <select
              value={entryType}
              onChange={(e) => setEntryType(e.target.value)}
              className={selectClass}
            >
              {entryTypes.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              Recurrence Pattern *
            </label>
            <select
              value={recurrencePattern}
              onChange={(e) => setRecurrencePattern(e.target.value)}
              className={selectClass}
            >
              {recurrencePatterns.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              Start Date *
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className={inputClass}
              required
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              End Date
            </label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className={inputClass}
              placeholder="Optional"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              Remarks
            </label>
            <input
              type="text"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              className={inputClass}
              placeholder="Optional remarks..."
            />
          </div>
        </div>
      </div>

      {/* Line Items */}
      <div className="bg-pp-surface rounded border border-pp-border">
        <div className="px-4 py-3 border-b border-pp-border flex items-center justify-between">
          <h2 className="text-sm font-semibold text-pp-fg">Line Items</h2>
          <button
            onClick={addRow}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-info hover:bg-pp-info-soft rounded transition-colors"
          >
            <Plus size={14} />
            Add Row
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <caption className="sr-only">Recurring entry template line items</caption>
            <thead className="bg-pp-surface-2">
              <tr>
                <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft min-w-[250px]">
                  Account *
                </th>
                <th scope="col" className="px-4 py-3 text-end text-sm font-medium text-pp-fg-soft min-w-[130px]">
                  Debit
                </th>
                <th scope="col" className="px-4 py-3 text-end text-sm font-medium text-pp-fg-soft min-w-[130px]">
                  Credit
                </th>
                <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft min-w-[120px]">
                  Party Type
                </th>
                <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft min-w-[180px]">
                  Party
                </th>
                <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft min-w-[160px]">
                  Cost Center
                </th>
                <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft min-w-[160px]">
                  Remarks
                </th>
                <th scope="col" className="px-4 py-3 text-center text-sm font-medium text-pp-fg-soft w-[50px]">
                  &nbsp;
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => {
                const showParty = isPartyAccount(line.accountId) || line.partyType
                const partySearchFn = getPartySearchFn(line.partyType)

                return (
                  <tr key={line.id} className="border-t border-pp-border">
                    <td className="px-4 py-2">
                      <select
                        value={line.accountId}
                        onChange={(e) => handleAccountChange(line.id, e.target.value)}
                        className={selectClass}
                      >
                        <option value="">Select account...</option>
                        {accounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.accountNumber} - {a.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-2">
                      <input
                        type="number"
                        value={line.debit}
                        onChange={(e) => updateLine(line.id, 'debit', e.target.value)}
                        className={`${inputClass} text-end`}
                        placeholder={moneyText(0, currency)}
                        min="0"
                        step={moneyInputStep(currency)}
                      />
                    </td>
                    <td className="px-4 py-2">
                      <input
                        type="number"
                        value={line.credit}
                        onChange={(e) => updateLine(line.id, 'credit', e.target.value)}
                        className={`${inputClass} text-end`}
                        placeholder={moneyText(0, currency)}
                        min="0"
                        step={moneyInputStep(currency)}
                      />
                    </td>
                    <td className="px-4 py-2">
                      {showParty ? (
                        <select
                          value={line.partyType}
                          onChange={(e) => {
                            setLines(lines.map((l) =>
                              l.id === line.id ? { ...l, partyType: e.target.value, partyId: '' } : l
                            ))
                          }}
                          className={selectClass}
                        >
                          {partyTypes.map((pt) => (
                            <option key={pt.value} value={pt.value}>
                              {pt.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-sm text-pp-fg-muted px-1">-</span>
                      )}
                    </td>
                    <td className="px-4 py-2">
                      {showParty && line.partyType && partySearchFn ? (
                        <AsyncCreatableSelect
                          fetchOptions={partySearchFn}
                          cacheKey={`recurring-entry-new-party-${line.partyType}`}
                          value={line.partyId}
                          onChange={(val, option) => {
                            updateLine(line.id, 'partyId', val)
                            if (option) {
                              setPartyOptions(prev => ({ ...prev, [line.id]: option }))
                            }
                          }}
                          placeholder={`Search ${line.partyType}...`}
                          selectedOption={partyOptions[line.id] || null}
                        />
                      ) : (
                        <span className="text-sm text-pp-fg-muted px-1">-</span>
                      )}
                    </td>
                    <td className="px-4 py-2">
                      <select
                        value={line.costCenterId}
                        onChange={(e) => updateLine(line.id, 'costCenterId', e.target.value)}
                        className={selectClass}
                      >
                        <option value="">None</option>
                        {costCenters.map((cc) => (
                          <option key={cc.id} value={cc.id}>
                            {cc.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-2">
                      <input
                        type="text"
                        value={line.remarks}
                        onChange={(e) => updateLine(line.id, 'remarks', e.target.value)}
                        className={inputClass}
                        placeholder="Line remarks..."
                      />
                    </td>
                    <td className="px-4 py-2 text-center">
                      <button
                        onClick={() => removeRow(line.id)}
                        className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-danger hover:bg-pp-danger-soft rounded transition-colors"
                        aria-label="Remove row"
                      >
                        <X size={16} />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-pp-border bg-pp-surface-2">
                <td className="px-4 py-3 text-sm font-semibold text-pp-fg text-end">
                  Totals
                </td>
                <td className="px-4 py-3 text-sm font-semibold text-end font-mono tabular-nums text-pp-fg">
                  {displayMoney(totalDebit, currency, { symbol: true })}
                </td>
                <td className="px-4 py-3 text-sm font-semibold text-end font-mono tabular-nums text-pp-fg">
                  {displayMoney(totalCredit, currency, { symbol: true })}
                </td>
                <td colSpan={5} className="px-4 py-3">
                  {Math.abs(difference) > 0.01 && (
                    <span className="text-sm font-semibold text-pp-danger">
                      Difference: {displayMoney(Math.abs(difference), currency, { symbol: true })}
                    </span>
                  )}
                  {Math.abs(difference) <= 0.01 && totalDebit > 0 && (
                    <span className="text-sm font-semibold text-pp-success">
                      Balanced
                    </span>
                  )}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Action Buttons */}
      <div className="flex items-center justify-end gap-3">
        <Link
          href={`/c/${tenantSlug}/accounting/recurring-entries`}
          className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center px-4 py-2 text-sm border border-pp-border text-pp-fg-soft rounded hover:bg-pp-surface-2 transition-colors"
        >
          Cancel
        </Link>
        <button
          onClick={handleSave}
          disabled={saving}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
          Save Template
        </button>
      </div>
    </div>
  )
}
