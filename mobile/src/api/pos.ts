import { boundedText, hasFields, invoke, isRecord, stripControlCharacters, type BridgeResult } from './bridge'
import { hasNativePlugin, PosPaySale } from './plugins'
import { INPUT_LIMITS, normalizeKwd, normalizeUuid, type Money, type SaleDraft } from './protocol'

// Demo sale contract (specs/037-pospay-mobile/contracts/mobile.md). Quantities
// and stock are integers; every amount arrives as a KWD decimal string with
// exactly three fractional digits. Native attaches the credential alone; the
// web side only sees validated business results. The snapshot carries the
// live processReturns permission only when granted (037-D T030): an absent
// field denies, so an older build and a revoked member both stay closed.
export type { Money }
export interface PosItem { id: string; name: string; price: Money; stock: number }
export interface PosCustomer { id: string; name: string }
export interface PosShift { id: string; openingCash: Money; expectedCash: Money }
export interface PosState {
  shift: PosShift | null
  items: PosItem[]
  customers: PosCustomer[]
  canProcessReturns?: true
}
export interface ReceiptLine { itemId: string; name: string; quantity: number; price: Money; subtotal: Money }
export interface SaleReceipt { saleId: string; receiptNo: string; lines: ReceiptLine[]; total: Money; payment: 'simulated' }
export interface ShiftOutcome { expectedCash: Money; countedCash: Money; variance: Money }

const MONEY = /^[0-9]{1,6}\.[0-9]{3}$/
const VARIANCE = /^-?[0-9]{1,6}\.[0-9]{3}$/

function money(value: unknown): Money | undefined {
  return typeof value === 'string' && MONEY.test(value) ? value : undefined
}

function variance(value: unknown): Money | undefined {
  return typeof value === 'string' && VARIANCE.test(value) ? value : undefined
}

function count(value: unknown, max: number, min = 0): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : undefined
}

function namedId(value: unknown): string | undefined {
  return typeof value === 'string' ? normalizeUuid(value) ?? undefined : undefined
}

function parseShift(value: unknown): PosShift | undefined {
  if (!hasFields(value, 'id', 'openingCash', 'expectedCash')) return undefined
  const id = namedId(value.id)
  const openingCash = money(value.openingCash)
  const expectedCash = money(value.expectedCash)
  return id !== undefined && openingCash !== undefined && expectedCash !== undefined
    ? { id, openingCash, expectedCash } : undefined
}

function parseItem(value: unknown): PosItem | undefined {
  if (!hasFields(value, 'id', 'name', 'price', 'stock')) return undefined
  const id = namedId(value.id)
  const name = boundedText(value, 'name', INPUT_LIMITS.itemName)
  const price = money(value.price)
  const stock = count(value.stock, 999_999_999)
  return id !== undefined && name !== undefined && price !== undefined && stock !== undefined
    ? { id, name, price, stock } : undefined
}

function parseCustomer(value: unknown): PosCustomer | undefined {
  if (!hasFields(value, 'id', 'name')) return undefined
  const id = namedId(value.id)
  const name = boundedText(value, 'name', INPUT_LIMITS.itemName)
  return id !== undefined && name !== undefined ? { id, name } : undefined
}

function parseState(value: unknown): PosState | undefined {
  const granted = isRecord(value) && hasFields(value, 'shift', 'items', 'customers', 'canProcessReturns')
    && value.canProcessReturns === true
  if (!granted && !hasFields(value, 'shift', 'items', 'customers')) return undefined
  if (!isRecord(value)) return undefined
  if (!(value.shift === null || isRecord(value.shift))) return undefined
  if (!Array.isArray(value.items) || value.items.length > INPUT_LIMITS.rows || !value.items.every(parseItem)) return undefined
  if (!Array.isArray(value.customers) || value.customers.length > INPUT_LIMITS.rows || !value.customers.every(parseCustomer)) return undefined
  const common = {
    items: value.items as PosItem[],
    customers: value.customers as PosCustomer[],
    ...(granted ? { canProcessReturns: true as const } : {}),
  }
  if (value.shift === null) return { ...common, shift: null }
  const shift = parseShift(value.shift)
  return shift === undefined ? undefined : { ...common, shift }
}

function parseReceiptLine(value: unknown): ReceiptLine | undefined {
  if (!hasFields(value, 'itemId', 'name', 'quantity', 'price', 'subtotal')) return undefined
  const itemId = namedId(value.itemId)
  const name = boundedText(value, 'name', INPUT_LIMITS.itemName)
  const quantity = count(value.quantity, INPUT_LIMITS.quantity, 1)
  const price = money(value.price)
  const subtotal = money(value.subtotal)
  return itemId !== undefined && name !== undefined && quantity !== undefined && price !== undefined && subtotal !== undefined
    ? { itemId, name, quantity, price, subtotal } : undefined
}

function parseReceipt(value: unknown): SaleReceipt | undefined {
  if (!hasFields(value, 'saleId', 'receiptNo', 'lines', 'total', 'payment')) return undefined
  const saleId = namedId(value.saleId)
  const receiptNo = boundedText(value, 'receiptNo', INPUT_LIMITS.receiptNo)
  const total = money(value.total)
  if (saleId === undefined || receiptNo === undefined || total === undefined || value.payment !== 'simulated') return undefined
  if (!Array.isArray(value.lines) || value.lines.length > INPUT_LIMITS.lines || !value.lines.every(parseReceiptLine)) return undefined
  return { saleId, receiptNo, lines: value.lines, total, payment: 'simulated' }
}

function parseClosed(value: unknown): ShiftOutcome | undefined {
  if (!hasFields(value, 'expectedCash', 'countedCash', 'variance')) return undefined
  const expectedCash = money(value.expectedCash)
  const countedCash = money(value.countedCash)
  const difference = variance(value.variance)
  return expectedCash !== undefined && countedCash !== undefined && difference !== undefined
    ? { expectedCash, countedCash, variance: difference } : undefined
}

export interface PosBridge {
  state(): Promise<BridgeResult<PosState>>
  open(openingCash: Money): Promise<BridgeResult<PosShift>>
  sale(request: SaleDraft & { idempotencyKey: string }): Promise<BridgeResult<SaleReceipt>>
  close(shiftId: string, countedCash: Money): Promise<BridgeResult<ShiftOutcome>>
  lookup(barcode: string): Promise<BridgeResult<PosItem>>
}

function unavailable<T>(): Promise<BridgeResult<T>> {
  return Promise.resolve({ ok: false, failure: 'bridge-unavailable' })
}

export const posBridge: PosBridge = {
  state() {
    if (!hasNativePlugin('PosPaySale')) return unavailable()
    return invoke((version) => PosPaySale.state(version), parseState)
  },

  open(openingCash) {
    const amount = normalizeKwd(openingCash)
    if (amount === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    if (!hasNativePlugin('PosPaySale')) return unavailable()
    return invoke((version) => PosPaySale.open({ ...version, openingCash: amount }), (value) => {
      const shift = parseShift(value)
      return shift !== undefined && shift.openingCash === amount ? shift : undefined
    })
  },

  sale(request) {
    if (!hasNativePlugin('PosPaySale')) return unavailable()
    return invoke((version) => PosPaySale.sale({ ...version, ...request }), parseReceipt)
  },

  /**
   * Scanner lookup (037-G FR-019): one live read of the item the barcode
   * resolves to under the current branch scope. The barcode is bounded
   * after control stripping, so nothing beyond 128 readable characters is
   * sent, and an out-of-bounds input is refused locally.
   */
  lookup(barcode) {
    const clean = stripControlCharacters(barcode).trim()
    if (clean.length === 0 || clean.length > INPUT_LIMITS.barcode) {
      return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    }
    if (!hasNativePlugin('PosPaySale')) return unavailable()
    return invoke((version) => PosPaySale.lookup({ ...version, barcode: clean }), parseItem)
  },

  close(shiftId, countedCash) {
    const id = namedId(shiftId)
    const amount = normalizeKwd(countedCash)
    if (id === undefined || amount === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    if (!hasNativePlugin('PosPaySale')) return unavailable()
    return invoke((version) => PosPaySale.close({ ...version, shiftId: id, countedCash: amount }), (value) => {
      const outcome = parseClosed(value)
      return outcome !== undefined && outcome.countedCash === amount ? outcome : undefined
    })
  },
}
