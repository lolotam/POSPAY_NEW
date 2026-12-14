import { render, screen } from '@testing-library/react'
import { getCurrentPlanPrice } from '@/lib/billing/plan'
import { getDictionary } from '@/components/landing/i18n'
import { getLandingAnnualAmount } from '../annual-plan'
import { OfferCard } from '../OfferCard'

jest.mock('server-only', () => ({}), { virtual: true })
// The cache itself is covered in annual-plan-cache.test.ts; here it passes through.
jest.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }))
jest.mock('@/lib/billing/plan', () => ({ getCurrentPlanPrice: jest.fn() }))

const currentPlan = jest.mocked(getCurrentPlanPrice)

describe.each(['ar', 'en'] as const)('Landing annual offer (%s)', locale => {
  const { offer } = getDictionary(locale)
  const unit = locale === 'ar' ? 'د.ك' : 'KWD'

  it('renders the live KWD amount to the fils and follows a price change', async () => {
    currentPlan.mockResolvedValueOnce({ amount: '50', currency: 'KWD' })
    const view = render(<OfferCard locale={locale} annualAmount={await getLandingAnnualAmount()} />)
    expect(screen.getByText(offer.first)).toBeVisible()
    expect(view.container).toHaveTextContent(`50.000 ${unit}`)
    currentPlan.mockResolvedValueOnce({ amount: '52.075', currency: 'KWD' })
    view.rerender(<OfferCard locale={locale} annualAmount={await getLandingAnnualAmount()} />)
    expect(view.container).toHaveTextContent(`52.075 ${unit}`)
    expect(view.container).not.toHaveTextContent('50.000')
  })

  it('keeps the activation guidance without inventing a price on outage', async () => {
    const error = new Error('Plan unavailable')
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      currentPlan.mockRejectedValueOnce(error)
      const amount = await getLandingAnnualAmount()
      expect(log).toHaveBeenCalledWith('[landing] annual plan unavailable', error)
      expect(amount).toBeNull()
      const view = render(<OfferCard locale={locale} annualAmount={amount} />)
      expect(screen.getByText(offer.secondWithoutAmount)).toBeVisible()
      expect(view.container).not.toHaveTextContent(/\{amount\}|\d+\.\d{3}/)
    } finally {
      log.mockRestore()
    }
  })
})

it.each([
  ['0.000', 'KWD'],
  ['-1', 'KWD'],
  ['2.3456', 'KWD'],
  ['50.000', 'USD'],
  ['invalid', 'KWD'],
])('omits an unsupported plan amount %s %s', async (amount, currency) => {
  currentPlan.mockResolvedValueOnce({ amount, currency })
  await expect(getLandingAnnualAmount()).resolves.toBeNull()
})
