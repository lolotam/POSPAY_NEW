'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Label } from '@ui-sdk/react/label'
import { toast } from '@/components/ui/toast'
import { useFormatting } from '@/hooks/useFormatting'

export interface StatementSettlementApproval {
  actorId: string
  actorName?: string | null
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
  /**
   * The code of the reason a settlement is unavailable, beside the sentence
   * of the server: the screen reads the sentence of the catalog of its
   * reader, and the sentence of the server is the fallback of a client that
   * knows no code.
   */
  unavailableReasonCode?: 'CURRENCY_MISMATCH' | 'NOT_PAYABLE' | 'STATEMENT_IN_PAYROLL' | null
  payrollAllocation?: {
    slipId: string
    slipNo: string
    runId: string | null
    runNo: string | null
    allocatedAt?: string
  } | null
  canPay: boolean
}

export interface StatementSettlementProps {
  statement: StatementSettlementStatement
  onPaid?: (body: unknown) => void
  onRefresh?: () => void
  onInPayroll?: (info: {
    statementId: string
    statementNumber: string
    payrollReference: { slipNo: string; runNo: string | null } | null
  }) => void
}

const PAID_MESSAGE = 'salonStatements.settlement.paid'
const ERROR_MESSAGE = 'salonStatements.settlement.error.title'
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The key of the sentence of the catalog of every reason a settlement can be
 * unavailable. The code of the answer names the reason, and the screen shows
 * the sentence of the language of its reader.
 */
const UNAVAILABLE_REASON_KEYS = {
  CURRENCY_MISMATCH: 'salonStatements.settlement.unavailable.reasons.currencyMismatch',
  NOT_PAYABLE: 'salonStatements.settlement.unavailable.reasons.notPayable',
  STATEMENT_IN_PAYROLL: 'salonStatements.settlement.unavailable.reasons.inPayroll',
} as const

const SETTLEMENT_ERROR_KEYS = {
  ACCOUNTING_CONFIGURATION_REQUIRED: 'salonStatements.settlement.error.accountingConfigRequired',
  STATEMENT_IN_PAYROLL: 'salonStatements.settlement.error.inPayroll',
  ACCOUNTING_PERIOD_CLOSED: 'salonStatements.settlement.error.accountingPeriodClosed',
  CURRENCY_MISMATCH: 'salonStatements.settlement.error.currencyMismatch',
} as const

function resolveSettlementErrorKey(code: string | null) {
  switch (code) {
    case 'ACCOUNTING_CONFIGURATION_REQUIRED':
    case 'STATEMENT_IN_PAYROLL':
    case 'ACCOUNTING_PERIOD_CLOSED':
    case 'CURRENCY_MISMATCH':
      return SETTLEMENT_ERROR_KEYS[code]
    default:
      return ERROR_MESSAGE
  }
}

// Below 1024 px every control of the station is a target of at least 44 px.
// The root font size of the application is 14 px, so the Tailwind spacing
// scale is too small (min-h-11 is 38.5 px): the target is a pixel value.
const TOUCH_TARGET = 'min-h-[44px] min-w-[44px]'

/**
 * The confirmation of ONE statement: the key of the confirmed action, the
 * reference the payer typed and the outcome of the attempt.
 */
interface SettlementConfirmation {
  /** The statement the confirmation belongs to. */
  id: string
  /** The key of the confirmed action (contracts/api.md section 2). */
  key: string
  /** The reference the payer typed. */
  reference: string
  /** Whether the payer confirmed without a reference. */
  referenceMissing: boolean
  /** Whether the last attempt was refused. */
  failed: boolean
  /** Whether a request of the confirmation is in flight. */
  submitting: boolean
  /** The code of the last refusal, when the answer carried one. */
  errorCode: string | null
  /** The payroll allocation named by a STATEMENT_IN_PAYROLL refusal. */
  payrollReference: { slipNo: string; runNo: string | null } | null
}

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
  onInPayroll,
}: StatementSettlementProps) {
  const t = useTranslations('commissions')
  const { formatInstant } = useFormatting()
  const referenceId = useId()

  // The confirmation and the recorded payment belong to the statement they
  // were made for: the reference and the key of another statement are never
  // shown, and never sent.
  const [confirmation, setConfirmation] = useState<SettlementConfirmation | null>(null)
  const [settled, setSettled] = useState<{ id: string; body: Record<string, unknown> } | null>(
    null,
  )

  // The attempt that owns the in-flight answer: a late answer of an earlier
  // attempt (another statement or another key) is dropped instead of settling
  // the wrong action or calling the callbacks of the page.
  const activeAttemptRef = useRef<{
    id: string
    key: string
    seq: number
    inFlight: boolean
  } | null>(null)
  const sendSeqRef = useRef(0)
  const lastStatementIdRef = useRef(statement.id)
  useEffect(() => {
    if (lastStatementIdRef.current !== statement.id) {
      lastStatementIdRef.current = statement.id
      activeAttemptRef.current = null
    }
  }, [statement.id])

  const attempt = confirmation !== null && confirmation.id === statement.id ? confirmation : null
  const confirming = attempt !== null
  const reference = attempt?.reference ?? ''
  const referenceMissing = attempt?.referenceMissing ?? false
  const failed = attempt?.failed ?? false
  const submitting = attempt?.submitting ?? false
  const errorCode = attempt?.errorCode ?? null
  const payrollReference = attempt?.payrollReference ?? null

  const recorded = settled !== null && settled.id === statement.id ? settled.body : null
  const paid = recorded !== null || statement.status === 'PAID'
  const allocatedToPayroll =
    Boolean(statement.payrollAllocation) ||
    statement.unavailableReasonCode === 'STATEMENT_IN_PAYROLL'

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

  const canPay =
    !paid && !allocatedToPayroll && statement.canPay && statement.settlementEligible

  const trimmedActorId = statement.approval?.actorId.trim() ?? ''
  const approverDisplay = statement.approval
    ? statement.approval.actorName?.trim() ||
      (trimmedActorId.length > 0 && !UUID_PATTERN.test(trimmedActorId)
        ? trimmedActorId
        : t('salonStatements.settlement.approverFallback'))
    : null

  const failureMessageKey = resolveSettlementErrorKey(errorCode)

  // The reason of an unavailable settlement is read in the language of the
  // reader: the code of the answer names it, and the catalog holds the
  // sentence. A client that knows no code still reads the sentence of the
  // server. A live payroll allocation always names its own reason.
  const reasonCode = statement.unavailableReasonCode ?? null
  const unavailableReason = allocatedToPayroll
    ? t(UNAVAILABLE_REASON_KEYS.STATEMENT_IN_PAYROLL)
    : reasonCode !== null && reasonCode in UNAVAILABLE_REASON_KEYS
      ? t(UNAVAILABLE_REASON_KEYS[reasonCode])
      : statement.unavailableReason

  const openConfirmation = useCallback(() => {
    // A confirmation is a new attempt: it starts with a key of its own and
    // with no reference.
    const key = newIdempotencyKey()
    activeAttemptRef.current = { id: statement.id, key, seq: 0, inFlight: false }
    setConfirmation({
      id: statement.id,
      key,
      reference: '',
      referenceMissing: false,
      failed: false,
      submitting: false,
      errorCode: null,
      payrollReference: null,
    })
  }, [statement.id])

  const cancelConfirmation = useCallback(() => {
    activeAttemptRef.current = null
    setConfirmation(null)
  }, [])

  const typeReference = useCallback(
    (value: string) => {
      if (activeAttemptRef.current?.id === statement.id && activeAttemptRef.current.inFlight) {
        return
      }
      setConfirmation((current) => {
        if (current === null || current.id !== statement.id) return current
        if (current.submitting) return current
        // The reference is PART of the request: a change of it after an
        // attempt is another request, and it needs a key of its own. The
        // same key with another reference would answer a conflict of the
        // key instead of settling (P2 of the fourth review).
        const changed = current.reference.trim() !== value.trim()
        return {
          ...current,
          reference: value,
          referenceMissing: value.trim().length > 0 ? false : current.referenceMissing,
          key: changed && current.failed ? newIdempotencyKey() : current.key,
        }
      })
    },
    [statement.id],
  )

  const confirm = useCallback(async () => {
    if (
      (activeAttemptRef.current?.id === statement.id && activeAttemptRef.current.inFlight) ||
      attempt?.submitting
    ) {
      return
    }
    const trimmed = reference.trim()
    // The transfer reference is required, and nothing is sent while it is blank.
    if (trimmed.length === 0) {
      setConfirmation((current) =>
        current === null || current.id !== statement.id
          ? current
          : { ...current, referenceMissing: true },
      )
      return
    }

    const requestKey = attempt?.key ?? newIdempotencyKey()
    const seq = sendSeqRef.current + 1
    sendSeqRef.current = seq
    const isCurrentAttempt = () =>
      activeAttemptRef.current?.id === statement.id &&
      activeAttemptRef.current?.key === requestKey &&
      activeAttemptRef.current?.seq === seq
    try {
      setConfirmation((current) =>
        current === null || current.id !== statement.id
          ? current
          : { ...current, key: requestKey, submitting: true },
      )
      activeAttemptRef.current = { id: statement.id, key: requestKey, seq, inFlight: true }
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

      // A late answer of another attempt, another key or an earlier send of the
      // same key is dropped: it never settles the page or calls its callbacks.
      if (!isCurrentAttempt()) return

      let body: unknown = null
      try {
        body = await response.json()
      } catch {
        body = null
      }

      // The attempt can be superseded while the body is being read: check again
      // before any state update, toast or callback.
      if (!isCurrentAttempt()) return

      if (response.ok) {
        activeAttemptRef.current = null
        setSettled({ id: statement.id, body: (body ?? {}) as Record<string, unknown> })
        setConfirmation((current) =>
          current === null || current.id !== statement.id || current.key !== requestKey
            ? current
            : null,
        )
        toast.success(t(PAID_MESSAGE))
        onPaid?.(body)
        onRefresh?.()
        return
      }

      const code =
        typeof (body as { code?: unknown } | null)?.code === 'string'
          ? (body as { code: string }).code
          : null

      let payrollReferenceFromAnswer: { slipNo: string; runNo: string | null } | null = null
      if (code === 'STATEMENT_IN_PAYROLL') {
        const rawReference = (body as { payrollReference?: unknown } | null)?.payrollReference
        if (typeof rawReference === 'object' && rawReference !== null) {
          const record = rawReference as Record<string, unknown>
          const slipNo = typeof record.slipNo === 'string' ? record.slipNo : null
          const runNo = typeof record.runNo === 'string' ? record.runNo : null
          if (slipNo !== null && slipNo.length > 0) {
            payrollReferenceFromAnswer = { slipNo, runNo }
          }
        }
      }

      // The confirmation stays open: the payer keeps the reference and the key,
      // so the retry is the same confirmed action.
      activeAttemptRef.current = { id: statement.id, key: requestKey, seq, inFlight: false }
      setConfirmation((current) =>
        current === null || current.id !== statement.id || current.key !== requestKey
          ? current
          : {
              ...current,
              failed: true,
              submitting: false,
              errorCode: code,
              payrollReference: payrollReferenceFromAnswer,
            },
      )
      const msgKey = resolveSettlementErrorKey(code)
      toast.error(t(msgKey))
      if (code === 'STATEMENT_IN_PAYROLL') {
        onInPayroll?.({
          statementId: statement.id,
          statementNumber: statement.number,
          payrollReference: payrollReferenceFromAnswer,
        })
        onRefresh?.()
      }
    } catch {
      if (!isCurrentAttempt()) return
      activeAttemptRef.current = { id: statement.id, key: requestKey, seq, inFlight: false }
      setConfirmation((current) =>
        current === null || current.id !== statement.id || current.key !== requestKey
          ? current
          : { ...current, failed: true, submitting: false, errorCode: null, payrollReference: null },
      )
      toast.error(t(ERROR_MESSAGE))
    }
  }, [attempt, onInPayroll, onPaid, onRefresh, reference, statement.id, statement.number, t])

  return (
    <section className="mt-6">
      <h2 className="text-lg font-semibold">
        {t('salonStatements.settlement.title')}
      </h2>

      <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
        <div className="flex gap-2">
          <dt className="text-muted-foreground">
            {paid ? t('salonStatements.settlement.amount') : t('salonStatements.settlement.payableAmount')}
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
            <dd>{approverDisplay}</dd>
            <dd>{formatInstant(statement.approval.at)}</dd>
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

      {(!statement.settlementEligible || allocatedToPayroll) && (
        <section className="mt-4">
          <h3 className="text-base font-semibold">
            {t('salonStatements.settlement.unavailable.title')}
          </h3>
          <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
            <div className="flex gap-2">
              <dt className="text-muted-foreground">
                {t('salonStatements.settlement.unavailable.reason')}
              </dt>
              <dd>{unavailableReason}</dd>
            </div>
            {statement.payrollAllocation?.runNo && (
              <div className="flex gap-2">
                <dt className="text-muted-foreground">
                  {t('salonStatements.payrollAllocation.runNumber')}
                </dt>
                <dd>
                  <bdi dir="ltr">{statement.payrollAllocation.runNo}</bdi>
                </dd>
              </div>
            )}
            {statement.payrollAllocation && (
              <div className="flex gap-2">
                <dt className="text-muted-foreground">
                  {t('salonStatements.payrollAllocation.slipNumber')}
                </dt>
                <dd>
                  <bdi dir="ltr">{statement.payrollAllocation.slipNo}</bdi>
                </dd>
              </div>
            )}
          </dl>
        </section>
      )}

      {failed && (
        <div className="mt-3 space-y-1 text-sm text-destructive">
          <p>{t(ERROR_MESSAGE)}</p>
          {failureMessageKey !== ERROR_MESSAGE && <p>{t(failureMessageKey)}</p>}
        </div>
      )}

      {failed && payrollReference && (
        <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
          {payrollReference.runNo && (
            <div className="flex gap-2">
              <dt className="text-muted-foreground">
                {t('salonStatements.payrollAllocation.runNumber')}
              </dt>
              <dd>
                <bdi dir="ltr">{payrollReference.runNo}</bdi>
              </dd>
            </div>
          )}
          <div className="flex gap-2">
            <dt className="text-muted-foreground">
              {t('salonStatements.payrollAllocation.slipNumber')}
            </dt>
            <dd>
              <bdi dir="ltr">{payrollReference.slipNo}</bdi>
            </dd>
          </div>
        </dl>
      )}

      {referenceMissing && (
        <p className="mt-2 text-sm text-destructive">
          {t('salonStatements.settlement.referenceRequired')}
        </p>
      )}

      {canPay && !confirming && (
        <div className="mt-4">
          <Button className={TOUCH_TARGET} onClick={openConfirmation}>
            {t('salonStatements.settlement.pay')}
          </Button>
        </div>
      )}

      {canPay && confirming && (
        <div className="mt-4">
          {/* The payer reads which statement the confirmation is about. */}
          <p className="text-sm font-medium">
            {t('salonStatements.detail.number')}: {statement.number}
          </p>
          <div className="flex flex-col gap-1">
            <Label htmlFor={referenceId}>
              {t('salonStatements.settlement.reference')}
            </Label>
            <Input
              id={referenceId}
              value={reference}
              disabled={submitting}
              onValueChange={typeReference}
              onChange={(event) => typeReference(event.currentTarget.value)}
              className={`${TOUCH_TARGET} w-full rounded-md border px-3 py-2 text-sm`}
            />
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button className={TOUCH_TARGET} disabled={submitting} onClick={confirm}>
              {t('salonStatements.settlement.confirm')}
            </Button>
            <Button className={TOUCH_TARGET} onClick={cancelConfirmation}>
              {t('salonStatements.settlement.cancel')}
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
