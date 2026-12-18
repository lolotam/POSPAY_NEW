'use client'
import { TerminalAttemptDialog } from './TerminalAttemptDialog'
import { Button as AttemptButton } from '@ui-sdk/react/button'
import {type LateSale} from '@/components/pos/LateSales'

import {SentItemVoids,type VoidTotals} from '@/components/pos/SentItemVoids'
import {useRealtimeData} from '@/hooks/useRealtimeData'
import { useState, useEffect, useRef, useCallback } from 'react'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { displayMoney } from '@/lib/utils/money-values'
import { activeShiftMethods, resolveReconciledMethods } from '@/lib/utils/pos-calculations'
import { openBillsVersion } from '@/lib/pos/open-bills-version'
import { useCurrency } from '@/hooks/useCurrency'
import { useFormatting } from '@/hooks/useFormatting'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import {hasPendingMoney} from '@/lib/pos/offline/store'
import { useTranslations } from 'next-intl'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Textarea } from '@ui-sdk/react/textarea'
import { Select, SelectContent, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@ui-sdk/react/select'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { toast } from '@/components/ui/toast'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { 
  PaymentMethodReconciliationTable, 
  type PaymentMethodBreakdown 
} from '@/components/pos/PaymentMethodReconciliationTable'

interface PaymentBalance {
  paymentMethod: string
  openingAmount: string
}

interface Shift extends VoidTotals {
  lateSales?: LateSale[]
  id: string
  entryNumber: string
  openingTime: string
  status: string
  /** The cashier the shift belongs to. */
  userId?: string
  user?: { id: string; fullName: string | null } | null
  posProfile?: {
    id: string
    name: string
    paymentMethods?: {
      paymentMethod: string
    }[]
  } | null
  balances?: PaymentBalance[]
  calculatedTotals?: {
    totalSales: number
    totalReturns: number
    netSales: number
    totalTransactions: number
  }
  paymentMethodBreakdown?: PaymentMethodBreakdown
  /** The table bills that are still open on the branch of the shift (B8). */
  openTableBills?: OpenTableBill[]
}

/** One bill of a table that is still open (B8). */
interface OpenTableBill {
  splitMode?: string | null
  splitVersion?: string
  id: string
  orderNo: string
  tableName: string | null
  total: string
  status?: string
}

/** One open shift a manager or an owner may choose to close (B8). */
interface OpenShiftOption {
  id: string
  entryNumber: string
  user?: { id: string; fullName: string | null } | null
}

interface ShiftCloseModalProps {
  isOpen: boolean
  shift: Shift | null
  onClose: () => void
  /** The id of the shift that was closed, so the caller updates the right shift. */
  onShiftClosed: (closedShiftId: string) => void
}

function shiftOptionLabel(entry: OpenShiftOption): string {
  return entry.user?.fullName ? `${entry.entryNumber} — ${entry.user.fullName}` : entry.entryNumber
}

export function ShiftCloseModal({ isOpen, shift, onClose, onShiftClosed }: ShiftCloseModalProps) {
  const { currency } = useCurrency()
  const moneyLocale = useMoneyLocale()
  const company = useCompany()
  const t = useTranslations('posCheckout')
  const terminalLabel = useTranslations('posCheckout.terminalAttempt')
  const [paymentAttempts, setPaymentAttempts] = useState<Array<{ attemptKey: string; amount: string; currency: string }>>([])
  // The state of every attempt that blocks the close, read from the server: the
  // cashier sees what the terminal did and what may be done next.
  const [attemptStates, setAttemptStates] = useState<Record<string, string>>({})
  const [selectedAttempt, setSelectedAttempt] = useState<string>()
  // True while the sale of an attempt is being created from this window: the
  // dialog of the attempt is busy and cannot be dismissed under the cashier.
  const [finishingAttempt, setFinishingAttempt] = useState(false)
  // Bumped when an attempt was finished, so the states are read again.
  const [attemptRefresh, setAttemptRefresh] = useState(0)
  const splitLabel = useTranslations('pos.billSplit')
  // Station 2.7d: the instant the shift was opened at is read in the zone of
  // the screen, never in the zone of the machine.
  const formatting = useFormatting()
  const [loading, setLoading] = useState(false)
  const [loadingDetails, setLoadingDetails] = useState(true)
  const [moneyPending,setMoneyPending]=useState(false)
  const [shiftDetails, setShiftDetails] = useState<Shift | null>(null)
  const [actualAmounts, setActualAmounts] = useState<Record<string, number>>({})
  const [notes, setNotes] = useState('')
  const [error, setError] = useState('')
  const [openBills, setOpenBills] = useState<OpenTableBill[]>([])
  // B8: a manager or an owner may close the shift of a colleague, so the shift
  // that is closed is the one they choose here, not only their own.
  const [targetShiftId, setTargetShiftId] = useState<string | null>(shift?.id ?? null)
  const [openShifts, setOpenShifts] = useState<OpenShiftOption[]>([])
  // B8: the confirmation of a close with open table bills is explicit: the
  // approver ticks it after reading the bills.
  const [confirmOpenBills, setConfirmOpenBills] = useState(false)

  const actorId = company.userId ?? null
  const isApprover = ['owner', 'manager'].includes(company.role)
  // The picker is offered to the person the server lets close the shift of
  // somebody else, and only when the person is known.
  const canPickTarget = isApprover && !!actorId

  // Every opening starts on the shift the caller handed over.
  const [wasOpen, setWasOpen] = useState(isOpen)
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen)
    if (isOpen) {
      setPaymentAttempts([])
      setSelectedAttempt(undefined)
      setTargetShiftId(shift?.id ?? null)
      setConfirmOpenBills(false)
    }
  }

  // B8: the open shifts of the branches this person sees, so a manager can
  // open the shift of the cashier whose table bills are still open.
  useEffect(() => {
    if (!isOpen || !canPickTarget) return
    let cancelled = false
    fetch('/api/pos-opening-entries?status=open')
      .then(res => (res.ok ? res.json() : []))
      .then(data => {
        if (!cancelled) setOpenShifts(Array.isArray(data) ? (data as OpenShiftOption[]) : [])
      })
      .catch(() => {
        if (!cancelled) setOpenShifts([])
      })
    return () => { cancelled = true }
  }, [isOpen, canPickTarget])

  // Fetch shift details when opened
  useEffect(() => {
    if (!isOpen) return
    if (!targetShiftId) {
      // A manager without a shift of their own opens the modal to choose one.
      setLoadingDetails(false)
      setShiftDetails(null)
      return
    }
    // The details of the previous choice are dropped before the request, and
    // an answer that arrives after the choice changed is ignored: the modal
    // never shows, and never sends, the money of a shift that is not the one
    // that is being closed.
    let cancelled = false
    setLoadingDetails(true)
    setShiftDetails(null)
    setOpenBills([])
    setActualAmounts({})
    fetch(`/api/pos-opening-entries/${targetShiftId}`)
      .then(res => {
        if (!res.ok) throw new Error(`Failed to load shift (${res.status})`)
        return res.json()
      })
      .then(async data => {
        const blocked=await hasPendingMoney(targetShiftId).catch(()=>true)
        if (cancelled) return
        setMoneyPending(blocked)
        setShiftDetails(data)
          setOpenBills(Array.isArray(data.openTableBills) ? data.openTableBills : [])
          // The bills of another shift are another decision: the confirmation
          // of the previous shift never carries over.
          setConfirmOpenBills(false)
          
          // Initialize actual amounts from all available payment method sources
          const initialActualAmounts: Record<string, number> = {}
          const breakdown = data.paymentMethodBreakdown
          if (breakdown) {
            // Initialize all reconciled methods: the opening-balance methods
            // and the methods the shift was actually paid with (station 3.4,
            // decision D1). A card or a KNET terminal that starts the shift
            // at zero still has to be counted at the close, and so does the
            // cash drawer when the shift took cash.
            const reconciledMethods = resolveReconciledMethods(
              Object.keys(breakdown.openingBalances || {}),
              activeShiftMethods(breakdown.salesByMethod || {})
            )
            reconciledMethods.forEach(method => {
              initialActualAmounts[method] = 0
            })
          }
          // Fallback to POS profile payment methods if no breakdown methods found
          if (Object.keys(initialActualAmounts).length === 0) {
            const paymentMethods = (data.posProfile?.paymentMethods?.map((pm: { paymentMethod: string }) => pm.paymentMethod) || ['cash']) as string[]
            paymentMethods.forEach((method: string) => {
              initialActualAmounts[method] = 0
            })
          }
        setActualAmounts(initialActualAmounts)
      })
      .catch(err => {
        if (cancelled) return
        console.error('Failed to load shift details:', err)
        setShiftDetails(null)
        toast.error(t('shiftClose.failedToLoad'))
      })
      .finally(() => {
        if (!cancelled) setLoadingDetails(false)
      })
    return () => { cancelled = true }
  }, [isOpen, targetShiftId, t])

  // The state of every attempt that blocks the close is read from the server, so
  // the modal shows the state of the attempt and what the cashier may do with it.
  useEffect(() => {
    if (paymentAttempts.length === 0) {
      setAttemptStates({})
      return
    }
    let cancelled = false
    const controller = new AbortController()
    void (async () => {
      const entries = await Promise.all(paymentAttempts.map(async attempt => {
        try {
          const response = await fetch('/api/pos/payment-attempts?attemptKey=' + encodeURIComponent(attempt.attemptKey),
            { cache: 'no-store', signal: controller.signal })
          if (!response.ok) return null
          const row = await response.json() as { state?: unknown }
          return typeof row.state === 'string' ? [attempt.attemptKey, row.state] as const : null
        } catch {
          return null
        }
      }))
      if (cancelled) return
      const states: Record<string, string> = {}
      for (const entry of entries) if (entry) states[entry[0]] = entry[1]
      setAttemptStates(states)
    })()
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [paymentAttempts, attemptRefresh])

  /**
   * Reads the details of the shift again, after a pending attempt was finished
   * (or a manager verified its approval) from this window.
   *
   * The sale of the attempt is on the shift now, so the amounts the server
   * expects are higher than the ones this window read when it opened. Closing
   * the shift with the amounts of the first read would post a shortage the
   * cashier never saw, and a method the shift did not use before (the card of
   * the attempt) would make the close fail with `missingMethods`.
   *
   * The amounts the cashier already counted are kept: what he counted is what
   * he counted. A method the shift uses now and that was not on the form is
   * added at 0, so it is asked for instead of being missing.
   */
  const refreshShiftDetails = useCallback(async () => {
    if (!targetShiftId) return
    try {
      const response = await fetch(`/api/pos-opening-entries/${targetShiftId}`, { cache: 'no-store' })
      if (!response.ok) return
      const data = await response.json()
      // The money of another shift is never shown, and never sent.
      if (data.id !== targetShiftId) return
      setShiftDetails(data)
      setOpenBills(Array.isArray(data.openTableBills) ? data.openTableBills : [])
      setActualAmounts((previous) => {
        const methods = new Set<string>(Object.keys(previous))
        const breakdown = data.paymentMethodBreakdown
        if (breakdown) {
          resolveReconciledMethods(
            Object.keys(breakdown.openingBalances || {}),
            activeShiftMethods(breakdown.salesByMethod || {}),
          ).forEach((method) => methods.add(method))
        } else {
          const paymentMethods = (data.posProfile?.paymentMethods?.map((pm: { paymentMethod: string }) => pm.paymentMethod) || ['cash']) as string[]
          paymentMethods.forEach((method: string) => methods.add(method))
        }
        const next: Record<string, number> = {}
        methods.forEach((method) => { next[method] = previous[method] ?? 0 })
        return next
      })
    } catch {
      // A failed refresh keeps the details that are on screen: the close is
      // then refused by the server instead of being sent with a blank form.
    }
  }, [targetShiftId])

  /**
   * Finishes an approved attempt from the close of the shift.
   *
   * The card of the attempt says the action is "Finish", so the dialog has to
   * be able to do it: the sale of the attempt is created from the snapshot the
   * server kept with the terms, with the key of the attempt as its
   * Idempotency-Key — the very request the screen of the POS sends when it
   * resends a protected checkout, and the one a manager sends when he settles
   * the attempt. The server answers the sale of an attempt that is already
   * settled, so the cashier may press it again.
   *
   * The sale is on the shift once it is created, so the window reads the shift
   * again and closes the dialog: the cashier sees the amounts the server now
   * expects before he closes the shift.
   */
  async function finishAttempt(attemptKey: string) {
    setFinishingAttempt(true)
    try {
      const attempt = await fetch('/api/pos/payment-attempts?attemptKey=' + encodeURIComponent(attemptKey),
        { cache: 'no-store' })
      if (!attempt.ok) throw new Error('attempt')
      const row = await attempt.json() as { terms?: { sale?: Record<string, unknown> } }
      const sale = row.terms?.sale
      if (!sale) throw new Error('snapshot')
      const response = await fetch('/api/sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': attemptKey },
        body: JSON.stringify({ ...sale, attemptKey }),
      })
      if (!response.ok) throw new Error('sale')
      setSelectedAttempt(undefined)
      await refreshShiftDetails()
    } catch {
      toast.error(terminalLabel('saleRefused'))
    } finally {
      setFinishingAttempt(false)
      setAttemptRefresh(current => current + 1)
    }
  }

  /** What the cashier may do with an attempt, in the state it is in. */
  function attemptActionLabel(state: string): string | undefined {
    if (state === 'pending') return terminalLabel('recoverEvidence')
    if (state === 'approved') return splitLabel('finish')
    if (state === 'declined' || state === 'compensated') return terminalLabel('release')
    if (state === 'review') return terminalLabel('verifyApproval')
    return undefined
  }

  const handleActualAmountChange = (paymentMethod: string, amount: number) => {
    setActualAmounts(prev => ({
      ...prev,
      [paymentMethod]: Math.max(0, amount)
    }))
  }

  const refreshSequence=useRef(0)
  useRealtimeData(async()=>{
    if(!isOpen || !targetShiftId || shiftDetails?.id!==targetShiftId)return
    const sequence=++refreshSequence.current
    let summary:VoidTotals={}
    try{
      const response=await fetch('/api/pos-opening-entries/'+targetShiftId)
      if(response.ok){
        const data=await response.json()
        if(data.id!==targetShiftId)return
        summary=data
      }
    }catch{
      // A failed aggregate read must not be presented as a zero count.
    }
    if(sequence!==refreshSequence.current)return
    setShiftDetails(previous=>previous?.id===targetShiftId?{
      ...previous,sentItemVoidCount:summary.sentItemVoidCount,sentItemVoidValue:summary.sentItemVoidValue,
      sentItemVoidsByUser:summary.sentItemVoidsByUser,
    }:previous)
  },{entityType:['restaurant-order','pos-shift'],enabled:isOpen&&!!targetShiftId&&!loadingDetails,
    refreshOnMount:false,reconcile:true,requiresCompanyScope:false})

  function handleClose() {
    setActualAmounts({})
    setNotes('')
    setError('')
    setOpenBills([])
    setShiftDetails(null)
    setOpenShifts([])
    setConfirmOpenBills(false)
    onClose()
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    // The details on screen have to be the details of the shift that is
    // chosen: the money of another shift is never sent.
    if (!shiftDetails?.id || !targetShiftId || shiftDetails.id !== targetShiftId) {
      setError(t('shiftClose.noShift'))
      return
    }

    setLoading(true)
    setError('')

    try {
      if(await hasPendingMoney(targetShiftId).catch(()=>true)){setMoneyPending(true);return}
      // Convert actualAmounts record to array format expected by API
      const actualAmountsArray = Object.entries(actualAmounts).map(([paymentMethod, amount]) => ({
        paymentMethod,
        amount
      }))

      // A note that was not typed is not sent at all: the schema takes an
      // optional text, not a null.
      const body: Record<string, unknown> = { actualAmounts: actualAmountsArray }
      if (notes.trim()) body.notes = notes
      // The confirmation names the shift that is closed and the bills the
      // approver read, so the server compares the list it reads under its lock
      // with the list that was confirmed.
      //
      // The version of the list travels with it (fix round 3): the ids alone
      // do not say that the amount and the status of every bill are the ones
      // that were shown on the screen.
      if (needsExplicitConfirm && confirmOpenBills) {
        body.openBillsConfirmation = {
          shiftId: shiftDetails.id,
          billIds: openBills.map((bill) => bill.id),
          listVersion: openBillsVersion(openBills),
        }
      }

      const res = await fetch(`/api/pos-opening-entries/${shiftDetails.id}/close`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

      const data = await res.json()

      setPaymentAttempts([])
      if (res.ok) {
        toast.success(t('shiftClose.closed'))
        onShiftClosed(shiftDetails.id)
        handleClose()
      } else {
        // B8: the close was refused because table bills are still open. The
        // server lists them; a manager or an owner other than the cashier of
        // the shift has to confirm the close.
        if (data.code === 'POS_PAYMENT_ATTEMPTS_PENDING') {
          setPaymentAttempts(data.paymentAttempts)
          setError(terminalLabel('shiftBlocked'))
          return
        }
        if (data.code === 'SPLIT_PENDING') {
          setError(splitLabel('review'))
          return
        }
        if (data.code === 'OPEN_TABLE_BILLS' || data.code === 'OPEN_TABLE_BILLS_CHANGED') {
          setOpenBills(Array.isArray(data.openBills) ? data.openBills : [])
          // The list the server answered with is the list of the moment: the
          // confirmation of the list that was read before is not enough.
          setConfirmOpenBills(false)
          setError(
            data.code === 'OPEN_TABLE_BILLS_CHANGED'
              ? t('shiftClose.openBillsChanged')
              : t('shiftClose.openBillsRefused'),
          )
          return
        }
        setError(data.error || t('shiftClose.failedToClose'))
        // Handle missing payment methods
        if (data.missingMethods) {
          const missingLabels = (data.missingMethods as { label: string }[]).map((m) => m.label).join(', ')
          toast.error(t('shiftClose.missingMethods', { methods: missingLabels }))
        }
      }
    } catch {
      setError(t('shiftClose.failedToClose'))
    } finally {
      setLoading(false)
    }
  }

  // The submit stays closed while the details on screen are not the details of
  // the chosen shift.
  const detailsMatchTarget = !!shiftDetails?.id && !!targetShiftId && shiftDetails.id === targetShiftId

  // A counted amount of 0 is valid: a shift with no sales and no opening cash closes at 0.
  const hasActualAmounts =
    Object.keys(actualAmounts).length > 0 &&
    Object.values(actualAmounts).every(amount => Number.isFinite(amount) && amount >= 0)

  // B8: the cashier of the shift never confirms their own close, so the
  // confirmation is asked of an approver who is not that cashier.
  const shiftCashierId = shiftDetails?.userId ?? null
  const isOwnShift = !!actorId && !!shiftCashierId && actorId === shiftCashierId
  const needsExplicitConfirm = openBills.length > 0 && isApprover && !isOwnShift

  // The shift that is closed is always one of the options: the shift the
  // caller handed over stays selectable even when the list has not loaded yet.
  const shiftOptions: OpenShiftOption[] =
    targetShiftId && shift?.id === targetShiftId && !openShifts.some((entry) => entry.id === targetShiftId)
      ? [{ id: shift.id, entryNumber: shift.entryNumber, user: shift.user ?? null }, ...openShifts]
      : openShifts

  // B8: a manager or an owner opens the shift they close. The picker sits
  // above the details, so the shift of a colleague can be chosen before
  // anything is loaded.
  const shiftPicker = canPickTarget && shiftOptions.length > 0 ? (
    <Select
      value={targetShiftId}
      onValueChange={(value) => {
        setTargetShiftId(value)
        setConfirmOpenBills(false)
      }}
      items={shiftOptions.map((entry) => ({
        value: entry.id,
        label: shiftOptionLabel(entry),
      }))}
    >
      <SelectLabel className="block text-sm font-medium mb-1">
        {t('shiftClose.targetShift')}
      </SelectLabel>
      <SelectTrigger className="min-h-[44px] w-full px-3 py-2 border rounded focus:outline-none focus:ring-2 focus:ring-pp-ring">
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="max-h-60 overflow-y-auto rounded border border-pp-border bg-pp-surface shadow-lg">
        {shiftOptions.map((entry) => (
          <SelectItem
            key={entry.id}
            value={entry.id}
            className="min-h-[44px] px-3 py-2 data-[highlighted]:bg-pp-surface-2"
          >
            {shiftOptionLabel(entry)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  ) : null

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={t('shiftClose.title')}
      size="xl"
    >
      <div className="space-y-4">
      {shiftPicker}
      {loadingDetails ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="w-8 h-8 animate-spin text-pp-fg-muted" />
        </div>
      ) : !shiftDetails ? (
        <div className="text-center py-8">
          <p className="text-pp-fg-muted">
            {targetShiftId ? t('shiftClose.failedToLoad') : t('shiftClose.pickShift')}
          </p>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="p-3 bg-pp-danger-soft text-pp-danger rounded text-sm">
              {error}
            </div>
          )}

          {/* B8: the table bills that are still open on this shift. */}
          {paymentAttempts.map((attempt) => {
            const state = attemptStates[attempt.attemptKey]
            const action = state ? attemptActionLabel(state) : undefined
            return (
              <AttemptButton key={attempt.attemptKey} className="min-h-11 rounded-lg border px-3"
                onClick={() => setSelectedAttempt(attempt.attemptKey)}>
                <bdi>{attempt.amount} {attempt.currency} · {attempt.attemptKey}</bdi>
                {state && <span className="block text-xs">
                  {terminalLabel('state', { state: terminalLabel(state as 'pending' | 'approved' | 'review' | 'declined' | 'compensated' | 'settled') })}
                </span>}
                {action && <span className="block text-xs">{action}</span>}
              </AttemptButton>
            )
          })}
          {selectedAttempt && <TerminalAttemptDialog key={selectedAttempt} attemptKey={selectedAttempt}
            currency={currency} processing={finishingAttempt} onClose={() => setSelectedAttempt(undefined)}
            // A manager may verify the approval of the attempt from this window:
            // the sale is created by the server, so the shift is read again and
            // the dialog is closed, the way it is when the cashier finishes it.
            onSettled={() => { setSelectedAttempt(undefined); void refreshShiftDetails(); setAttemptRefresh(current => current + 1) }}
            onFinish={() => finishAttempt(selectedAttempt)} />}
          {openBills.length > 0 && (
            <div className="rounded border border-pp-warning bg-pp-warning-soft p-3">
              <p className="flex items-center gap-2 text-sm font-medium text-pp-warning">
                <AlertTriangle size={16} aria-hidden="true" />
                {t('shiftClose.openBillsTitle')} ({openBills.length})
              </p>
              <p className="mt-1 text-sm text-pp-fg-muted">{t('shiftClose.openBillsHint')}</p>
              <div className="mt-2 max-h-48 overflow-auto">
                <table className="w-full whitespace-nowrap text-xs sm:text-sm">
                  <thead className="text-[11px] sm:text-sm">
                    <tr className="text-pp-fg-muted">
                      <th className="py-1 text-start font-medium">{t('shiftClose.openBillsOrder')}</th>
                      <th className="py-1 text-start font-medium">{t('shiftClose.openBillsTable')}</th>
                      <th className="py-1 text-end font-medium">{t('shiftClose.openBillsTotal')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {openBills.map((bill) => (
                      <tr key={bill.id} className="border-t border-pp-border">
                        <td className="py-1"><bdi dir="ltr">{bill.orderNo}</bdi>{bill.splitMode && <div>{splitLabel('unissued')}</div>}</td>
                        <td className="py-1">{bill.tableName ?? '-'}</td>
                        <td className="py-1 text-end tabular-nums">
                          <bdi>{displayMoney(bill.total, currency, { symbol: true, locale: moneyLocale })}</bdi>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {needsExplicitConfirm && (
                <label className="mt-2 flex min-h-[44px] items-center gap-2 text-sm">
                  <Checkbox
                    checked={confirmOpenBills}
                    onCheckedChange={(checked) => setConfirmOpenBills(checked === true)}
                    className="h-4 w-4"
                  >
                    <CheckboxIndicator aria-hidden="true" />
                  </Checkbox>
                  {t('shiftClose.openBillsConfirm')}
                </label>
              )}
            </div>
          )}

          {/* Shift Summary */}
          <div className="bg-pp-surface-2 rounded p-4">
            <h3 className="font-medium mb-3">{t('shiftClose.summary')}</h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
              <div>
                <p className="text-pp-fg-muted">{t('shiftClose.shiftNumber')}</p>
                <p className="font-medium"><bdi dir="ltr">{shiftDetails.entryNumber}</bdi></p>
              </div>
              <div>
                <p className="text-pp-fg-muted">{t('shiftClose.opened')}</p>
                <p className="font-medium">
                  {formatting.formatWallTime(shiftDetails.openingTime)}
                </p>
              </div>
              <div>
                <p className="text-pp-fg-muted">{t('shiftClose.totalSales')}</p>
                <p className="font-medium text-pp-success">
                  {displayMoney(shiftDetails.calculatedTotals?.totalSales || 0, currency)}
                </p>
              </div>
              <div>
                <p className="text-pp-fg-muted">{t('shiftClose.transactions')}</p>
                <p className="font-medium">
                  {shiftDetails.calculatedTotals?.totalTransactions || 0}
                </p>
              </div>
            </div>
            {shiftDetails.calculatedTotals && shiftDetails.calculatedTotals.totalReturns > 0 && (
              <div className="mt-3 pt-3 border-t">
                <div className="flex justify-between text-sm">
                  <span className="text-pp-fg-muted">{t('shiftClose.returns')}</span>
                  <span className="text-pp-danger">
                    -{displayMoney(shiftDetails.calculatedTotals.totalReturns, currency)}
                  </span>
                </div>
                <div className="flex justify-between text-sm font-medium mt-1">
                  <span className="">{t('shiftClose.netSales')}</span>
                  <span className="">
                    {displayMoney(shiftDetails.calculatedTotals.netSales, currency)}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Payment Method Reconciliation Table */}
          <div>
            <SentItemVoids data={shiftDetails} currency={currency}/>
            <h3 className="font-medium mb-2">{t('shiftClose.reconciliation')}</h3>
            <p className="text-sm text-pp-fg-muted mb-3">
              {t('shiftClose.reconciliationHint')}
            </p>
            {shiftDetails.paymentMethodBreakdown ? (
              <PaymentMethodReconciliationTable
                lateSales={shiftDetails.lateSales}
                breakdown={shiftDetails.paymentMethodBreakdown}
                actualAmounts={actualAmounts}
                onActualAmountChange={handleActualAmountChange}
                readOnly={false}
              />
            ) : (
              <div className="p-4 bg-pp-warning-soft rounded">
                <p className="text-sm text-pp-warning">
                  {t('shiftClose.noBreakdown')}
                </p>
              </div>
            )}
          </div>

          <div>
            <label className="block text-sm font-medium mb-1">{t('shiftClose.notesLabel')}</label>
            <Textarea
              value={notes}
              onChange={(event) => setNotes(event.currentTarget.value)}
              className="w-full px-3 py-2 border rounded focus:outline-none focus:ring-2 focus:ring-pp-ring min-h-[44px]"
              rows={2}
              placeholder={t('shiftClose.notesPlaceholder')}
            />
          </div>

          {moneyPending&&<p role="alert">{t('offlineClose.blocked')}</p>}
          <div className="flex flex-wrap justify-end gap-2 pt-4 border-t">
            <Button
              type="button"
              onClick={handleClose}
              variant="outline"
              className="h-auto min-h-[44px] min-w-[44px] px-4 py-2"
            >
              {t('shiftClose.cancel')}
            </Button>
            <Button
              type="submit"
              variant="destructive"
              disabled={moneyPending || loading || !detailsMatchTarget || !hasActualAmounts || (needsExplicitConfirm && !confirmOpenBills)}
              className="h-auto min-h-[44px] min-w-[44px] px-4 py-2 gap-2"
            >
              {loading && <Loader2 size={16} className="animate-spin" />}
              {t('shiftClose.submit')}
            </Button>
          </div>
        </form>
      )}
      </div>
    </Modal>
  )
}
