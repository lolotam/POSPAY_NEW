import en from '../../../../../../messages/en/inventory.json'
import ar from '../../../../../../messages/ar/inventory.json'
import { movementSign, translateMovementNote } from '../movement-notes'

function translatorOf(messages: Record<string, unknown>) {
  return (key: string, values: Record<string, string | number> = {}) => {
    const text = key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], messages) as string
    return Object.entries(values).reduce((out, [name, value]) => out.replace(`{${name}}`, String(value)), text)
  }
}

const NOTES: [string, string][] = [
  ['Stock restored from voided sale INV-7', 'إرجاع المخزون من الفاتورة الملغاة INV-7'],
  ['Stock restored from cancelled Work Order WO-3', 'إرجاع المخزون من أمر العمل الملغي WO-3'],
  ['Stock take ST-1: surplus of 4 units', 'الجرد ST-1: زيادة 4 وحدة'],
  ['Stock take ST-1: shortage of 2.5 units', 'الجرد ST-1: نقص 2.5 وحدة'],
  ['Stock take ST-1: shortage', 'الجرد ST-1: نقص'],
  ['Sale from layaway LAY-000001', 'بيع من حجز بالدفعات LAY-000001'],
  ['Transfer to Main Store', 'تحويل إلى Main Store'],
  ['Transfer from Branch 2', 'تحويل من Branch 2'],
  ['Cancelled transfer - stock restored from Main Store', 'تحويل ملغى - أُعيد المخزون من Main Store'],
  ['Purchase Invoice PI-9 submitted', 'تم اعتماد فاتورة الشراء PI-9'],
]

describe('the notes of the stock ledger', () => {
  it.each(NOTES)('shows "%s" in Arabic and keeps the English text on en', (note, arabic) => {
    expect(translateMovementNote(note, translatorOf(ar) as never)).toBe(arabic)
    expect(translateMovementNote(note, translatorOf(en) as never)).toBe(note)
  })

  it('shows a note it does not know as it was stored', () => {
    expect(translateMovementNote('Counted by Sara after closing', translatorOf(ar) as never)).toBe('Counted by Sara after closing')
    expect(translateMovementNote(null, translatorOf(ar) as never)).toBeNull()
  })
})

describe('the sign of a movement', () => {
  it.each([
    ['in', '5.000', '+'],
    ['out', '5.000', '-'],
    ['adjustment', '3.000', ''],
    ['adjustment', '-3.000', ''],
    ['adjustment', '0.000', ''],
  ])('%s %s shows "%s"', (type, quantity, sign) => {
    expect(movementSign(type, quantity)).toBe(sign)
  })

  it.each([
    ['Stock take ST-1: surplus of 4 units', '4.000', 'stock_take', '+'],
    ['Stock take ST-1: shortage of 3 units', '3.000', 'stock_take', '-'],
    ['Stock take ST-1: shortage of 3 units', '0.000', 'stock_take', ''],
    ['Stock take A: shortage-9: surplus of 2 units', '2.000', 'stock_take', '+'],
    ['Bulk adjustment: recount', '3.000', 'stock_take', ''],
    [null, '3.000', 'stock_take', ''],
    // A person's reason that copies the prefix must not set the sign.
    ['Stock take ST-9: surplus', '3.000', 'bulk_adjustment', ''],
    ['Stock take ST-9: shortage', '3.000', 'manual_adjustment', ''],
    ['Stock take ST-9: shortage', '3.000', null, ''],
  ])('an adjustment with the note %s, quantity %s and reference %s shows "%s"', (note, quantity, reference, sign) => {
    expect(movementSign('adjustment', quantity, note, reference)).toBe(sign)
  })
})
