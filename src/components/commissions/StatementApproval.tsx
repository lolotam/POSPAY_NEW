'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { toast } from '@/components/ui/toast'
import { useFormatting } from '@/hooks/useFormatting'

export interface StatementApprovalCarrySource {
  id: string
  number: string
  month: string
  edition: number
  amount: string
}

export interface StatementApprovalStatement {
  id: string
  number: string
  month: string
  edition: number
  currency: string
  status: string
  disposition: string | null
  totals: { net: string; carryIn: string; due: string }
  carrySources: StatementApprovalCarrySource[]
  reviewDigest: string | null
  approvalEligible: boolean
  approval: { actorId: string; at: string } | null
  earliestApprovalAt?: string | null
}

export interface StatementApprovalProps {
  statement: StatementApprovalStatement
  onRefresh?: () => void
  onApproved?: (body: unknown) => void
  // The detail page already shows the identity and the amount of the
  // statement, so it mounts the component without that repetition.
  showIdentity?: boolean
}

// Below 1024 px every control of the station is a target of at least 44 px.
// The root font size of the application is 14 px, so the Tailwind spacing
// scale is too small (min-h-11 is 38.5 px): the target is a pixel value.
const TOUCH_TARGET = 'min-h-[44px] min-w-[44px]'

type ApprovalOutcome =
  | { kind: 'approved'; disposition: string | null }
  | { kind: 'month_open'; earliestApprovalAt: string | null }
  | { kind: 'stale' }
  | { kind: 'failed' }

const DISPOSITION_KEYS = {
  payable: 'salonStatements.approval.dispositions.payable',
  closed_zero: 'salonStatements.approval.dispositions.closed_zero',
  carry_forward: 'salonStatements.approval.dispositions.carry_forward',
} as const

type DispositionKey = (typeof DISPOSITION_KEYS)[keyof typeof DISPOSITION_KEYS]

function dispositionKeyOf(disposition: string | null | undefined): DispositionKey | null {
  if (
    disposition === 'payable' ||
    disposition === 'closed_zero' ||
    disposition === 'carry_forward'
  ) {
    return DISPOSITION_KEYS[disposition]
  }
  return null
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

// `useLayoutEffect` warns when it runs during SSR; use `useEffect` on the server.
const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

export function StatementApproval(props: StatementApprovalProps) {
  const scopeKey = `${props.statement.id}\u0000${
    props.statement.reviewDigest === null ? 'null' : 'd:' + props.statement.reviewDigest
  }`
  return <StatementApprovalBody key={scopeKey} {...props} />
}

function StatementApprovalBody({
  statement,
  onRefresh,
  onApproved,
  showIdentity = true,
}: StatementApprovalProps) {
  const t = useTranslations('commissions')
  const { formatInstant } = useFormatting()
  const params = useParams<{ slug?: string }>()
  const slug = params?.slug ?? ''

  // The key of a confirmed request belongs to the evidence it was sent with,
  // so the attempt and the answer are remembered per reviewed digest: a new
  // review starts again with nothing remembered.
  const [attempt, setAttempt] = useState<{
    id: string
    digest: string
    key: string
    submitting: boolean
  } | null>(null)
  const [answer, setAnswer] = useState<{ id: string; digest: string; outcome: ApprovalOutcome } | null>(
    null,
  )

  const reviewDigest = statement.reviewDigest

  // Active in-flight attempt ref guards against late answers, cancellation
  // while submitting, and concurrent double-clicks (matching StatementSettlement).
  const activeAttemptRef = useRef<{
    id: string
    digest: string
    key: string
    seq: number
    inFlight: boolean
  } | null>(null)
  // Uncertain sent key (transport failure or 5xx) survives closing/reopening
  // the confirmation panel for the same (statement.id, reviewDigest) so retries
  // still replay the saved server answer instead of hitting INVALID_TRANSITION.
  const uncertainKeyRef = useRef<{ id: string; digest: string; key: string } | null>(null)
  const sendSeqRef = useRef(0)
  const mountedRef = useRef(true)
  useIsomorphicLayoutEffect(() => {
    mountedRef.current = true
    return () => {
      // Invalidate synchronously at commit time when (statement.id, reviewDigest)
      // remounts or the component unmounts, so late responses never fire toast
      // or callbacks or resurrect stale state on A -> B -> A.
      mountedRef.current = false
      activeAttemptRef.current = null
      uncertainKeyRef.current = null
    }
  }, [])

  const confirming =
    attempt !== null && attempt.id === statement.id && attempt.digest === reviewDigest
  const submitting = confirming && attempt.submitting
  const outcome =
    answer !== null && answer.id === statement.id && answer.digest === reviewDigest
      ? answer.outcome
      : null

  const cutoffAt =
    outcome?.kind === 'month_open'
      ? outcome.earliestApprovalAt
      : (statement.earliestApprovalAt ?? null)
  const monthOpen =
    statement.status === 'DRAFT' && outcome?.kind !== 'approved' && cutoffAt !== null
  const terminal = statement.status !== 'DRAFT'
  const canApprove =
    statement.status === 'DRAFT' &&
    statement.approvalEligible &&
    reviewDigest !== null &&
    !monthOpen &&
    (outcome === null || outcome.kind === 'failed')

  const openConfirmation = useCallback(() => {
    if (reviewDigest === null) return
    if (
      activeAttemptRef.current?.id === statement.id &&
      activeAttemptRef.current?.digest === reviewDigest &&
      activeAttemptRef.current.inFlight
    ) {
      return
    }
    const uncertain = uncertainKeyRef.current
    const key =
      uncertain !== null && uncertain.id === statement.id && uncertain.digest === reviewDigest
        ? uncertain.key
        : newIdempotencyKey()
    activeAttemptRef.current = {
      id: statement.id,
      digest: reviewDigest,
      key,
      seq: 0,
      inFlight: false,
    }
    setAttempt({ id: statement.id, digest: reviewDigest, key, submitting: false })
  }, [reviewDigest, statement.id])

  const cancelConfirmation = useCallback(() => {
    if (
      submitting ||
      (activeAttemptRef.current?.id === statement.id &&
        activeAttemptRef.current?.digest === reviewDigest &&
        activeAttemptRef.current.inFlight)
    ) {
      return
    }
    // Keep uncertainKeyRef intact so reopening confirmation for the same
    // (statement.id, reviewDigest) after a lost response reuses its key.
    activeAttemptRef.current = null
    setAttempt(null)
  }, [reviewDigest, statement.id, submitting])

  const refresh = useCallback(() => {
    activeAttemptRef.current = null
    uncertainKeyRef.current = null
    setAttempt(null)
    setAnswer(null)
    onRefresh?.()
  }, [onRefresh])

  const confirm = useCallback(async () => {
    if (reviewDigest === null) return
    if (
      submitting ||
      (activeAttemptRef.current?.id === statement.id &&
        activeAttemptRef.current?.digest === reviewDigest &&
        activeAttemptRef.current.inFlight)
    ) {
      return
    }

    const matchingAttempt = confirming ? attempt : null
    const uncertain = uncertainKeyRef.current
    const matchingUncertain =
      uncertain !== null && uncertain.id === statement.id && uncertain.digest === reviewDigest
        ? uncertain
        : null
    const requestKey = matchingAttempt?.key ?? matchingUncertain?.key ?? newIdempotencyKey()
    const seq = sendSeqRef.current + 1
    sendSeqRef.current = seq
    const isCurrentAttempt = () =>
      mountedRef.current &&
      activeAttemptRef.current?.id === statement.id &&
      activeAttemptRef.current?.digest === reviewDigest &&
      activeAttemptRef.current?.key === requestKey &&
      activeAttemptRef.current?.seq === seq

    activeAttemptRef.current = {
      id: statement.id,
      digest: reviewDigest,
      key: requestKey,
      seq,
      inFlight: true,
    }
    setAttempt({ id: statement.id, digest: reviewDigest, key: requestKey, submitting: true })

    const remember = (result: ApprovalOutcome) => {
      activeAttemptRef.current = null
      if (
        uncertainKeyRef.current?.id === statement.id &&
        uncertainKeyRef.current?.digest === reviewDigest &&
        uncertainKeyRef.current?.key === requestKey
      ) {
        uncertainKeyRef.current = null
      }
      setAnswer({ id: statement.id, digest: reviewDigest, outcome: result })
      setAttempt((current) =>
        current &&
        current.id === statement.id &&
        current.digest === reviewDigest &&
        current.key === requestKey
          ? null
          : current,
      )
    }

    const keepUncertainAttempt = () => {
      // Keep the key across transport failures and 5xx responses (e.g., proxy
      // 502/504 after server commit) while (statement.id, reviewDigest) are
      // unchanged, so retrying replays the saved server answer instead of
      // hitting INVALID_TRANSITION.
      uncertainKeyRef.current = { id: statement.id, digest: reviewDigest, key: requestKey }
      activeAttemptRef.current = {
        id: statement.id,
        digest: reviewDigest,
        key: requestKey,
        seq,
        inFlight: false,
      }
      setAttempt((current) =>
        current &&
        current.id === statement.id &&
        current.digest === reviewDigest &&
        current.key === requestKey
          ? { ...current, submitting: false }
          : current,
      )
      setAnswer({ id: statement.id, digest: reviewDigest, outcome: { kind: 'failed' } })
      toast.error(t('salonStatements.approval.error.title'))
    }

    try {
      const response = await fetch(`/api/salon-statements/${statement.id}/approve`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': requestKey,
        },
        body: JSON.stringify({ reviewDigest }),
      })

      if (!isCurrentAttempt()) return

      let body: unknown = null
      try {
        body = await response.json()
      } catch {
        body = null
      }

      if (!isCurrentAttempt()) return

      if (response.ok) {
        const disposition = (body as { disposition?: unknown } | null)?.disposition
        remember({
          kind: 'approved',
          disposition: typeof disposition === 'string' ? disposition : null,
        })
        toast.success(t('salonStatements.approval.approved'))
        onApproved?.(body)
        return
      }

      const refusal = body as { code?: unknown; earliestApprovalAt?: unknown } | null
      if (refusal?.code === 'MONTH_OPEN') {
        remember({
          kind: 'month_open',
          earliestApprovalAt:
            typeof refusal.earliestApprovalAt === 'string' ? refusal.earliestApprovalAt : null,
        })
      } else if (refusal?.code === 'STALE_REVIEW') {
        remember({ kind: 'stale' })
      } else if (response.status >= 500) {
        keepUncertainAttempt()
      } else {
        remember({ kind: 'failed' })
        toast.error(t('salonStatements.approval.error.title'))
      }
    } catch {
      if (!isCurrentAttempt()) return
      keepUncertainAttempt()
    }
  }, [attempt, confirming, onApproved, reviewDigest, statement.id, submitting, t])

  const dispositionKey =
    dispositionKeyOf(outcome?.kind === 'approved' ? outcome.disposition : null) ??
    (terminal ? dispositionKeyOf(statement.disposition) : null)

  return (
    <section className="mt-6">
      <h2 className="text-lg font-semibold">
        {t('salonStatements.approval.title')}
      </h2>

      {statement.edition > 1 && (
        <p className="mt-2 text-sm text-muted-foreground">
          {t('salonStatements.approval.supplement')}
        </p>
      )}

      {showIdentity && (
        <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
          <div className="flex gap-2">
            <dt className="text-muted-foreground">
              {t('salonStatements.detail.number')}
            </dt>
            <dd>{statement.number}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="text-muted-foreground">
              {t('salonStatements.detail.month')}
            </dt>
            <dd>{statement.month}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="text-muted-foreground">
              {t('salonStatements.detail.edition')}
            </dt>
            <dd>{statement.edition}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="text-muted-foreground">
              {t('salonStatements.detail.currency')}
            </dt>
            <dd>{statement.currency}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="text-muted-foreground">
              {t('salonStatements.summary.due')}
            </dt>
            <dd>{statement.totals.due}</dd>
          </div>
        </dl>
      )}

      {statement.carrySources.length > 0 && (
        <section className="mt-4">
          <h3 className="text-base font-semibold">
            {t('salonStatements.carry.title')}
          </h3>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[480px] border-collapse text-sm">
              <thead>
                <tr className="border-b">
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t('salonStatements.carry.number')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t('salonStatements.carry.month')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t('salonStatements.carry.edition')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t('salonStatements.carry.amount')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {statement.carrySources.map((source) => (
                  <tr key={source.id} className="border-b last:border-b-0">
                    <td className="px-3 py-2">
                      <Button
                        className={TOUCH_TARGET}
                        render={
                          <a
                            href={`/c/${slug}/settings/salon-statements/${source.id}`}
                          />
                        }
                      >
                        {source.number}
                      </Button>
                    </td>
                    <td className="px-3 py-2">{source.month}</td>
                    <td className="px-3 py-2">{source.edition}</td>
                    <td className="px-3 py-2">{source.amount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {monthOpen && cutoffAt !== null && (
        <section className="mt-4">
          <h3 className="text-base font-semibold">
            {t('salonStatements.approval.monthOpen.title')}
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('salonStatements.approval.monthOpen.description')}
          </p>
          <dl className="mt-2 text-sm">
            <div className="flex gap-2">
              <dt className="text-muted-foreground">
                {t('salonStatements.approval.cutoff')}
              </dt>
              <dd>{formatInstant(cutoffAt)}</dd>
            </div>
          </dl>
        </section>
      )}

      {outcome?.kind === 'stale' && (
        <section className="mt-4">
          <h3 className="text-base font-semibold">
            {t('salonStatements.approval.stale.title')}
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('salonStatements.approval.stale.description')}
          </p>
          <div className="mt-2">
            <Button className={TOUCH_TARGET} onClick={refresh}>
              {t('salonStatements.approval.refresh')}
            </Button>
          </div>
        </section>
      )}

      {outcome?.kind === 'failed' && (
        <p className="mt-3 text-sm text-destructive">
          {t('salonStatements.approval.error.title')}
        </p>
      )}

      {outcome?.kind === 'approved' && (
        <p className="mt-3 text-sm">
          {t('salonStatements.approval.approved')}
        </p>
      )}

      {dispositionKey && (
        <p className="mt-3 text-sm">{t(dispositionKey)}</p>
      )}

      {canApprove && !confirming && (
        <div className="mt-4">
          <Button className={TOUCH_TARGET} onClick={openConfirmation}>
            {t('salonStatements.approval.approve')}
          </Button>
        </div>
      )}

      {canApprove && confirming && (
        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            className={TOUCH_TARGET}
            disabled={submitting}
            onClick={confirm}
            pendingAnnouncement={t('salonStatements.approval.pending')}
          >
            {t('salonStatements.approval.confirm')}
          </Button>
          <Button className={TOUCH_TARGET} disabled={submitting} onClick={cancelConfirmation}>
            {t('salonStatements.approval.cancel')}
          </Button>
        </div>
      )}
    </section>
  )
}
