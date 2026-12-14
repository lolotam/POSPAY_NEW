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
      (lines) => lines.join(' '),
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
