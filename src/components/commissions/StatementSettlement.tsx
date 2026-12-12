'use client'

import { useCallback, useId, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Label } from '@ui-sdk/react/label'
import { toast } from '@/components/ui/toast'

export interface StatementSettlementApproval {
  actorId: string
  at: string
}

export interface StatementSettlementPayment {
  paymentMethod: string
  paymentReference: string
  paidBy: string
  paidAt: string
  autoPosted: boolean
  postingNote: string | null
}

export interface StatementSettlementStatement {
  id: string
  number: string
  month: string
  edition: number
  currency: string
  status: 'DRAFT' | 'APPROVED' | 'PAID'
  disposition: 'payable' | 'closed_zero' | 'carry_forward' | null
  due: string
  payable: string | null
  difference: string | null
  approval: StatementSettlementApproval | null
  payment: StatementSettlementPayment | null
  settlementEligible: boolean
  unavailableReason: string | null
  canPay: boolean
}

export interface StatementSettlementProps {
  statement: StatementSettlementStatement
  onPaid?: (body: unknown) => void
  onRefresh?: () => void
}

const PAID_MESSAGE = 'salonStatements.settlement.paid'
const ERROR_MESSAGE = 'salonStatements.settlement.error.title'

// One key per confirmed action (contracts/api.md section 2). The layout of
// RFC 4122 version 4 is written by hand, because jsdom may not expose
// crypto.randomUUID.
function newIdempotencyKey(): string {
  const bytes = new Uint8Array(16)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256)
    }
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-')
}

export function StatementSettlement({
  statement,
  onPaid,
  onRefresh,
}: StatementSettlementProps) {
  const t = useTranslations('commissions')
  const referenceId = useId()

  // The key of the confirmed action belongs to the confirmation that is open,
  // so a failed payment retried from the same confirmation is the same request.
  const [confirming, setConfirming] = useState(false)
  const [key, setKey] = useState<string | null>(null)
  const [reference, setReference] = useState('')
  const [referenceMissing, setReferenceMissing] = useState(false)
  const [failed, setFailed] = useState(false)
  const [settled, setSettled] = useState<Record<string, unknown> | null>(null)

  const recorded = settled
  const paid = recorded !== null || statement.status === 'PAID'

  const shownDue =
    typeof recorded?.due === 'string' ? (recorded.due as string) : statement.due
  const shownPayable =
    typeof recorded?.settled === 'string'
      ? (recorded.settled as string)
      : statement.payable
  const shownDifference =
    typeof recorded?.difference === 'string'
      ? (recorded.difference as string)
      : statement.difference
  const shownReference =
    typeof recorded?.paymentReference === 'string'
      ? (recorded.paymentReference as string)
      : (statement.payment?.paymentReference ?? null)
  const shownAutoPosted =
    recorded !== null ? recorded.autoPosted === true : statement.payment?.autoPosted === true

  const canPay = !paid && statement.canPay && statement.settlementEligible

  const openConfirmation = useCallback(() => {
    setKey(newIdempotencyKey())
    setReferenceMissing(false)
    setFailed(false)
    setConfirming(true)
  }, [])

  const cancelConfirmation = useCallback(() => {
    setConfirming(false)
    setKey(null)
    setReferenceMissing(false)
  }, [])

  const confirm = useCallback(async () => {
    const trimmed = reference.trim()
    // The transfer reference is required, and nothing is sent while it is blank.
    if (trimmed.length === 0) {
      setReferenceMissing(true)
      return
    }

    const requestKey = key ?? newIdempotencyKey()
    setKey(requestKey)

    try {
      const response = await fetch(
        `/api/salon-statements/${statement.id}/pay`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': requestKey,
          },
          // The client sends the method and the reference, never an amount.
          body: JSON.stringify({ paymentMethod: 'bank_transfer', paymentReference: trimmed }),
        },
      )

      let body: unknown = null
      try {
        body = await response.json()
      } catch {
        body = null
      }

      if (response.ok) {
        setSettled((body ?? {}) as Record<string, unknown>)
        setConfirming(false)
        setFailed(false)
        setReferenceMissing(false)
        toast.success(t(PAID_MESSAGE))
        onPaid?.(body)
        onRefresh?.()
        return
      }

      // The confirmation stays open: the payer keeps the reference and the key,
      // so the retry is the same confirmed action.
      setFailed(true)
      toast.error(t(ERROR_MESSAGE))
    } catch {
      setFailed(true)
      toast.error(t(ERROR_MESSAGE))
    }
  }, [key, onPaid, onRefresh, reference, statement.id, t])

  return (
    <section className="mt-6">
      <h2 className="text-lg font-semibold">
        {t('salonStatements.settlement.title')}
      </h2>

      <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
        <div className="flex gap-2">
          <dt className="text-muted-foreground">
            {t('salonStatements.settlement.amount')}
          </dt>
          <dd>{shownPayable}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="text-muted-foreground">
            {t('salonStatements.settlement.due')}
          </dt>
          <dd>{shownDue}</dd>
        </div>
        {shownDifference !== null && (
          <div className="flex gap-2">
            <dt className="text-muted-foreground">
              {t('salonStatements.settlement.difference')}
            </dt>
            <dd>{shownDifference}</dd>
          </div>
        )}
        {statement.approval && (
          <div className="flex gap-2">
            <dt className="text-muted-foreground">
              {t('salonStatements.settlement.approval')}
            </dt>
            <dd>{statement.approval.actorId}</dd>
            <dd>{statement.approval.at}</dd>
          </div>
        )}
      </dl>

      {paid && (
        <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
          {shownReference !== null && (
            <div className="flex gap-2">
              <dt className="text-muted-foreground">
                {t('salonStatements.settlement.reference')}
              </dt>
              <dd>{shownReference}</dd>
            </div>
          )}
        </dl>
      )}

      {paid && (
        <p className="mt-3 text-sm">{t('salonStatements.settlement.paid')}</p>
      )}

      {paid && (
        <p className="mt-2 text-sm">
          {shownAutoPosted
            ? t('salonStatements.settlement.posting.on')
            : t('salonStatements.settlement.posting.off')}
        </p>
      )}

      {!statement.settlementEligible && (
        <section className="mt-4">
          <h3 className="text-base font-semibold">
            {t('salonStatements.settlement.unavailable.title')}
          </h3>
          <dl className="mt-2 text-sm">
            <div className="flex gap-2">
              <dt className="text-muted-foreground">
                {t('salonStatements.settlement.unavailable.reason')}
              </dt>
              <dd>{statement.unavailableReason}</dd>
            </div>
          </dl>
        </section>
      )}

      {failed && (
        <p className="mt-3 text-sm text-destructive">{t(ERROR_MESSAGE)}</p>
      )}

      {referenceMissing && (
        <p className="mt-2 text-sm text-destructive">
          {t('salonStatements.settlement.referenceRequired')}
        </p>
      )}

      {canPay && !confirming && (
        <div className="mt-4">
          <Button onClick={openConfirmation}>
            {t('salonStatements.settlement.pay')}
          </Button>
        </div>
      )}

      {canPay && confirming && (
        <div className="mt-4">
          <div className="flex flex-col gap-1">
            <Label htmlFor={referenceId}>
              {t('salonStatements.settlement.reference')}
            </Label>
            <Input
              id={referenceId}
              value={reference}
              onValueChange={setReference}
              onChange={(event) => setReference(event.currentTarget.value)}
              className="min-h-11 w-full rounded-md border px-3 py-2 text-sm"
            />
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button onClick={confirm}>
              {t('salonStatements.settlement.confirm')}
            </Button>
            <Button onClick={cancelConfirmation}>
              {t('salonStatements.settlement.cancel')}
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
