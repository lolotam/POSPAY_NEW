'use client'

import { useState, useEffect } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { resolveReconciledMethods } from '@/lib/utils/pos-calculations'
import { useCurrency } from '@/hooks/useCurrency'
import { useFormatting } from '@/hooks/useFormatting'
import { useTranslations } from 'next-intl'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Textarea } from '@ui-sdk/react/textarea'
import { toast } from '@/components/ui/toast'
import { Loader2 } from 'lucide-react'
import { 
  PaymentMethodReconciliationTable, 
  type PaymentMethodBreakdown 
} from '@/components/pos/PaymentMethodReconciliationTable'

interface PaymentBalance {
  paymentMethod: string
  openingAmount: string
}

interface Shift {
  id: string
  entryNumber: string
  openingTime: string
  status: string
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
}

interface ShiftCloseModalProps {
  isOpen: boolean
  shift: Shift | null
  onClose: () => void
  onShiftClosed: () => void
}

export function ShiftCloseModal({ isOpen, shift, onClose, onShiftClosed }: ShiftCloseModalProps) {
  const { currency } = useCurrency()
  const t = useTranslations('posCheckout')
  // Station 2.7d: the instant the shift was opened at is read in the zone of
  // the screen, never in the zone of the machine.
  const formatting = useFormatting()
  const [loading, setLoading] = useState(false)
  const [loadingDetails, setLoadingDetails] = useState(true)
  const [shiftDetails, setShiftDetails] = useState<Shift | null>(null)
  const [actualAmounts, setActualAmounts] = useState<Record<string, number>>({})
  const [notes, setNotes] = useState('')
  const [error, setError] = useState('')

  // Fetch shift details when opened
  useEffect(() => {
    if (isOpen && shift?.id) {
      setLoadingDetails(true)
      fetch(`/api/pos-opening-entries/${shift.id}`)
        .then(res => {
          if (!res.ok) throw new Error(`Failed to load shift (${res.status})`)
          return res.json()
        })
        .then(data => {
          setShiftDetails(data)
          
          // Initialize actual amounts from all available payment method sources
          const initialActualAmounts: Record<string, number> = {}
          const breakdown = data.paymentMethodBreakdown
          if (breakdown) {
            // Initialize all reconciled methods: the opening-balance methods
            // and the methods the shift was actually paid with (station 3.4,
            // decision D1). A card or a KNET terminal that starts the shift
            // at zero still has to be counted at the close, and so does the
            // cash drawer when the shift took cash.
            const salesByMethod = (breakdown.salesByMethod || {}) as Record<
              string,
              { transactionCount: number }
            >
            const reconciledMethods = resolveReconciledMethods(
              Object.keys(breakdown.openingBalances || {}),
              Object.entries(salesByMethod)
                .filter(([, totals]) => totals.transactionCount > 0)
                .map(([method]) => method)
            )
            reconciledMethods.forEach(method => {
              initialActualAmounts[method] = 0
            })
          }
          // Fallback to POS profile payment methods if no breakdown methods found
          if (Object.keys(initialActualAmounts).length === 0) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const paymentMethods = data.posProfile?.paymentMethods?.map((pm: any) => pm.paymentMethod) || ['cash']
            paymentMethods.forEach((method: string) => {
              initialActualAmounts[method] = 0
            })
          }
          setActualAmounts(initialActualAmounts)
        })
        .catch(err => {
          console.error('Failed to load shift details:', err)
          toast.error(t('shiftClose.failedToLoad'))
        })
        .finally(() => setLoadingDetails(false))
    }
  }, [isOpen, shift?.id, t])

  const handleActualAmountChange = (paymentMethod: string, amount: number) => {
    setActualAmounts(prev => ({
      ...prev,
      [paymentMethod]: Math.max(0, amount)
    }))
  }

  function handleClose() {
    setActualAmounts({})
    setNotes('')
    setError('')
    setShiftDetails(null)
    onClose()
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    if (!shiftDetails?.id) {
      setError(t('shiftClose.noShift'))
      return
    }

    setLoading(true)
    setError('')

    try {
      // Convert actualAmounts record to array format expected by API
      const actualAmountsArray = Object.entries(actualAmounts).map(([paymentMethod, amount]) => ({
        paymentMethod,
        amount
      }))

      const res = await fetch(`/api/pos-opening-entries/${shiftDetails.id}/close`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actualAmounts: actualAmountsArray,
          notes: notes || null,
        }),
      })

      const data = await res.json()

      if (res.ok) {
        toast.success(t('shiftClose.closed'))
        onShiftClosed()
        handleClose()
      } else {
        setError(data.error || t('shiftClose.failedToClose'))
        // Handle missing payment methods
        if (data.missingMethods) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const missingLabels = data.missingMethods.map((m: any) => m.label).join(', ')
          toast.error(t('shiftClose.missingMethods', { methods: missingLabels }))
        }
      }
    } catch {
      setError(t('shiftClose.failedToClose'))
    } finally {
      setLoading(false)
    }
  }

  // A counted amount of 0 is valid: a shift with no sales and no opening cash closes at 0.
  const hasActualAmounts =
    Object.keys(actualAmounts).length > 0 &&
    Object.values(actualAmounts).every(amount => Number.isFinite(amount) && amount >= 0)

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={t('shiftClose.title')}
      size="xl"
    >
      {loadingDetails ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="w-8 h-8 animate-spin text-pp-fg-muted" />
        </div>
      ) : !shiftDetails ? (
        <div className="text-center py-8">
          <p className="text-pp-fg-muted">{t('shiftClose.failedToLoad')}</p>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="p-3 bg-pp-danger-soft text-pp-danger rounded text-sm">
              {error}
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
            <h3 className="font-medium mb-2">{t('shiftClose.reconciliation')}</h3>
            <p className="text-sm text-pp-fg-muted mb-3">
              {t('shiftClose.reconciliationHint')}
            </p>
            {shiftDetails.paymentMethodBreakdown ? (
              <PaymentMethodReconciliationTable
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

          <div className="flex flex-wrap justify-end gap-2 pt-4 border-t">
            <Button
              type="button"
              variant="outline"
              onClick={handleClose}
              className="h-auto min-h-[44px] min-w-[44px] px-4 py-2 border rounded hover:bg-pp-surface-2"
            >
              {t('shiftClose.cancel')}
            </Button>
            <Button
              type="submit"
              disabled={loading || !hasActualAmounts}
              className="h-auto min-h-[44px] min-w-[44px] px-4 py-2 bg-pp-danger text-pp-primary-fg rounded hover:bg-pp-danger disabled:opacity-50 flex items-center gap-2"
            >
              {loading && <Loader2 size={16} className="animate-spin" />}
              {t('shiftClose.submit')}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  )
}
