import { Button } from '@ui-sdk/react/button'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { BridgeFailure, BridgeResult } from '../../api/bridge'
import type { OperationEnvelope, OperationOutcome } from '../../api/management'
import type { Money } from '../../api/protocol'
import { useI18n } from '../../i18n'
import { Kwd } from '../pos/Draft'
import { Notice } from '../shell/Notice'

// Shared scaffolding for the review/confirm operations of the daily
// management workspace (037-F T039/T040). One operationId per review: the
// reserve call freezes the terms and the revision, the confirm repeats the
// exact same input plus the reserved reviewedRevision, and nothing is ever
// resubmitted — a failed or lost confirm hides the confirm button and offers
// the read-only outcome check instead. Two synchronous taps confirm at most
// once, because the attempt lock is taken synchronously.

export type OperationPhase<TTerms, TResult> =
  | { phase: 'form' }
  | { phase: 'review'; operationId: string; revision: number; terms: TTerms; input: unknown }
  | { phase: 'ambiguous'; operationId: string; revision: number; terms: TTerms; input: unknown }
  | { phase: 'committed'; result: TResult }

function newOperationId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function useManagementOperation<TTerms, TResult, I extends object>(config: {
  reserve(input: I & { operationId: string }): Promise<BridgeResult<OperationEnvelope<TTerms, TResult>>>
  confirm(input: I & { operationId: string; reviewedRevision: number }): Promise<BridgeResult<OperationEnvelope<TTerms, TResult>>>
  readOutcome(operationId: string): Promise<BridgeResult<OperationOutcome<TTerms, TResult>>>
  onCommitted?(result: TResult): void
  onFailure(failure: BridgeFailure): void
}) {
  const [phase, setPhase] = useState<OperationPhase<TTerms, TResult>>({ phase: 'form' })
  const phaseRef = useRef<OperationPhase<TTerms, TResult>>(phase)
  const lock = useRef(false)

  useEffect(() => { phaseRef.current = phase })

  /** Runs the reserve read for frozen terms. Returns true when the review is open. */
  async function begin(input: I): Promise<boolean> {
    if (lock.current) return false
    lock.current = true
    const result = await config.reserve({ ...input, operationId: newOperationId() })
    lock.current = false
    if (!result.ok) {
      config.onFailure(result.failure)
      return false
    }
    if (result.value.state === 'reserved') {
      setPhase({
        phase: 'review', operationId: result.value.operationId, revision: result.value.revision,
        terms: result.value.terms, input,
      })
    } else {
      config.onCommitted?.(result.value.result)
      setPhase({ phase: 'committed', result: result.value.result })
    }
    return true
  }

  /** Confirms the reserved revision once. Any failure keeps the panel open and
   * ambiguous; the confirm button stays hidden until the outcome is read. */
  async function confirm(): Promise<void> {
    const current = phaseRef.current
    if (current.phase !== 'review' || lock.current) return
    lock.current = true
    const result = await config.confirm({
      ...(current.input as I), operationId: current.operationId, reviewedRevision: current.revision,
    })
    lock.current = false
    if (result.ok && result.value.state === 'committed') {
      config.onCommitted?.(result.value.result)
      setPhase({ phase: 'committed', result: result.value.result })
      return
    }
    if (result.ok) {
      config.onFailure('invalid-response')
      return
    }
    setPhase({
      phase: 'ambiguous', operationId: current.operationId, revision: current.revision,
      terms: current.terms, input: current.input,
    })
  }

  /** Reads the authoritative outcome once. A committed operation shows its
   * stored result; a reserved one returns to the review; a closed one returns
   * to the form. An unreadable outcome keeps the panel ambiguous. */
  async function check(): Promise<void> {
    const current = phaseRef.current
    if (current.phase !== 'ambiguous' || lock.current) return
    lock.current = true
    const result = await config.readOutcome(current.operationId)
    lock.current = false
    if (!result.ok) {
      config.onFailure(result.failure)
      return
    }
    const outcome = result.value
    if (outcome.state === 'committed' && outcome.result !== undefined) {
      config.onCommitted?.(outcome.result)
      setPhase({ phase: 'committed', result: outcome.result })
    } else if (outcome.state === 'reserved' && outcome.terms !== undefined) {
      setPhase({
        phase: 'review', operationId: current.operationId, revision: outcome.revision,
        terms: outcome.terms, input: current.input,
      })
    } else if (outcome.state === 'closed_no_effect') {
      setPhase({ phase: 'form' })
    }
  }

  return { phase, begin, confirm, check }
}

// Every open panel is a region whose accessible name equals its heading, so
// the panel and its close button always travel together.
export function ManagementPanel({ title, onClose, children }: {
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const { t } = useI18n()
  return (
    <section className="services-panel" role="region" aria-label={title}>
      <div className="services-panel-head">
        <h3 className="services-panel-title">{title}</h3>
        <Button type="button" className="action action-ghost" onClick={onClose}>{t('management.close')}</Button>
      </div>
      {children}
    </section>
  )
}

// Review, receipt, summary and result lists hold one fact per row, written
// "Label: value"; the Kwd display is the value.
export function FactList({ label, children }: { label: string; children: ReactNode }) {
  return <ul className="pos-rows" aria-label={label}>{children}</ul>
}

export function Fact({ label, value }: { label: string; value: string }) {
  return <li className="pos-row">{label}: <bdi>{value}</bdi></li>
}

export function FactNumber({ label, value }: { label: string; value: string }) {
  return <li className="pos-row">{label}: {value}</li>
}

export function FactMoney({ label, value }: { label: string; value: Money }) {
  return <li className="pos-row">{label}: <Kwd value={value} /></li>
}

// One sentence for an ambiguous confirmation, shared by every operation panel:
// the alert plus the check button appear together and the confirm disappears.
export function AmbiguousCheck({ busy, onCheck }: { busy: boolean; onCheck: () => void }) {
  const { t } = useI18n()
  return (
    <>
      <Notice tone="error" message={t('management.ambiguous')} />
      <Button className="action action-primary justify-self-start" disabled={busy}
        onClick={onCheck}>{t('op.ambiguous.check')}</Button>
    </>
  )
}
