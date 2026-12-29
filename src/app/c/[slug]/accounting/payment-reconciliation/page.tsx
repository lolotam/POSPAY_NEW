'use client'

import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useState, useCallback, useMemo, useEffect, useRef } from 'react'
import { useTranslations } from 'next-intl'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { compareMoney, moneyInputStep, parseMoneyInput } from '@/lib/money'
import { displayMoney, moneyNumber, moneyText } from '@/lib/utils/money-values'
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
  'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg'

function isReturnInvoice(inv: OutstandingInvoice) {
  return inv.outstandingAmount < 0
}

function isPayableInvoice(inv: OutstandingInvoice) {
  return inv.outstandingAmount > 0
}

function isCurrentAllocation(
  alloc: Allocation,
  payments: UnallocatedPayment[],
  invoices: OutstandingInvoice[],
) {
  const sourceId = alloc.paymentEntryId || alloc.sourceJeItemId
  if (!sourceId || (alloc.paymentEntryId && alloc.sourceJeItemId)) return false
  if (!Number.isFinite(alloc.allocatedAmount) || alloc.allocatedAmount <= 0) return false
  const payment = payments.find((p) => p.id === sourceId)
  if (!payment) return false
  if (alloc.paymentEntryId && payment.sourceType !== 'payment_entry') return false
  if (alloc.sourceJeItemId && payment.sourceType !== 'journal_entry_item') return false
  const invoice = invoices.find((inv) => inv.referenceId === alloc.referenceId)
  if (!invoice || !isPayableInvoice(invoice) || invoice.referenceType !== alloc.referenceType) return false
  return true
}

function allocationsCoverCurrentData(
  allocations: Allocation[],
  payments: UnallocatedPayment[],
  invoices: OutstandingInvoice[],
  currency: string,
) {
  const paymentTotals = new Map<string, number>()
  const invoiceTotals = new Map<string, number>()
  for (const alloc of allocations) {
    if (!isCurrentAllocation(alloc, payments, invoices)) return false
    const sourceId = alloc.paymentEntryId || alloc.sourceJeItemId
    if (!sourceId) return false
    const payment = payments.find((p) => p.id === sourceId)
    const invoice = invoices.find((inv) => inv.referenceId === alloc.referenceId)
    if (!payment || !invoice) return false
    const paymentTotal = (paymentTotals.get(sourceId) || 0) + alloc.allocatedAmount
    const invoiceTotal = (invoiceTotals.get(alloc.referenceId) || 0) + alloc.allocatedAmount
    paymentTotals.set(sourceId, paymentTotal)
    invoiceTotals.set(alloc.referenceId, invoiceTotal)
    if (compareMoney(moneyText(paymentTotal, currency), moneyText(payment.unallocatedAmount, currency), currency) > 0) return false
    if (compareMoney(moneyText(invoiceTotal, currency), moneyText(invoice.outstandingAmount, currency), currency) > 0) return false
  }
  return true
}

function PaymentReconciliationPageInner() {
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('accountingDocs')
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
  const reconcileAttemptRef = useRef<{ key: string; fingerprint: string } | null>(null)

  // Manual allocation state
  const [selectedPaymentId, setSelectedPaymentId] = useState<string | null>(null)
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null)
  const [manualAmount, setManualAmount] = useState('')

  // The stored enum code stays untouched; only its display label is translated.
  const partyTypeLabels: Record<string, string> = {
    customer: t('partyTypes.customer'),
    supplier: t('partyTypes.supplier'),
  }
  const referenceTypeLabels: Record<string, string> = {
    sale: t('referenceTypes.sale'),
    purchase: t('referenceTypes.purchase'),
    journal_entry: t('referenceTypes.journal_entry'),
    payment_entry: t('referenceTypes.payment_entry'),
  }
  const partyTypeLabel = partyTypeLabels[partyType] ?? partyType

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
    if (!isPayableInvoice(inv)) return inv.outstandingAmount
    return inv.outstandingAmount - (pendingInvoiceAllocated[inv.referenceId] || 0)
  }, [pendingInvoiceAllocated])

  // Auto-fill manual amount when both sides are selected
  const selectedPayment = payments.find(p => p.id === selectedPaymentId) || null
  const selectedInvoice = invoices.find(inv => inv.referenceId === selectedInvoiceId && isPayableInvoice(inv)) || null

  useEffect(() => {
    if (selectedPaymentId && !payments.some(p => p.id === selectedPaymentId)) {
      setSelectedPaymentId(null)
    }
    if (selectedInvoiceId && !invoices.some(inv => inv.referenceId === selectedInvoiceId && isPayableInvoice(inv))) {
      setSelectedInvoiceId(null)
    }
  }, [payments, invoices, selectedPaymentId, selectedInvoiceId])

  useEffect(() => {
    if (selectedPayment && selectedInvoice) {
      const payRemaining = getPaymentRemaining(selectedPayment)
      const invRemaining = getInvoiceRemaining(selectedInvoice)
      const defaultAmount = Math.min(payRemaining, invRemaining)
      setManualAmount(defaultAmount > 0 ? moneyText(defaultAmount, currency) : '')
    } else {
      setManualAmount('')
    }
  }, [selectedPaymentId, selectedInvoiceId, selectedPayment, selectedInvoice, getPaymentRemaining, getInvoiceRemaining, currency])

  function handleAddManualAllocation() {
    const payment = payments.find(p => p.id === selectedPaymentId) || null
    const invoice = invoices.find(inv => inv.referenceId === selectedInvoiceId) || null
    if (!payment || !invoice || !isPayableInvoice(invoice)) {
      if (invoice && isReturnInvoice(invoice)) setSelectedInvoiceId(null)
      return
    }
    const parsedAmount = parseMoneyInput(manualAmount, currency)
    if (!parsedAmount.ok || compareMoney(parsedAmount.value, '0', currency) <= 0) {
      toast.error(t('paymentReconciliation.invalidAmount'))
      return
    }
    const amount = moneyNumber(parsedAmount.value, currency)
    const payRemaining = getPaymentRemaining(payment)
    const invRemaining = getInvoiceRemaining(invoice)
    if (compareMoney(moneyText(amount, currency), moneyText(payRemaining, currency), currency) > 0) {
      toast.error(t('paymentReconciliation.exceedsPayment', { amount: displayMoney(payRemaining, currency, { symbol: true, locale: moneyLocale }) }))
      return
    }
    if (compareMoney(moneyText(amount, currency), moneyText(invRemaining, currency), currency) > 0) {
      toast.error(t('paymentReconciliation.exceedsInvoice', { amount: displayMoney(invRemaining, currency, { symbol: true, locale: moneyLocale }) }))
      return
    }

    const newAllocation: Allocation = {
      paymentEntryId: payment.sourceType === 'payment_entry' ? payment.id : null,
      sourceJeItemId: payment.sourceType === 'journal_entry_item' ? payment.id : null,
      referenceType: invoice.referenceType,
      referenceId: invoice.referenceId,
      referenceNumber: invoice.referenceNumber,
      allocatedAmount: amount,
    }
    setAllocations(prev => [...prev, newAllocation])
    setSelectedPaymentId(null)
    setSelectedInvoiceId(null)
    setManualAmount('')
    toast.success(t('paymentReconciliation.allocationAdded'))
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
    if (!partyId) { toast.error(t('paymentReconciliation.selectPartyFirst')); return }
    setLoading(true)
    reconcileAttemptRef.current = null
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
      toast.error(t('paymentReconciliation.loadFailed'))
    } finally {
      setLoading(false)
    }
  }

  async function handleAutoAllocate() {
    if (payments.length === 0 || invoices.length === 0) {
      toast.error(t('paymentReconciliation.needBoth'))
      return
    }
    const payableInvoices = invoices.filter(isPayableInvoice)
    if (payableInvoices.length === 0) {
      setAllocations([])
      toast.info(t('paymentReconciliation.noAllocationsPossible'))
      return
    }
    setAutoAllocating(true)
    try {
      const res = await fetch('/api/accounting/payment-reconciliation/allocate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payments, invoices: payableInvoices }),
      })
      if (res.ok) {
        const data = await res.json()
        const proposedAllocations: Allocation[] = Array.isArray(data.allocations)
          ? data.allocations.filter((alloc: Allocation) => isCurrentAllocation(alloc, payments, invoices))
          : []
        setAllocations(proposedAllocations)
        const proposed = proposedAllocations.length
        if (proposed > 0) {
          toast.success(t('paymentReconciliation.allocationsProposed', { count: proposed, countText: String(proposed) }))
        } else {
          toast.info(t('paymentReconciliation.noAllocationsPossible'))
        }
      }
    } catch {
      toast.error(t('paymentReconciliation.autoAllocateFailed'))
    } finally {
      setAutoAllocating(false)
    }
  }

  async function handleReconcile() {
    if (allocations.length === 0) {
      toast.error(t('paymentReconciliation.nothingToReconcile'))
      return
    }
    if (!allocationsCoverCurrentData(allocations, payments, invoices, currency)) {
      toast.error(t('paymentReconciliation.reconcileFailed'))
      return
    }
    const fingerprint = JSON.stringify(allocations)
    const attempt = reconcileAttemptRef.current?.fingerprint === fingerprint
      ? reconcileAttemptRef.current
      : { key: crypto.randomUUID(), fingerprint }
    reconcileAttemptRef.current = attempt
    setReconciling(true)
    try {
      const res = await fetch('/api/accounting/payment-reconciliation/reconcile', {
        method: 'POST',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': attempt.key,
        },
        body: JSON.stringify({ allocations }),
      })
      if (res.ok) {
        const data = await res.json()
        reconcileAttemptRef.current = null
        const reconciled = data.reconciled ?? 0
        toast.success(t('paymentReconciliation.reconciled', { count: reconciled, countText: String(reconciled) }))
        setAllocations([])
        fetchData()
      } else {
        const err = await res.json()
        if (res.status === 422) reconcileAttemptRef.current = null
        toast.error(err.error || t('paymentReconciliation.reconcileFailed'))
      }
    } catch {
      toast.error(t('paymentReconciliation.reconcileError'))
    } finally {
      setReconciling(false)
    }
  }

  const partySearchFn = partyType === 'customer' ? searchCustomers : searchSuppliers
  const totalAllocated = allocations.reduce((sum, a) => sum + a.allocatedAmount, 0)

  return (
    <ListPageLayout
      module={t('common.module')}
      moduleHref="/accounting"
      title={t('paymentReconciliation.title')}
      onRefresh={partyId ? fetchData : undefined}
    >
      {/* Party Selector */}
      <div className="bg-pp-surface border-b border-pp-border px-4 py-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
          <div className="w-full sm:w-40">
            <select
              value={partyType}
              onChange={(e) => { setPartyType(e.target.value as 'customer' | 'supplier'); setPartyId(''); setSelectedPartyOption(null); setPayments([]); setInvoices([]); setAllocations([]) }}
              aria-label={t('common.partyType')}
              className={selectClass}
            >
              <option value="customer">{t('partyTypes.customer')}</option>
              <option value="supplier">{t('partyTypes.supplier')}</option>
            </select>
          </div>
          <div className="w-full sm:flex-1 sm:max-w-md">
            <AsyncCreatableSelect
              key={partyType}
              fetchOptions={partySearchFn}
              cacheKey={`payment-reconciliation-${partyType}`}
              value={partyId}
              onChange={(val, option) => {
                setPartyId(val)
                setSelectedPartyOption(option)
              }}
              placeholder={t('paymentReconciliation.searchParty', { partyType: partyTypeLabel })}
              selectedOption={selectedPartyOption}
            />
          </div>
          <button
            onClick={fetchData}
            disabled={!partyId || loading}
            className="min-h-[44px] xl:min-h-0 flex items-center justify-center gap-1.5 px-3 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors"
          >
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />}
            {t('paymentReconciliation.getEntries')}
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Payments Panel */}
          <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
            <div className="px-4 py-3 border-b border-pp-border flex items-center justify-between gap-2">
              <h3 className="text-sm font-medium text-pp-fg-soft">
                {t('paymentReconciliation.unallocatedPayments', { countText: String(payments.length) })}
              </h3>
              {payments.length > 0 && (
                <span className="text-[10px] text-pp-fg-muted whitespace-nowrap">{t('paymentReconciliation.clickToSelect')}</span>
              )}
            </div>
            {payments.length === 0 ? (
              <div className="px-4 py-8 text-center text-sm text-pp-fg-muted">
                {partyId ? t('paymentReconciliation.noUnallocatedPayments') : t('paymentReconciliation.selectPartyToLoad')}
              </div>
            ) : (
              <table className="w-full">
                <thead className="bg-pp-surface-2 sticky top-0">
                  <tr>
                    <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentReconciliation.entryNoColumn')}</th>
                    <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentReconciliation.dateColumn')}</th>
                    <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentReconciliation.paidColumn')}</th>
                    <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentReconciliation.remainingColumn')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pp-border">
                  {payments.map((p) => {
                    const remaining = getPaymentRemaining(p)
                    const isFullyAllocated = compareMoney(moneyText(remaining, currency), '0', currency) <= 0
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
                        <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm font-medium text-pp-primary whitespace-nowrap">
                          <bdi dir="ltr">{p.entryNumber}</bdi>
                          {p.sourceType === 'journal_entry_item' && (
                            <span className="ms-1.5 text-[10px] px-1 py-0.5 rounded bg-pp-accent-soft text-pp-accent-soft-fg">{t('voucherTypes.journal_entry')}</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft whitespace-nowrap">
                          <bdi dir="ltr">{format(new Date(p.postingDate), 'MMM dd')}</bdi>
                        </td>
                        <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end text-pp-fg-soft whitespace-nowrap">{displayMoney(Number(p.paidAmount), currency, { symbol: true, locale: moneyLocale })}</td>
                        <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end font-medium whitespace-nowrap">
                          {isFullyAllocated ? (
                            <span className="text-pp-success">{t('paymentReconciliation.allocated')}</span>
                          ) : compareMoney(moneyText(remaining, currency), moneyText(p.unallocatedAmount, currency), currency) < 0 ? (
                            <span className="text-pp-warning">{displayMoney(remaining, currency, { symbol: true, locale: moneyLocale })}</span>
                          ) : (
                            <span className="text-pp-warning">{displayMoney(Number(p.unallocatedAmount), currency, { symbol: true, locale: moneyLocale })}</span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>

          {/* Invoices Panel */}
          <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
            <div className="px-4 py-3 border-b border-pp-border flex items-center justify-between gap-2">
              <h3 className="text-sm font-medium text-pp-fg-soft">
                {t('paymentReconciliation.outstandingInvoices', { countText: String(invoices.length) })}
              </h3>
              {invoices.length > 0 && (
                <span className="text-[10px] text-pp-fg-muted whitespace-nowrap">{t('paymentReconciliation.clickToSelect')}</span>
              )}
            </div>
            {invoices.length === 0 ? (
              <div className="px-4 py-8 text-center text-sm text-pp-fg-muted">
                {partyId ? t('paymentReconciliation.noOutstandingInvoices') : t('paymentReconciliation.selectPartyToLoad')}
              </div>
            ) : (
              <table className="w-full">
                <thead className="bg-pp-surface-2 sticky top-0">
                  <tr>
                    <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentReconciliation.invoiceNoColumn')}</th>
                    <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentReconciliation.dateColumn')}</th>
                    <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentReconciliation.totalColumn')}</th>
                    <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentReconciliation.remainingColumn')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pp-border">
                  {invoices.map((inv) => {
                    const isReturn = isReturnInvoice(inv)
                    const isPayable = isPayableInvoice(inv)
                    const remaining = getInvoiceRemaining(inv)
                    const isFullyAllocated = !isReturn && compareMoney(moneyText(remaining, currency), '0', currency) <= 0
                    const isSelected = isPayable && selectedInvoiceId === inv.referenceId
                    return (
                      <tr
                        key={inv.referenceId}
                        onClick={() => {
                          if (isReturn || !isPayable || isFullyAllocated) return
                          setSelectedInvoiceId(isSelected ? null : inv.referenceId)
                        }}
                        className={`transition-colors ${
                          isReturn
                            ? 'cursor-default'
                            : isFullyAllocated || !isPayable
                              ? 'opacity-40 cursor-not-allowed'
                              : isSelected
                                ? 'bg-pp-info-soft border-s-2 border-s-pp-info cursor-pointer'
                                : 'hover:bg-pp-surface-2 cursor-pointer'
                        }`}
                      >
                        <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm font-medium text-pp-fg whitespace-nowrap">
                          <bdi dir="ltr">{inv.referenceNumber}</bdi>
                          {inv.referenceType === 'journal_entry' && (
                            <span className="ms-1.5 text-[10px] px-1 py-0.5 rounded bg-pp-accent-soft text-pp-accent-soft-fg">{t('voucherTypes.journal_entry')}</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft whitespace-nowrap">
                          <bdi dir="ltr">{format(new Date(inv.postingDate), 'MMM dd')}</bdi>
                        </td>
                        <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end text-pp-fg-soft whitespace-nowrap">{displayMoney(inv.totalAmount, currency, { symbol: true, locale: moneyLocale })}</td>
                        <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end font-medium whitespace-nowrap">
                          {isReturn ? (
                            <span className="text-pp-success">{displayMoney(inv.outstandingAmount, currency, { symbol: true, locale: moneyLocale })}</span>
                          ) : isFullyAllocated ? (
                            <span className="text-pp-success">{t('paymentReconciliation.allocated')}</span>
                          ) : compareMoney(moneyText(remaining, currency), moneyText(inv.outstandingAmount, currency), currency) < 0 ? (
                            <span className="text-pp-danger">{displayMoney(remaining, currency, { symbol: true, locale: moneyLocale })}</span>
                          ) : (
                            <span className="text-pp-danger">{displayMoney(inv.outstandingAmount, currency, { symbol: true, locale: moneyLocale })}</span>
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

        {/* Manual Allocation Bar */}
        {selectedPayment && selectedInvoice && (
          <div className="mt-4 bg-pp-info-soft border border-pp-info rounded-lg px-4 py-3">
            <div className="flex items-center gap-3 flex-wrap">
              <div className="flex items-center gap-2 text-sm">
                <span className="font-medium text-pp-primary">
                  <bdi dir="ltr">{selectedPayment.entryNumber}</bdi>
                </span>
                <span className="text-pp-primary">
                  {t('paymentReconciliation.remainingAmount', { amount: displayMoney(getPaymentRemaining(selectedPayment), currency, { symbol: true, locale: moneyLocale }) })}
                </span>
              </div>
              <ArrowRight size={14} className="text-pp-primary shrink-0 rtl:-scale-x-100" />
              <div className="flex items-center gap-2 text-sm">
                <span className="font-medium text-pp-primary">
                  <bdi dir="ltr">{selectedInvoice.referenceNumber}</bdi>
                </span>
                <span className="text-pp-primary">
                  {t('paymentReconciliation.remainingAmount', { amount: displayMoney(getInvoiceRemaining(selectedInvoice), currency, { symbol: true, locale: moneyLocale }) })}
                </span>
              </div>
              <div className="flex items-center gap-2 ms-auto flex-wrap">
                <span className="text-xs text-pp-fg-muted">{t('paymentReconciliation.amountLabel')}</span>
                <input
                  type="number"
                  step={moneyInputStep(currency)}
                  min="0"
                  value={manualAmount}
                  onChange={(e) => setManualAmount(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleAddManualAllocation() }}
                  className="w-32 min-h-[44px] xl:min-h-0 border border-pp-primary rounded px-2 py-1 text-sm bg-pp-surface text-pp-fg text-end"
                />
                <button
                  onClick={handleAddManualAllocation}
                  className="min-h-[44px] xl:min-h-0 flex items-center gap-1 px-3 py-1 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover transition-colors"
                >
                  <Plus size={14} />
                  {t('paymentReconciliation.addAction')}
                </button>
                <button
                  onClick={() => { setSelectedPaymentId(null); setSelectedInvoiceId(null); setManualAmount('') }}
                  className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-fg-muted hover:text-pp-fg-soft transition-colors"
                  title={t('paymentReconciliation.cancelSelection')}
                  aria-label={t('paymentReconciliation.cancelSelection')}
                >
                  <X size={14} />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Allocations */}
        {(payments.length > 0 || invoices.length > 0) && (
          <div className="mt-4 bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
            <div className="px-4 py-3 border-b border-pp-border flex items-center justify-between flex-wrap gap-2">
              <h3 className="text-sm font-medium text-pp-fg-soft">
                {t('paymentReconciliation.allocationsTitle')}{allocations.length > 0 && ` (${allocations.length})`}
              </h3>
              <div className="flex items-center gap-2 flex-wrap">
                {allocations.length > 0 && (
                  <button
                    onClick={() => setAllocations([])}
                    className="min-h-[44px] xl:min-h-0 flex items-center gap-1 px-2 py-1 text-xs text-pp-fg-soft hover:bg-pp-surface-2 rounded transition-colors"
                  >
                    <Undo2 size={12} />
                    {t('paymentReconciliation.clearAll')}
                  </button>
                )}
                <button
                  onClick={handleAutoAllocate}
                  disabled={autoAllocating || payments.length === 0 || invoices.length === 0}
                  className="min-h-[44px] xl:min-h-0 flex items-center gap-1 px-2 py-1 text-xs bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors"
                >
                  {autoAllocating ? <Loader2 size={12} className="animate-spin" /> : <ArrowRightLeft size={12} />}
                  {t('paymentReconciliation.autoAllocate')}
                </button>
                <button
                  onClick={handleReconcile}
                  disabled={reconciling || allocations.length === 0}
                  className="min-h-[44px] xl:min-h-0 flex items-center gap-1 px-2 py-1 text-xs bg-pp-success text-pp-primary-fg rounded hover:brightness-95 disabled:opacity-50 transition-colors"
                >
                  {reconciling ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle size={12} />}
                  {t('paymentReconciliation.reconcile')}
                </button>
              </div>
            </div>

            {allocations.length > 0 ? (
              <table className="w-full">
                <thead className="bg-pp-surface-2 table-sticky-header">
                  <tr>
                    <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentReconciliation.paymentEntryColumn')}</th>
                    <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentReconciliation.invoiceColumn')}</th>
                    <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentReconciliation.typeColumn')}</th>
                    <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('paymentReconciliation.amountColumn')}</th>
                    <th scope="col" className="px-3 py-2.5 w-8"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pp-border">
                  {allocations.map((alloc, i) => {
                    const paymentSourceId = alloc.paymentEntryId || alloc.sourceJeItemId
                    const payment = payments.find((p) => p.id === paymentSourceId)
                    return (
                      <tr key={i} className="group">
                        <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm font-medium text-pp-primary whitespace-nowrap">
                          <bdi dir="ltr">{payment?.entryNumber || paymentSourceId?.slice(0, 8) || '—'}</bdi>
                          {alloc.sourceJeItemId && (
                            <span className="ms-1.5 text-[10px] px-1 py-0.5 rounded bg-pp-accent-soft text-pp-accent-soft-fg">{t('voucherTypes.journal_entry')}</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg whitespace-nowrap">
                          <bdi dir="ltr">{alloc.referenceNumber}</bdi>
                        </td>
                        <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft whitespace-nowrap">
                          {referenceTypeLabels[alloc.referenceType] ?? alloc.referenceType}
                        </td>
                        <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end font-medium text-pp-fg whitespace-nowrap">{displayMoney(alloc.allocatedAmount, currency, { symbol: true, locale: moneyLocale })}</td>
                        <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end">
                          <button
                            onClick={() => handleRemoveAllocation(i)}
                            className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-0.5 text-pp-fg-muted hover:text-pp-danger opacity-0 group-hover:opacity-100 max-xl:opacity-100 transition-all"
                            title={t('common.delete')}
                            aria-label={t('common.delete')}
                          >
                            <X size={14} />
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                  <tr className="bg-pp-surface-2">
                    <td colSpan={3} className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm font-medium text-pp-fg-soft text-end">{t('paymentReconciliation.totalAllocated')}</td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end font-semibold text-pp-fg whitespace-nowrap">{displayMoney(totalAllocated, currency, { symbol: true, locale: moneyLocale })}</td>
                    <td></td>
                  </tr>
                </tbody>
              </table>
            ) : (
              <div className="px-4 py-8 text-center text-sm text-pp-fg-muted">
                {t('paymentReconciliation.emptyAllocations')}
              </div>
            )}
          </div>
        )}
      </div>
    </ListPageLayout>
  )
}

export default function PaymentReconciliationPage() {
  return (
    <CompanyScopeGuard>
      <PaymentReconciliationPageInner />
    </CompanyScopeGuard>
  )
}
