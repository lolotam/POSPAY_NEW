'use client'

import { useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Textarea } from '@ui-sdk/react/textarea'
import { Button } from '@/components/ui/button'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { parseMoneyInput, subMoney } from '@/lib/money'
import { displayMoney } from '@/lib/utils/money-values'
import { servicePercentageLabel } from '@/lib/pos/restaurant-service-charge'
import type { ServiceChargeView } from '@/components/restaurant/ServiceChargeRow'

/** The accepted removal response of the online route (plan section 2.2). */
export interface ServiceChargeRemovalResult {
  id: string
  updatedAt: string
  serviceCharge: {
    percentage: string
    base: string
    amount: string
    removed: true
    removalId: string
  }
  total: string
}

export interface RemoveServiceChargeDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  orderId: string
  /** The accepted bill version the removal is bound to. */
  expectedUpdatedAt: string
  view: ServiceChargeView
  currency: string
  /** The current payable total before the removal. */
  total: string
  /** Effective permission resolved and usable; defaults to false (fail closed). */
  canRemove?: boolean
  /** True while the effective permission cannot be established yet. */
  permissionsPending?: boolean
  onRemoved?: (result: ServiceChargeRemovalResult) => void
  /** Called after a conflict so the screen refreshes the authoritative bill. */
  onRefresh?: () => void
}

const ERROR_KEYS = {
  SERVICE_CHARGE_REMOVAL_FORBIDDEN: 'serviceCharge.removal.forbidden',
  SERVICE_CHARGE_ALREADY_REMOVED: 'serviceCharge.removal.alreadyRemoved',
  CONFLICT: 'serviceCharge.removal.conflict',
  SERVICE_CHARGE_BILL_CHANGED: 'serviceCharge.removal.conflict',
  SERVICE_CHARGE_PAYMENT_STARTED: 'serviceCharge.removal.paymentStarted',
  SERVICE_CHARGE_SPLIT_ACTIVE: 'serviceCharge.removal.splitActive',
  SERVICE_CHARGE_BILL_CLOSED: 'serviceCharge.removal.billClosed',
  SERVICE_CHARGE_NOT_APPLIED: 'serviceCharge.removal.notApplied',
  SERVICE_CHARGE_INELIGIBLE: 'serviceCharge.removal.ineligible',
  SERVICE_CHARGE_REASON_REQUIRED: 'serviceCharge.removal.reasonRequired',
  SERVICE_CHARGE_REASON_INVALID: 'serviceCharge.removal.reasonTooLong',
} as const

type RemovalMessageKey =
  | (typeof ERROR_KEYS)[keyof typeof ERROR_KEYS]
  | 'serviceCharge.removal.failed'
  | 'serviceCharge.removal.removed'

const CONFLICT_CODES = new Set([
  'CONFLICT', 'SERVICE_CHARGE_BILL_CHANGED', 'SERVICE_CHARGE_ALREADY_REMOVED',
  'SERVICE_CHARGE_PAYMENT_STARTED', 'SERVICE_CHARGE_SPLIT_ACTIVE', 'SERVICE_CHARGE_BILL_CLOSED',
  'SERVICE_CHARGE_NOT_APPLIED', 'SERVICE_CHARGE_INELIGIBLE', 'SERVICE_CHARGE_MISMATCH',
])

/**
 * Full removal of the service charge of one bill. The dialog shows the current
 * amount, accepted rate, revised payable and the mandatory reason. There is no
 * restore action and no editable replacement amount.
 */
export function RemoveServiceChargeDialog({
  open,
  onOpenChange,
  orderId,
  expectedUpdatedAt,
  view,
  currency,
  total,
  canRemove = false,
  permissionsPending = false,
  onRemoved,
  onRefresh,
}: RemoveServiceChargeDialogProps) {
  const t = useTranslations('restaurant')
  const moneyLocale = useMoneyLocale()
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [status, setStatus] = useState<{ tone: 'error' | 'success'; key: RemovalMessageKey } | null>(null)
  const keyRef = useRef<{ signature: string; key: string } | null>(null)

  const amount = view.amount
  const hasAmount = parseMoneyInput(amount, currency).ok && parseMoneyInput(total, currency).ok
  const revisedPayable = hasAmount ? subMoney(total, amount, currency) : total
  const rateLabel = view.rateBps !== null && view.rateBps > 0
    ? servicePercentageLabel(view.rateBps)
    : view.percentage ?? '0.00'
  const allowed = canRemove && !permissionsPending

  async function submit() {
    if (submitting || !allowed) return
    const trimmed = reason.trim()
    if (!trimmed) {
      setStatus({ tone: 'error', key: 'serviceCharge.removal.reasonRequired' })
      return
    }
    if (Array.from(trimmed).length > 500) {
      setStatus({ tone: 'error', key: 'serviceCharge.removal.reasonTooLong' })
      return
    }
    const signature = orderId + '|' + expectedUpdatedAt + '|' + trimmed
    if (!keyRef.current || keyRef.current.signature !== signature) {
      keyRef.current = { signature, key: crypto.randomUUID() }
    }
    setSubmitting(true)
    setStatus(null)
    try {
      const response = await fetch('/api/restaurant-orders/' + orderId + '/service-charge/remove', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': keyRef.current.key,
        },
        body: JSON.stringify({ expectedUpdatedAt, reason: trimmed }),
      })
      const payload = await response.json().catch(() => null) as { code?: unknown; error?: unknown } | null
      if (!response.ok) {
        const code = payload && typeof payload.code === 'string' ? payload.code : ''
        const key: RemovalMessageKey = (ERROR_KEYS as Record<string, RemovalMessageKey>)[code]
          ?? 'serviceCharge.removal.failed'
        setStatus({ tone: 'error', key })
        if (CONFLICT_CODES.has(code)) onRefresh?.()
        return
      }
      const result = payload as unknown as ServiceChargeRemovalResult
      setStatus({ tone: 'success', key: 'serviceCharge.removal.removed' })
      onRemoved?.(result)
    } catch {
      setStatus({ tone: 'error', key: 'serviceCharge.removal.failed' })
    } finally {
      setSubmitting(false)
    }
  }

  const statusText = status ? t(status.key) : null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogBackdrop className="fixed inset-0 z-50 bg-[color:var(--pp-overlay)]" />
      <DialogContent
        data-testid="remove-service-charge-dialog"
        className="fixed inset-x-0 bottom-0 z-50 mx-auto w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-t-xl bg-pp-surface p-4 text-pp-fg shadow-xl sm:bottom-auto sm:top-1/2 sm:-translate-y-1/2 sm:rounded-xl"
      >
        <form
          className="space-y-4"
          onSubmit={(event) => { event.preventDefault(); void submit() }}
        >
          <div className="space-y-1">
            <DialogTitle className="text-base font-semibold">{t('serviceCharge.removal.title')}</DialogTitle>
            <DialogDescription className="text-sm text-pp-fg-muted">{t('serviceCharge.removal.description')}</DialogDescription>
          </div>

          <div className="space-y-2 rounded bg-pp-surface-2 px-3 py-2 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="text-pp-fg-muted">{t('serviceCharge.removal.currentAmount')}</span>
              <span data-testid="service-charge-removal-current" className="tabular-nums">
                {displayMoney(amount, currency, { symbol: true, locale: moneyLocale })}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-pp-fg-muted">{t('serviceCharge.removal.rate')}</span>
              <span data-testid="service-charge-removal-rate" className="tabular-nums">
                <bdi dir="ltr">{rateLabel}%</bdi>
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 font-medium">
              <span>{t('serviceCharge.removal.revisedPayable')}</span>
              <span data-testid="service-charge-removal-payable" className="tabular-nums">
                {displayMoney(revisedPayable, currency, { symbol: true, locale: moneyLocale })}
              </span>
            </div>
          </div>

          <Field>
            <FieldLabel htmlFor="service-charge-removal-reason">{t('serviceCharge.removal.reason')}</FieldLabel>
            <Textarea
              id="service-charge-removal-reason"
              data-testid="service-charge-removal-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder={t('serviceCharge.removal.reasonPlaceholder')}
              rows={3}
              disabled={submitting || !allowed}
            />
            <p className="text-xs text-pp-fg-muted">
              {Array.from(reason.trim()).length}/500
            </p>
          </Field>

          {permissionsPending && (
            <p data-testid="service-charge-removal-pending" className="text-sm text-pp-fg-muted">
              {t('serviceCharge.removal.pendingPermission')}
            </p>
          )}
          {statusText && (
            <p
              data-testid="service-charge-removal-status"
              role={status?.tone === 'error' ? 'alert' : 'status'}
              className={status?.tone === 'success' ? 'text-sm text-pp-success' : 'text-sm text-pp-danger'}
            >
              {statusText}
            </p>
          )}

          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              data-testid="service-charge-removal-cancel"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              {t('serviceCharge.removal.cancel')}
            </Button>
            <Button
              type="submit"
              variant="destructive"
              data-testid="service-charge-removal-submit"
              disabled={submitting || !allowed}
            >
              {submitting ? t('serviceCharge.removal.submitting') : t('serviceCharge.removal.confirm')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
