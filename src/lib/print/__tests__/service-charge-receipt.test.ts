import { receiptDocument } from '../saved-receipt'
import { capturePrintContext, createPrintFormatting } from '../print-context'
import { serviceChargePresentation } from '@/lib/sales/presentation-total'
import type { sales } from '@/lib/db/schema'

type ReceiptSale = Parameters<typeof receiptDocument>[0]
type ReceiptOptions = Parameters<typeof receiptDocument>[1]
type ProjectedSalePayload = ReceiptSale & Pick<
  typeof sales.$inferSelect,
  | 'servicePolicyRevision'
  | 'serviceBase'
  | 'serviceRemovalId'
  | 'servicePostingException'
  | 'servicePostingEvidenceStatus'
  | 'serviceReturnPostingBasis'
>

const FORMATTING = () => createPrintFormatting(capturePrintContext({ locale: 'en', currency: 'KWD' }))

const ITEMS = [
  { id: 'line-1', itemName: 'Hummus', quantity: '1', unitPrice: '10.000', discount: '0', total: '10.000' },
  {
    id: 'line-svc', itemName: 'Service charge', quantity: '-1', unitPrice: '1.000',
    discount: '0', total: '-1.000', lineKind: 'service_charge',
  },
]

function chargedSale(overrides: Partial<ReceiptSale> = {}): ReceiptSale {
  return {
    invoiceNo: 'INV-SVC',
    createdAt: '2026-12-11T10:00:00Z',
    serviceAmount: '1.000',
    serviceRateBps: 1000,
    subtotal: '10.000',
    taxAmount: '0.000',
    discountAmount: '0',
    total: '11.000',
    items: ITEMS,
    ...overrides,
  }
}

function receipt(sale: ReceiptSale, options: Partial<ReceiptOptions> = {}) {
  return receiptDocument(sale, {
    locale: 'en',
    copy: false,
    fallbackCurrency: 'KWD',
    t: (key, values) => (values ? key + JSON.stringify(values) : key),
    formatting: FORMATTING(),
    ...options,
  }, new Map())
}

test('prints one financial service row and never a dedicated service product row', () => {
  const { html } = receipt(chargedSale())
  expect(html.split('service.serviceCharge{&quot;rate&quot;:&quot;10%&quot;}')).toHaveLength(2)
  expect(html).not.toContain('Service charge')
  expect(html).toContain('Hummus')
  expect(html).toContain('10.000')
  expect(html).toContain('1.000')
})

test('hides the service row of an invoice without stored service', () => {
  const zero = receipt(chargedSale({ serviceAmount: '0.000', serviceRateBps: null, items: [ITEMS[0]] }))
  expect(zero.html).not.toContain('service.serviceCharge')
  const absent = receipt(chargedSale({ serviceAmount: null, serviceRateBps: null, items: [ITEMS[0]] }))
  expect(absent.html).not.toContain('service.serviceCharge')
})

test('marks a reprint as a copy and keeps a fresh receipt unmarked', () => {
  expect(receipt(chargedSale(), { copy: true }).html).toContain('printCopy.mark')
  expect(receipt(chargedSale(), { copy: false }).html).not.toContain('printCopy.mark')
})

test('presents the reversed service of a return with the refund sign (AC-038)', () => {
  const formatting = FORMATTING()
  const reversed = serviceChargePresentation('0.400', 1000, true, 'KWD')
  expect(reversed?.amount).toBe('-0.400')
  const { html } = receipt(chargedSale({
    isReturn: true,
    serviceAmount: '0.400',
    subtotal: '4.000',
    total: '4.400',
    items: [ITEMS[0]],
  }), { formatting })
  expect(html).toContain(formatting.formatMoney('-0.400', { symbol: false }))
  expect(html).toContain(formatting.formatMoney('-4.400', { symbol: false }))
})

test('keeps real accounting exception fields off original and copy return receipts', () => {
  const formatting = FORMATTING()
  const input: ProjectedSalePayload = {
    ...chargedSale({
      isReturn: true,
      serviceAmount: '0.400',
      subtotal: '4.000',
      total: '4.400',
      items: [
        { id: 'line-1', itemName: 'Hummus', quantity: '-1', unitPrice: '4.000', discount: '0', total: '-4.000' },
        {
          id: 'line-svc', itemName: 'Service charge', quantity: '-1', unitPrice: '0.400',
          discount: '0', total: '-0.400', lineKind: 'service_charge',
        },
      ],
    }),
    servicePolicyRevision: 1,
    serviceBase: '4.000',
    serviceRemovalId: null,
    servicePostingException: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
    servicePostingEvidenceStatus: 'missing',
    serviceReturnPostingBasis: 'current_income_mapping',
  }
  expect(input).toMatchObject({
    servicePostingException: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
    servicePostingEvidenceStatus: 'missing',
    serviceReturnPostingBasis: 'current_income_mapping',
  })
  for (const copy of [false, true]) {
    const { html, title } = receipt(input, { copy, formatting })
    expect(html.includes('printCopy.mark')).toBe(copy)
    expect(html.split('service.serviceCharge{&quot;rate&quot;:&quot;10%&quot;}')).toHaveLength(2)
    expect(html).not.toContain('Service charge')
    expect(html).toContain('Hummus')
    expect(html).toContain(formatting.formatMoney('-4.000', { symbol: false }))
    expect(html).toContain(formatting.formatMoney('-0.400', { symbol: false }))
    expect(html).toContain(formatting.formatMoney('-4.400', { symbol: false }))
    expect(html + title).not.toContain('SERVICE_CHARGE_ORIGINAL_POSTING_MISSING')
    expect(html + title).not.toContain('current_income_mapping')
    expect(html + title).not.toContain('servicePostingException')
    expect(html + title).not.toContain('servicePostingEvidenceStatus')
    expect(html + title).not.toContain('serviceReturnPostingBasis')
    expect(html + title).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)
  }
})

test('keeps serviceRemovalId and non-split discountReason off original and copy receipts', () => {
  const removalId = '9f3f3c42-4c2f-4b7d-8f91-3e2c7a4d5b61'
  const input: ProjectedSalePayload = {
    ...chargedSale({
      serviceAmount: '0.000',
      serviceRateBps: 1000,
      subtotal: '10.000',
      total: '10.000',
      discountReason: 'Guest complaint',
      items: [ITEMS[0]],
    }),
    servicePolicyRevision: 1,
    serviceBase: '10.000',
    serviceRemovalId: removalId,
    servicePostingException: null,
    servicePostingEvidenceStatus: null,
    serviceReturnPostingBasis: null,
  }
  expect(input).toMatchObject({ serviceRemovalId: removalId, discountReason: 'Guest complaint' })
  for (const copy of [false, true]) {
    const { html, title } = receipt(input, { copy })
    expect(html.includes('printCopy.mark')).toBe(copy)
    expect(html).not.toContain('service.serviceCharge')
    expect(html).not.toContain('Service charge')
    expect(html).toContain('Hummus')
    expect(html).toContain('10.000')
    expect(html + title).not.toContain('Guest complaint')
    expect(html + title).not.toContain(removalId)
    expect(html + title).not.toContain('serviceRemovalId')
    expect(html + title).not.toContain('servicePolicyRevision')
    expect(html + title).not.toContain('serviceBase')
    expect(html + title).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)
  }
})

test('keeps the Arabic receipt on one financial service row with the translated label', () => {
  const { html } = receipt(chargedSale(), {
    locale: 'ar',
    formatting: createPrintFormatting(capturePrintContext({ locale: 'ar', currency: 'KWD' })),
    t: (key, values) => (values ? 'رسوم الخدمة (10%)' : key),
  })
  expect(html).toContain('رسوم الخدمة (10%)')
  expect(html.split('رسوم الخدمة (10%)')).toHaveLength(2)
  expect(html).not.toContain('Service charge')
})
