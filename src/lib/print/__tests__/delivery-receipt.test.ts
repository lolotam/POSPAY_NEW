import { receiptDocument } from '../saved-receipt'
import { capturePrintContext, createPrintFormatting } from '../print-context'

it.each([
  ['0.000', false, '0.000'],
  ['0.251', false, '0.251'],
  ['0.251', true, '-0.251'],
  [null, false, null],
  [null, true, null],
] as const)('prints saved fee %s on return %s', (deliveryFeeCharged, isReturn, expected) => {
  const evidence = { area: 'Old <Area>', address: 'Block & 2', acceptedAt: '2026-12-20T19:29:00Z',
    reason: 'Private manager note' }
  const { html } = receiptDocument({
    invoiceNo: 'INV-1', createdAt: '2026-12-20T20:10:00Z', subtotal: '3.000', total: '3.251',
    taxAmount: '0', discountAmount: '0', items: [], isReturn, restaurantOrderType: 'delivery',
    restaurantPartNo: 1, restaurantPartCount: 3, deliveryFeeCharged, restaurantDelivery: evidence,
  }, { locale: 'en', copy: true, fallbackCurrency: 'KWD', t: key => key,
    formatting: createPrintFormatting(capturePrintContext({ locale: 'en', currency: 'KWD' })) }, new Map())
  if (expected === null) expect(html).not.toContain('service.deliveryFee')
  else expect(html).toContain('<span>service.deliveryFee</span><span>' + expected + '</span>')
  expect(html).toContain('Old &lt;Area&gt;')
  expect(html).toContain('Block &amp; 2')
  expect(html).not.toContain('Private manager note')
})
