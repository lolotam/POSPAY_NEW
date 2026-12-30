'use client'

import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useState, useCallback, useMemo, useEffect, useRef } from 'react'
import { useTranslations } from 'next-intl'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { useCompany } from '@/components/providers/CompanyContextProvider'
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

type PartyType = 'customer' | 'supplier'

type AttemptStatus = 'pending' | 'ambiguous'

interface FrozenSummaryRow {
  sourceId: string
  entryNumber: string
  referenceNumber: string
  referenceType: string
  allocatedAmount: number
}

interface FrozenAttempt {
  partyType: PartyType
  partyId: string
  partyKey: string
  principalKey: string
  key: string
  body: string
  allocations: Allocation[]
  status: AttemptStatus
  summary: FrozenSummaryRow[]
  firstAttemptAt: number | null
  firstAttemptMono: number | null
  lastObservedRetryAt: number | null
  lastObservedRetryMono: number | null
  nonReplayable: boolean
}

const REQUEST_TIMEOUT_MS = 30_000
const IDEMPOTENCY_REPLAY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000
const REPLAY_SAFE_WINDOW_MS = IDEMPOTENCY_REPLAY_WINDOW_MS - REQUEST_TIMEOUT_MS
const INVALID_IDEMPOTENCY_HEADER_ERROR = 'Invalid Idempotency-Key header'
const IDEMPOTENCY_KEY_REUSED_ERROR = 'Idempotency-Key reused with a different request'
const AUTHORITATIVE_CONFLICT_CODES = new Set(['PAYMENT_VERIFICATION_PENDING'])
const AUTHORITATIVE_BAD_REQUEST_CODES = new Set([
  'PURCHASE_NOT_PAYABLE',
  'SALE_NOT_PAYABLE',
  'AMOUNT_OVER_OUTSTANDING',
])
const PRE_LOOKUP_VALIDATION_MESSAGES = new Set([
  'Validation failed',
  'Invalid JSON in request body',
  'Unsupported allocation target type',
])
const AUTHORITATIVE_BAD_REQUEST_MESSAGES = new Set([
  'Invalid allocation line',
  'Journal entry target is not posted',
  'Journal entry source is not posted',
  'Payment entry source is not posted',
  'Payment entry source has no identified party',
  'Journal entry source has no identified party',
  'Journal entry source side is not eligible for this party',
  'Allocation source has no identified party',
  'Sale does not belong to the selected customer',
  'Purchase does not belong to the selected supplier',
  'Journal entry target does not belong to the selected party',
  'Journal entry target side is not eligible for this party',
  'The allocated amount must have at most the decimals of the currency',
])

function partyKeyOf(partyType: PartyType, partyId: string): string {
  return `${partyType}:${partyId}`
}

function isValidClockReading(value: number | null): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function readWallNow(): number | null {
  try {
    const value = Date.now()
    return isValidClockReading(value) ? value : null
  } catch {
    return null
  }
}

function readMonotonicNow(): number | null {
  try {
    if (typeof performance === 'undefined' || typeof performance.now !== 'function') return null
    const value = performance.now()
    return isValidClockReading(value) ? value : null
  } catch {
    return null
  }
}

function isReplayElapsedSafe(start: number | null, now: number | null): boolean {
  if (!isValidClockReading(start) || !isValidClockReading(now)) return false
  const elapsed = now - start
  return elapsed >= 0 && elapsed < REPLAY_SAFE_WINDOW_MS
}

function isAttemptReplayable(attempt: FrozenAttempt, wallNow: number | null, monoNow: number | null): boolean {
  if (attempt.nonReplayable) return false
  if (!isReplayElapsedSafe(attempt.firstAttemptAt, wallNow)) return false
  if (!isReplayElapsedSafe(attempt.firstAttemptMono, monoNow)) return false
  if (!isValidClockReading(wallNow) || !isValidClockReading(monoNow)) return false
  const lastWall = attempt.lastObservedRetryAt ?? null
  const lastMono = attempt.lastObservedRetryMono ?? null
  if (lastWall !== null && (!isValidClockReading(lastWall) || wallNow < lastWall)) return false
  if (lastMono !== null && (!isValidClockReading(lastMono) || monoNow < lastMono)) return false
  return true
}

function buildReconcileAttempt(
  partyType: PartyType,
  partyId: string,
  principalKey: string,
  allocations: Allocation[],
  payments: UnallocatedPayment[],
): FrozenAttempt {
  const frozenAllocations = allocations.map((allocation) => ({ ...allocation }))
  const summary = frozenAllocations.map((allocation) => {
    const sourceId = allocation.paymentEntryId || allocation.sourceJeItemId || ''
    const payment = payments.find((candidate) => candidate.id === sourceId)
    return {
      sourceId,
      entryNumber: payment?.entryNumber || sourceId,
      referenceNumber: allocation.referenceNumber,
      referenceType: allocation.referenceType,
      allocatedAmount: allocation.allocatedAmount,
    }
  })
  const body = JSON.stringify({ allocations: frozenAllocations })
  return {
    partyType,
    partyId,
    partyKey: partyKeyOf(partyType, partyId),
    principalKey,
    key: crypto.randomUUID(),
    body,
    allocations: frozenAllocations,
    status: 'pending',
    summary,
    firstAttemptAt: readWallNow(),
    firstAttemptMono: readMonotonicNow(),
    lastObservedRetryAt: null,
    lastObservedRetryMono: null,
    nonReplayable: false,
  }
}

function parseEntriesPayload(
  data: unknown,
): { payments: UnallocatedPayment[]; invoices: OutstandingInvoice[] } | null {
  if (!data || typeof data !== 'object') return null
  const candidate = data as { payments?: unknown; invoices?: unknown }
  if (!Array.isArray(candidate.payments) || !Array.isArray(candidate.invoices)) return null
  const paymentsOk = candidate.payments.every((raw) => {
    if (!raw || typeof raw !== 'object') return false
    const payment = raw as Record<string, unknown>
    return typeof payment.id === 'string' && payment.id.length > 0 &&
      (payment.sourceType === 'payment_entry' || payment.sourceType === 'journal_entry_item') &&
      typeof payment.entryNumber === 'string' &&
      typeof payment.postingDate === 'string' && !Number.isNaN(Date.parse(payment.postingDate)) &&
      (typeof payment.paidAmount === 'string' || typeof payment.paidAmount === 'number') &&
      Number.isFinite(Number(payment.paidAmount)) &&
      (typeof payment.unallocatedAmount === 'string' || typeof payment.unallocatedAmount === 'number') &&
      Number.isFinite(Number(payment.unallocatedAmount)) &&
      (payment.referenceNo === null || payment.referenceNo === undefined || typeof payment.referenceNo === 'string')
  })
  const invoicesOk = candidate.invoices.every((raw) => {
    if (!raw || typeof raw !== 'object') return false
    const invoice = raw as Record<string, unknown>
    return typeof invoice.referenceType === 'string' && invoice.referenceType.length > 0 &&
      typeof invoice.referenceId === 'string' && invoice.referenceId.length > 0 &&
      typeof invoice.referenceNumber === 'string' &&
      typeof invoice.postingDate === 'string' && !Number.isNaN(Date.parse(invoice.postingDate)) &&
      typeof invoice.totalAmount === 'number' && Number.isFinite(invoice.totalAmount) &&
      typeof invoice.outstandingAmount === 'number' && Number.isFinite(invoice.outstandingAmount)
  })
  if (!paymentsOk || !invoicesOk) return null
  return {
    payments: candidate.payments as UnallocatedPayment[],
    invoices: candidate.invoices as OutstandingInvoice[],
  }
}

async function readResponseJson(res: Response): Promise<{ parsed: boolean; data: unknown }> {
  try {
    const text = await res.text()
    if (!text) return { parsed: false, data: undefined }
    return { parsed: true, data: JSON.parse(text) }
  } catch {
    return { parsed: false, data: undefined }
  }
}

async function fetchJsonWithDeadline(
  input: string,
  init: RequestInit,
  controllers: Set<AbortController>,
  timers: Set<ReturnType<typeof setTimeout>>,
): Promise<{ res: Response; body: { parsed: boolean; data: unknown } }> {
  const controller = new AbortController()
  controllers.add(controller)
  let rejectTimeout!: (error: Error) => void
  const timeoutPromise = new Promise<never>((_, reject) => {
    rejectTimeout = reject
  })
  const timeoutId = setTimeout(() => {
    controller.abort()
    rejectTimeout(new Error('Request timed out'))
  }, REQUEST_TIMEOUT_MS)
  timers.add(timeoutId)
  try {
    const transmissionPromise = (async () => {
      const res = await fetch(input, { ...init, signal: controller.signal })
      const body = await readResponseJson(res)
      return { res, body }
    })()
    return await Promise.race([transmissionPromise, timeoutPromise])
  } finally {
    clearTimeout(timeoutId)
    timers.delete(timeoutId)
    controllers.delete(controller)
  }
}

function hasContractErrorBody(body: { parsed: boolean; data: unknown }): boolean {
  if (!body.parsed || !body.data || typeof body.data !== 'object' || Array.isArray(body.data)) return false
  const value = body.data as Record<string, unknown>
  return typeof value.error === 'string' && value.error.trim().length > 0
}

function isPreReservationInvalidKeyError(body: { parsed: boolean; data: unknown }): boolean {
  if (!body.parsed || !body.data || typeof body.data !== 'object' || Array.isArray(body.data)) return false
  const value = body.data as Record<string, unknown>
  return value.error === INVALID_IDEMPOTENCY_HEADER_ERROR
}

function errorBodyObject(data: unknown): Record<string, unknown> | null {
  return data && typeof data === 'object' && !Array.isArray(data)
    ? data as Record<string, unknown>
    : null
}

function isAuthoritativeConflictResponse(status: number, data: unknown): boolean {
  if (status !== 409) return false
  const code = errorBodyObject(data)?.code
  return typeof code === 'string' && AUTHORITATIVE_CONFLICT_CODES.has(code)
}

function isPreLookupValidationResponse(message: string): boolean {
  return PRE_LOOKUP_VALIDATION_MESSAGES.has(message)
}

function isStructuredValidationFailure(data: unknown, message: string): boolean {
  if (message !== 'Validation failed') return false
  const details = errorBodyObject(data)?.details
  return Array.isArray(details) && details.length > 0
}

function isAuthoritativeBadRequestResponse(data: unknown, message: string): boolean {
  const value = errorBodyObject(data)
  if (!value) return false
  const code = value.code
  if (typeof code === 'string' && AUTHORITATIVE_BAD_REQUEST_CODES.has(code)) return true
  if (AUTHORITATIVE_BAD_REQUEST_MESSAGES.has(message)) return true
  return message.startsWith('Allocated amount (') && (
    message.includes(') exceeds what remains on the payment source (') ||
    message.includes(') exceeds what is still due on the journal entry (')
  )
}

function isValidReconcileSuccess(data: unknown): data is { success: true; reconciled: number } {
  if (!data || typeof data !== 'object') return false
  const value = data as Record<string, unknown>
  return value.success === true &&
    typeof value.reconciled === 'number' &&
    Number.isFinite(value.reconciled) &&
    Number.isInteger(value.reconciled) &&
    value.reconciled >= 0
}

function responseDataText(data: unknown): string {
  if (typeof data === 'string') return data
  if (!data || typeof data !== 'object') return ''
  return Object.values(data as Record<string, unknown>)
    .filter((value): value is string => typeof value === 'string')
    .join(' ')
}

function extractResponseMessage(data: unknown): string {
  if (!data || typeof data !== 'object') return ''
  const value = data as Record<string, unknown>
  if (typeof value.error === 'string' && value.error.trim()) return value.error
  if (typeof value.message === 'string' && value.message.trim()) return value.message
  return ''
}

function hasInProgressSignal(data: unknown): boolean {
  const text = responseDataText(data)
  return /in[\s_-]?progress/i.test(text) || /IDEMPOTENCY_IN_PROGRESS|REQUEST_IN_PROGRESS/i.test(text)
}

function PaymentReconciliationPageInner() {
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('accountingDocs')
  const { currency } = useCurrency()
  const company = useCompany()
  const principalKey = `${company.tenantId}::${company.userId ?? ''}`
  const [partyType, setPartyType] = useState<PartyType>('customer')
  const [partyId, setPartyId] = useState('')
  const [selectedPartyOption, setSelectedPartyOption] = useState<AsyncSelectOption | null>(null)
  const [payments, setPayments] = useState<UnallocatedPayment[]>([])
  const [invoices, setInvoices] = useState<OutstandingInvoice[]>([])
  const [allocations, setAllocations] = useState<Allocation[]>([])
  const [loading, setLoading] = useState(false)
  const [reconciling, setReconciling] = useState(false)
  const [autoAllocating, setAutoAllocating] = useState(false)
  const [frozenAttempts, setFrozenAttempts] = useState<Record<string, FrozenAttempt>>({})
  const [loadError, setLoadError] = useState<'load' | 'conflict' | null>(null)
  const [replayWarningKey, setReplayWarningKey] = useState<string | null>(null)
  const frozenAttemptsRef = useRef<Record<string, FrozenAttempt>>({})
  const principalRef = useRef(principalKey)
  const partyRef = useRef<{ partyType: PartyType; partyId: string }>({ partyType: 'customer', partyId: '' })
  const epochRef = useRef(0)
  const loadingRef = useRef(false)
  const autoAllocatingRef = useRef(false)
  const reconcilingRef = useRef(false)
  const mountedRef = useRef(true)
  const autoTokenRef = useRef(0)
  const attemptTransmissionRef = useRef<Record<string, number>>({})
  const reconcileControllersRef = useRef<Set<AbortController>>(new Set())
  const reconcileTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set())
  const currentPartyKey = partyId ? partyKeyOf(partyType, partyId) : ''
  const currentFrozen = currentPartyKey ? frozenAttempts[currentPartyKey] ?? null : null
  const currentPending = currentFrozen?.status === 'pending'
  const manualWarningLatched = currentFrozen?.nonReplayable === true ||
    (replayWarningKey !== null && replayWarningKey === currentPartyKey)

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

  useEffect(() => {
    mountedRef.current = true
    const controllers = reconcileControllersRef.current
    const timers = reconcileTimersRef.current
    const transmissions = attemptTransmissionRef.current
    return () => {
      mountedRef.current = false
      epochRef.current += 1
      autoTokenRef.current += 1
      autoAllocatingRef.current = false
      for (const controller of controllers) controller.abort()
      controllers.clear()
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
      for (const key of Object.keys(transmissions)) {
        transmissions[key] += 1
      }
    }
  }, [])

  useEffect(() => {
    if (principalRef.current === principalKey) return
    principalRef.current = principalKey
    epochRef.current += 1
    loadingRef.current = false
    autoAllocatingRef.current = false
    reconcilingRef.current = false
    autoTokenRef.current += 1
    setLoading(false)
    setAutoAllocating(false)
    setReconciling(false)
    setLoadError(null)
    setReplayWarningKey(null)
    setSelectedPaymentId(null)
    setSelectedInvoiceId(null)
    setManualAmount('')
    setPayments([])
    setInvoices([])
    setAllocations([])
    partyRef.current = { partyType: 'customer', partyId: '' }
    setPartyType('customer')
    setPartyId('')
    setSelectedPartyOption(null)
    frozenAttemptsRef.current = {}
    setFrozenAttempts({})
    for (const controller of reconcileControllersRef.current) controller.abort()
    reconcileControllersRef.current.clear()
    for (const timer of reconcileTimersRef.current) clearTimeout(timer)
    reconcileTimersRef.current.clear()
    for (const key of Object.keys(attemptTransmissionRef.current)) {
      attemptTransmissionRef.current[key] += 1
    }
  }, [principalKey])

  function setFrozenAttempt(partyKey: string, attempt: FrozenAttempt | null) {
    const next = { ...frozenAttemptsRef.current }
    if (attempt) next[partyKey] = attempt
    else delete next[partyKey]
    frozenAttemptsRef.current = next
    if (mountedRef.current) setFrozenAttempts(next)
  }

  function isOwned(epoch: number, type: PartyType, id: string, principalAtStart: string) {
    return mountedRef.current &&
      principalRef.current === principalAtStart &&
      epoch === epochRef.current &&
      partyRef.current.partyType === type &&
      partyRef.current.partyId === id
  }

  function resetDraftAndRows() {
    setPayments([])
    setInvoices([])
    setAllocations([])
    setSelectedPaymentId(null)
    setSelectedInvoiceId(null)
    setManualAmount('')
  }

  function invalidateAutoAllocate() {
    autoTokenRef.current += 1
    autoAllocatingRef.current = false
    if (mountedRef.current) setAutoAllocating(false)
  }

  function resetForParty(nextPartyType: PartyType, nextPartyId: string) {
    partyRef.current = { partyType: nextPartyType, partyId: nextPartyId }
    epochRef.current += 1
    loadingRef.current = false
    reconcilingRef.current = false
    invalidateAutoAllocate()
    setLoading(false)
    setReconciling(false)
    setLoadError(null)
    setReplayWarningKey(null)
    resetDraftAndRows()
    const nextKey = nextPartyId ? partyKeyOf(nextPartyType, nextPartyId) : ''
    const existing = nextKey ? frozenAttemptsRef.current[nextKey] : null
    if (existing) setAllocations(existing.allocations)
    setPartyType(nextPartyType)
    setPartyId(nextPartyId)
  }

  function handleAddManualAllocation() {
    if (currentFrozen || loading || reconciling) return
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
    invalidateAutoAllocate()
    setAllocations(prev => [...prev, newAllocation])
    setSelectedPaymentId(null)
    setSelectedInvoiceId(null)
    setManualAmount('')
    toast.success(t('paymentReconciliation.allocationAdded'))
  }

  function handleRemoveAllocation(index: number) {
    if (currentFrozen) return
    invalidateAutoAllocate()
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

  async function loadEntries(targetPartyType: PartyType, targetPartyId: string) {
    if (!targetPartyId) {
      toast.error(t('paymentReconciliation.selectPartyFirst'))
      return
    }
    const party = partyRef.current
    if (party.partyType !== targetPartyType || party.partyId !== targetPartyId) return
    if (loadingRef.current || reconcilingRef.current) return
    const partyKey = partyKeyOf(targetPartyType, targetPartyId)
    if (frozenAttemptsRef.current[partyKey]?.status === 'pending') return
    const principalAtStart = principalRef.current
    const epoch = ++epochRef.current
    invalidateAutoAllocate()
    loadingRef.current = true
    setLoading(true)
    setLoadError(null)
    resetDraftAndRows()
    const frozenAtStart = frozenAttemptsRef.current[partyKey] ?? null
    if (frozenAtStart) setAllocations(frozenAtStart.allocations)
    try {
      const params = new URLSearchParams({ partyType: targetPartyType, partyId: targetPartyId })
      const { res, body } = await fetchJsonWithDeadline(
        `/api/accounting/payment-reconciliation?${params}`,
        { cache: 'no-store' },
        reconcileControllersRef.current,
        reconcileTimersRef.current,
      )
      if (!isOwned(epoch, targetPartyType, targetPartyId, principalAtStart)) return
      if (!res.ok) throw new Error('load failed')
      const parsed = body.parsed ? parseEntriesPayload(body.data) : null
      if (!parsed) throw new Error('malformed entries')
      const frozen = frozenAttemptsRef.current[partyKey] ?? null
      if (frozen) {
        // A frozen attempt keeps its identity and summary; GET data cannot
        // resolve it or become editable until a correlated outcome clears it.
        setPayments([])
        setInvoices([])
        setAllocations(frozen.allocations)
        return
      }
      setPayments(parsed.payments)
      setInvoices(parsed.invoices)
    } catch {
      if (!isOwned(epoch, targetPartyType, targetPartyId, principalAtStart)) return
      const frozen = frozenAttemptsRef.current[partyKey] ?? null
      resetDraftAndRows()
      if (frozen) setAllocations(frozen.allocations)
      setLoadError('load')
      toast.error(t('paymentReconciliation.loadFailed'))
    } finally {
      if (isOwned(epoch, targetPartyType, targetPartyId, principalAtStart)) {
        loadingRef.current = false
        setLoading(false)
      }
    }
  }

  function fetchData() {
    const party = partyRef.current
    if (!party.partyId) {
      toast.error(t('paymentReconciliation.selectPartyFirst'))
      return
    }
    void loadEntries(party.partyType, party.partyId)
  }

  async function handleAutoAllocate() {
    const party = partyRef.current
    const partyKey = party.partyId ? partyKeyOf(party.partyType, party.partyId) : ''
    if (loadingRef.current || autoAllocatingRef.current || reconcilingRef.current) return
    if (partyKey && frozenAttemptsRef.current[partyKey]) return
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
    const principalAtStart = principalRef.current
    const epoch = epochRef.current
    const token = ++autoTokenRef.current
    const sourcePayments = payments
    const sourceInvoices = invoices
    autoAllocatingRef.current = true
    setAutoAllocating(true)
    setAllocations([])
    setSelectedPaymentId(null)
    setSelectedInvoiceId(null)
    setManualAmount('')
    const ownsAuto = () => mountedRef.current &&
      token === autoTokenRef.current &&
      isOwned(epoch, party.partyType, party.partyId, principalAtStart) &&
      !frozenAttemptsRef.current[partyKey]
    try {
      const { res, body } = await fetchJsonWithDeadline(
        '/api/accounting/payment-reconciliation/allocate',
        {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ payments: sourcePayments, invoices: payableInvoices }),
        },
        reconcileControllersRef.current,
        reconcileTimersRef.current,
      )
      if (!ownsAuto()) return
      if (!res.ok) {
        toast.error(t('paymentReconciliation.autoAllocateFailed'))
        return
      }
      if (!body.parsed || !body.data || typeof body.data !== 'object' ||
        !Array.isArray((body.data as { allocations?: unknown }).allocations)) {
        toast.error(t('paymentReconciliation.autoAllocateFailed'))
        return
      }
      const proposedAllocations: Allocation[] = (body.data as { allocations: Allocation[] }).allocations
        .filter((alloc) => isCurrentAllocation(alloc, sourcePayments, sourceInvoices))
      setAllocations(proposedAllocations)
      const proposed = proposedAllocations.length
      if (proposed > 0) {
        toast.success(t('paymentReconciliation.allocationsProposed', { count: proposed, countText: String(proposed) }))
      } else {
        toast.info(t('paymentReconciliation.noAllocationsPossible'))
      }
    } catch {
      if (ownsAuto()) {
        toast.error(t('paymentReconciliation.autoAllocateFailed'))
      }
    } finally {
      if (mountedRef.current && token === autoTokenRef.current &&
        isOwned(epoch, party.partyType, party.partyId, principalAtStart)) {
        autoAllocatingRef.current = false
        setAutoAllocating(false)
      }
    }
  }

  async function handleReconcile() {
    if (reconcilingRef.current || loadingRef.current) return
    const party = partyRef.current
    if (!party.partyId) {
      toast.error(t('paymentReconciliation.selectPartyFirst'))
      return
    }
    const principalAtStart = principalRef.current
    if (principalAtStart !== principalKey) return
    setLoadError(null)
    const partyKey = partyKeyOf(party.partyType, party.partyId)
    const existing = frozenAttemptsRef.current[partyKey] ?? null
    if (existing?.status === 'pending') return
    if (existing && existing.principalKey !== principalAtStart) {
      setFrozenAttempt(partyKey, null)
      setReplayWarningKey((prev) => prev === partyKey ? null : prev)
      setPayments([])
      setInvoices([])
      setAllocations([])
      setSelectedPaymentId(null)
      setSelectedInvoiceId(null)
      setManualAmount('')
      return
    }
    const isRetry = !!existing
    let attempt: FrozenAttempt
    if (existing) {
      const wallNow = readWallNow()
      const monoNow = readMonotonicNow()
      if (!isAttemptReplayable(existing, wallNow, monoNow)) {
        if (!existing.nonReplayable) {
          setFrozenAttempt(partyKey, { ...existing, nonReplayable: true })
        }
        setReplayWarningKey(partyKey)
        toast.error(t('paymentReconciliation.manualVerificationRequired'))
        return
      }
      attempt = {
        ...existing,
        lastObservedRetryAt: wallNow,
        lastObservedRetryMono: monoNow,
      }
    } else {
      if (allocations.length === 0) {
        toast.error(t('paymentReconciliation.nothingToReconcile'))
        return
      }
      if (!allocationsCoverCurrentData(allocations, payments, invoices, currency)) {
        toast.error(t('paymentReconciliation.reconcileFailed'))
        return
      }
      attempt = buildReconcileAttempt(party.partyType, party.partyId, principalAtStart, allocations, payments)
    }
    invalidateAutoAllocate()
    setReplayWarningKey((prev) => prev === partyKey ? null : prev)
    attempt = { ...attempt, status: 'pending' }
    const epoch = epochRef.current
    const viewRows = { payments, invoices }
    const transmissionId = (attemptTransmissionRef.current[partyKey] ?? 0) + 1
    attemptTransmissionRef.current[partyKey] = transmissionId
    setFrozenAttempt(partyKey, attempt)
    reconcilingRef.current = true
    setReconciling(true)
    setPayments([])
    setInvoices([])
    setAllocations(attempt.allocations)
    setSelectedPaymentId(null)
    setSelectedInvoiceId(null)
    setManualAmount('')
    let reloadAfterSuccess = false
    const currentPartyView = () => mountedRef.current &&
      principalRef.current === attempt.principalKey &&
      partyRef.current.partyType === attempt.partyType &&
      partyRef.current.partyId === attempt.partyId
    const currentAttempt = () => frozenAttemptsRef.current[partyKey]?.key === attempt.key
    const currentTransmission = () => attemptTransmissionRef.current[partyKey] === transmissionId
    const settleAmbiguous = (samePartyView: boolean, message: string) => {
      if (!mountedRef.current || principalRef.current !== attempt.principalKey ||
        !currentAttempt() || !currentTransmission()) return
      setFrozenAttempt(partyKey, { ...attempt, status: 'ambiguous' })
      if (samePartyView) {
        setPayments([])
        setInvoices([])
        setAllocations(attempt.allocations)
        setSelectedPaymentId(null)
        setSelectedInvoiceId(null)
        setManualAmount('')
        toast.error(message)
      }
    }
    try {
      const { res, body: responseBody } = await fetchJsonWithDeadline(
        '/api/accounting/payment-reconciliation/reconcile',
        {
          method: 'POST',
          cache: 'no-store',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': attempt.key,
          },
          body: attempt.body,
        },
        reconcileControllersRef.current,
        reconcileTimersRef.current,
      )
      if (!mountedRef.current || principalRef.current !== attempt.principalKey ||
        !currentAttempt() || !currentTransmission()) return
      const samePartyView = currentPartyView()
      const sameEpochView = isOwned(epoch, attempt.partyType, attempt.partyId, attempt.principalKey)
      if (res.ok) {
        if (responseBody.parsed && isValidReconcileSuccess(responseBody.data)) {
          setFrozenAttempt(partyKey, null)
          setReplayWarningKey((prev) => prev === partyKey ? null : prev)
          if (samePartyView) {
            resetDraftAndRows()
            const reconciled = responseBody.data.reconciled
            toast.success(t('paymentReconciliation.reconciled', { count: reconciled, countText: String(reconciled) }))
            if (sameEpochView) {
              reconcilingRef.current = false
              setReconciling(false)
              reloadAfterSuccess = true
              void loadEntries(attempt.partyType, attempt.partyId)
            }
          }
          return
        }
        settleAmbiguous(samePartyView, t('paymentReconciliation.reconcileError'))
        return
      }
      const parsedMessage = responseBody.parsed ? extractResponseMessage(responseBody.data) : ''
      const validErrorBody = hasContractErrorBody(responseBody)
      if (hasInProgressSignal(responseBody.data)) {
        settleAmbiguous(
          samePartyView,
          parsedMessage || (responseBody.parsed ? t('paymentReconciliation.reconcileFailed') : t('paymentReconciliation.reconcileError')),
        )
        return
      }
      const authoritativeConflict = validErrorBody && (
        (res.status === 422 && parsedMessage === IDEMPOTENCY_KEY_REUSED_ERROR) ||
        isAuthoritativeConflictResponse(res.status, responseBody.data)
      )
      if (authoritativeConflict) {
        setFrozenAttempt(partyKey, null)
        setReplayWarningKey((prev) => prev === partyKey ? null : prev)
        if (samePartyView) {
          resetDraftAndRows()
          setLoadError('conflict')
          toast.error(parsedMessage || t('paymentReconciliation.reconcileConflict'))
        }
        return
      }
      const preLookupValidation = isPreLookupValidationResponse(parsedMessage)
      const authoritativeBadRequest =
        res.status === 400 &&
        validErrorBody &&
        !isPreReservationInvalidKeyError(responseBody) &&
        (preLookupValidation
          ? !isRetry && isStructuredValidationFailure(responseBody.data, parsedMessage)
          : isAuthoritativeBadRequestResponse(responseBody.data, parsedMessage))
      if (authoritativeBadRequest) {
        setFrozenAttempt(partyKey, null)
        setReplayWarningKey((prev) => prev === partyKey ? null : prev)
        if (samePartyView) {
          if (isRetry) {
            resetDraftAndRows()
          } else {
            setPayments(viewRows.payments)
            setInvoices(viewRows.invoices)
            setAllocations(attempt.allocations)
          }
          toast.error(parsedMessage || t('paymentReconciliation.reconcileFailed'))
        }
        return
      }
      settleAmbiguous(
        samePartyView,
        parsedMessage || (responseBody.parsed ? t('paymentReconciliation.reconcileFailed') : t('paymentReconciliation.reconcileError')),
      )
    } catch {
      settleAmbiguous(currentPartyView(), t('paymentReconciliation.reconcileError'))
    } finally {
      if (!reloadAfterSuccess && mountedRef.current && currentTransmission() && currentPartyView()) {
        reconcilingRef.current = false
        setReconciling(false)
      }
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
              onChange={(e) => {
                const nextType = e.target.value as PartyType
                if (nextType === partyRef.current.partyType) return
                resetForParty(nextType, '')
                setSelectedPartyOption(null)
              }}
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
                const nextPartyId = val ?? ''
                if (nextPartyId !== partyRef.current.partyId) {
                  resetForParty(partyRef.current.partyType, nextPartyId)
                }
                setSelectedPartyOption(option)
              }}
              placeholder={t('paymentReconciliation.searchParty', { partyType: partyTypeLabel })}
              selectedOption={selectedPartyOption}
            />
          </div>
          <button
            onClick={fetchData}
            disabled={!partyId || loading || reconciling || currentPending}
            className="min-h-[44px] xl:min-h-0 flex items-center justify-center gap-1.5 px-3 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors"
          >
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />}
            {t('paymentReconciliation.getEntries')}
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        {loadError && (
          <div role="alert" className="mb-4 rounded border border-pp-danger bg-pp-danger-soft px-4 py-3 text-sm text-pp-danger">
            {loadError === 'load' ? t('paymentReconciliation.loadFailed') : t('paymentReconciliation.reconcileConflict')}
          </div>
        )}
        {manualWarningLatched && (
          <div role="alert" className="mb-4 rounded border border-pp-warning bg-pp-warning-soft px-4 py-3 text-sm text-pp-warning">
            {t('paymentReconciliation.manualVerificationRequired')}
          </div>
        )}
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
                          if (currentFrozen || loading || reconciling || isFullyAllocated) return
                          invalidateAutoAllocate()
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
                          if (currentFrozen || loading || reconciling || isReturn || !isPayable || isFullyAllocated) return
                          invalidateAutoAllocate()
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
                  disabled={!!currentFrozen || loading || reconciling}
                  onChange={(e) => { invalidateAutoAllocate(); setManualAmount(e.target.value) }}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleAddManualAllocation() }}
                  className="w-32 min-h-[44px] xl:min-h-0 border border-pp-primary rounded px-2 py-1 text-sm bg-pp-surface text-pp-fg text-end disabled:opacity-50"
                />
                <button
                  onClick={handleAddManualAllocation}
                  disabled={!!currentFrozen || loading || reconciling}
                  className="min-h-[44px] xl:min-h-0 flex items-center gap-1 px-3 py-1 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors"
                >
                  <Plus size={14} />
                  {t('paymentReconciliation.addAction')}
                </button>
                <button
                  onClick={() => { invalidateAutoAllocate(); setSelectedPaymentId(null); setSelectedInvoiceId(null); setManualAmount('') }}
                  disabled={!!currentFrozen || loading || reconciling}
                  className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-fg-muted hover:text-pp-fg-soft disabled:opacity-50 transition-colors"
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
        {(payments.length > 0 || invoices.length > 0 || allocations.length > 0 || currentFrozen) && (
          <div className="mt-4 bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
            <div className="px-4 py-3 border-b border-pp-border flex items-center justify-between flex-wrap gap-2">
              <h3 className="text-sm font-medium text-pp-fg-soft">
                {t('paymentReconciliation.allocationsTitle')}{allocations.length > 0 && ` (${allocations.length})`}
              </h3>
              <div className="flex items-center gap-2 flex-wrap">
                {allocations.length > 0 && !currentFrozen && (
                  <button
                    onClick={() => { invalidateAutoAllocate(); setAllocations([]) }}
                    className="min-h-[44px] xl:min-h-0 flex items-center gap-1 px-2 py-1 text-xs text-pp-fg-soft hover:bg-pp-surface-2 rounded transition-colors"
                  >
                    <Undo2 size={12} />
                    {t('paymentReconciliation.clearAll')}
                  </button>
                )}
                <button
                  onClick={handleAutoAllocate}
                  disabled={autoAllocating || loading || reconciling || !!currentFrozen || payments.length === 0 || invoices.length === 0}
                  className="min-h-[44px] xl:min-h-0 flex items-center gap-1 px-2 py-1 text-xs bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors"
                >
                  {autoAllocating ? <Loader2 size={12} className="animate-spin" /> : <ArrowRightLeft size={12} />}
                  {t('paymentReconciliation.autoAllocate')}
                </button>
                <button
                  onClick={handleReconcile}
                  disabled={reconciling || loading || currentPending || (allocations.length === 0 && !currentFrozen)}
                  className="min-h-[44px] xl:min-h-0 flex items-center gap-1 px-2 py-1 text-xs bg-pp-success text-pp-primary-fg rounded hover:brightness-95 disabled:opacity-50 transition-colors"
                >
                  {reconciling || currentPending ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle size={12} />}
                  {t('paymentReconciliation.reconcile')}
                </button>
              </div>
            </div>

            {currentFrozen && !currentPending && !manualWarningLatched && (
              <div role="status" className="border-b border-pp-border bg-pp-warning-soft px-4 py-2 text-xs text-pp-warning">
                {t('paymentReconciliation.recoveryPending')}
              </div>
            )}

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
                    const frozenSummary = currentFrozen?.summary[i]
                    return (
                      <tr key={i} className="group">
                        <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm font-medium text-pp-primary whitespace-nowrap">
                          <bdi dir="ltr">{payment?.entryNumber || frozenSummary?.entryNumber || paymentSourceId?.slice(0, 8) || '—'}</bdi>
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
                            disabled={!!currentFrozen || loading || reconciling}
                            className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-0.5 text-pp-fg-muted hover:text-pp-danger opacity-0 group-hover:opacity-100 max-xl:opacity-100 disabled:opacity-30 transition-all"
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
