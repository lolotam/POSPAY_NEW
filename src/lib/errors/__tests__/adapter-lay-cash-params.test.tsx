import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { useErrorDisplay, type ErrorDescriptor } from '../adapter'
import enErrors from '../../../../messages/en/errors.json'
import arErrors from '../../../../messages/ar/errors.json'

function ErrorMessageHarness({ descriptor }: { descriptor: ErrorDescriptor }) {
  const { describe } = useErrorDisplay()
  return <div data-testid="msg">{describe(descriptor)}</div>
}

function renderMessage(descriptor: ErrorDescriptor, locale: 'en' | 'ar'): string {
  renderWithIntl(<ErrorMessageHarness descriptor={descriptor} />, { locale })
  return screen.getByTestId('msg').textContent ?? ''
}

describe('useErrorDisplay lay-cash parameterised and static codes', () => {
  it('formats AMOUNT_OVER_OUTSTANDING with amount in en', () => {
    const descriptor: ErrorDescriptor = {
      code: 'AMOUNT_OVER_OUTSTANDING',
      params: { amount: '12.500' },
    }
    expect(renderMessage(descriptor, 'en')).toBe('The maximum payment is 12.500.')
  })

  it('formats AMOUNT_OVER_OUTSTANDING with amount in ar', () => {
    const descriptor: ErrorDescriptor = {
      code: 'AMOUNT_OVER_OUTSTANDING',
      params: { amount: '12.500' },
    }
    expect(renderMessage(descriptor, 'ar')).toBe('الحد الأقصى لمبلغ الدفع هو 12.500.')
  })

  it.each<[string, ErrorDescriptor]>([
    ['missing params', { code: 'AMOUNT_OVER_OUTSTANDING' }],
    ['empty amount', { code: 'AMOUNT_OVER_OUTSTANDING', params: { amount: '' } }],
  ])('falls back to codes.AMOUNT_OVER_OUTSTANDING for %s (en)', (_label, descriptor) => {
    expect(renderMessage(descriptor, 'en')).toBe(enErrors.codes.AMOUNT_OVER_OUTSTANDING)
  })

  it.each<[string, ErrorDescriptor]>([
    ['missing params', { code: 'AMOUNT_OVER_OUTSTANDING' }],
    ['empty amount', { code: 'AMOUNT_OVER_OUTSTANDING', params: { amount: '' } }],
  ])('falls back to codes.AMOUNT_OVER_OUTSTANDING for %s (ar)', (_label, descriptor) => {
    expect(renderMessage(descriptor, 'ar')).toBe(arErrors.codes.AMOUNT_OVER_OUTSTANDING)
  })

  it('formats LAYAWAY_DEPOSIT_TOO_LOW with amount in en', () => {
    const descriptor: ErrorDescriptor = {
      code: 'LAYAWAY_DEPOSIT_TOO_LOW',
      params: { amount: '5.000' },
    }
    expect(renderMessage(descriptor, 'en')).toBe('The minimum deposit is 5.000.')
  })

  it('formats LAYAWAY_DEPOSIT_TOO_LOW with amount in ar', () => {
    const descriptor: ErrorDescriptor = {
      code: 'LAYAWAY_DEPOSIT_TOO_LOW',
      params: { amount: '5.000' },
    }
    expect(renderMessage(descriptor, 'ar')).toBe('الحد الأدنى للدفعة المقدمة هو 5.000.')
  })

  it.each<[string, ErrorDescriptor]>([
    ['missing params', { code: 'LAYAWAY_DEPOSIT_TOO_LOW' }],
    ['empty amount', { code: 'LAYAWAY_DEPOSIT_TOO_LOW', params: { amount: '' } }],
  ])('falls back to codes.LAYAWAY_DEPOSIT_TOO_LOW for %s (en)', (_label, descriptor) => {
    expect(renderMessage(descriptor, 'en')).toBe(enErrors.codes.LAYAWAY_DEPOSIT_TOO_LOW)
  })

  it.each<[string, ErrorDescriptor]>([
    ['missing params', { code: 'LAYAWAY_DEPOSIT_TOO_LOW' }],
    ['empty amount', { code: 'LAYAWAY_DEPOSIT_TOO_LOW', params: { amount: '' } }],
  ])('falls back to codes.LAYAWAY_DEPOSIT_TOO_LOW for %s (ar)', (_label, descriptor) => {
    expect(renderMessage(descriptor, 'ar')).toBe(arErrors.codes.LAYAWAY_DEPOSIT_TOO_LOW)
  })

  it.each([
    'CASH_INVOICE_DIRECT_ONLY',
    'PAYMENT_CLASSIFICATION_INVALID',
    'PAYMENT_AMOUNTS_INVALID',
  ] as const)('renders exact en codes.%s string', (code) => {
    expect(renderMessage({ code }, 'en')).toBe(enErrors.codes[code])
  })

  it.each([
    'CASH_INVOICE_DIRECT_ONLY',
    'PAYMENT_CLASSIFICATION_INVALID',
    'PAYMENT_AMOUNTS_INVALID',
  ] as const)('renders exact ar codes.%s string', (code) => {
    expect(renderMessage({ code }, 'ar')).toBe(arErrors.codes[code])
  })
})
