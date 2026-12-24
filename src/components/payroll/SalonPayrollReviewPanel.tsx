'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { displayMoney } from '@/lib/utils/money-values'
import { button, primary, touchTarget } from '@/components/attendance/presentation'
import { submission, type Submission } from '@/components/attendance/submission'
import {
  SALON_EXCLUSION_KEYS,
  SALON_REVIEW_FLAG_KEYS,
  hasProcessorEvidence,
  parseSalonEvidence,
  parseSalonReviewReceipt,
  salonPayrollErrorKey,
  type SalonEvidenceFact,
  type SalonSlipEvidence,
} from './salon-payroll-types'

export interface SalonReviewSlipItem {
  id: string
  slipNo: string
  employeeName: string
  status: string
  baseSalary?: string
  grossPay: string
  totalDeductions: string
  netPay: string
  advanceDeduction?: string
  evidence?: unknown
}

export interface SalonPayrollReviewPanelProps {
  runId: string
  runNo: string
  status: string
  reviewVersion: number
  currency: string
  slips: SalonReviewSlipItem[]
  exclusionCodes?: string[]
  onReviewed: () => Promise<void> | void
}

type ParsedSlip = {
  slip: SalonReviewSlipItem
  evidence: SalonSlipEvidence | null
  processor: boolean
}

const BLOCKED_LEAVE_REASONS = new Set([
  'pending',
  'conflict',
  'worked_on_leave',
  'provisional',
  'leave_paid_conflict',
])

const BLOCKED_OVERTIME_REASONS = new Set([
  'pending',
  'conflict',
  'provisional',
  'worked_on_leave',
  'overtime_review',
])

function selectionKey(slipId: string, workingDate: string): string {
  return `${slipId}:${workingDate}`
}

function candidateFacts(evidence: SalonSlipEvidence): SalonEvidenceFact[] {
  const ids = evidence.confirmableAbsenceIds
  const facts = evidence.facts
  if (!ids || !facts) return []
  const seen = new Set<string>()
  const candidates: SalonEvidenceFact[] = []
  for (const id of ids) {
    if (seen.has(id)) continue
    const fact = facts.find((entry) => entry.id === id)
    if (!fact) continue
    seen.add(id)
    candidates.push(fact)
  }
  return candidates
}

function candidateDateGroups(
  evidence: SalonSlipEvidence,
): Array<{ workingDate: string; facts: SalonEvidenceFact[] }> {
  const groups = new Map<string, SalonEvidenceFact[]>()
  for (const fact of candidateFacts(evidence)) {
    const facts = groups.get(fact.workingDate)
    if (facts) facts.push(fact)
    else groups.set(fact.workingDate, [fact])
  }
  return Array.from(groups.entries())
    .map(([workingDate, facts]) => ({ workingDate, facts }))
    .sort((a, b) => (a.workingDate < b.workingDate ? -1 : a.workingDate > b.workingDate ? 1 : 0))
}

function readCode(data: unknown): unknown {
  if (typeof data === 'object' && data !== null && 'code' in data) {
    return (data as { code?: unknown }).code
  }
  return undefined
}

export function SalonPayrollReviewPanel({
  runId,
  runNo,
  status,
  reviewVersion,
  currency,
  slips,
  exclusionCodes,
  onReviewed,
}: SalonPayrollReviewPanelProps) {
  const t = useTranslations('staff')
  type MessageKey = Parameters<typeof t>[0]

  const [selected, setSelected] = useState<Record<string, boolean>>({})
  const [pendingRetry, setPendingRetry] = useState<Submission | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<MessageKey | null>(null)
  const [changes, setChanges] = useState<Record<string, boolean>>({})
  const [summary, setSummary] = useState<{ version: number; count: number } | null>(null)

  const parsedSlips = useMemo<ParsedSlip[]>(
    () =>
      slips.map((slip) => {
        const evidence = parseSalonEvidence(slip.evidence)
        return { slip, evidence, processor: hasProcessorEvidence(evidence) }
      }),
    [slips],
  )

  const savedSyncKey = useMemo(() => {
    const slipParts: string[] = []
    for (const entry of parsedSlips) {
      if (!entry.processor || !entry.evidence) continue
      const items = (entry.evidence.confirmations ?? [])
        .map((confirmation) => `${confirmation.factId}@${confirmation.revision}`)
        .sort()
        .join(',')
      slipParts.push(`${entry.slip.id}:${items}`)
    }
    slipParts.sort()
    return [runId, String(reviewVersion), ...slipParts].join('|')
  }, [runId, reviewVersion, parsedSlips])

  const lastSyncedKeyRef = useRef<string | null>(null)

  useEffect(() => {
    if (lastSyncedKeyRef.current === savedSyncKey) return
    lastSyncedKeyRef.current = savedSyncKey
    const next: Record<string, boolean> = {}
    for (const entry of parsedSlips) {
      if (!entry.processor || !entry.evidence) continue
      const confirmed = new Set((entry.evidence.confirmations ?? []).map((confirmation) => confirmation.factId))
      for (const group of candidateDateGroups(entry.evidence)) {
        if (group.facts.some((fact) => confirmed.has(fact.id))) {
          next[selectionKey(entry.slip.id, group.workingDate)] = true
        }
      }
    }
    setSelected(next)
  }, [savedSyncKey, parsedSlips])

  const knownExclusions = useMemo(() => {
    const codes = new Set<string>()
    for (const code of exclusionCodes ?? []) codes.add(code)
    for (const entry of parsedSlips) {
      for (const code of entry.evidence?.exclusions ?? []) codes.add(code)
    }
    return Array.from(codes).filter((code) => Object.hasOwn(SALON_EXCLUSION_KEYS, code))
  }, [exclusionCodes, parsedSlips])

  const hasAnyProcessor = parsedSlips.some((entry) => entry.processor)
  const hasViewerOnly = parsedSlips.some((entry) => !entry.processor)
  const canReview = status === 'draft' && hasAnyProcessor

  function collectConfirmations(): Array<{ slipId: string; factId: string; revision: string }> {
    const confirmations: Array<{ slipId: string; factId: string; revision: string }> = []
    for (const entry of parsedSlips) {
      if (!entry.processor || !entry.evidence) continue
      for (const group of candidateDateGroups(entry.evidence)) {
        if (!selected[selectionKey(entry.slip.id, group.workingDate)]) continue
        for (const fact of group.facts) {
          confirmations.push({
            slipId: entry.slip.id,
            factId: fact.id,
            revision: fact.revision,
          })
        }
      }
    }
    return confirmations
  }

  async function send(request: Submission) {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      let response: Response
      try {
        response = await fetch(`/api/payroll-runs/${runId}/review`, {
          method: 'POST',
          cache: 'no-store',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': request.key,
          },
          body: request.body,
        })
      } catch {
        setPendingRetry(request)
        setProblem('salonPayroll.review.lostResponse')
        return
      }

      if (response.status >= 500) {
        setPendingRetry(request)
        setProblem('salonPayroll.review.lostResponse')
        return
      }

      let data: unknown = null
      try {
        data = await response.json()
      } catch {
        data = null
      }

      if (!response.ok) {
        setPendingRetry(null)
        const error = salonPayrollErrorKey(readCode(data), response.status)
        setProblem(`salonPayroll.errors.${error}` as MessageKey)
        if (
          error === 'PAYROLL_REVIEW_VERSION_MISMATCH' ||
          error === 'CONFIRMATION_FACT_CHANGED' ||
          error === 'PAYROLL_ROSTER_CHANGED' ||
          error === 'PAYROLL_RUN_NOT_DRAFT'
        ) {
          await onReviewed()
        }
        return
      }

      const receipt = parseSalonReviewReceipt(data)
      if (!receipt) {
        setPendingRetry(request)
        setProblem('salonPayroll.review.lostResponse')
        return
      }

      const nextChanges: Record<string, boolean> = {}
      let count = 0
      for (const change of receipt.slipChanges) {
        nextChanges[change.slipId] = change.changed
        if (change.changed) count += 1
      }
      setPendingRetry(null)
      setChanges(nextChanges)
      setSummary({ version: receipt.reviewVersion, count })
      await onReviewed()
    } finally {
      setBusy(false)
    }
  }

  function handleReview() {
    if (busy || pendingRetry) return
    const request = submission({
      reviewVersion,
      confirmations: collectConfirmations(),
    })
    void send(request)
  }

  function handleRetry() {
    if (!pendingRetry || busy) return
    void send(pendingRetry)
  }

  function handleReload() {
    if (busy) return
    setPendingRetry(null)
    setProblem(null)
    void onReviewed()
  }

  function amount(value: string | undefined | null) {
    return <bdi dir="ltr">{displayMoney(value ?? '0', currency)}</bdi>
  }

  const locked = busy || !!pendingRetry

  return (
    <section
      aria-label={t('salonPayroll.review.title')}
      className="grid min-w-0 gap-4 rounded border border-pp-border bg-pp-surface p-3 text-start break-words sm:p-4"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold">{t('salonPayroll.review.title')}</h3>
          <p className="mt-1 text-sm text-pp-fg-soft">
            {t('salonPayroll.review.run')} <bdi dir="ltr">{runNo}</bdi> ·{' '}
            {t('salonPayroll.review.version')} <bdi dir="ltr">v{reviewVersion}</bdi>
          </p>
        </div>
      </header>

      {knownExclusions.length > 0 && (
        <div className="grid gap-1 rounded-lg border border-pp-warning/40 bg-pp-warning-soft p-3 text-sm text-pp-warning">
          <strong>{t('salonPayroll.review.exclusionsTitle')}</strong>
          <ul className="list-disc ps-5">
            {knownExclusions.map((code) => {
              const key = SALON_EXCLUSION_KEYS[code as keyof typeof SALON_EXCLUSION_KEYS]
              return <li key={code}>{t(`salonPayroll.exclusions.${key}` as MessageKey)}</li>
            })}
          </ul>
        </div>
      )}

      {slips.length > 0 && hasViewerOnly && (
        <p className="rounded-lg border border-pp-info/40 bg-pp-info-soft p-3 text-sm text-pp-info">
          {t('salonPayroll.review.viewerOnlyNotice')}
        </p>
      )}

      {summary && (
        <p role="status" className="rounded-lg border border-pp-success/40 bg-pp-success-soft p-3 text-sm text-pp-success">
          {t('salonPayroll.review.updatedSummary', {
            count: summary.count,
            countText: String(summary.count),
          })}{' '}
          · <bdi dir="ltr">v{summary.version}</bdi>
        </p>
      )}

      {parsedSlips.length === 0 && (
        <p className="text-sm text-pp-fg-muted">{t('salonPayroll.review.noSlips')}</p>
      )}

      {parsedSlips.map(({ slip, evidence, processor }) => {
        const dateGroups = evidence && processor ? candidateDateGroups(evidence) : []
        const warningMap = new Map<string, { id: string; workingDate: string; reason: string }>()
        for (const flag of evidence?.reviewFlags ?? []) {
          warningMap.set(`${flag.id}:${flag.reason}`, flag)
        }
        for (const fact of evidence?.unresolvedFacts ?? []) {
          const key = `${fact.id}:unresolved`
          if (!warningMap.has(key)) {
            warningMap.set(key, { id: fact.id, workingDate: fact.workingDate, reason: 'unresolved' })
          }
        }
        const warnings = Array.from(warningMap.values())
        const blockedLeaveDates = new Set(
          (evidence?.reviewFlags ?? [])
            .filter((flag) => BLOCKED_LEAVE_REASONS.has(flag.reason))
            .map((flag) => flag.workingDate),
        )
        const approvedLeaveFacts = (evidence?.facts ?? []).filter(
          (fact) =>
            fact.disposition === 'covered' &&
            fact.units === 1 &&
            fact.leave !== null &&
            fact.leave.state === 'approved' &&
            !blockedLeaveDates.has(fact.workingDate),
        )
        const paidLeave = Array.from(
          new Set(
            approvedLeaveFacts
              .filter((fact) => fact.leave?.paid === true)
              .map((fact) => fact.workingDate),
          ),
        ).sort()
        const unpaidLeave = Array.from(
          new Set(
            approvedLeaveFacts
              .filter((fact) => fact.leave?.paid === false)
              .map((fact) => fact.workingDate),
          ),
        ).sort()
        const blockedOvertimeFactIds = new Set(
          (evidence?.reviewFlags ?? [])
            .filter((flag) => BLOCKED_OVERTIME_REASONS.has(flag.reason))
            .map((flag) => flag.id),
        )
        const coveredDates = new Set(
          (evidence?.facts ?? [])
            .filter(
              (fact) =>
                fact.disposition === 'covered' &&
                fact.units === 1 &&
                fact.leave !== null &&
                fact.leave.state === 'approved',
            )
            .map((fact) => fact.workingDate),
        )
        const seenOvertimeOccurrences = new Set<string>()
        const overtime: SalonEvidenceFact[] = []
        for (const fact of evidence?.facts ?? []) {
          if (fact.occurrenceId === null) continue
          if (fact.disposition !== 'worked') continue
          if (fact.decisionId === null) continue
          if (blockedOvertimeFactIds.has(fact.id)) continue
          if (coveredDates.has(fact.workingDate)) continue
          if (fact.overtimeStatus !== 'approved' && fact.overtimeStatus !== 'partial') continue
          if (
            typeof fact.approvedMinutes !== 'number' ||
            !Number.isInteger(fact.approvedMinutes) ||
            fact.approvedMinutes <= 0
          ) {
            continue
          }
          if (seenOvertimeOccurrences.has(fact.occurrenceId)) continue
          seenOvertimeOccurrences.add(fact.occurrenceId)
          overtime.push(fact)
        }

        return (
          <article key={slip.id} className="grid min-w-0 gap-3 rounded-lg border border-pp-border p-3">
            <header className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h4 className="font-semibold">{slip.employeeName}</h4>
                <p className="text-xs text-pp-fg-muted">
                  <bdi dir="ltr">{slip.slipNo}</bdi>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {Object.hasOwn(changes, slip.id) && (
                  <span
                    className={
                      changes[slip.id]
                        ? 'inline-flex rounded-full bg-pp-warning-soft px-2 py-0.5 text-xs font-medium text-pp-warning'
                        : 'inline-flex rounded-full bg-pp-surface-2 px-2 py-0.5 text-xs font-medium text-pp-fg-soft'
                    }
                  >
                    {changes[slip.id]
                      ? t('salonPayroll.review.changed')
                      : t('salonPayroll.review.unchanged')}
                  </span>
                )}
              </div>
            </header>

            <dl className="grid min-w-0 grid-cols-2 gap-2 text-xs sm:grid-cols-3 sm:text-sm">
              <div>
                <dt className="text-pp-fg-muted">{t('salonPayroll.review.calendarDays')}</dt>
                <dd className="font-medium">
                  <bdi dir="ltr">{evidence?.calendarDays ?? '—'}</bdi>
                </dd>
              </div>
              <div>
                <dt className="text-pp-fg-muted">{t('salonPayroll.review.paymentDays')}</dt>
                <dd className="font-medium">
                  <bdi dir="ltr">{evidence?.paymentDays ?? '—'}</bdi>
                </dd>
              </div>
              <div>
                <dt className="text-pp-fg-muted">{t('salonPayroll.review.absenceReduction')}</dt>
                <dd className="font-medium">{amount(evidence?.absenceReduction)}</dd>
              </div>
              <div>
                <dt className="text-pp-fg-muted">{t('salonPayroll.review.unpaidReduction')}</dt>
                <dd className="font-medium">{amount(evidence?.unpaidReduction)}</dd>
              </div>
              <div>
                <dt className="text-pp-fg-muted">{t('salonPayroll.review.overtimePay')}</dt>
                <dd className="font-medium">{amount(evidence?.overtimePay)}</dd>
              </div>
              <div>
                <dt className="text-pp-fg-muted">{t('salonPayroll.review.advanceDeduction')}</dt>
                <dd className="font-medium">
                  {amount(evidence?.advanceDeduction ?? slip.advanceDeduction)}
                </dd>
              </div>
              <div>
                <dt className="text-pp-fg-muted">{t('salonPayroll.review.netPay')}</dt>
                <dd className="font-semibold">{amount(evidence?.netPay ?? slip.netPay)}</dd>
              </div>
            </dl>

            {processor && evidence && (
              <>
                <section className="grid gap-2">
                  <h5 className="text-sm font-semibold">{t('salonPayroll.review.confirmableTitle')}</h5>
                  {dateGroups.map((group) => {
                    const key = selectionKey(slip.id, group.workingDate)
                    const label = `${t('salonPayroll.review.confirmAbsence', { employee: slip.employeeName })} ${group.workingDate}`
                    return (
                      <label
                        key={group.workingDate}
                        className="flex min-h-[44px] min-w-0 items-center gap-2 rounded border border-pp-border px-2 py-1"
                      >
                        <Checkbox
                          checked={selected[key] === true}
                          onCheckedChange={(checked) =>
                            setSelected((previous) => ({ ...previous, [key]: checked === true }))
                          }
                          disabled={locked}
                          aria-label={label}
                          className={
                            touchTarget +
                            ' relative inline-flex shrink-0 items-center justify-center rounded border border-pp-border-strong bg-pp-surface text-pp-primary'
                          }
                        >
                          <CheckboxIndicator>✓</CheckboxIndicator>
                        </Checkbox>
                        <span className="min-w-0 text-sm">
                          {t('salonPayroll.review.confirmAbsence', { employee: slip.employeeName })}{' '}
                          <bdi dir="ltr">{group.workingDate}</bdi>
                        </span>
                      </label>
                    )
                  })}
                  <p className="text-xs text-pp-fg-muted">{t('salonPayroll.review.unconfirmedNote')}</p>
                </section>

                {warnings.length > 0 && (
                  <section className="grid gap-1 rounded-lg border border-pp-warning/40 bg-pp-warning-soft p-2 text-sm">
                    <h5 className="font-semibold">{t('salonPayroll.review.warningsTitle')}</h5>
                    <ul className="grid gap-1">
                      {warnings.map((flag) => {
                        const mapped =
                          SALON_REVIEW_FLAG_KEYS[flag.reason as keyof typeof SALON_REVIEW_FLAG_KEYS]
                        const text = mapped
                          ? t(`salonPayroll.reviewFlags.${mapped}` as MessageKey)
                          : t('salonPayroll.reviewFlags.unresolved')
                        return (
                          <li key={`${flag.id}:${flag.reason}`}>
                            <span>{text}</span> · <bdi dir="ltr">{flag.workingDate}</bdi>
                          </li>
                        )
                      })}
                    </ul>
                    <p className="text-xs">{t('salonPayroll.review.warningsNote')}</p>
                  </section>
                )}

                {(paidLeave.length > 0 || unpaidLeave.length > 0 || overtime.length > 0) && (
                  <section className="grid gap-1 text-sm">
                    <h5 className="font-semibold">{t('salonPayroll.review.leaveFactsTitle')}</h5>
                    {paidLeave.length > 0 && (
                      <p>
                        {t('salonPayroll.review.leavePaid')} ·{' '}
                        {paidLeave.map((date, index) => (
                          <span key={date}>
                            {index > 0 && ', '}
                            <bdi dir="ltr">{date}</bdi>
                          </span>
                        ))}
                      </p>
                    )}
                    {unpaidLeave.length > 0 && (
                      <p>
                        {t('salonPayroll.review.leaveUnpaid')} ·{' '}
                        {unpaidLeave.map((date, index) => (
                          <span key={date}>
                            {index > 0 && ', '}
                            <bdi dir="ltr">{date}</bdi>
                          </span>
                        ))}
                      </p>
                    )}
                    {overtime.length > 0 && (
                      <div>
                        <p className="font-medium">{t('salonPayroll.review.overtimeFactsTitle')}</p>
                        <ul className="grid gap-1">
                          {overtime.map((fact) => (
                            <li key={fact.id}>
                              <bdi dir="ltr">{fact.workingDate}</bdi> ·{' '}
                              {t('salonPayroll.review.overtimeLabel')}{' '}
                              <bdi dir="ltr">{fact.approvedMinutes}</bdi>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </section>
                )}
              </>
            )}
          </article>
        )
      })}

      {canReview && (
        <div className="grid gap-3 rounded-lg border border-pp-border p-3">
          {problem && (
            <p role="alert" className="rounded border border-pp-danger/40 bg-pp-danger-soft px-3 py-2 text-sm text-pp-danger">
              {t(problem)}
            </p>
          )}
          {pendingRetry && (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" className={button} disabled={busy} onClick={handleRetry}>
                {t('salonPayroll.review.retry')}
              </Button>
              <Button type="button" className={button} disabled={busy} onClick={handleReload}>
                {t('salonPayroll.review.reload')}
              </Button>
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              className={primary}
              disabled={locked}
              aria-busy={busy || undefined}
              onClick={handleReview}
            >
              {t('salonPayroll.review.refresh')}
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
