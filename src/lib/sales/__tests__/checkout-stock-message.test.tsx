import { screen } from '@testing-library/react'
import { useTranslations } from 'next-intl'
import { useFormatting } from '@/hooks/useFormatting'
import { renderWithIntl } from '@/test-utils/intl'
import { checkoutStockMessage } from '../checkout-stock-message'

function ErrorText({ message }: { message: string }) {
  const t = useTranslations('posCheckout.posPage')
  const formatting = useFormatting()
  return (
    <div role="alert">{checkoutStockMessage(
      message,
      ({ name, requested, available }) => t('insufficientStockLine', {
        name,
        requested: formatting.formatQuantity(requested),
        available: formatting.formatQuantity(available),
      }),
      () => t('insufficientStock'),
      (lines) => new Intl.ListFormat(formatting.context.locale).format(lines),
    )}</div>
  )
}

it.each([
  ['en', 'Insufficient stock for Coffee. Requested 1,200, available 19.'],
  ['ar', 'المخزون غير كافٍ للصنف Coffee. المطلوب 1,200 والمتاح 19.'],
] as const)('shows a localized checkout error with Latin digits in %s', (locale, text) => {
  renderWithIntl(<ErrorText message="Insufficient stock: Coffee (need: 1200, have: 19)" />, { locale })
  expect(screen.getByRole('alert')).toHaveTextContent(text)
})

it('preserves an unrelated checkout refusal', () => {
  expect(checkoutStockMessage('Unrelated error', jest.fn(), jest.fn(), jest.fn())).toBe('Unrelated error')
})

it.each([
  ['en', 'Insufficient stock for Coffee. Requested 2, available 1. and Insufficient stock for Tea. Requested 3, available 0.'],
  ['ar', 'المخزون غير كافٍ للصنف Coffee. المطلوب 2 والمتاح 1. والمخزون غير كافٍ للصنف Tea. المطلوب 3 والمتاح 0.'],
] as const)('lists every short item of the sales refusal "for:" in %s (2.7-gap item 5)', (locale, text) => {
  renderWithIntl(<ErrorText message="Insufficient stock for: Coffee (need: 2, have: 1), Tea (need: 3, have: 0)" />, { locale })
  expect(screen.getByRole('alert').textContent?.replace(/\s+/g, ' ')).toBe(text)
})

it('shows the generic sentence when the stock refusal cannot be read (2.7-gap item 5)', () => {
  const generic = jest.fn(() => 'GENERIC')
  expect(checkoutStockMessage('Insufficient stock: something new', jest.fn(), generic, jest.fn())).toBe('GENERIC')
})

it('has no reader for the retired "requested … available" wording (2.7-gap item 5)', () => {
  const formatLine = jest.fn(() => 'LINE')
  checkoutStockMessage('Insufficient stock for Coffee: requested 2, available 1', formatLine, jest.fn(() => 'GENERIC'), jest.fn())
  expect(formatLine).not.toHaveBeenCalled()
})
