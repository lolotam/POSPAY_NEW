import { boundedText, hasFields, invoke, isRecord, type BridgeResult } from '../api/bridge'
import { hasNativePlugin, PosPayPrint } from '../api/plugins'
import {
  INPUT_LIMITS, normalizeUuid,
  type PrintDeliverInput, type PrintDocumentKind, type PrintJobState, type PrintJobView, type PrintMode,
  type PrintOutcomeState, type PrintTransport,
} from '../api/protocol'

// Print device bridge (037-G T045, FR-020). The typed client face of the
// native PosPayPrint plugin over the durable mobile print jobs (data-model.md
// "Print routing and delivery"): list reads the original jobs of exactly one
// document — a confirmed demo sale or one kitchen station portion — and
// deliver claims and runs one job through its registered destination. Native
// owns the transport adapters and the claim/outcome exchange, so the page
// never sees document bytes, raw targets or route URLs. Every answer crosses
// the bridge untrusted and is validated here before the UI reads a field.
//
// Exact bridge signatures (protocol version 1):
//   list({ version, documentKind, documentId })
//     -> { jobs: [{ jobId, destinationId, name, mode, transport, paperMm,
//          capabilityRevision, state }] } — original jobs only
//   deliver({ version, jobId, destinationId, transport, paperMm,
//     capabilityRevision, copy }) -> { jobId, state }
//     — state 'not_sent' | 'accepted' | 'uncertain'; a marked copy claims a
//     separate job and answers that row's id

const TRANSPORTS: readonly PrintTransport[] = ['lan', 'bluetooth', 'system', 'pdf']
const MODES: readonly PrintMode[] = ['automatic', 'manual']
const JOB_STATES: readonly PrintJobState[] = ['unclaimed', 'claimed', 'not_sent', 'accepted', 'uncertain']
const OUTCOME_STATES: readonly PrintOutcomeState[] = ['not_sent', 'accepted', 'uncertain']
const PAPER_MM: readonly number[] = [58, 80]
const MAX_JOBS = INPUT_LIMITS.rows

function enumValue<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? value as T : undefined
}

function revision(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : undefined
}

function paperMm(value: unknown): 58 | 80 | null | undefined {
  if (value === null) return null
  return value === 58 || value === 80 ? value : undefined
}

function parseJob(value: unknown): PrintJobView | undefined {
  if (!isRecord(value) || !hasFields(value, 'jobId', 'destinationId', 'name', 'mode', 'transport', 'paperMm',
    'capabilityRevision', 'state')) {
    return undefined
  }
  const jobId = typeof value.jobId === 'string' ? normalizeUuid(value.jobId) : null
  const destinationId = typeof value.destinationId === 'string' ? normalizeUuid(value.destinationId) : null
  const name = boundedText(value, 'name', INPUT_LIMITS.destinationName)
  const mode = enumValue(value.mode, MODES)
  const transport = enumValue(value.transport, TRANSPORTS)
  const paper = paperMm(value.paperMm)
  const capabilityRevision = revision(value.capabilityRevision)
  const state = enumValue(value.state, JOB_STATES)
  if (jobId === null || destinationId === null || name === undefined || mode === undefined
    || transport === undefined || paper === undefined || capabilityRevision === undefined || state === undefined) {
    return undefined
  }
  return { jobId, destinationId, name, mode, transport, paperMm: paper, capabilityRevision, state }
}

function parseJobs(value: unknown): { jobs: PrintJobView[] } | undefined {
  if (!isRecord(value) || !hasFields(value, 'jobs') || !Array.isArray(value.jobs) || value.jobs.length > MAX_JOBS) {
    return undefined
  }
  const jobs: PrintJobView[] = []
  for (const entry of value.jobs) {
    const job = parseJob(entry)
    if (job === undefined) return undefined
    jobs.push(job)
  }
  return { jobs }
}

function parseDeliver(value: unknown): { jobId: string; state: PrintOutcomeState } | undefined {
  if (!isRecord(value) || !hasFields(value, 'jobId', 'state')) return undefined
  const jobId = typeof value.jobId === 'string' ? normalizeUuid(value.jobId) : null
  const state = enumValue(value.state, OUTCOME_STATES)
  return jobId !== null && state !== undefined ? { jobId, state } : undefined
}

export interface PrintBridge {
  list(documentKind: PrintDocumentKind, documentId: string): Promise<BridgeResult<{ jobs: PrintJobView[] }>>
  deliver(request: PrintDeliverInput): Promise<BridgeResult<{ jobId: string; state: PrintOutcomeState }>>
}

function unavailable<T>(): Promise<BridgeResult<T>> {
  return Promise.resolve({ ok: false, failure: 'bridge-unavailable' })
}

// The device plugin answers one scoped read and one explicit delivery. A
// missing plugin is reported as unavailable instead of refused — the print
// controls render nothing without the bridge (FR-020).
export const nativePrintBridge: PrintBridge = {
  list(documentKind, documentId) {
    const target = normalizeUuid(documentId)
    if (target === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    if (!hasNativePlugin('PosPayPrint')) return unavailable()
    return invoke((version) => PosPayPrint.list({ ...version, documentKind, documentId: target }), parseJobs)
  },

  deliver(request) {
    if (normalizeUuid(request.jobId) === null || normalizeUuid(request.destinationId) === null
      || !TRANSPORTS.includes(request.transport)
      || (request.paperMm !== null && !PAPER_MM.includes(request.paperMm))
      || revision(request.capabilityRevision) === undefined
      || typeof request.copy !== 'boolean') {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (!hasNativePlugin('PosPayPrint')) return unavailable()
    return invoke((version) => PosPayPrint.deliver({
      ...version,
      jobId: request.jobId,
      destinationId: request.destinationId,
      transport: request.transport,
      paperMm: request.paperMm,
      capabilityRevision: request.capabilityRevision,
      copy: request.copy,
    }), parseDeliver)
  },
}
