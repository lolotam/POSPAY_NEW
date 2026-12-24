/**
 * The quantity of a line of the cart of a return.
 *
 * A return line can never carry more than what is left of the line of the
 * original sale it comes from: the invoice was sold once, and the returns
 * that were already posted took part of it away. The screen of the return
 * caps the quantity with the rule of this module, so the cashier cannot
 * return more than the invoice holds, and the server refuses the return that
 * would.
 *
 * Every quantity is read in integer thousandths, the scale of the column, so
 * the cap is exact and never a float sum.
 */

import { parseQuantityMills, quantityMillsToNumber } from '@/lib/utils/quantity-values'

/**
 * The quantity a line of the cart of a return may carry.
 *
 * @param wanted The quantity the cashier asked for. It is negative on a
 *   return: a line of a return carries the goods that go back.
 * @param alreadyInCart The quantity the other lines of the same line of the
 *   original sale already carry. A serial line is one line per serial, and
 *   all of them come from the same line of the invoice.
 * @param remaining What is left of the line of the original sale, as the
 *   decimal text of the column. A null or undefined value means the line
 *   does not come from an invoice: a line the cashier added by hand is
 *   never capped.
 * @returns The quantity the line may carry, in the sign of the wanted
 *   quantity.
 */
export function capReturnQuantity(params: {
  wanted: number
  alreadyInCart: number
  remaining: string | null | undefined
}): number {
  const { wanted, alreadyInCart, remaining } = params
  if (remaining === null || remaining === undefined) return wanted

  try {
    const limit = Math.abs(parseQuantityMills(remaining))
    const others = Math.abs(parseQuantityMills(alreadyInCart))
    const room = limit - others
    if (room <= 0) return 0

    const magnitude = Math.abs(parseQuantityMills(wanted))
    if (magnitude <= room) return wanted

    const capped = quantityMillsToNumber(room)
    return wanted < 0 ? -capped : capped
  } catch {
    // A quantity the column cannot hold is refused by the screen and by the
    // server: the line keeps the quantity it had.
    return wanted
  }
}

export type ReturnDocumentKind = 'sale' | 'purchase'

export interface CompatibleReturnUnitOption {
  itemUnitId: string
  unitId: string
  unitCode: string
  unitName?: string
  baseUnitCode?: string
  conversionFactor: string
  quantityIncrement: string
  unitVersion: number
  isBase: boolean
  isOriginalUnit?: boolean
  isActive: boolean
}

export interface SplitBillOwnership {
  billLabel?: string | null
  partNo?: number | null
  partCount?: number | null
  remainingPieces: string
}

export interface ReturnSourceLine {
  originalLineId: string
  itemId: string | null
  itemName: string
  originalItemUnitId: string
  originalUnitId: string
  originalUnitCode: string
  originalUnitName?: string
  baseUnitCode: string
  originalConversionFactor: string
  originalQuantityIncrement: string
  originalUnitVersion: number
  originalQuantity?: string
  originalBaseQuantity?: string
  originalUnitPrice?: string
  originalLineTotal?: string
  historicalUnitPrice?: string
  remainingBaseQuantity: string
  compatibleUnits: CompatibleReturnUnitOption[]
  splitOwnership?: SplitBillOwnership | null
}

export interface ReturnLineSelection {
  originalLineId?: string
  itemUnitId: string
  unitVersion: number
  quantity: string
}

export interface ReturnPreviewRefundPayment {
  method: string
  amount: string
}

export interface ReturnPreviewTaxBreakdownItem {
  taxName: string
  name?: string
  rate: number
  amount: string
  accountId: string | null
  includedInPrice: boolean
}

export interface ReturnPreviewComponents {
  gross: string
  discount: string
  tax: string
  exclusiveTax: string
  invoiceDiscount: string
  cost: string
  loyalty: string
}

export interface ReturnPreviewLine {
  originalSaleItemId?: string
  originalPurchaseItemId?: string
  purchaseReceiptItemId?: string | null
  invoiceRemainingBaseQuantityAfter?: string
  receiptRemainingBaseQuantityAfter?: string
  sourceLineId: string
  itemId: string | null
  itemUnitId: string
  unitId: string
  unitCode: string
  baseUnitCode: string
  unitVersion: number
  conversionFactor: string
  quantityIncrement: string
  quantity: string
  requestedQuantity: string
  baseQuantity: string
  requestedBase: string
  requestedBaseQuantity: string
  priorReturnedBase: string
  priorReturnedBaseQuantity: string
  priorRemainingBase: string
  priorRemainingBaseQuantity: string
  remainingAfter: string
  remainingBaseAfter: string
  remainingBaseQuantityAfter: string
  remainingAllowanceAfter: string
  components: ReturnPreviewComponents
  gross: string
  discount: string
  tax: string
  exclusiveTax: string
  invoiceDiscount: string
  cost: string
  loyalty: string
  netRefund?: string
  refund?: string
  supplierCredit?: string
  remainingComponentsAfter: ReturnPreviewComponents
  taxBreakdown: ReturnPreviewTaxBreakdownItem[]
}

export interface ReturnPreviewTotals {
  requestedBaseQuantity?: string
  requestedBase?: string
  components: ReturnPreviewComponents
  gross: string
  discount: string
  tax: string
  exclusiveTax: string
  invoiceDiscount: string
  cost: string
  loyalty: string
  netRefund?: string
  refund?: string
  supplierCredit?: string
  remainingBaseQuantityAfter?: string
  remainingAllowanceAfter?: string
}

export interface SaleReturnTenderCap {
  method: string
  amount: string
  refunded: string
  refundable: string
}

export interface SaleReturnTenderCaps {
  tenders: SaleReturnTenderCap[]
  byMethod: Record<string, { amount: string; refunded: string; refundable: string }>
  refundableMoneyTotal: string
  moneyTotal: string
  nonMoneyTotal: string
  receivableTotal: string
  storeCreditTotal: string
}

export interface SaleReturnPreviewData {
  currency: string
  saleId: string
  lines: ReturnPreviewLine[]
  totals: ReturnPreviewTotals
  taxBreakdown: ReturnPreviewTaxBreakdownItem[]
  tenderCaps: SaleReturnTenderCaps
  proposedSplit: ReturnPreviewRefundPayment[] | null
}

export interface PurchaseReturnPreviewData {
  currency: string
  purchaseId: string
  lines: ReturnPreviewLine[]
  totals: ReturnPreviewTotals
  taxBreakdown: ReturnPreviewTaxBreakdownItem[]
}

export type ReturnPreviewData = SaleReturnPreviewData | PurchaseReturnPreviewData

export interface ReturnPreviewRequestLine {
  originalSaleItemId?: string
  originalPurchaseItemId?: string
  itemUnitId: string
  unitVersion: number
  quantity: string
}

export interface ReturnPreviewRequestPayload {
  uomContractVersion: 1
  items: ReturnPreviewRequestLine[]
  refundPayments?: ReturnPreviewRefundPayment[]
}

export interface ReturnPreviewRefusal {
  status: number
  code: string | null
  stale: boolean
}

export type ReturnPreviewOutcome<T extends ReturnPreviewData = ReturnPreviewData> =
  | { ok: true; data: T }
  | { ok: false; aborted: true }
  | { ok: false; aborted: false; refusal: ReturnPreviewRefusal }

export const STALE_RETURN_REFUSAL_CODES: ReadonlySet<string> = new Set([
  'RETURN_ITEM_OVER_QUANTITY',
  'RETURN_ITEM_ALREADY_RETURNED',
  'SALE_FULLY_RETURNED',
  'UOM_SUPPLIER_RETURN_OVER_QUANTITY',
  'UOM_CONFIG_STALE',
  'UOM_UNIT_INACTIVE',
  'UOM_FACTOR_MISMATCH',
  'UOM_BASE_QTY_MISMATCH',
  'UOM_TOTAL_MISMATCH',
  'REFUND_SPLIT_OVER_CAP',
  'SPLIT_SERIAL_UNAVAILABLE',
  'UOM_SERIAL_INVALID',
  'SHIFT_NOT_OPEN',
  'CONFLICT',
])

export function isStaleReturnRefusal(code: string | null | undefined, status?: number): boolean {
  return (code != null && STALE_RETURN_REFUSAL_CODES.has(code)) || status === 409
}

export function isSaleReturnPreview(preview: ReturnPreviewData): preview is SaleReturnPreviewData {
  return 'saleId' in preview && 'tenderCaps' in preview
}

export function isZeroQuantityText(value: string): boolean {
  const trimmed = value.trim()
  return /^\d+(?:\.\d+)?$/.test(trimmed) && !/[1-9]/.test(trimmed)
}

export function isValidPositiveDecimalInput(value: string): boolean {
  const trimmed = value.trim()
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return false
  if (!/[1-9]/.test(trimmed)) return false
  const dot = trimmed.indexOf('.')
  const integerPart = dot === -1 ? trimmed : trimmed.slice(0, dot)
  const fractionPart = dot === -1 ? '' : trimmed.slice(dot + 1)
  if (fractionPart.length > 6) return false
  return integerPart.replace(/^0+/, '').length <= 12
}

export function isInvalidQuantityInput(value: string): boolean {
  return value.trim() !== '' && !isZeroQuantityText(value) && !isValidPositiveDecimalInput(value)
}

export function getEligibleReturnUnits(line: ReturnSourceLine): CompatibleReturnUnitOption[] {
  const originalId = line.originalItemUnitId.toLowerCase()
  const eligible: CompatibleReturnUnitOption[] = []
  const seen = new Set<string>()
  for (const option of line.compatibleUnits) {
    const optionId = option.itemUnitId.toLowerCase()
    const isOriginalUnit = optionId === originalId
    if (!option.isActive && option.isOriginalUnit !== true && !isOriginalUnit) continue
    if (seen.has(optionId)) continue
    seen.add(optionId)
    eligible.push({ ...option, isOriginalUnit: option.isOriginalUnit === true || isOriginalUnit })
  }
  if (!seen.has(originalId)) {
    eligible.push({
      itemUnitId: line.originalItemUnitId,
      unitId: line.originalUnitId,
      unitCode: line.originalUnitCode,
      ...(line.originalUnitName !== undefined ? { unitName: line.originalUnitName } : {}),
      conversionFactor: line.originalConversionFactor,
      quantityIncrement: line.originalQuantityIncrement,
      unitVersion: line.originalUnitVersion,
      isBase: line.originalUnitCode === line.baseUnitCode,
      isOriginalUnit: true,
      isActive: true,
    })
  }
  return eligible
}

export function createInitialReturnSelections(
  lines: readonly ReturnSourceLine[],
): Record<string, ReturnLineSelection> {
  const selections: Record<string, ReturnLineSelection> = {}
  for (const line of lines) {
    selections[line.originalLineId] = {
      originalLineId: line.originalLineId,
      itemUnitId: line.originalItemUnitId,
      unitVersion: line.originalUnitVersion,
      quantity: '',
    }
  }
  return selections
}

export function reconcileReturnSelections(
  lines: readonly ReturnSourceLine[],
  current: Readonly<Record<string, ReturnLineSelection>>,
): Record<string, ReturnLineSelection> {
  const next: Record<string, ReturnLineSelection> = {}
  for (const line of lines) {
    const existing = current[line.originalLineId]
    const exhausted = isZeroQuantityText(line.remainingBaseQuantity)
    const eligible = getEligibleReturnUnits(line)
    const matchedExisting = existing
      ? eligible.find(
          (option) => option.itemUnitId.toLowerCase() === existing.itemUnitId.toLowerCase(),
        )
      : undefined
    if (matchedExisting) {
      next[line.originalLineId] = {
        ...(existing ?? {}),
        itemUnitId: matchedExisting.itemUnitId,
        unitVersion: matchedExisting.unitVersion,
        quantity: exhausted ? '' : (existing?.quantity ?? ''),
      }
      continue
    }
    const originalId = line.originalItemUnitId.toLowerCase()
    const fallback =
      eligible.find((option) => option.itemUnitId.toLowerCase() === originalId) ?? eligible[0]
    const base = existing
      ? { ...existing }
      : {
          originalLineId: line.originalLineId,
          itemUnitId: line.originalItemUnitId,
          unitVersion: line.originalUnitVersion,
          quantity: '',
        }
    next[line.originalLineId] = {
      ...base,
      itemUnitId: fallback ? fallback.itemUnitId : line.originalItemUnitId,
      unitVersion: fallback ? fallback.unitVersion : line.originalUnitVersion,
      quantity: exhausted ? '' : (existing?.quantity ?? ''),
    }
  }
  return next
}

export function buildReturnPreviewEndpoint(kind: ReturnDocumentKind, documentId: string): string {
  return kind === 'sale'
    ? `/api/sales/${encodeURIComponent(documentId)}/return-preview`
    : `/api/purchases/${encodeURIComponent(documentId)}/return-preview`
}

export function buildReturnPreviewPayload(options: {
  kind: ReturnDocumentKind
  lines: readonly ReturnSourceLine[]
  selections: Readonly<Record<string, ReturnLineSelection>>
  refundPayments?: readonly ReturnPreviewRefundPayment[]
}): ReturnPreviewRequestPayload | null {
  const { kind, lines, selections, refundPayments } = options
  const items: ReturnPreviewRequestLine[] = []
  for (const line of lines) {
    if (isZeroQuantityText(line.remainingBaseQuantity)) continue
    const selection = selections[line.originalLineId]
    if (!selection || !isValidPositiveDecimalInput(selection.quantity)) continue
    const eligible = getEligibleReturnUnits(line)
    const matched = eligible.find(
      (option) => option.itemUnitId.toLowerCase() === selection.itemUnitId.toLowerCase(),
    )
    items.push({
      ...(kind === 'sale'
        ? { originalSaleItemId: line.originalLineId }
        : { originalPurchaseItemId: line.originalLineId }),
      itemUnitId: matched ? matched.itemUnitId : line.originalItemUnitId,
      unitVersion: matched ? matched.unitVersion : line.originalUnitVersion,
      quantity: selection.quantity.trim(),
    })
  }
  if (items.length === 0) return null
  const payload: ReturnPreviewRequestPayload = {
    uomContractVersion: 1,
    items,
  }
  if (kind === 'sale' && refundPayments && refundPayments.length > 0) {
    payload.refundPayments = refundPayments.map((payment) => ({
      method: payment.method,
      amount: payment.amount,
    }))
  }
  return payload
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function parseReturnRefusalResponse(status: number, body: unknown): ReturnPreviewRefusal {
  let code: string | null = null
  if (isRecord(body)) {
    if (typeof body.code === 'string' && body.code.trim() !== '') {
      code = body.code.trim()
    } else if (typeof body.reason === 'string' && body.reason.trim() !== '') {
      code = body.reason.trim()
    }
  }
  return { status, code, stale: isStaleReturnRefusal(code, status) }
}

function isValidReturnPreviewBody(
  body: unknown,
  kind: ReturnDocumentKind,
): body is ReturnPreviewData {
  if (!isRecord(body)) return false
  if (typeof body.currency !== 'string') return false
  if (!Array.isArray(body.lines)) return false
  for (const entry of body.lines as unknown[]) {
    if (!isRecord(entry) || typeof entry.sourceLineId !== 'string') return false
  }
  if (!isRecord(body.totals)) return false
  if (!Array.isArray(body.taxBreakdown)) return false
  if (kind === 'sale') {
    if (typeof body.saleId !== 'string') return false
    const tenderCaps = body.tenderCaps
    if (!isRecord(tenderCaps)) return false
    if (!Array.isArray(tenderCaps.tenders)) return false
    if (typeof tenderCaps.refundableMoneyTotal !== 'string') return false
    if (typeof tenderCaps.moneyTotal !== 'string') return false
    if (typeof tenderCaps.nonMoneyTotal !== 'string') return false
    if (typeof tenderCaps.receivableTotal !== 'string') return false
    if (typeof tenderCaps.storeCreditTotal !== 'string') return false
    if (body.proposedSplit !== null && !Array.isArray(body.proposedSplit)) return false
  } else if (typeof body.purchaseId !== 'string') {
    return false
  }
  return true
}

export async function fetchReturnPreview<T extends ReturnPreviewData = ReturnPreviewData>(options: {
  kind: ReturnDocumentKind
  documentId: string
  payload: ReturnPreviewRequestPayload
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}): Promise<ReturnPreviewOutcome<T>> {
  const { kind, documentId, payload, signal } = options
  const doFetch = options.fetchImpl ?? fetch
  let response: Response
  try {
    response = await doFetch(buildReturnPreviewEndpoint(kind, documentId), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    })
  } catch (error) {
    if ((error as { name?: unknown } | null)?.name === 'AbortError' || signal?.aborted) {
      return { ok: false, aborted: true }
    }
    return {
      ok: false,
      aborted: false,
      refusal: { status: 0, code: 'NETWORK_ERROR', stale: false },
    }
  }
  let body: unknown = null
  try {
    body = await response.json()
  } catch {
    if (signal?.aborted) return { ok: false, aborted: true }
    body = null
  }
  if (!response.ok) {
    return {
      ok: false,
      aborted: false,
      refusal: parseReturnRefusalResponse(response.status, body),
    }
  }
  if (!isValidReturnPreviewBody(body, kind)) {
    return {
      ok: false,
      aborted: false,
      refusal: { status: 500, code: 'UNKNOWN', stale: false },
    }
  }
  return { ok: true, data: body as T }
}

interface ReturnPreviewRetryRequest {
  kind: ReturnDocumentKind
  documentId: string
  payload: ReturnPreviewRequestPayload
}

type ReturnPreviewRetryResult<T extends ReturnPreviewData> =
  | ReturnPreviewOutcome<T>
  | ReturnPreviewRetryRequest

interface ReturnPreviewController {
  request<T extends ReturnPreviewData = ReturnPreviewData>(params: {
    kind: ReturnDocumentKind
    documentId: string
    payload: ReturnPreviewRequestPayload
  }): Promise<ReturnPreviewOutcome<T>>
  cancel(): void
  refreshAfterRefusal<T extends ReturnPreviewData = ReturnPreviewData>(params: {
    refusal: ReturnPreviewRefusal
    onRefreshEntitlement: () => Promise<void> | void
    retryRequest: () =>
      | Promise<ReturnPreviewRetryResult<T>>
      | ReturnPreviewRetryResult<T>
  }): Promise<ReturnPreviewOutcome<T>>
  refreshAfterRefusal<T extends ReturnPreviewData = ReturnPreviewData>(params: {
    refusal: ReturnPreviewRefusal
    onRefreshEntitlement: () => Promise<void> | void
    retryRequest?: undefined
  }): Promise<ReturnPreviewOutcome<T> | null>
}

export function createReturnPreviewController(
  options?: { fetchImpl?: typeof fetch },
): ReturnPreviewController {
  let seq = 0
  let activeController: AbortController | null = null
  const getFetch = () => options?.fetchImpl ?? fetch

  async function request<T extends ReturnPreviewData = ReturnPreviewData>(params: {
    kind: ReturnDocumentKind
    documentId: string
    payload: ReturnPreviewRequestPayload
  }): Promise<ReturnPreviewOutcome<T>> {
    activeController?.abort()
    seq += 1
    const mySeq = seq
    const controller = new AbortController()
    activeController = controller
    const outcome = await fetchReturnPreview<T>({
      kind: params.kind,
      documentId: params.documentId,
      payload: params.payload,
      signal: controller.signal,
      fetchImpl: getFetch(),
    })
    if (mySeq !== seq) return { ok: false, aborted: true }
    if (activeController === controller) activeController = null
    return outcome
  }

  function cancel(): void {
    seq += 1
    activeController?.abort()
    activeController = null
  }

  async function refreshAfterRefusal<T extends ReturnPreviewData = ReturnPreviewData>(params: {
    refusal: ReturnPreviewRefusal
    onRefreshEntitlement: () => Promise<void> | void
    retryRequest?: () =>
      | Promise<ReturnPreviewRetryResult<T>>
      | ReturnPreviewRetryResult<T>
  }): Promise<ReturnPreviewOutcome<T> | null> {
    const startSeq = seq
    await params.onRefreshEntitlement()
    if (seq !== startSeq) {
      return params.retryRequest ? { ok: false, aborted: true } : null
    }
    if (!params.retryRequest) return null
    const next = await params.retryRequest()
    if (seq !== startSeq) return { ok: false, aborted: true }
    if (!next) return null
    if (typeof next === 'object' && 'ok' in next) {
      return next as ReturnPreviewOutcome<T>
    }
    return request<T>(next as ReturnPreviewRetryRequest)
  }

  return {
    request,
    cancel,
    refreshAfterRefusal: refreshAfterRefusal as unknown as ReturnPreviewController['refreshAfterRefusal'],
  }
}

export function indexPreviewLines(
  preview: ReturnPreviewData | null,
): ReadonlyMap<string, ReturnPreviewLine> {
  const lines = new Map<string, ReturnPreviewLine>()
  if (!preview) return lines
  for (const line of preview.lines) {
    lines.set(line.sourceLineId.toLowerCase(), line)
  }
  return lines
}
