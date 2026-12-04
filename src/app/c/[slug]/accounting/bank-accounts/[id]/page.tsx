'use client'

import { useState, useCallback } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import {
  Home,
  ChevronRight,
  ArrowLeft,
  Pencil,
  Loader2,
  Landmark,
  Upload,
  CheckCircle2,
  ListChecks,
  FileText,
  RefreshCw,
  X,
  Download,
  FileSpreadsheet,
  Link2,
  Unlink,
} from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useRealtimeData, useCurrency } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { StatusBadge } from '@/components/ui'
import { MatchBankTransactionModal } from '@/components/modals'

interface CoAAccount {
  id: string
  name: string
  accountNumber: string
}

interface BankAccount {
  id: string
  accountName: string
  bankName: string | null
  accountNumber: string | null
  branchCode: string | null
  iban: string | null
  swiftCode: string | null
  accountId: string | null
  coaAccount: CoAAccount | null
  balance: string
  isDefault: boolean
  isActive: boolean
  createdAt: string
  updatedAt: string
}

interface BankTransaction {
  id: string
  transactionDate: string
  description: string
  referenceNumber: string | null
  debit: string
  credit: string
  runningBalance: string | null
  status: 'unmatched' | 'matched' | 'reconciled'
  matchedVoucherType: string | null
  matchedVoucherId: string | null
  createdAt: string
}

interface ReconciliationSummary {
  bookBalance: string
  statementBalance: string
  unmatchedCount: number
  matchedCount: number
  reconciledCount: number
  unmatchedDebitTotal: string
  unmatchedCreditTotal: string
}

const transactionStatusColors: Record<string, string> = {
  unmatched: 'bg-pp-warning-soft text-pp-warning',
  matched: 'bg-pp-info-soft text-pp-info',
  reconciled: 'bg-pp-success-soft text-pp-success',
}

export default function BankAccountDetailPage() {
  const { tenantSlug } = useCompany()
  const { currency } = useCurrency()
  const params = useParams()
  const id = params.id as string

  // Bank account state
  const [account, setAccount] = useState<BankAccount | null>(null)
  const [loading, setLoading] = useState(true)

  // Tab state
  const [activeTab, setActiveTab] = useState<'transactions' | 'reconciliation'>('transactions')

  // Transactions state
  const [transactions, setTransactions] = useState<BankTransaction[]>([])
  const [loadingTransactions, setLoadingTransactions] = useState(false)
  const [statusFilter, setStatusFilter] = useState<string>('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')

  // Reconciliation state
  const [reconciliation, setReconciliation] = useState<ReconciliationSummary | null>(null)
  const [loadingReconciliation, setLoadingReconciliation] = useState(false)
  const [reconciling, setReconciling] = useState(false)

  // Edit modal state
  const [showEditModal, setShowEditModal] = useState(false)
  const [editForm, setEditForm] = useState({
    accountName: '',
    bankName: '',
    accountNumber: '',
    branchCode: '',
    iban: '',
    swiftCode: '',
    isDefault: false,
  })
  const [savingEdit, setSavingEdit] = useState(false)

  // Import modal state
  const [showImportModal, setShowImportModal] = useState(false)
  const [importing, setImporting] = useState(false)
  const [importFile, setImportFile] = useState<File | null>(null)
  const [importPreview, setImportPreview] = useState<Record<string, string>[]>([])
  const [importTotalRows, setImportTotalRows] = useState(0)
  const [parsedRows, setParsedRows] = useState<{ transactionDate: string; description: string; referenceNumber: string; debit: number; credit: number }[]>([])

  // Match modal state
  const [showMatchModal, setShowMatchModal] = useState(false)
  const [selectedTxnForMatch, setSelectedTxnForMatch] = useState<BankTransaction | null>(null)
  const [unmatchingId, setUnmatchingId] = useState<string | null>(null)

  const inputClass =
    'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-primary'

  // Fetch bank account
  const fetchAccount = useCallback(async () => {
    try {
      const res = await fetch(`/api/accounting/bank-accounts/${id}`)
      if (res.ok) {
        const data = await res.json()
        setAccount(data)
      } else {
        toast.error('Failed to load bank account')
      }
    } catch {
      toast.error('Error loading bank account')
    } finally {
      setLoading(false)
    }
  }, [id])

  useRealtimeData(fetchAccount, { entityType: 'bank-account' })

  // Fetch transactions
  const fetchTransactions = useCallback(async () => {
    setLoadingTransactions(true)
    try {
      const params = new URLSearchParams()
      if (statusFilter) params.set('status', statusFilter)
      if (dateFrom) params.set('dateFrom', dateFrom)
      if (dateTo) params.set('dateTo', dateTo)

      const res = await fetch(`/api/accounting/bank-accounts/${id}/transactions?${params}`)
      if (res.ok) {
        const data = await res.json()
        setTransactions(Array.isArray(data) ? data : data.data || [])
      }
    } catch {
      toast.error('Error loading transactions')
    } finally {
      setLoadingTransactions(false)
    }
  }, [id, statusFilter, dateFrom, dateTo])

  useRealtimeData(fetchTransactions, {
    entityType: 'bank-account',
    enabled: activeTab === 'transactions',
    refreshOnMount: true,
  })

  // Fetch reconciliation summary
  const fetchReconciliation = useCallback(async () => {
    setLoadingReconciliation(true)
    try {
      const res = await fetch(`/api/accounting/bank-accounts/${id}/reconciliation`)
      if (res.ok) {
        const data = await res.json()
        setReconciliation(data)
      }
    } catch {
      toast.error('Error loading reconciliation data')
    } finally {
      setLoadingReconciliation(false)
    }
  }, [id])

  useRealtimeData(fetchReconciliation, {
    entityType: 'bank-account',
    enabled: activeTab === 'reconciliation',
    refreshOnMount: false,
  })

  // Fetch reconciliation when switching to that tab
  function handleTabChange(tab: 'transactions' | 'reconciliation') {
    setActiveTab(tab)
    if (tab === 'reconciliation' && !reconciliation) {
      fetchReconciliation()
    }
  }

  // Edit handlers
  function handleEdit() {
    if (!account) return
    setEditForm({
      accountName: account.accountName,
      bankName: account.bankName || '',
      accountNumber: account.accountNumber || '',
      branchCode: account.branchCode || '',
      iban: account.iban || '',
      swiftCode: account.swiftCode || '',
      isDefault: account.isDefault,
    })
    setShowEditModal(true)
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault()
    if (!editForm.accountName.trim()) {
      toast.error('Account name is required')
      return
    }

    setSavingEdit(true)
    try {
      const body = {
        accountName: editForm.accountName.trim(),
        bankName: editForm.bankName.trim() || null,
        accountNumber: editForm.accountNumber.trim() || null,
        branchCode: editForm.branchCode.trim() || null,
        iban: editForm.iban.trim() || null,
        swiftCode: editForm.swiftCode.trim() || null,
        isDefault: editForm.isDefault,
        expectedUpdatedAt: account?.updatedAt,
      }

      const res = await fetch(`/api/accounting/bank-accounts/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

      if (res.ok) {
        toast.success('Bank account updated')
        setShowEditModal(false)
        fetchAccount()
      } else if (res.status === 409) {
        toast.error('This record was modified by another user. Please refresh and try again.')
        fetchAccount()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to update bank account')
      }
    } catch {
      toast.error('Error updating bank account')
    } finally {
      setSavingEdit(false)
    }
  }

  // Column name mapping for bank statement files
  const COLUMN_ALIASES: Record<string, string[]> = {
    transactionDate: ['transaction date', 'date', 'txn date', 'value date', 'posting date'],
    description: ['description', 'narrative', 'details', 'particulars', 'memo', 'transaction description'],
    referenceNumber: ['reference number', 'reference', 'ref', 'ref no', 'check no', 'cheque no'],
    debit: ['debit', 'withdrawal', 'withdrawals', 'debit amount', 'dr'],
    credit: ['credit', 'deposit', 'deposits', 'credit amount', 'cr'],
  }

  function mapColumnName(header: string): string | null {
    const normalized = header.trim().toLowerCase().replace(/[_\-]/g, ' ')
    for (const [field, aliases] of Object.entries(COLUMN_ALIASES)) {
      if (aliases.includes(normalized) || field.toLowerCase() === normalized) return field
    }
    return null
  }

  function mapRows(rawRows: Record<string, string>[]): { transactionDate: string; description: string; referenceNumber: string; debit: number; credit: number }[] {
    if (rawRows.length === 0) return []
    const headers = Object.keys(rawRows[0])
    const mapping: Record<string, string> = {}
    for (const h of headers) {
      const mapped = mapColumnName(h)
      if (mapped) mapping[h] = mapped
    }
    return rawRows.map((row) => {
      const mapped: Record<string, string> = {}
      for (const [h, v] of Object.entries(row)) {
        const field = mapping[h]
        if (field) mapped[field] = v
      }
      return {
        transactionDate: mapped.transactionDate || '',
        description: mapped.description || '',
        referenceNumber: mapped.referenceNumber || '',
        debit: parseFloat(mapped.debit || '0') || 0,
        credit: parseFloat(mapped.credit || '0') || 0,
      }
    }).filter((r) => r.transactionDate)
  }

  async function handleFileSelect(file: File) {
    setImportFile(file)
    setImportPreview([])
    setParsedRows([])
    setImportTotalRows(0)

    try {
      const ext = file.name.split('.').pop()?.toLowerCase()
      let rawRows: Record<string, string>[]

      if (ext === 'csv') {
        const text = await file.text()
        const { parseCsv } = await import('@/lib/import-export/import-utils')
        rawRows = parseCsv(text)
      } else {
        const buffer = await file.arrayBuffer()
        const { parseXlsx } = await import('@/lib/import-export/import-utils')
        rawRows = await parseXlsx(buffer)
      }

      if (rawRows.length === 0) {
        toast.error('No data found in file')
        setImportFile(null)
        return
      }

      const mapped = mapRows(rawRows)
      if (mapped.length === 0) {
        toast.error('Could not map columns. Ensure the file has Transaction Date, Description, Debit, and Credit columns.')
        setImportFile(null)
        return
      }

      setParsedRows(mapped)
      setImportTotalRows(mapped.length)
      setImportPreview(rawRows.slice(0, 5))
    } catch (err) {
      const { ImportFileError } = await import('@/lib/import-export/import-utils')
      toast.error(err instanceof ImportFileError ? err.message : 'Error parsing file')
      setImportFile(null)
    }
  }

  async function handleImport() {
    if (parsedRows.length === 0) {
      toast.error('No data to import')
      return
    }

    setImporting(true)
    try {
      const res = await fetch(`/api/accounting/bank-accounts/${id}/import-statement`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows: parsedRows }),
      })

      if (res.ok) {
        const data = await res.json()
        toast.success(`Imported ${data.importedCount || parsedRows.length} transactions`)
        setShowImportModal(false)
        setImportFile(null)
        setImportPreview([])
        setParsedRows([])
        setImportTotalRows(0)
        fetchTransactions()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to import transactions')
      }
    } catch {
      toast.error('Error importing transactions')
    } finally {
      setImporting(false)
    }
  }

  // Reconcile matched transactions
  async function handleReconcileMatched() {
    setReconciling(true)
    try {
      const res = await fetch(`/api/accounting/bank-accounts/${id}/reconciliation/reconcile`, {
        method: 'POST',
      })

      if (res.ok) {
        const data = await res.json()
        toast.success(`Reconciled ${data.reconciledCount || 0} transactions`)
        fetchReconciliation()
        fetchTransactions()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to reconcile transactions')
      }
    } catch {
      toast.error('Error reconciling transactions')
    } finally {
      setReconciling(false)
    }
  }

  // Match / Unmatch handlers
  function handleMatchClick(txn: BankTransaction) {
    setSelectedTxnForMatch(txn)
    setShowMatchModal(true)
  }

  async function handleUnmatch(txnId: string) {
    setUnmatchingId(txnId)
    try {
      const res = await fetch(
        `/api/accounting/bank-accounts/${id}/transactions/${txnId}/unmatch`,
        { method: 'POST' }
      )

      if (res.ok) {
        toast.success('Transaction unmatched')
        fetchTransactions()
        if (activeTab === 'reconciliation') fetchReconciliation()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to unmatch transaction')
      }
    } catch {
      toast.error('Error unmatching transaction')
    } finally {
      setUnmatchingId(null)
    }
  }

  if (loading) {
    return <PageLoading text="Loading bank account..." />
  }

  if (!account) {
    return (
      <div className="p-6 text-center">
        <p className="text-pp-fg-muted">Bank account not found.</p>
        <Link
          href={`/c/${tenantSlug}/accounting/bank-accounts`}
          className="min-h-[44px] xl:min-h-0 mt-4 inline-flex items-center gap-1.5 text-sm text-pp-primary hover:underline"
        >
          <ArrowLeft className="rtl:-scale-x-100" size={14} />
          Back to Bank Accounts
        </Link>
      </div>
    )
  }

  const balance = parseFloat(account.balance || '0')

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
        <Link href={`/c/${tenantSlug}/accounting/bank-accounts`} className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center hover:text-pp-primary">
          Bank Accounts
        </Link>
        <ChevronRight className="rtl:-scale-x-100" size={14} />
        <span className="text-pp-fg font-medium">{account.accountName}</span>
      </div>

      {/* Header */}
      <div className="bg-pp-surface rounded border border-pp-border p-4">
        <div className="flex items-start justify-between">
          <div>
            <div className="flex items-center gap-3 mb-3">
              <Landmark size={24} className="text-pp-primary" />
              <h1 className="text-xl font-semibold text-pp-fg">
                {account.accountName}
              </h1>
              <StatusBadge status={account.isActive ? 'active' : 'inactive'} />
              {account.isDefault && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-pp-success-soft text-pp-success rounded-full">
                  <CheckCircle2 size={12} />
                  Default
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
              <div>
                <span className="text-pp-fg-muted">Bank Name</span>
                <p className="font-medium text-pp-fg">
                  {account.bankName || '-'}
                </p>
              </div>
              <div>
                <span className="text-pp-fg-muted">Account Number</span>
                <p className="font-medium text-pp-fg font-mono">
                  {account.accountNumber || '-'}
                </p>
              </div>
              <div>
                <span className="text-pp-fg-muted">Balance</span>
                <p className={`font-semibold font-mono text-lg ${balance < 0 ? 'text-pp-danger' : 'text-pp-fg'}`}>
                  {displayMoney(balance, currency, { symbol: true })}
                </p>
              </div>
              <div>
                <span className="text-pp-fg-muted">Linked CoA Account</span>
                <p className="font-medium text-pp-fg">
                  {account.coaAccount ? (
                    <>
                      <span className="font-mono text-xs text-pp-fg-muted me-1">
                        {account.coaAccount.accountNumber}
                      </span>
                      {account.coaAccount.name}
                    </>
                  ) : (
                    '-'
                  )}
                </p>
              </div>
            </div>
            {(account.branchCode || account.swiftCode || account.iban) && (
              <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm mt-3 pt-3 border-t border-pp-border">
                {account.branchCode && (
                  <div>
                    <span className="text-pp-fg-muted">Branch Code</span>
                    <p className="font-medium text-pp-fg font-mono">{account.branchCode}</p>
                  </div>
                )}
                {account.swiftCode && (
                  <div>
                    <span className="text-pp-fg-muted">SWIFT Code</span>
                    <p className="font-medium text-pp-fg font-mono">{account.swiftCode}</p>
                  </div>
                )}
                {account.iban && (
                  <div>
                    <span className="text-pp-fg-muted">IBAN</span>
                    <p className="font-medium text-pp-fg font-mono text-xs">{account.iban}</p>
                  </div>
                )}
              </div>
            )}
          </div>

          <button
            onClick={handleEdit}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm border border-pp-border text-pp-fg-soft rounded hover:bg-pp-surface-2 transition-colors"
          >
            <Pencil size={14} />
            Edit
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="border-b border-pp-border">
        <nav className="flex gap-6" aria-label="Bank account sections">
          <button
            onClick={() => handleTabChange('transactions')}
            className={`min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center pb-3 text-sm font-medium border-b-2 transition-colors ${
              activeTab === 'transactions'
                ? 'border-pp-primary text-pp-primary'
                : 'border-transparent text-pp-fg-muted hover:text-pp-fg-soft'
            }`}
          >
            <span className="flex items-center gap-1.5">
              <FileText size={16} />
              Transactions
            </span>
          </button>
          <button
            onClick={() => handleTabChange('reconciliation')}
            className={`min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center pb-3 text-sm font-medium border-b-2 transition-colors ${
              activeTab === 'reconciliation'
                ? 'border-pp-primary text-pp-primary'
                : 'border-transparent text-pp-fg-muted hover:text-pp-fg-soft'
            }`}
          >
            <span className="flex items-center gap-1.5">
              <ListChecks size={16} />
              Reconciliation
            </span>
          </button>
        </nav>
      </div>

      {/* Transactions Tab */}
      {activeTab === 'transactions' && (
        <div className="space-y-4">
          {/* Filters toolbar */}
          <div className="bg-pp-surface rounded border border-pp-border p-3">
            <div className="flex flex-wrap items-center gap-3">
              <div>
                <label className="block text-xs font-medium text-pp-fg-muted mb-1">Status</label>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="border border-pp-border-strong rounded px-2 py-1.5 text-sm bg-pp-surface text-pp-fg"
                >
                  <option value="">All</option>
                  <option value="unmatched">Unmatched</option>
                  <option value="matched">Matched</option>
                  <option value="reconciled">Reconciled</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-pp-fg-muted mb-1">From</label>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="border border-pp-border-strong rounded px-2 py-1.5 text-sm bg-pp-surface text-pp-fg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-pp-fg-muted mb-1">To</label>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="border border-pp-border-strong rounded px-2 py-1.5 text-sm bg-pp-surface text-pp-fg"
                />
              </div>
              <div className="flex items-end gap-2 ms-auto">
                <button
                  onClick={fetchTransactions}
                  className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-fg-soft hover:bg-pp-surface-2 rounded transition-colors"
                >
                  <RefreshCw size={14} />
                  Refresh
                </button>
                <button
                  onClick={() => setShowImportModal(true)}
                  className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover transition-colors"
                >
                  <Upload size={14} />
                  Import Statement
                </button>
              </div>
            </div>
          </div>

          {/* Transactions table */}
          <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
            <table className="w-full">
              <caption className="sr-only">Bank Transactions</caption>
              <thead className="bg-pp-surface-2 table-sticky-header">
                <tr>
                  <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">
                    Date
                  </th>
                  <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">
                    Description
                  </th>
                  <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">
                    Reference
                  </th>
                  <th scope="col" className="px-4 py-3 text-end text-sm font-medium text-pp-fg-soft">
                    Debit
                  </th>
                  <th scope="col" className="px-4 py-3 text-end text-sm font-medium text-pp-fg-soft">
                    Credit
                  </th>
                  <th scope="col" className="px-4 py-3 text-center text-sm font-medium text-pp-fg-soft">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-3 text-center text-sm font-medium text-pp-fg-soft">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {loadingTransactions ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-12 text-center">
                      <Loader2 size={24} className="animate-spin text-pp-primary mx-auto mb-2" />
                      <p className="text-sm text-pp-fg-muted">Loading transactions...</p>
                    </td>
                  </tr>
                ) : transactions.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-12 text-center text-pp-fg-muted">
                      <FileText size={40} className="mx-auto mb-3 text-pp-fg-muted" />
                      <p className="font-medium">No transactions found</p>
                      <p className="text-sm mt-1">Import a bank statement to see transactions.</p>
                    </td>
                  </tr>
                ) : (
                  transactions.map((txn) => {
                    const debit = parseFloat(txn.debit || '0')
                    const credit = parseFloat(txn.credit || '0')
                    return (
                      <tr
                        key={txn.id}
                        className="border-t border-pp-border hover:bg-pp-surface-2 transition-colors"
                      >
                        <td className="px-4 py-2.5 text-sm text-pp-fg whitespace-nowrap">
                          {new Date(txn.transactionDate).toLocaleDateString()}
                        </td>
                        <td className="px-4 py-2.5 text-sm text-pp-fg max-w-xs truncate">
                          {txn.description}
                        </td>
                        <td className="px-4 py-2.5 text-sm text-pp-fg-soft font-mono">
                          {txn.referenceNumber || '-'}
                        </td>
                        <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums">
                          {debit > 0 ? (
                            <span className="text-pp-danger">{displayMoney(debit, currency, { symbol: true })}</span>
                          ) : (
                            <span className="text-pp-fg-muted">-</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums">
                          {credit > 0 ? (
                            <span className="text-pp-success">{displayMoney(credit, currency, { symbol: true })}</span>
                          ) : (
                            <span className="text-pp-fg-muted">-</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-center">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${
                              transactionStatusColors[txn.status] || 'bg-pp-surface-2 text-pp-fg-soft'
                            }`}
                          >
                            {txn.status.charAt(0).toUpperCase() + txn.status.slice(1)}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-center">
                          {txn.status === 'unmatched' && (
                            <button
                              onClick={() => handleMatchClick(txn)}
                              className="min-h-[44px] xl:min-h-0 inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-pp-info hover:bg-pp-info-soft rounded transition-colors"
                              title="Match to GL entry"
                            >
                              <Link2 size={12} />
                              Match
                            </button>
                          )}
                          {txn.status === 'matched' && (
                            <button
                              onClick={() => handleUnmatch(txn.id)}
                              disabled={unmatchingId === txn.id}
                              className="min-h-[44px] xl:min-h-0 inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-pp-warning hover:bg-pp-warning-soft rounded transition-colors disabled:opacity-50"
                              title="Remove match"
                            >
                              {unmatchingId === txn.id ? (
                                <Loader2 size={12} className="animate-spin" />
                              ) : (
                                <Unlink size={12} />
                              )}
                              Unmatch
                            </button>
                          )}
                          {txn.status === 'reconciled' && (
                            <span className="text-pp-fg-muted">-</span>
                          )}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Reconciliation Tab */}
      {activeTab === 'reconciliation' && (
        <div className="space-y-4">
          {loadingReconciliation ? (
            <div className="bg-pp-surface rounded border border-pp-border p-12 text-center">
              <Loader2 size={24} className="animate-spin text-pp-primary mx-auto mb-2" />
              <p className="text-sm text-pp-fg-muted">Loading reconciliation data...</p>
            </div>
          ) : reconciliation ? (
            <>
              {/* Summary stats */}
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
                <div className="bg-pp-surface rounded border border-pp-border p-4">
                  <div className="text-sm text-pp-fg-muted mb-1">Book Balance</div>
                  <div className={`text-xl font-bold font-mono ${parseFloat(reconciliation.bookBalance) < 0 ? 'text-pp-danger' : 'text-pp-fg'}`}>
                    {displayMoney(parseFloat(reconciliation.bookBalance), currency, { symbol: true })}
                  </div>
                </div>
                <div className="bg-pp-surface rounded border border-pp-border p-4">
                  <div className="text-sm text-pp-fg-muted mb-1">Statement Balance</div>
                  <div className={`text-xl font-bold font-mono ${parseFloat(reconciliation.statementBalance) < 0 ? 'text-pp-danger' : 'text-pp-fg'}`}>
                    {displayMoney(parseFloat(reconciliation.statementBalance), currency, { symbol: true })}
                  </div>
                </div>
                <div className="bg-pp-warning-soft rounded border border-pp-warning p-4">
                  <div className="text-sm text-pp-warning mb-1">Unmatched</div>
                  <div className="text-xl font-bold text-pp-warning">
                    {reconciliation.unmatchedCount}
                  </div>
                </div>
                <div className="bg-pp-info-soft rounded border border-pp-info p-4">
                  <div className="text-sm text-pp-primary mb-1">Matched</div>
                  <div className="text-xl font-bold text-pp-primary">
                    {reconciliation.matchedCount}
                  </div>
                </div>
                <div className="bg-pp-success-soft rounded border border-pp-success p-4">
                  <div className="text-sm text-pp-success mb-1">Reconciled</div>
                  <div className="text-xl font-bold text-pp-success">
                    {reconciliation.reconciledCount}
                  </div>
                </div>
              </div>

              {/* Unmatched totals */}
              <div className="bg-pp-surface rounded border border-pp-border p-4">
                <h3 className="text-sm font-semibold text-pp-fg mb-3">Unmatched Totals</h3>
                <div className="grid grid-cols-2 gap-4">
                  <div className="bg-pp-danger-soft rounded p-3">
                    <div className="text-xs text-pp-danger mb-1">Total Unmatched Debits</div>
                    <div className="text-lg font-bold font-mono text-pp-danger">
                      {displayMoney(parseFloat(reconciliation.unmatchedDebitTotal || '0'), currency, { symbol: true })}
                    </div>
                  </div>
                  <div className="bg-pp-success-soft rounded p-3">
                    <div className="text-xs text-pp-success mb-1">Total Unmatched Credits</div>
                    <div className="text-lg font-bold font-mono text-pp-success">
                      {displayMoney(parseFloat(reconciliation.unmatchedCreditTotal || '0'), currency, { symbol: true })}
                    </div>
                  </div>
                </div>
              </div>

              {/* Reconcile button */}
              {reconciliation.matchedCount > 0 && (
                <div className="bg-pp-surface rounded border border-pp-border p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-semibold text-pp-fg">
                        Reconcile Matched Transactions
                      </h3>
                      <p className="text-sm text-pp-fg-muted mt-1">
                        {reconciliation.matchedCount} matched transaction{reconciliation.matchedCount !== 1 ? 's' : ''} ready to be reconciled.
                      </p>
                    </div>
                    <button
                      onClick={handleReconcileMatched}
                      disabled={reconciling}
                      className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm bg-pp-success text-pp-primary-fg rounded hover:brightness-95 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                    >
                      {reconciling ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : (
                        <CheckCircle2 size={14} />
                      )}
                      Reconcile Matched
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="bg-pp-surface rounded border border-pp-border p-12 text-center">
              <ListChecks size={40} className="mx-auto mb-3 text-pp-fg-muted" />
              <p className="text-pp-fg-muted font-medium">No reconciliation data available</p>
              <p className="text-sm text-pp-fg-muted mt-1">
                Import bank transactions to start reconciling.
              </p>
              <button
                onClick={fetchReconciliation}
                className="min-h-[44px] xl:min-h-0 mt-4 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-info hover:bg-pp-info-soft rounded transition-colors mx-auto"
              >
                <RefreshCw size={14} />
                Refresh
              </button>
            </div>
          )}
        </div>
      )}

      {/* Edit Modal */}
      {showEditModal && (
        <div className="fixed inset-0 bg-[var(--pp-overlay)] flex items-center justify-center z-50">
          <div className="bg-pp-surface rounded shadow-xl w-full max-w-md p-6 max-h-[90dvh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold text-pp-fg">
                Edit Bank Account
              </h2>
              <button
                onClick={() => setShowEditModal(false)}
                className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-fg-muted hover:text-pp-fg-soft rounded"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  Account Name *
                </label>
                <input
                  type="text"
                  value={editForm.accountName}
                  onChange={(e) => setEditForm({ ...editForm, accountName: e.target.value })}
                  className={inputClass}
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  Bank Name
                </label>
                <input
                  type="text"
                  value={editForm.bankName}
                  onChange={(e) => setEditForm({ ...editForm, bankName: e.target.value })}
                  className={inputClass}
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  Account Number
                </label>
                <input
                  type="text"
                  value={editForm.accountNumber}
                  onChange={(e) => setEditForm({ ...editForm, accountNumber: e.target.value })}
                  className={inputClass}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                    Branch Code
                  </label>
                  <input
                    type="text"
                    value={editForm.branchCode}
                    onChange={(e) => setEditForm({ ...editForm, branchCode: e.target.value })}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                    SWIFT Code
                  </label>
                  <input
                    type="text"
                    value={editForm.swiftCode}
                    onChange={(e) => setEditForm({ ...editForm, swiftCode: e.target.value })}
                    className={inputClass}
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  IBAN
                </label>
                <input
                  type="text"
                  value={editForm.iban}
                  onChange={(e) => setEditForm({ ...editForm, iban: e.target.value })}
                  className={inputClass}
                />
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="editIsDefault"
                  checked={editForm.isDefault}
                  onChange={(e) => setEditForm({ ...editForm, isDefault: e.target.checked })}
                  className="w-4 h-4 rounded border-pp-border-strong text-pp-primary focus:ring-pp-ring"
                />
                <label htmlFor="editIsDefault" className="text-sm text-pp-fg-soft">
                  Set as default bank account
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowEditModal(false)}
                  className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-4 py-2 text-sm border border-pp-border text-pp-fg-soft rounded hover:bg-pp-surface-2 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {savingEdit && <Loader2 size={14} className="animate-spin" />}
                  Update
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Import Statement Modal */}
      {showImportModal && (
        <div className="fixed inset-0 bg-[var(--pp-overlay)] flex items-center justify-center z-50">
          <div className="bg-pp-surface rounded shadow-xl w-full max-w-2xl p-6 max-h-[90dvh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold text-pp-fg">
                Import Bank Statement
              </h2>
              <button
                onClick={() => {
                  setShowImportModal(false)
                  setImportFile(null)
                  setImportPreview([])
                  setParsedRows([])
                  setImportTotalRows(0)
                }}
                className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-fg-muted hover:text-pp-fg-soft rounded"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-4">
              {/* Download sample template */}
              <a
                href="/api/accounting/bank-accounts/sample-template"
                download
                className="min-h-[44px] xl:min-h-0 inline-flex items-center gap-1.5 text-sm text-pp-primary hover:underline"
              >
                <Download size={14} />
                Download Sample Template
              </a>

              {/* File drop zone */}
              <div
                className="border-2 border-dashed border-pp-border rounded-lg p-8 text-center cursor-pointer hover:border-pp-primary transition-colors"
                onClick={() => document.getElementById('bank-import-file')?.click()}
                onDragOver={(e) => { e.preventDefault(); e.stopPropagation() }}
                onDrop={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  const file = e.dataTransfer.files?.[0]
                  if (file) handleFileSelect(file)
                }}
              >
                <input
                  id="bank-import-file"
                  type="file"
                  accept=".xlsx,.csv"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) handleFileSelect(file)
                  }}
                />
                {importFile ? (
                  <div className="flex items-center justify-center gap-2 text-sm">
                    <FileSpreadsheet size={20} className="text-pp-success" />
                    <span className="font-medium text-pp-fg">{importFile.name}</span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation()
                        setImportFile(null)
                        setImportPreview([])
                        setParsedRows([])
                        setImportTotalRows(0)
                      }}
                      className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center ms-2 text-pp-fg-muted hover:text-pp-danger"
                    >
                      <X size={14} />
                    </button>
                  </div>
                ) : (
                  <>
                    <Upload size={32} className="mx-auto mb-2 text-pp-fg-muted" />
                    <p className="text-sm font-medium text-pp-fg-soft">
                      Drop file here or click to browse
                    </p>
                    <p className="text-xs text-pp-fg-muted mt-1">
                      Supports .xlsx, .csv
                    </p>
                  </>
                )}
              </div>

              {/* Preview table */}
              {importPreview.length > 0 && (
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="text-sm font-medium text-pp-fg-soft">
                      Preview (first 5 rows)
                    </h3>
                    <span className="text-sm text-pp-fg-muted">
                      {importTotalRows} row{importTotalRows !== 1 ? 's' : ''} found
                    </span>
                  </div>
                  <div className="overflow-x-auto border border-pp-border rounded">
                    <table className="w-full text-xs">
                      <thead className="bg-pp-surface-2">
                        <tr>
                          {Object.keys(importPreview[0]).map((col) => (
                            <th key={col} className="px-3 py-2 text-start font-medium text-pp-fg-soft whitespace-nowrap">
                              {col}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {importPreview.map((row, i) => (
                          <tr key={i} className="border-t border-pp-border">
                            {Object.values(row).map((val, j) => (
                              <td key={j} className="px-3 py-1.5 text-pp-fg whitespace-nowrap max-w-[200px] truncate">
                                {val || '-'}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Actions */}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowImportModal(false)
                    setImportFile(null)
                    setImportPreview([])
                    setParsedRows([])
                    setImportTotalRows(0)
                  }}
                  className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-4 py-2 text-sm border border-pp-border text-pp-fg-soft rounded hover:bg-pp-surface-2 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleImport}
                  disabled={importing || parsedRows.length === 0}
                  className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {importing ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Upload size={14} />
                  )}
                  Import {parsedRows.length > 0 ? parsedRows.length : ''}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Match Bank Transaction Modal */}
      <MatchBankTransactionModal
        isOpen={showMatchModal}
        onClose={() => {
          setShowMatchModal(false)
          setSelectedTxnForMatch(null)
        }}
        onMatched={() => {
          fetchTransactions()
          if (activeTab === 'reconciliation') fetchReconciliation()
        }}
        bankAccountId={id}
        transaction={selectedTxnForMatch}
        hasLinkedAccount={!!account.accountId}
      />
    </div>
  )
}
