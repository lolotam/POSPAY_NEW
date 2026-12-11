import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NextIntlClientProvider } from 'next-intl'
import messages from '../../../../messages/en/common.json'
import arabicMessages from '../../../../messages/ar/common.json'
import { OnlinePaymentLink } from '@/components/sales/OnlinePaymentLink'

// jsdom has no performance timeline, and the floating parts of the interface
// ask for it when they are placed.
if (typeof performance !== 'undefined' && typeof performance.getEntriesByType !== 'function') {
  Object.defineProperty(performance, 'getEntriesByType', {
    writable: true,
    value: () => [],
  })
}

jest.mock('@/components/ui/toast', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
  },
}))

/** The link that is open on the screen of the sale. */
const LINK = {
  id: '11111111-1111-4111-8111-111111111111',
  provider: 'myfatoorah',
  orderRef: 'S-11111111-aaaaaaaaaaaa',
  status: 'pending',
  amount: '100.000',
  currency: 'KWD',
  url: 'https://pay.example.com/invoice/5001',
  createdAt: '2026-01-01T00:00:00Z',
  expiresAt: '2026-01-02T00:00:00Z',
}

/** A row that waits for a person. */
const REVIEW = {
  id: '22222222-2222-4222-8222-222222222222',
  status: 'needs_review',
  reason: 'The customer paid a link that was closed',
  amount: '100.000',
  currency: 'KWD',
  createdAt: '2026-01-01T00:00:00Z',
}

describe('the online payment link of a sale', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return { ok: true, status: 200, json: async () => ({ status: 'pending' }) } as Response
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          providers: [{ provider: 'myfatoorah', label: 'MyFatoorah', configured: true }],
          link: LINK,
          review: [REVIEW],
        }),
      } as Response
    })
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  function renderTheLink() {
    return render(
      <NextIntlClientProvider locale="en" messages={{ common: messages }}>
        <OnlinePaymentLink saleId="sale-1" outstandingLabel="100.000" canPay />
      </NextIntlClientProvider>,
    )
  }

  it('asks about the link that is on the screen, by name', async () => {
    const user = userEvent.setup({ delay: null })
    renderTheLink()

    // The link of the sale is on the screen.
    await screen.findByText('Waiting for the customer')

    await user.click(screen.getByRole('button', { name: /Check status/ }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/sales/sale-1/payment-link/check',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ linkId: LINK.id }),
        }),
      )
    })
  })

  it('asks about a row that waits for a person, by name', async () => {
    const user = userEvent.setup({ delay: null })
    renderTheLink()

    await screen.findByText('Needs review')

    await user.click(screen.getByRole('button', { name: /Check this payment/ }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/sales/sale-1/payment-link/check',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ linkId: REVIEW.id }),
        }),
      )
    })
  })

  // Station QA: the screen answers with its own words, chosen by the stable code
  // of the refusal. The sentence the server wrote for its log is never shown.
  function refuseCreate(payload: Record<string, unknown>) {
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return { ok: false, status: 400, json: async () => payload } as Response
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          providers: [{ provider: 'myfatoorah', label: 'MyFatoorah', configured: true }],
          link: null,
          review: [],
        }),
      } as Response
    })
  }

  it.each([
    ['AMOUNT_OVER_OUTSTANDING', 'Maximum payment is 5.000.'],
    ['SALE_NOT_PAYABLE', 'This invoice cannot receive an online payment.'],
    ['INVALID_AMOUNT', 'Enter a valid positive amount.'],
  ])('shows the words of the screen for the code %s', async (code, expected) => {
    const user = userEvent.setup({ delay: null })
    refuseCreate({
      code,
      outstanding: '5.000',
      // The sentence of the server, for its log and not for the cashier.
      error: 'amount 9.000 exceeds the outstanding 5.000 of sale-1',
    })
    renderTheLink()

    const create = await screen.findByRole('button', { name: 'Create payment link' })
    await waitFor(() => expect(create).toBeEnabled())
    await user.click(create)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(expected)
    expect(alert).not.toHaveTextContent('exceeds the outstanding')
  })

  it('keeps its own sentence when the refusal carries no code it knows', async () => {
    const user = userEvent.setup({ delay: null })
    refuseCreate({ error: 'something went wrong in the connector' })
    renderTheLink()

    const create = await screen.findByRole('button', { name: 'Create payment link' })
    await waitFor(() => expect(create).toBeEnabled())
    await user.click(create)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('The payment link could not be created')
    expect(alert).not.toHaveTextContent('something went wrong')
  })

  it('says the refusal in Arabic when the screen is Arabic', async () => {
    const user = userEvent.setup({ delay: null })
    refuseCreate({ code: 'AMOUNT_OVER_OUTSTANDING', outstanding: '5.000', error: 'exceeds outstanding' })
    render(
      <NextIntlClientProvider locale="ar" messages={{ common: arabicMessages }}>
        <OnlinePaymentLink saleId="sale-1" outstandingLabel="5.000" canPay />
      </NextIntlClientProvider>,
    )

    const create = await screen.findByRole('button', { name: 'إنشاء رابط الدفع' })
    await waitFor(() => expect(create).toBeEnabled())
    await user.click(create)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('الحد الأقصى لمبلغ الدفع هو 5.000.')
  })
})
