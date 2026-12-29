import { Button } from '@ui-sdk/react/button'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { BridgeFailure } from '../../api/bridge'
import { hasNativePlugin } from '../../api/plugins'
import type { PrintDocumentKind, PrintJobView, PrintOutcomeState, PrintTransport } from '../../api/protocol'
import { nativePrintBridge } from '../../device/print'
import { useI18n } from '../../i18n'
import type { MessageKey } from '../../i18n/messages/en'
import { useSession } from '../../session'
import { LoaderCircleIcon } from '../shell/icons'
import { Notice } from '../shell/Notice'

/**
 * Scoped print controls over the durable mobile print jobs of one document
 * (037-G T045, FR-020). The receipt controls mount on a confirmed demo sale
 * (documentId = saleId) and the kitchen controls on each station portion
 * (documentId = ticketId). Nothing renders when the PosPayPrint bridge is
 * absent, so browser sessions and synthetic test clients keep their
 * surfaces untouched.
 *
 * Automatic dispatch is one pass per document per app run, fired only when
 * the caller's token names THIS document among the newly committed or newly
 * sent ids (`autoTargets`): an unclaimed automatic hardware job (LAN or
 * Bluetooth) is delivered once after a new sale commit or an authoritative
 * kitchen send — never from a redisplay, reconnect, re-render, another
 * order's send or an ambiguous outcome. Every other path is an explicit user
 * action: system/PDF destinations always need the gesture, a proven
 * not_sent original may be claimed again, a failed capability check keeps a
 * manual fallback with the refreshed registration, a delivery whose result
 * was lost needs the authoritative state read before the original action
 * returns, and every destination offers a clearly labelled marked copy as a
 * separate job.
 */
const AUTO_DISPATCHED = new Set<string>()

const HARDWARE: readonly PrintTransport[] = ['lan', 'bluetooth']

// Deliveries whose result was lost: the request may have reached the service
// and taken effect, so only an authoritative state read may re-offer the
// original action.
const AMBIGUOUS_DELIVERY: readonly BridgeFailure[] = ['offline', 'unavailable', 'unknown', 'invalid-response']

const TRANSPORT_KEYS: Record<PrintTransport, MessageKey> = {
  lan: 'print.transport.lan',
  bluetooth: 'print.transport.bluetooth',
  system: 'print.transport.system',
  pdf: 'print.transport.pdf',
}

const STATE_KEYS: Record<PrintJobView['state'], MessageKey> = {
  unclaimed: 'print.state.unclaimed',
  claimed: 'print.state.claimed',
  accepted: 'print.state.accepted',
  uncertain: 'print.state.uncertain',
  not_sent: 'print.state.not_sent',
}

// A marked copy never appears in the original-only job list: its outcome is
// the deliver answer, reported in the staff member's words.
const COPY_KEYS: Record<PrintOutcomeState, MessageKey> = {
  not_sent: 'print.copy.notSent',
  accepted: 'print.copy.accepted',
  uncertain: 'print.copy.uncertain',
}

// Refusals and failures the print controls phrase in their own words; the
// rest reuse the shared unreachable wording.
const PRINT_ERRORS: Partial<Record<BridgeFailure, MessageKey>> = {
  'print-stale': 'print.stale',
  'print-claimed': 'print.claimed',
  'print-outcome': 'print.failed',
  denied: 'print.denied',
  'not-found': 'print.stale',
  offline: 'failure.unreachable',
  unavailable: 'failure.unreachable',
}

function printError(failure: BridgeFailure): MessageKey {
  return PRINT_ERRORS[failure] ?? 'failure.unreachable'
}

export function PrintControls({ documentKind, documentId, autoToken = 0, autoTargets }: {
  documentKind: PrintDocumentKind
  documentId: string
  autoToken?: number
  /**
   * When given, the token may auto print only these document ids (the
   * kitchen send's own tickets). Without it the token applies to this
   * document itself — the receipt's commit display, whose mount is the
   * commit event.
   */
  autoTargets?: readonly string[]
}) {
  const { t } = useI18n()
  const { controller } = useSession()
  const [available] = useState(() => hasNativePlugin('PosPayPrint'))
  const [jobs, setJobs] = useState<PrintJobView[] | null>(null)
  const [loadFailed, setLoadFailed] = useState<MessageKey | null>(null)
  const [busyJob, setBusyJob] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ tone: 'success' | 'warning'; message: MessageKey } | null>(null)
  /** Deliveries that failed without a known outcome keep a manual action. */
  const [retryable, setRetryable] = useState<ReadonlySet<string>>(new Set())
  /** Ambiguous deliveries waiting for the authoritative state read to decide. */
  const [unresolved, setUnresolved] = useState<ReadonlySet<string>>(new Set())
  const [reload, setReload] = useState(0)
  const busyRef = useRef(false)
  const autoRef = useRef(0)
  const loadSeqRef = useRef(0)

  const deliverJob = useCallback(async (job: PrintJobView, copy: boolean) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusyJob(copy ? `copy:${job.jobId}` : job.jobId)
    setNotice(null)
    try {
      const result = await nativePrintBridge.deliver({
        jobId: job.jobId,
        destinationId: job.destinationId,
        transport: job.transport,
        paperMm: job.paperMm,
        capabilityRevision: job.capabilityRevision,
        copy,
      })
      if (!result.ok) {
        if (result.failure === 'session-ended') {
          void controller.revalidate()
          return
        }
        if (result.failure === 'print-stale') {
          // The destination registration moved on: re-read the scoped jobs so
          // the next attempt carries the current capability revision, and
          // keep the manual action available in the meantime.
          setRetryable((current) => new Set(current).add(job.jobId))
          setNotice({ tone: 'warning', message: 'print.stale' })
          setReload((current) => current + 1)
          return
        }
        if (AMBIGUOUS_DELIVERY.includes(result.failure)) {
          // The outcome is unknown: a state check decides before the
          // original action is offered again.
          setUnresolved((current) => new Set(current).add(job.jobId))
          setNotice({ tone: 'warning', message: 'op.ambiguous' })
          setReload((current) => current + 1)
          return
        }
        // Every other refusal leaves the job's state authoritative only on
        // the service: the re-read shows it and the action set follows.
        setNotice({ tone: 'warning', message: printError(result.failure) })
        setReload((current) => current + 1)
        return
      }
      if (copy) {
        setNotice({ tone: result.value.state === 'accepted' ? 'success' : 'warning', message: COPY_KEYS[result.value.state] })
        setReload((current) => current + 1)
        return
      }
      setJobs((current) => current === null ? current
        : current.map((entry) => entry.jobId === result.value.jobId ? { ...entry, state: result.value.state } : entry))
      setRetryable((current) => {
        if (!current.has(job.jobId)) return current
        const next = new Set(current)
        next.delete(job.jobId)
        return next
      })
    } finally {
      busyRef.current = false
      setBusyJob(null)
    }
  }, [controller])

  // One authoritative list read serves both the initial display and, when
  // this run's token names this document among the newly sent ids, the
  // single automatic dispatch pass (FR-020). The sequence guard keeps an
  // older read from overwriting a newer one, and the scope check before
  // each delivery stops any late work after the surface changed or
  // unmounted. Only the current read can consume the automatic dispatch.
  useEffect(() => {
    if (!available) return
    const seq = loadSeqRef.current + 1
    loadSeqRef.current = seq
    let current = true
    void (async () => {
      const result = await nativePrintBridge.list(documentKind, documentId)
      if (!current || seq !== loadSeqRef.current) return
      const marker = `${documentKind}:${documentId}`
      const autoPass = autoToken > 0 && autoToken !== autoRef.current
        && (autoTargets === undefined || autoTargets.includes(documentId))
        && !AUTO_DISPATCHED.has(marker)
      if (autoPass) {
        autoRef.current = autoToken
        AUTO_DISPATCHED.add(marker)
      }
      if (!result.ok) {
        setJobs([])
        if (result.failure === 'session-ended') void controller.revalidate()
        else setLoadFailed(printError(result.failure))
        return
      }
      setJobs(result.value.jobs)
      setLoadFailed(null)
      // A state check answers ambiguous deliveries: an original whose read
      // proves unclaimed may be offered manually again, and every other
      // state closes the question on its own.
      if (unresolved.size > 0) {
        const verified = new Set<string>()
        for (const job of result.value.jobs) {
          if (unresolved.has(job.jobId)) {
            verified.add(job.jobId)
            if (job.state === 'unclaimed') setRetryable((current) => new Set(current).add(job.jobId))
          }
        }
        if (verified.size > 0) {
          setUnresolved((current) => {
            const next = new Set(current)
            for (const jobId of verified) next.delete(jobId)
            return next
          })
        }
      }
      if (!autoPass) return
      for (const job of result.value.jobs) {
        if (job.mode !== 'automatic' || !HARDWARE.includes(job.transport) || job.state !== 'unclaimed') continue
        if (!current || seq !== loadSeqRef.current) return
        await deliverJob(job, false)
      }
    })()
    return () => { current = false }
  }, [available, autoTargets, autoToken, controller, deliverJob, documentId, documentKind, reload, unresolved])

  if (!available) return null

  // A manual action exists only where FR-020 allows one, and only while the
  // job state still permits an original claim: the system/PDF gesture, a
  // proven not_sent original, a failed attempt of this run, and an
  // explicitly registered manual destination still waiting for its first
  // print. A claimed, accepted or uncertain job — including one whose state
  // a refresh just learned — stays status-only so an ambiguous delivery can
  // never produce a duplicate.
  const manualAllowed = (job: PrintJobView): boolean => {
    if (unresolved.has(job.jobId)) return false
    if (job.state !== 'unclaimed' && job.state !== 'not_sent') return false
    return job.transport === 'system' || job.transport === 'pdf'
      || job.state === 'not_sent'
      || retryable.has(job.jobId)
      || (job.mode === 'manual' && job.state === 'unclaimed')
  }

  if ((jobs === null || jobs.length === 0) && loadFailed === null && notice === null) return null

  const busy = busyJob !== null
  const spinner = <LoaderCircleIcon className="spinner size-5" />

  return (
    <div className="grid w-full gap-2">
      {loadFailed !== null && (
        <Notice tone="warning" message={t(loadFailed)} action={
          <Button className="action action-secondary" disabled={busy} data-pending={busy ? '' : undefined}
            onClick={() => setReload((current) => current + 1)}>{t('common.checkAgain')}</Button>
        } />
      )}
      {notice !== null && <Notice tone={notice.tone} message={t(notice.message)} />}
      {jobs !== null && jobs.length > 0 && (
        <ul className="pos-rows" aria-label={t('print.title')}>
          {jobs.map((job) => (
            <li key={job.jobId} className="pos-row">
              <div className="pos-item-main">
                <p className="pos-item-name"><bdi>{job.name}</bdi></p>
                <p className="pos-item-meta">
                  <span>{t(TRANSPORT_KEYS[job.transport])}</span>
                  {job.paperMm !== null && <span dir="ltr">{job.paperMm} mm</span>}
                  {job.mode === 'manual' && <span>{t('print.mode.manual')}</span>}
                  <span>{t(STATE_KEYS[job.state])}</span>
                </p>
              </div>
              <span className="pos-qty">
                {manualAllowed(job) && (
                  <Button className="action action-secondary" disabled={busy}
                    data-pending={busyJob === job.jobId ? '' : undefined}
                    onClick={() => void deliverJob(job, false)}>
                    {busyJob === job.jobId && spinner}
                    {t('print.action')}
                  </Button>
                )}
                <Button className="action action-secondary" disabled={busy}
                  data-pending={busyJob === `copy:${job.jobId}` ? '' : undefined}
                  onClick={() => void deliverJob(job, true)}>
                  {busyJob === `copy:${job.jobId}` && spinner}
                  {t('print.copy')}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
