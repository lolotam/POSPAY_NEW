import { text, identifier, dateText } from '../documents'
import { capturePrintContext } from '../print-context'

test('escapes mixed content and isolates Latin identifiers', () => {
  expect(text('A & <B>')).toBe('A &amp; &lt;B&gt;')
  expect(text(null)).toBe('')
  expect(identifier('A1'.repeat(80))).toBe('<bdi dir="ltr">' + 'A1'.repeat(80) + '</bdi>')
  expect(dateText('2026-12-13T22:20:00Z', capturePrintContext({ locale: 'ar', tenantTimeZone: 'Asia/Kuwait', timeFormat: '24h' }))).toMatch(/14.*01:20/)
})
