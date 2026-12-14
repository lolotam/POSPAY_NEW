/**
 * The notes that the server writes into a stock movement are English text.
 * A note that matches one of the known patterns is shown in the language of
 * the screen; any other note (typed by a person, or from an older version) is
 * shown as it was stored. Nothing here changes what is stored.
 */

type NoteKey =
  | 'stockMovements.notes.voidedSale'
  | 'stockMovements.notes.layawaySale'
  | 'stockMovements.notes.cancelledWorkOrder'
  | 'stockMovements.notes.countSurplusUnits'
  | 'stockMovements.notes.countShortageUnits'
  | 'stockMovements.notes.countSurplus'
  | 'stockMovements.notes.countShortage'
  | 'stockMovements.notes.transferTo'
  | 'stockMovements.notes.transferFrom'
  | 'stockMovements.notes.cancelledTransferPartial'
  | 'stockMovements.notes.cancelledTransferRestored'
  | 'stockMovements.notes.cancelledTransferSerials'
  | 'stockMovements.purchaseSubmitted'

type Translate = (key: NoteKey, values?: Record<string, string | number>) => string

const PATTERNS: { pattern: RegExp; key: NoteKey; values: (m: RegExpExecArray) => Record<string, string | number> }[] = [
  { pattern: /^Purchase Invoice (.+) submitted$/, key: 'stockMovements.purchaseSubmitted', values: (m) => ({ invoiceNo: m[1] }) },
  { pattern: /^Sale from layaway (.+)$/, key: 'stockMovements.notes.layawaySale', values: (m) => ({ layawayNo: m[1] }) },
  { pattern: /^Stock restored from voided sale (.+)$/, key: 'stockMovements.notes.voidedSale', values: (m) => ({ invoiceNo: m[1] }) },
  { pattern: /^Stock restored from cancelled Work Order (.+)$/, key: 'stockMovements.notes.cancelledWorkOrder', values: (m) => ({ orderNo: m[1] }) },
  { pattern: /^Stock take (.+): surplus of (\d+(?:\.\d+)?) units$/, key: 'stockMovements.notes.countSurplusUnits', values: (m) => ({ countNo: m[1], units: m[2] }) },
  { pattern: /^Stock take (.+): shortage of (\d+(?:\.\d+)?) units$/, key: 'stockMovements.notes.countShortageUnits', values: (m) => ({ countNo: m[1], units: m[2] }) },
  { pattern: /^Stock take (.+): surplus$/, key: 'stockMovements.notes.countSurplus', values: (m) => ({ countNo: m[1] }) },
  { pattern: /^Stock take (.+): shortage$/, key: 'stockMovements.notes.countShortage', values: (m) => ({ countNo: m[1] }) },
  { pattern: /^Transfer to (.+)$/, key: 'stockMovements.notes.transferTo', values: (m) => ({ warehouse: m[1] }) },
  { pattern: /^Transfer from (.+)$/, key: 'stockMovements.notes.transferFrom', values: (m) => ({ warehouse: m[1] }) },
  { pattern: /^Cancelled transfer - partially received stock reversed$/, key: 'stockMovements.notes.cancelledTransferPartial', values: () => ({}) },
  { pattern: /^Cancelled transfer - stock restored from (.+)$/, key: 'stockMovements.notes.cancelledTransferRestored', values: (m) => ({ warehouse: m[1] }) },
  { pattern: /^Transfer cancelled - serials returned to source$/, key: 'stockMovements.notes.cancelledTransferSerials', values: () => ({}) },
]

export function translateMovementNote(note: string | null, translate: Translate): string | null {
  if (!note) return note
  for (const { pattern, key, values } of PATTERNS) {
    const match = pattern.exec(note)
    if (match) return translate(key, values(match))
  }
  return note
}

/**
 * The sign of a quantity of a movement: in is plus, out is minus. An
 * adjustment shows no sign, except a stock-take row: that writer stores the
 * size of the difference without its direction and writes the direction into
 * its own note. Other writers keep text of a person in the note, so the note
 * counts only on a row whose reference is a stock take.
 */
export function movementSign(
  type: string,
  quantity: string,
  note?: string | null,
  referenceType?: string | null,
): '+' | '-' | '' {
  if (type === 'out') return '-'
  if (type === 'in') return '+'
  // A stock take stores the size of the difference and writes its direction
  // into the note, from the variance of the count.
  if (referenceType !== 'stock_take') return ''
  const direction = /^Stock take .+: (surplus|shortage)\b/.exec(note ?? '')?.[1]
  if (direction && Number(quantity) > 0) return direction === 'surplus' ? '+' : '-'
  return ''
}
