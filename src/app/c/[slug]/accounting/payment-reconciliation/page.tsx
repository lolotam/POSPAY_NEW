'use client'

import { useState, useCallback, useMemo, useEffect } from 'react'
import { moneyInputStep } from '@/lib/money'
import { displayMoney, moneyText } from '@/lib/utils/money-values'
import {
  Loader2,
  ArrowRightLeft,
  Search,
  CheckCircle,
  Undo2,
  X,
  Plus,
  ArrowRight,
} from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { useCurrency } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { format } from 'date-fns'
import { AsyncCreatableSelect, type AsyncSelectOption } from '@/components/ui/async-creatable-select'

interface UnallocatedPayment {
  id: string
  sourceType: 'payment_entry' | 'journal_entry_item'
  entryNumber: string
  postingDate: string
  paidAmount: string
  unallocatedAmount: string
  referenceNo: string | null
}

interface OutstandingInvoice {
  referenceType: string
  referenceId: string
  referenceNumber: string
  postingDate: string
  totalAmount: number
  outstandingAmount: number
}

interface Allocation {
  paymentEntryId: string | null
  sourceJeItemId: string | null
  referenceType: string
  referenceId: string
  referenceNumber: string
  allocatedAmount: number
}

const selectClass =
  'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg'

export default function PaymentReconciliationPage() {
  const { currency } = useCurrency()
  const [partyType, setPartyType] = useState<'customer' | 'supplier'>('customer')
  const [partyId, setPartyId] = useState('')
  const [selectedPartyOption, setSelectedPartyOption] = useState<AsyncSelectOption | null>(null)
  const [payments, setPayments] = useState<UnallocatedPayment[]>([])
  const [invoices, setInvoices] = useState<OutstandingInvoice[]>([])
  const [allocations, setAllocations] = useState<Allocation[]>([])
  const [loading, setLoading] = useState(false)
  const [reconciling, setReconciling] = useState(false)
  const [autoAllocating, setAutoAllocating] = useState(false)

  // Manual allocation state
  const [selectedPaymentId, setSelectedPaymentId] = useState<string | null>(null)
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null)
  const [manualAmount, setManualAmount] = useState('')

  // Compute remaining amounts after pending allocations
  const pendingPaymentAllocated = useMemo(() => {
    return allocations.reduce((map, a) => {
      const key = a.paymentEntryId || a.sourceJeItemId || ''
      map[key] = (map[key] || 0) + a.allocatedAmount
      return map
    }, {} as Record<string, number>)
  }, [allocations])

  const pendingInvoiceAllocated = useMemo(() => {
    return allocations.reduce((map, a) => {
      map[a.referenceId] = (map[a.referenceId] || 0) + a.allocatedAmount
      return map
    }, {} as Record<string, number>)
  }, [allocations])

  const getPaymentRemaining = useCallback((p: UnallocatedPayment) => {
    return Number(p.unallocatedAmount) - (pendingPaymentAllocated[p.id] || 0)
  }, [pendingPaymentAllocated])

  const getInvoiceRemaining = useCallback((inv: OutstandingInvoice) => {
    return Math.abs(inv.outstandingAmount) - (pendingInvoiceAllocated[inv.referenceId] || 0)
  }, [pendingInvoiceAllocated])

  // Auto-fill manual amount when both sides are selected
  const selectedPayment = payments.find(p => p.id === selectedPaymentId) || null
  const selectedInvoice = invoices.find(inv => inv.referenceId === selectedInvoiceId) || null

  useEffect(() => {
    if (selectedPayment && selectedInvoice) {
      const payRemaining = getPaymentRemaining(selectedPayment)
      const invRemaining = getInvoiceRemaining(selectedInvoice)
      const defaultAmount = Math.min(payRemaining, invRemaining)
      setManualAmount(defaultAmount > 0 ? moneyText(defaultAmount, currency) : '')
    } else {
      setManualAmount('')
    }
  }, [selectedPaymentId, selectedInvoiceId, selectedPayment, selectedInvoice, getPaymentRemaining, getInvoiceRemaining])

  function handleAddManualAllocation() {
    if (!selectedPayment || !selectedInvoice) return
    const amount = parseFloat(manualAmount)
    if (isNaN(amount) || amount <= 0) {
      toast.error('Enter a valid amount greater than 0')
      return
    }
    const payRemaining = getPaymentRemaining(selectedPayment)
    const invRemaining = getInvoiceRemaining(selectedInvoice)
    if (amount > payRemaining + 0.005) {
      toast.error(`Amount exceeds payment remaining (${displayMoney(payRemaining, currency, { symbol: true })})`)
      return
    }
    if (amount > invRemaining + 0.005) {
      toast.error(`Amount exceeds invoice outstanding (${displayMoney(invRemaining, currency, { symbol: true })})`)
      return
    }

    const newAllocation: Allocation = {
      paymentEntryId: selectedPayment.sourceType === 'payment_entry' ? selectedPayment.id : null,
      sourceJeItemId: selectedPayment.sourceType === 'journal_entry_item' ? selectedPayment.id : null,
      referenceType: selectedInvoice.referenceType,
      referenceId: selectedInvoice.referenceId,
      referenceNumber: selectedInvoice.referenceNumber,
      allocatedAmount: Math.round(amount * 100) / 100,
    }
    setAllocations(prev => [...prev, newAllocation])
    setSelectedPaymentId(null)
    setSelectedInvoiceId(null)
    setManualAmount('')
    toast.success('Allocation added')
  }

  function handleRemoveAllocation(index: number) {
    setAllocations(prev => prev.filter((_, i) => i !== index))
  }

  const searchCustomers = useCallback(async (search: string): Promise<AsyncSelectOption[]> => {
    const params = new URLSearchParams({ pageSize: '15' })
    if (search) params.set('search', search)
    const res = await fetch(`/api/customers?${params}`)
    const result = await res.json()
    const data = Array.isArray(result) ? result : result.data || []
    return data.map((c: { id: string; name: string }) => ({ value: c.id, label: c.name }))
  }, [])

  const searchSuppliers = useCallback(async (search: string): Promise<AsyncSelectOption[]> => {
    const params = new URLSearchParams()
    if (search) params.set('search', search)
    // The suppliers the reconciliation can still work on: a supplier that was
    // deactivated while invoices were open stays selectable here.
    const res = await fetch(`/api/accounting/payment-reconciliation/supplier-options?${params}`)
    const result = await res.json()
    const data = Array.isArray(result) ? result : result.data || []
    return data.map((s: { id: string; name: string }) => ({ value: s.id, label: s.name }))
  }, [])

  async function fetchData() {
    if (!partyId) { toast.error('Select a party first'); return }
    setLoading(true)
    setAllocations([])
    setSelectedPaymentId(null)
    setSelectedInvoiceId(null)
    setManualAmount('')
    try {
      const params = new URLSearchParams({ partyType, partyId })
      const res = await fetch(`/api/accounting/payment-reconciliation?${params}`)
      if (res.ok) {
        const data = await res.json()
        setPayments(data.payments || [])
        setInvoices(data.invoices || [])
      }
    } catch {
      toast.error('Failed to load reconciliation data')
    } finally {
      setLoading(false)
    }
  }

  async function handleAutoAllocate() {
    if (payments.length === 0 || invoices.length === 0) {
      toast.error('Need both payments and invoices to allocate')
      return
    }
    setAutoAllocating(true)
    try {
      const res = await fetch('/api/accounting/payment-reconciliation/allocate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payments, invoices }),
      })
      if (res.ok) {
        const data = await res.json()
        setAllocations(data.allocations || [])
        if (data.allocations?.length > 0) {
          toast.success(`${data.allocations.length} allocation(s) proposed`)
        } else {
          toast.info('No allocations possible')
        }
      }
    } catch {
      toast.error('Failed to auto-allocate')
    } finally {
      setAutoAllocating(false)
    }
  }

  async function handleReconcile() {
    if (allocations.length === 0) {
      toast.error('No allocations to reconcile')
      return
    }
    setReconciling(true)
    try {
      const res = await fetch('/api/accounting/payment-reconciliation/reconcile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ allocations }),
      })
      if (res.ok) {
        const data = await res.json()
        toast.success(`${data.reconciled} allocation(s) reconciled`)
        setAllocations([])
        fetchData()
      } else {
        const err = await res.json()
        toast.error(err.error || 'Failed to reconcile')
      }
    } catch {
      toast.error('Error during reconciliation')
    } finally {
      setReconciling(false)
    }
  }

  const partySearchFn = partyType === 'customer' ? searchCustomers : searchSuppliers
  const totalAllocated = allocations.reduce((sum, a) => sum + a.allocatedAmount, 0)

  return (
    <ListPageLayout
      module="Accounting"
      moduleHref="/accounting"
      title="Payment Reconciliation"
      onRefresh={partyId ? fetchData : undefined}
    >
      {/* Party Selector */}
      <div className="bg-pp-surface border-b border-pp-border px-4 py-3">
        <div className="flex items-center gap-4">
          <div className="w-40">
            <select
              value={partyType}
              onChange={(e) => { setPartyType(e.target.value as 'customer' | 'supplier'); setPartyId(''); setSelectedPartyOption(null); setPayments([]); setInvoices([]); setAllocations([]) }}
              className={selectClass}
            >
              <option value="customer">Customer</option>
              <option value="supplier">Supplier</option>
            </select>
          </div>
          <div className="flex-1 max-w-md">
            <AsyncCreatableSelect
              key={partyType}
              fetchOptions={partySearchFn}
              cacheKey={`payment-reconciliation-${partyType}`}
              value={partyId}
              onChange={(val, option) => {
                setPartyId(val)
                setSelectedPartyOption(option)
              }}
              placeholder={`Search ${partyType}...`}
              selectedOption={selectedPartyOption}
            />
          </div>
          <button
            onClick={fetchData}
            disabled={!partyId || loading}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors"
          >
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />}
            Get Entries
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Payments Panel */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border flex items-center justify-between">
              <h3 className="text-sm font-medium text-pp-fg-soft">Unallocated Payments ({payments.length})</h3>
              {payments.length > 0 && (
                <span className="text-[10px] text-pp-fg-muted">Click to select</span>
              )}
            </div>
            <div className="max-h-80 overflow-y-auto">
              {payments.length === 0 ? (
                <div className="px-4 py-8 text-center text-sm text-pp-fg-muted">
                  {partyId ? 'No unallocated payments found' : 'Select a party to load data'}
                </div>
              ) : (
                <table className="w-full">
                  <thead className="bg-pp-surface-2 sticky top-0">
                    <tr>
                      <th className="px-3 py-2 text-start text-xs font-medium text-pp-fg-muted">Entry #</th>
                      <th className="px-3 py-2 text-start text-xs font-medium text-pp-fg-muted">Date</th>
                      <th className="px-3 py-2 text-end text-xs font-medium text-pp-fg-muted">Paid</th>
                      <th className="px-3 py-2 text-end text-xs font-medium text-pp-fg-muted">Remaining</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-pp-border">
                    {payments.map((p) => {
                      const remaining = getPaymentRemaining(p)
                      const isFullyAllocated = remaining <= 0.005
                      const isSelected = selectedPaymentId === p.id
                      return (
                        <tr
                          key={p.id}
                          onClick={() => {
                            if (isFullyAllocated) return
                            setSelectedPaymentId(isSelected ? null : p.id)
                          }}
                          className={`transition-colors ${
                            isFullyAllocated
                              ? 'opacity-40 cursor-not-allowed'
                              : isSelected
                                ? 'bg-pp-info-soft border-s-2 border-s-pp-info cursor-pointer'
                                : 'hover:bg-pp-surface-2 cursor-pointer'
                          }`}
                        >
                          <td className="px-3 py-2 text-sm font-medium text-pp-primary">
                            {p.entryNumber}
                            {p.sourceType === 'journal_entry_item' && (
                              <span className="ms-1.5 text-[10px] px-1 py-0.5 rounded bg-pp-accent-soft text-pp-accent-soft-fg">JE</span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-sm text-pp-fg-soft">{format(new Date(p.postingDate), 'MMM dd')}</td>
                          <td className="px-3 py-2 text-sm text-end text-pp-fg-soft">{displayMoney(Number(p.paidAmount), currency, { symbol: true })}</td>
                          <td className="px-3 py-2 text-sm text-end font-medium">
                            {isFullyAllocated ? (
                              <span className="text-pp-success">Allocated</span>
                            ) : remaining < Number(p.unallocatedAmount) ? (
                              <span className="text-pp-warning">{displayMoney(remaining, currency, { symbol: true })}</span>
                            ) : (
                              <span className="text-pp-warning">{displayMoney(Number(p.unallocatedAmount), currency, { symbol: true })}</span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {/* Invoices Panel */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border flex items-center justify-between">
              <h3 className="text-sm font-medium text-pp-fg-soft">Outstanding Invoices & Returns ({invoices.length})</h3>
              {invoices.length > 0 && (
                <span className="text-[10px] text-pp-fg-muted">Click to select</span>
              )}
            </div>
            <div className="max-h-80 overflow-y-auto">
              {invoices.length === 0 ? (
                <div className="px-4 py-8 text-center text-sm text-pp-fg-muted">
                  {partyId ? 'No outstanding invoices found' : 'Select a party to load data'}
                </div>
              ) : (
                <table className="w-full">
                  <thead className="bg-pp-surface-2 sticky top-0">
                    <tr>
                      <th className="px-3 py-2 text-start text-xs font-medium text-pp-fg-muted">Invoice #</th>
                      <th className="px-3 py-2 text-start text-xs font-medium text-pp-fg-muted">Date</th>
                      <th className="px-3 py-2 text-end text-xs font-medium text-pp-fg-muted">Total</th>
                      <th className="px-3 py-2 text-end text-xs font-medium text-pp-fg-muted">Remaining</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-pp-border">
                    {invoices.map((inv) => {
                      const isReturn = inv.outstandingAmount < 0
                      const remaining = getInvoiceRemaining(inv)
                      const isFullyAllocated = remaining <= 0.005
                      const isSelected = selectedInvoiceId === inv.referenceId
                      return (
                        <tr
                          key={inv.referenceId}
                          onClick={() => {
                            if (isFullyAllocated) return
                            setSelectedInvoiceId(isSelected ? null : inv.referenceId)
                          }}
                          className={`transition-colors ${
                            isFullyAllocated
                              ? 'opacity-40 cursor-not-allowed'
                              : isSelected
                                ? 'bg-pp-info-soft border-s-2 border-s-pp-info cursor-pointer'
                                : 'hover:bg-pp-surface-2 cursor-pointer'
                          }`}
                        >
                          <td className="px-3 py-2 text-sm font-medium text-pp-fg">
                            {inv.referenceNumber}
                            {inv.referenceType === 'journal_entry' && (
                              <span className="ms-1.5 text-[10px] px-1 py-0.5 rounded bg-pp-accent-soft text-pp-accent-soft-fg">JE</span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-sm text-pp-fg-soft">{format(new Date(inv.postingDate), 'MMM dd')}</td>
                          <td className="px-3 py-2 text-sm text-end text-pp-fg-soft">{displayMoney(inv.totalAmount, currency, { symbol: true })}</td>
                          <td className="px-3 py-2 text-sm text-end font-medium">
                            {isFullyAllocated ? (
                              <span className="text-pp-success">Allocated</span>
                            ) : remaining < Math.abs(inv.outstandingAmount) ? (
                              <span className={isReturn ? 'text-pp-success' : 'text-pp-danger'}>{displayMoney(remaining, currency, { symbol: true })}</span>
                            ) : (
                              <span className={isReturn ? 'text-pp-success' : 'text-pp-danger'}>{displayMoney(Math.abs(inv.outstandingAmount), currency, { symbol: true })}</span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>

        {/* Manual Allocation Bar */}
        {selectedPayment && selectedInvoice && (
          <div className="mt-4 bg-pp-info-soft border border-pp-info rounded-lg px-4 py-3">
            <div className="flex items-center gap-3 flex-wrap">
              <div className="flex items-center gap-2 text-sm">
                <span className="font-medium text-pp-primary">{selectedPayment.entryNumber}</span>
                <span className="text-pp-primary">({displayMoney(getPaymentRemaining(selectedPayment), currency, { symbol: true })} remaining)</span>
              </div>
              <ArrowRight size={14} className="text-pp-primary shrink-0 rtl:-scale-x-100" />
              <div className="flex items-center gap-2 text-sm">
                <span className="font-medium text-pp-primary">{selectedInvoice.referenceNumber}</span>
                <span className="text-pp-primary">({displayMoney(getInvoiceRemaining(selectedInvoice), currency, { symbol: true })} remaining)</span>
              </div>
              <div className="flex items-center gap-2 ms-auto">
                <span className="text-xs text-pp-fg-muted">Amount:</span>
                <input
                  type="number"
                  step={moneyInputStep(currency)}
                  min="0"
                  value={manualAmount}
                  onChange={(e) => setManualAmount(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleAddManualAllocation() }}
                  className="w-32 border border-pp-primary rounded px-2 py-1 text-sm bg-pp-surface text-pp-fg text-end"
                />
                <button
                  onClick={handleAddManualAllocation}
                  className="min-h-[44px] xl:min-h-0 flex items-center gap-1 px-3 py-1 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover transition-colors"
                >
                  <Plus size={14} />
                  Add
                </button>
                <button
                  onClick={() => { setSelectedPaymentId(null); setSelectedInvoiceId(null); setManualAmount('') }}
                  className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-fg-muted hover:text-pp-fg-soft transition-colors"
                  title="Cancel selection"
                >
                  <X size={14} />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Allocations */}
        {(payments.length > 0 || invoices.length > 0) && (
          <div className="mt-4 bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border flex items-center justify-between">
              <h3 className="text-sm font-medium text-pp-fg-soft">
                Allocations {allocations.length > 0 && `(${allocations.length})`}
              </h3>
              <div className="flex items-center gap-2">
                {allocations.length > 0 && (
                  <button
                    onClick={() => setAllocations([])}
                    className="min-h-[44px] xl:min-h-0 flex items-center gap-1 px-2 py-1 text-xs text-pp-fg-soft hover:bg-pp-surface-2 rounded transition-colors"
                  >
                    <Undo2 size={12} />
                    Clear All
                  </button>
                )}
                <button
                  onClick={handleAutoAllocate}
                  disabled={autoAllocating || payments.length === 0 || invoices.length === 0}
                  className="min-h-[44px] xl:min-h-0 flex items-center gap-1 px-2 py-1 text-xs bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors"
                >
                  {autoAllocating ? <Loader2 size={12} className="animate-spin" /> : <ArrowRightLeft size={12} />}
                  Auto Allocate (FIFO)
                </button>
                <button
                  onClick={handleReconcile}
                  disabled={reconciling || allocations.length === 0}
                  className="min-h-[44px] xl:min-h-0 flex items-center gap-1 px-2 py-1 text-xs bg-pp-success text-pp-primary-fg rounded hover:brightness-95 disabled:opacity-50 transition-colors"
                >
                  {reconciling ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle size={12} />}
                  Reconcile
                </button>
              </div>
            </div>

            {allocations.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="bg-pp-surface-2">
                    <tr>
                      <th className="px-4 py-2 text-start text-xs font-medium text-pp-fg-muted">Payment Entry</th>
                      <th className="px-4 py-2 text-start text-xs font-medium text-pp-fg-muted">Invoice</th>
                      <th className="px-4 py-2 text-start text-xs font-medium text-pp-fg-muted">Type</th>
                      <th className="px-4 py-2 text-end text-xs font-medium text-pp-fg-muted">Amount</th>
                      <th className="px-4 py-2 w-8"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-pp-border">
                    {allocations.map((alloc, i) => {
                      const paymentSourceId = alloc.paymentEntryId || alloc.sourceJeItemId
                      const payment = payments.find((p) => p.id === paymentSourceId)
                      return (
                        <tr key={i} className="group">
                          <td className="px-4 py-2 text-sm font-medium text-pp-primary">
                            {payment?.entryNumber || paymentSourceId?.slice(0, 8) || '—'}
                            {alloc.sourceJeItemId && (
                              <span className="ms-1.5 text-[10px] px-1 py-0.5 rounded bg-pp-accent-soft text-pp-accent-soft-fg">JE</span>
                            )}
                          </td>
                          <td className="px-4 py-2 text-sm text-pp-fg">{alloc.referenceNumber}</td>
                          <td className="px-4 py-2 text-sm text-pp-fg-soft capitalize">{alloc.referenceType === 'journal_entry' ? 'Journal Entry' : alloc.referenceType}</td>
                          <td className="px-4 py-2 text-sm text-end font-medium text-pp-fg">{displayMoney(alloc.allocatedAmount, currency, { symbol: true })}</td>
                          <td className="px-4 py-2 text-center">
                            <button
                              onClick={() => handleRemoveAllocation(i)}
                              className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-0.5 text-pp-fg-muted hover:text-pp-danger opacity-0 group-hover:opacity-100 transition-all"
                              title="Remove allocation"
                            >
                              <X size={14} />
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                    <tr className="bg-pp-surface-2">
                      <td colSpan={3} className="px-4 py-2 text-sm font-medium text-pp-fg-soft text-end">Total Allocated:</td>
                      <td className="px-4 py-2 text-sm text-end font-semibold text-pp-fg">{displayMoney(totalAllocated, currency, { symbol: true })}</td>
                      <td></td>
                    </tr>
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="px-4 py-8 text-center text-sm text-pp-fg-muted">
                Select a payment and invoice above, or click &quot;Auto Allocate&quot; to propose matches
              </div>
            )}
          </div>
        )}
      </div>
    </ListPageLayout>
  )
}
