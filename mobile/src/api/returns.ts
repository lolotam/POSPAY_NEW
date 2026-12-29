import { hasFields, invoke, isRecord, type BridgeResult } from './bridge'
import { hasNativePlugin, PosPayOperations } from './plugins'
import type { OperationStatus } from './operations'
import { parseOperationStatus } from './operations'
import { INPUT_LIMITS, normalizeKwd, normalizeUuid, type Money } from './protocol'

// Linked-return bridge (037-D T030, FR-013/FR-014; server routes of T029).
// Every native reply is validated before the UI reads a field. The prepared
// operation identity lives in the encrypted native index before the first
// confirm travels; the page only ever sees bounded preview and outcome
// shapes — binding, installation and index contents stay native. Nothing
// here refunds twice: a repeated tap cannot re-enter a running confirm and
// an ambiguous answer locks the surface until the read-only status check of
// the same id answers.
//
// Exact bridge signatures (protocol version 1):
//   returnsBridge.prepare(invoiceId, proposedOperationId?) -> { operationId }
//   returnsBridge.preview(invoiceId) ->
//     { invoiceId, lines: [{ lineId, itemId?, remainingQuantity, price }],
//       tenders: [{ tenderId, method, remaining }] }
//   returnsBridge.confirm(operationId, { invoiceId, shiftId, lines, refunds }) ->
//     { operationId, state: 'committed', resultRef, invoiceId, total }
//   returnsBridge.status(operationId) -> OperationStatus (the shared view)
//   returnsBridge.forget(operationId) -> { success: true }
//   supportsReturns() -> boolean
export interface ReturnPreviewLine {
  lineId: string
  itemId?: string
  remainingQuantity: number
  price: Money
}

export interface ReturnPreviewTender {
  tenderId: string
  method: string
  remaining: Money
}

export interface ReturnPreview {
  invoiceId: string
  lines: ReturnPreviewLine[]
  tenders: ReturnPreviewTender[]
}

export interface ReturnConfirmation {
  operationId: string
  state: 'committed'
  resultRef: string
  invoiceId: string
  total: Money
}

export interface ReturnIntentLine {
  lineId: string
  quantity: number
}

export interface ReturnIntentRefund {
  tenderId: string
  amount: Money
}

const MAX_LINES = 100
const MAX_QUANTITY = 99999

function id(value: unknown): string | undefined {
  return typeof value === 'string' ? normalizeUuid(value) ?? undefined : undefined
}

function money(value: unknown): Money | undefined {
  return typeof value === 'string' && normalizeKwd(value) !== null ? value : undefined
}

/** A remaining quantity: a non-negative number, integral or fractional to the stored precision. */
function quantity(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_QUANTITY
    ? value : undefined
}

function method(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-z][a-z_]{0,31}$/.test(value) ? value : undefined
}

function parsePreview(value: unknown): ReturnPreview | undefined {
  if (!hasFields(value, 'invoiceId', 'lines', 'tenders') || !Array.isArray(value.lines)
    || value.lines.length === 0 || value.lines.length > MAX_LINES
    || !Array.isArray(value.tenders) || value.tenders.length > 20) {
    return undefined
  }
  const invoiceId = id(value.invoiceId)
  if (invoiceId === undefined) return undefined
  const lines: ReturnPreviewLine[] = []
  for (const entry of value.lines) {
    if (!isRecord(entry) || !hasFields(entry, 'lineId', 'itemId', 'remainingQuantity', 'price')) return undefined
    const lineId = id(entry.lineId)
    const remainingQuantity = quantity(entry.remainingQuantity)
    const price = money(entry.price)
    if (lineId === undefined || remainingQuantity === undefined || price === undefined) return undefined
    if (entry.itemId === null) {
      lines.push({ lineId, remainingQuantity, price })
    } else {
      const itemId = id(entry.itemId)
      if (itemId === undefined) return undefined
      lines.push({ lineId, itemId, remainingQuantity, price })
    }
  }
  const tenders: ReturnPreviewTender[] = []
  for (const entry of value.tenders) {
    if (!isRecord(entry) || !hasFields(entry, 'tenderId', 'method', 'remaining')) return undefined
    const tenderId = id(entry.tenderId)
    const tenderMethod = method(entry.method)
    const remaining = money(entry.remaining)
    if (tenderId === undefined || tenderMethod === undefined || remaining === undefined) return undefined
    tenders.push({ tenderId, method: tenderMethod, remaining })
  }
  return { invoiceId, lines, tenders }
}

function parseConfirmation(value: unknown): ReturnConfirmation | undefined {
  const fields = isRecord(value) && hasFields(value, 'operationId', 'state', 'resultRef', 'invoiceId', 'total')
    ? value : undefined
  if (fields === undefined || fields.state !== 'committed') return undefined
  const operationId = id(fields.operationId)
  const resultRef = id(fields.resultRef)
  const invoiceId = id(fields.invoiceId)
  const total = money(fields.total)
  return operationId !== undefined && resultRef !== undefined && invoiceId !== undefined && total !== undefined
    ? { operationId, state: 'committed', resultRef, invoiceId, total } : undefined
}

function parsePrepared(value: unknown): { operationId: string } | undefined {
  if (!hasFields(value, 'operationId')) return undefined
  const operationId = id(value.operationId)
  return operationId !== undefined ? { operationId } : undefined
}

function unavailable<T>(): Promise<BridgeResult<T>> {
  return Promise.resolve({ ok: false, failure: 'bridge-unavailable' })
}

function checkedId(value: string): string | null {
  return normalizeUuid(value)
}

export interface ReturnsBridge {
  prepare(invoiceId: string, proposedOperationId?: string): Promise<BridgeResult<{ operationId: string }>>
  preview(invoiceId: string): Promise<BridgeResult<ReturnPreview>>
  confirm(operationId: string, input: {
    invoiceId: string
    shiftId: string
    lines: ReturnIntentLine[]
    refunds: ReturnIntentRefund[]
  }): Promise<BridgeResult<ReturnConfirmation>>
  status(operationId: string): Promise<BridgeResult<OperationStatus>>
  forget(operationId: string): Promise<BridgeResult<{ success: true }>>
}

export const returnsBridge: ReturnsBridge = {
  prepare(invoiceId, proposedOperationId) {
    const invoice = checkedId(invoiceId)
    if (invoice === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    let proposed: string | undefined
    if (proposedOperationId !== undefined) {
      const checked = checkedId(proposedOperationId)
      if (checked === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
      proposed = checked
    }
    if (!hasNativePlugin('PosPayOperations')) return unavailable()
    return invoke((version) => PosPayOperations.returnPrepare({
      ...version,
      invoiceId: invoice,
      ...(proposed !== undefined ? { proposedOperationId: proposed } : {}),
    }), parsePrepared)
  },

  preview(invoiceId) {
    const invoice = checkedId(invoiceId)
    if (invoice === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    if (!hasNativePlugin('PosPayOperations')) return unavailable()
    return invoke((version) => PosPayOperations.returnPreview({ ...version, invoiceId: invoice }), (value) => {
      const parsed = parsePreview(value)
      return parsed !== undefined && parsed.invoiceId === invoice ? parsed : undefined
    })
  },

  confirm(operationId, input) {
    const operation = checkedId(operationId)
    const invoice = checkedId(input.invoiceId)
    const shift = checkedId(input.shiftId)
    const linesOk = Array.isArray(input.lines) && input.lines.length > 0 && input.lines.length <= MAX_LINES
      && input.lines.every(({ lineId, quantity }) => checkedId(lineId) !== null
        && Number.isInteger(quantity) && quantity >= 1 && quantity <= MAX_QUANTITY)
    const refundsOk = Array.isArray(input.refunds) && input.refunds.length > 0 && input.refunds.length <= 20
      && input.refunds.every(({ tenderId, amount }) => checkedId(tenderId) !== null && normalizeKwd(amount) !== null)
    if (operation === null || invoice === null || shift === null || !linesOk || !refundsOk) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (!hasNativePlugin('PosPayOperations')) return unavailable()
    return invoke((version) => PosPayOperations.returnConfirm({
      ...version,
      operationId: operation,
      invoiceId: invoice,
      shiftId: shift,
      lines: input.lines.map(({ lineId, quantity }) => ({
        lineId: normalizeUuid(lineId) as string,
        quantity,
      })),
      refunds: input.refunds.map(({ tenderId, amount }) => ({
        tenderId: normalizeUuid(tenderId) as string,
        amount: normalizeKwd(amount) as string,
      })),
    }), (value) => {
      const parsed = parseConfirmation(value)
      return parsed !== undefined && parsed.operationId === operation && parsed.invoiceId === invoice
        ? parsed : undefined
    })
  },

  status(operationId) {
    const checked = checkedId(operationId)
    if (checked === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    if (!hasNativePlugin('PosPayOperations')) return unavailable()
    return invoke((version) => PosPayOperations.returnStatus({ ...version, operationId: checked }), (value) => {
      const parsed = parseOperationStatus(value, 'return')
      return parsed !== undefined && parsed.operationId === checked ? parsed : undefined
    })
  },

  forget(operationId) {
    const checked = checkedId(operationId)
    if (checked === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    if (!hasNativePlugin('PosPayOperations')) return unavailable()
    return invoke((version) => PosPayOperations.forget({ ...version, operationId: checked }), (value) =>
      hasFields(value, 'success') && value.success === true ? { success: true as const } : undefined)
  },
}

export function supportsReturns(): boolean {
  return hasNativePlugin('PosPayOperations')
}

/** The largest quantity one line can return: what prior returns left, floored to whole units. */
export function returnableQuantity(remainingQuantity: number): number {
  return Math.max(0, Math.floor(remainingQuantity))
}

/** Keeps input fields inside the contract bounds before they reach the bridge. */
export const RETURN_INPUT_LIMITS = { lines: MAX_LINES, refunds: 20, quantity: MAX_QUANTITY, reference: INPUT_LIMITS.reference }
