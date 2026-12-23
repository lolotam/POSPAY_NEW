import type { ComponentProps } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import messages from '../../../../messages/en/serviceAppointments.json'
import arMessages from '../../../../messages/ar/serviceAppointments.json'
import { DepositExcess } from '../DepositExcess'
import { depositExcessChoices } from '@/lib/appointments/deposits/excess-choices'

it('requires a choice and exposes only authorised choices', () => {
  const choose = jest.fn()
  render(<NextIntlClientProvider locale="en" messages={{ serviceAppointments: messages }}>
    <DepositExcess amount="0.500" currency="KWD" methods={['credit', 'bank_transfer']} choose={choose} />
  </NextIntlClientProvider>)
  expect(choose).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: 'Cash refund' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Keep as customer credit' }))
  expect(choose).toHaveBeenCalledWith({ amount: '0.500', method: 'credit' })
})

/**
 * Station 4.11 (Carbon round 4, finding 6): the list of the ways is not a
 * constant of the screen. It is computed over the receipts of the deposit and
 * over the money the bill REALLY took: a discount or a redemption of points
 * leaves an excess that the price of the catalogue never showed, and the
 * receipt of the payment link that is left may then be paid back to the link.
 */
const allowed = ['cash', 'credit', 'bank_transfer', 'wamd'] as const

it('offers the bank transfer and the WAMD transfer when a receipt of the payment link is left', () => {
  const methods = depositExcessChoices({
    sources: [{ method: 'online', spendable: '2.000' }],
    applied: '1.500',
    currency: 'KWD',
    payoutAllowed: true,
    allowed,
  })
  render(<NextIntlClientProvider locale="en" messages={{ serviceAppointments: messages }}>
    <DepositExcess amount="0.500" currency="KWD" methods={methods} choose={() => {}} />
  </NextIntlClientProvider>)
  expect(screen.getByRole('button', { name: 'Cash refund' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Keep as customer credit' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Bank transfer refund' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Wamd refund' })).toBeTruthy()
})

it('offers only the cash and the credit when no receipt of the payment link is left', () => {
  const methods = depositExcessChoices({
    sources: [{ method: 'online', spendable: '2.000' }],
    applied: '2.000',
    currency: 'KWD',
    payoutAllowed: true,
    allowed,
  })
  render(<NextIntlClientProvider locale="en" messages={{ serviceAppointments: messages }}>
    <DepositExcess amount="0.000" currency="KWD" methods={methods} choose={() => {}} />
  </NextIntlClientProvider>)
  expect(screen.getByRole('button', { name: 'Cash refund' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Keep as customer credit' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Bank transfer refund' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Wamd refund' })).toBeNull()
})

it('shows the new amount without carrying the old choice across a reopen', () => {
  const choose = jest.fn()
  const view = (amount: string, selected?: 'cash') => (
    <NextIntlClientProvider locale="en" messages={{ serviceAppointments: messages }}>
      <DepositExcess amount={amount} currency="KWD" methods={['cash', 'credit']} selected={selected} choose={choose} />
    </NextIntlClientProvider>
  )
  const { rerender, unmount } = render(view('0.500', 'cash'))
  expect(screen.getByRole('button', { name: 'Cash refund' })).toHaveAttribute('aria-pressed', 'true')
  rerender(view('0.750'))
  expect(screen.getByRole('group', { name: /0.750 KWD/ })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Cash refund' })).toHaveAttribute('aria-pressed', 'false')
  unmount()
  render(view('0.750'))
  expect(screen.getByRole('button', { name: 'Keep as customer credit' })).toHaveAttribute('aria-pressed', 'false')
  expect(choose).not.toHaveBeenCalled()
})

describe('Arabic RTL deposit excess choices', () => {
  const renderArabic = (props: ComponentProps<typeof DepositExcess>) => (
    <div dir="rtl">
      <NextIntlClientProvider locale="ar" messages={{ serviceAppointments: arMessages }}>
        <DepositExcess {...props} />
      </NextIntlClientProvider>
    </div>
  )

  it('renders localized legend, all four choices with touch targets, and click payloads when online spendable remains', () => {
    const choose = jest.fn()
    const methods = depositExcessChoices({
      sources: [{ method: 'online', spendable: '2.000' }],
      applied: '1.500',
      currency: 'KWD',
      payoutAllowed: true,
      allowed,
    })
    render(renderArabic({ amount: '0.500', currency: 'KWD', methods, choose }))
    expect(screen.getByRole('group', { name: 'اختر طريقة تسوية فائض العربون 0.500 KWD' })).toBeVisible()
    const expected: readonly [string, 'cash' | 'credit' | 'bank_transfer' | 'wamd'][] = [
      ['رد نقدي', 'cash'],
      ['الاحتفاظ به كرصيد للعميل', 'credit'],
      ['رد بتحويل بنكي', 'bank_transfer'],
      ['رد عبر ومض', 'wamd'],
    ]
    for (const [label, method] of expected) {
      const button = screen.getByRole('button', { name: label })
      expect(button).toBeVisible()
      expect(button.className).toContain('min-h-[44px]')
      expect(button.className).toContain('min-w-[44px]')
      fireEvent.click(button)
      expect(choose).toHaveBeenCalledWith({ amount: '0.500', method })
    }
    expect(choose).toHaveBeenCalledTimes(4)
  })

  it('omits bank transfer and Wamd when online spendable is 0.000', () => {
    const methods = depositExcessChoices({
      sources: [{ method: 'online', spendable: '0.000' }],
      applied: '0.000',
      currency: 'KWD',
      payoutAllowed: true,
      allowed,
    })
    render(renderArabic({ amount: '0.500', currency: 'KWD', methods, choose: () => {} }))
    expect(screen.getByRole('button', { name: 'رد نقدي' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'الاحتفاظ به كرصيد للعميل' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'رد بتحويل بنكي' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'رد عبر ومض' })).toBeNull()
  })

  it('renders restricted status message when no payout methods are allowed', () => {
    const methods = depositExcessChoices({
      sources: [{ method: 'online', spendable: '2.000' }],
      applied: '1.500',
      currency: 'KWD',
      payoutAllowed: false,
      allowed,
    })
    render(renderArabic({ amount: '0.500', currency: 'KWD', methods, choose: () => {} }))
    expect(screen.getByRole('status')).toHaveTextContent('يتطلب الاختيار صلاحية رد العربون.')
    expect(screen.queryAllByRole('button')).toHaveLength(0)
  })

  it('renders cleared aria-pressed state in Arabic RTL when parent resets selected prop on amount change or reopen', () => {
    const choose = jest.fn()
    const { rerender, unmount } = render(renderArabic({
      amount: '0.500',
      currency: 'KWD',
      methods: ['cash', 'credit'],
      selected: 'cash',
      choose,
    }))
    expect(screen.getByRole('button', { name: 'رد نقدي' })).toHaveAttribute('aria-pressed', 'true')
    rerender(renderArabic({
      amount: '0.750',
      currency: 'KWD',
      methods: ['cash', 'credit'],
      choose,
    }))
    expect(screen.getByRole('group', { name: 'اختر طريقة تسوية فائض العربون 0.750 KWD' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'رد نقدي' })).toHaveAttribute('aria-pressed', 'false')
    unmount()
    render(renderArabic({
      amount: '0.750',
      currency: 'KWD',
      methods: ['cash', 'credit'],
      choose,
    }))
    expect(screen.getByRole('button', { name: 'الاحتفاظ به كرصيد للعميل' })).toHaveAttribute('aria-pressed', 'false')
    expect(choose).not.toHaveBeenCalled()
  })
})
