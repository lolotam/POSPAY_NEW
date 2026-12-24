import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  DeliveryQuote,
  type DeliveryConfirmBody,
  type DeliveryQuoteArea,
  type DeliveryQuoteData,
  type DeliveryQuoteOrder,
  type DeliveryQuoteValue,
} from '@/components/pos/DeliveryQuote'

jest.mock('@/hooks/usePermission', () => ({
  useResolvedPermission: jest.fn(),
  usePermissionsPending: jest.fn(),
  useCanOverrideDelivery: () => true,
}))

import { usePermissionsPending, useResolvedPermission } from '@/hooks/usePermission'

const allowedMock = useResolvedPermission as unknown as jest.Mock
const pendingMock = usePermissionsPending as unknown as jest.Mock

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  global.CSS = {
    ...(global.CSS || {}),
    supports: () => false,
  } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
})

const AREA_SALMIYA = {
  id: '11111111-1111-4111-8111-111111111111',
  nameAr: 'السالمية',
  nameEn: 'Salmiya',
  fee: '0.750',
  minimumOrder: '3.000',
  freeDeliveryFrom: '8.000',
}
const AREA_HAWALLY = {
  id: '22222222-2222-4222-8222-222222222222',
  nameAr: 'حولي',
  nameEn: 'Hawally',
  fee: '1.250',
  minimumOrder: '4.000',
  freeDeliveryFrom: null,
}

function makeQuote(overrides: Partial<DeliveryQuoteData> = {}): DeliveryQuoteData {
  return {
    outcome: 'ELIGIBLE',
    code: null,
    policyMode: 'governed',
    policyRevision: 3,
    currency: 'KWD',
    eligibleAmount: '6.000',
    minimum: '3.000',
    shortfall: null,
    baseFee: '0.750',
    freeDeliveryFrom: '8.000',
    ordinaryFee: '0.750',
    deliveryFee: '0.750',
    amountDue: '6.750',
    areaId: AREA_SALMIYA.id,
    areaNameAr: 'السالمية',
    areaNameEn: 'Salmiya',
    quoteFingerprint: 'a'.repeat(64),
    timeZone: 'Asia/Kuwait',
    cutoffLocal: '22:30',
    closingLocal: '23:00',
    exceptions: [],
    ...overrides,
  }
}

const MANUAL_QUOTE = makeQuote({
  policyMode: 'manual',
  policyRevision: null,
  baseFee: null,
  freeDeliveryFrom: null,
  ordinaryFee: null,
  minimum: null,
  shortfall: null,
  deliveryFee: '1.500',
  amountDue: '7.500',
  areaId: null,
  areaNameAr: null,
  areaNameEn: null,
})

const EMPTY_DRAFT: DeliveryQuoteValue = {
  deliveryAddress: '',
  deliveryPhone: '',
  deliveryFee: '',
  deliveryAreaId: null,
  deliveryAreaName: '',
}

const ADDRESS_DRAFT: DeliveryQuoteValue = {
  deliveryAddress: 'Block 2, Street 4',
  deliveryPhone: '00123456',
  deliveryFee: '',
  deliveryAreaId: null,
  deliveryAreaName: '',
}

const MANUAL_QUOTE_INITIAL: DeliveryQuoteValue = {
  ...ADDRESS_DRAFT,
  deliveryFee: '1.500',
}

function draftOrder(overrides: Partial<DeliveryQuoteOrder> = {}): DeliveryQuoteOrder {
  const base: DeliveryQuoteOrder = {
    id: 'order-1',
    updatedAt: '2026-12-20T12:00:00.000Z',
    deliveryPolicyState: 'draft',
    deliveryFee: null,
    deliveryAddress: 'Block 2, Street 4',
    deliveryPhone: '00123456',
    deliveryNotes: null,
    deliveryAreaId: null,
    deliveryAreaName: null,
    deliveryTerms: null,
  }
  return { ...base, ...overrides }
}

type QuoteProps = Omit<
  React.ComponentProps<typeof DeliveryQuote>,
  'currency' | 'value' | 'onChange'
> & {
  initial?: DeliveryQuoteValue
  onChangeSpy?: (value: DeliveryQuoteValue) => void
}

function StatefulQuote({ initial, onChangeSpy, ...props }: QuoteProps) {
  const [value, setValue] = useState<DeliveryQuoteValue>(initial ?? EMPTY_DRAFT)
  return (
    <DeliveryQuote
      {...props}
      currency="KWD"
      value={value}
      onChange={(next) => {
        setValue(next)
        onChangeSpy?.(next)
      }}
    />
  )
}

function renderQuote(props: Partial<QuoteProps> = {}, locale: 'en' | 'ar' = 'en') {
  return renderWithIntl(<StatefulQuote {...props} />, { locale })
}

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as unknown as Response
}

type MockReply = { ok?: boolean; status?: number; body: unknown }

function replyResponse(reply: MockReply): Response {
  const status = reply.status ?? (reply.ok === false ? 500 : 200)
  const ok = reply.ok ?? (status >= 200 && status < 300)
  return jsonResponse(reply.body, ok, status)
}

const fetchMock = jest.fn()
const originalFetch = global.fetch

beforeEach(() => {
  fetchMock.mockReset()
  allowedMock.mockReset()
  pendingMock.mockReset()
  allowedMock.mockReturnValue(true)
  pendingMock.mockReturnValue(false)
  global.fetch = fetchMock as unknown as typeof fetch
})

afterEach(() => {
  global.fetch = originalFetch
})

function quoteRequests(): Array<Record<string, unknown>> {
  return (fetchMock.mock.calls as Array<[unknown, RequestInit | undefined]>)
    .filter(([url]) => String(url).includes('/delivery-quote'))
    .map(([, init]) => JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>)
}

function areaRequests(): string[] {
  return (fetchMock.mock.calls as Array<[unknown]>)
    .map(([url]) => String(url))
    .filter((url) => url.includes('/delivery-areas'))
}

function mockDeliveryRoutes(options: {
  mode?: 'governed' | 'manual'
  areas?: DeliveryQuoteArea[]
  quote?: (body: Record<string, unknown>, index: number) => MockReply
} = {}) {
  const mode = options.mode ?? 'governed'
  const areas = options.areas ?? (mode === 'governed' ? [AREA_SALMIYA, AREA_HAWALLY] : [])
  let quoteIndex = 0
  fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/delivery-areas')) {
      return jsonResponse({
        branchId: 'branch-1',
        currency: 'KWD',
        timeZone: 'Asia/Kuwait',
        policyMode: mode,
        policyRevision: mode === 'governed' ? 3 : null,
        areas,
      })
    }
    if (url.includes('/delivery-quote')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      const reply = options.quote ? options.quote(body, quoteIndex) : { body: mode === 'manual' ? MANUAL_QUOTE : makeQuote() }
      quoteIndex += 1
      return replyResponse(reply)
    }
    throw new Error('Unexpected fetch: ' + url)
  })
}

describe('DeliveryQuote', () => {
  it('shows governed area selection, hides the manual fee, and confirms the quoted charge', async () => {
    const user = userEvent.setup({ delay: null })
    const onPolicyModeChange = jest.fn()
    const onQuoteChange = jest.fn()
    const onConfirmDelivery = jest.fn(async (_body: DeliveryConfirmBody) => ({ id: 'order-1' }))
    const quote = makeQuote()
    mockDeliveryRoutes({ quote: () => ({ body: quote }) })

    renderQuote({
      orderId: 'order-1',
      order: draftOrder(),
      initial: ADDRESS_DRAFT,
      onPolicyModeChange,
      onQuoteChange,
      onConfirmDelivery,
    })

    await waitFor(() => expect(areaRequests()).toHaveLength(1))
    expect(onPolicyModeChange).toHaveBeenCalledWith('governed')
    expect(screen.queryByLabelText('Delivery fee')).toBeNull()
    expect(screen.getByText('Choose a delivery area to see the fee')).toBeInTheDocument()
    // A saved draft never opens a speculative manual quote before an area is chosen.
    expect(quoteRequests()).toHaveLength(0)
    expect(screen.getByTestId('delivery-quote-confirm')).toBeDisabled()

    await user.click(screen.getByRole('combobox', { name: 'Delivery area' }))
    await user.click(await screen.findByRole('option', { name: 'Salmiya' }))

    await waitFor(() => expect(quoteRequests()).toHaveLength(1))
    expect(quoteRequests()[0]).toMatchObject({
      orderId: 'order-1',
      destination: {
        areaId: AREA_SALMIYA.id,
        areaName: null,
        address: 'Block 2, Street 4',
        phone: '00123456',
        notes: null,
      },
      manualFee: null,
    })
    await waitFor(() =>
      expect(screen.getByTestId('delivery-quote-estimated-fee')).toHaveTextContent('0.750'),
    )
    expect(screen.getByTestId('delivery-quote-estimated-total')).toHaveTextContent('6.750')
    expect(onQuoteChange).toHaveBeenLastCalledWith(quote)
    await waitFor(() => expect(screen.getByTestId('delivery-quote-confirm')).toBeEnabled())

    await user.click(screen.getByTestId('delivery-quote-confirm'))
    await waitFor(() => expect(onConfirmDelivery).toHaveBeenCalledTimes(1))
    expect(onConfirmDelivery).toHaveBeenCalledWith({
      expectedUpdatedAt: '2026-12-20T12:00:00.000Z',
      destination: {
        areaId: AREA_SALMIYA.id,
        areaName: null,
        address: 'Block 2, Street 4',
        phone: '00123456',
        notes: null,
      },
      quotationFingerprint: quote.quoteFingerprint,
      reviewedDeliveryFee: '0.750',
    })
  })

  it('confirms an exception against the saved quote and reviewed final fee', async () => {
    const user = userEvent.setup()
    const quote = makeQuote({ exceptionReview: { required: [], totalBeforeDelivery: '6.000' } })
    mockDeliveryRoutes({ quote: () => ({ body: quote }) })
    const onConfirmDelivery = jest.fn().mockResolvedValue({ id: 'order-1' })
    renderQuote({ orderId: 'order-1', order: draftOrder(), onConfirmDelivery,
      initial: { ...ADDRESS_DRAFT, deliveryAreaId: AREA_SALMIYA.id } })
    await user.click(await screen.findByRole('button', { name: 'Review exception' }))
    await user.click(await screen.findByRole('checkbox', { name: 'Change delivery fee' }))
    await user.type(screen.getByLabelText('Replacement fee'), '0.250')
    await user.type(screen.getByLabelText('Reason for exception'), 'Approved')
    await user.click(screen.getByRole('button', { name: 'Confirm exception' }))
    expect(onConfirmDelivery).toHaveBeenCalledWith(expect.objectContaining({
      expectedUpdatedAt: draftOrder().updatedAt, quotationFingerprint: quote.quoteFingerprint,
      reviewedDeliveryFee: '0.250', exception: { types: ['FEE_CHANGE'], reason: 'Approved', newFee: '0.250' },
    }))
  })

  it('moves from the estimated amounts to the confirmed amounts once acceptance lands', async () => {
    const quote = makeQuote()
    mockDeliveryRoutes({ quote: () => ({ body: quote }) })
    const props = {
      orderId: 'order-1',
      initial: { ...ADDRESS_DRAFT, deliveryAreaId: AREA_SALMIYA.id },
      onConfirmDelivery: jest.fn(async () => ({ id: 'order-1' })),
    }
    const view = renderWithIntl(<StatefulQuote {...props} order={draftOrder()} />, { locale: 'en' })

    await waitFor(() =>
      expect(screen.getByTestId('delivery-quote-estimated-fee')).toHaveTextContent('0.750'),
    )
    expect(screen.getByTestId('delivery-quote-estimated-total')).toHaveTextContent('6.750')
    expect(screen.queryByTestId('delivery-quote-confirmed')).toBeNull()

    view.rerender(
      <StatefulQuote
        {...props}
        order={draftOrder({
          deliveryPolicyState: 'accepted',
          deliveryFee: '0.750',
          deliveryTerms: {
            state: 'accepted',
            deliveryFee: '0.750',
            amountDue: '6.750',
            eligibleAmount: '6.000',
          },
        })}
      />,
    )

    await waitFor(() => expect(screen.getByTestId('delivery-quote-confirmed')).toBeInTheDocument())
    expect(screen.getByTestId('delivery-quote-confirmed-fee')).toHaveTextContent('0.750')
    expect(screen.getByTestId('delivery-quote-confirmed-total')).toHaveTextContent('6.750')
    expect(screen.queryByTestId('delivery-quote-estimated-fee')).toBeNull()
    expect(screen.queryByTestId('delivery-quote-confirm')).toBeNull()
    expect(screen.queryByRole('combobox')).toBeNull()
  })

  it('renders confirmed manual terms without a total line or any branch read', async () => {
    mockDeliveryRoutes({ mode: 'manual' })
    renderQuote({
      order: draftOrder({
        deliveryPolicyState: 'manual',
        deliveryFee: '2.000',
        deliveryTerms: {
          state: 'manual',
          deliveryFee: '2.000',
          amountDue: null,
          eligibleAmount: null,
        },
      }),
    })

    expect(await screen.findByTestId('delivery-quote-confirmed')).toBeInTheDocument()
    expect(screen.getByTestId('delivery-quote-confirmed-fee')).toHaveTextContent('2.000')
    expect(screen.queryByTestId('delivery-quote-confirmed-total')).toBeNull()
    expect(screen.queryByLabelText('Delivery fee')).toBeNull()
    expect(areaRequests()).toHaveLength(0)
    expect(quoteRequests()).toHaveLength(0)
  })

  it('resolves manual mode from the branch read and shows the manual fee field and quote', async () => {
    const onPolicyModeChange = jest.fn()
    const onQuoteChange = jest.fn()
    const secondQuote = makeQuote({
      ...MANUAL_QUOTE,
      deliveryFee: '2.000',
      amountDue: '8.000',
      quoteFingerprint: 'b'.repeat(64),
    })
    mockDeliveryRoutes({
      mode: 'manual',
      quote: (body) => ({ body: body.manualFee === '2.000' ? secondQuote : MANUAL_QUOTE }),
    })

    renderQuote({
      branchId: 'branch-1',
      posOpeningEntryId: 'shift-1',
      quoteItems: [{ itemId: 'item-1', quantity: 4, modifiers: [{ id: 'mod-1' }], notes: 'No onions' }],
      discountType: 'fixed',
      discountValue: '1.000',
      initial: { ...ADDRESS_DRAFT, deliveryFee: '1.500' },
      onPolicyModeChange,
      onQuoteChange,
    })

    await waitFor(() => expect(areaRequests()).toHaveLength(1))
    await waitFor(() => expect(quoteRequests()).toHaveLength(1))
    expect(onPolicyModeChange).toHaveBeenCalledWith('manual')
    expect(screen.queryByRole('combobox', { name: 'Delivery area' })).toBeNull()
    const fee = screen.getByLabelText('Delivery fee')
    expect(fee).toHaveValue('1.500')
    expect(quoteRequests()[0]).toEqual({
      branchId: 'branch-1',
      posOpeningEntryId: 'shift-1',
      destination: {
        areaId: null,
        areaName: null,
        address: 'Block 2, Street 4',
        phone: '00123456',
        notes: null,
      },
      manualFee: '1.500',
      discountType: 'fixed',
      discountValue: '1.000',
      items: [{ itemId: 'item-1', quantity: 4, modifiers: [{ id: 'mod-1' }], notes: 'No onions' }],
    })
    await waitFor(() =>
      expect(screen.getByTestId('delivery-quote-estimated-fee')).toHaveTextContent('1.500'),
    )
    expect(screen.getByTestId('delivery-quote-estimated-total')).toHaveTextContent('7.500')
    expect(onQuoteChange).toHaveBeenLastCalledWith(MANUAL_QUOTE)

    fireEvent.change(fee, { target: { value: '2.000' } })
    await waitFor(() => expect(quoteRequests()).toHaveLength(2))
    expect(quoteRequests()[1].manualFee).toBe('2.000')
    await waitFor(() =>
      expect(screen.getByTestId('delivery-quote-estimated-fee')).toHaveTextContent('2.000'),
    )
    expect(screen.getByTestId('delivery-quote-estimated-total')).toHaveTextContent('8.000')
  })

  it('marks an invalid manual fee without sending a quotation', async () => {
    mockDeliveryRoutes({ mode: 'manual' })
    renderQuote({
      branchId: 'branch-1',
      quoteItems: [{ itemId: 'item-1', quantity: 1 }],
      initial: { ...ADDRESS_DRAFT, deliveryFee: 'abc' },
    })

    await waitFor(() => expect(areaRequests()).toHaveLength(1))
    expect(await screen.findByText('Enter a valid delivery fee')).toBeInTheDocument()
    expect(quoteRequests()).toHaveLength(0)
    const fee = screen.getByLabelText('Delivery fee')
    expect(fee).toHaveAttribute('aria-invalid', 'true')

    fireEvent.change(fee, { target: { value: '1.500' } })
    await waitFor(() => expect(quoteRequests()).toHaveLength(1))
    expect(quoteRequests()[0].manualFee).toBe('1.500')
    expect(screen.queryByText('Enter a valid delivery fee')).toBeNull()
  })

  it('fills the destination from the customer and keeps typed values the customer lacks', async () => {
    const user = userEvent.setup({ delay: null })
    const onChangeSpy = jest.fn()
    mockDeliveryRoutes({ mode: 'manual' })
    renderQuote({
      customer: { phone: '99999999', address: 'Customer Block 5' },
      initial: EMPTY_DRAFT,
      onChangeSpy,
    })

    await user.click(await screen.findByRole('button', { name: 'Use customer details' }))
    expect(screen.getByLabelText('Delivery address')).toHaveValue('Customer Block 5')
    expect(screen.getByLabelText('Delivery phone')).toHaveValue('99999999')
    expect(onChangeSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        deliveryAddress: 'Customer Block 5',
        deliveryPhone: '99999999',
      }),
    )
  })

  it('keeps a typed address when the customer carries only a phone number', async () => {
    const user = userEvent.setup({ delay: null })
    const onChangeSpy = jest.fn()
    mockDeliveryRoutes({ mode: 'manual' })
    renderQuote({
      customer: { phone: '88888888', address: null },
      initial: { ...ADDRESS_DRAFT, deliveryAddress: 'Typed Address' },
      onChangeSpy,
    })

    await user.click(await screen.findByRole('button', { name: 'Use customer details' }))
    expect(screen.getByLabelText('Delivery address')).toHaveValue('Typed Address')
    expect(screen.getByLabelText('Delivery phone')).toHaveValue('88888888')
    expect(onChangeSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ deliveryAddress: 'Typed Address', deliveryPhone: '88888888' }),
    )
  })

  it('hides the customer shortcut when the customer has no destination details', async () => {
    mockDeliveryRoutes({ mode: 'manual' })
    renderQuote({ customer: { phone: null, address: null }, initial: EMPTY_DRAFT })
    await waitFor(() => expect(areaRequests()).toHaveLength(1))
    expect(screen.queryByRole('button', { name: 'Use customer details' })).toBeNull()
  })

  it('clears the quote while another area is quoted and ignores stale responses', async () => {
    const user = userEvent.setup({ delay: null })
    const pending: Array<(response: Response) => void> = []
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/delivery-areas')) {
        return Promise.resolve(jsonResponse({
          branchId: 'branch-1',
          currency: 'KWD',
          timeZone: 'Asia/Kuwait',
          policyMode: 'governed',
          policyRevision: 3,
          areas: [AREA_SALMIYA, AREA_HAWALLY],
        }))
      }
      if (url.includes('/delivery-quote')) {
        return new Promise<Response>((resolve) => {
          pending.push(resolve)
        })
      }
      return Promise.reject(new Error('Unexpected fetch: ' + url))
    })
    const onQuoteChange = jest.fn()
    renderQuote({
      orderId: 'order-1',
      order: draftOrder(),
      initial: ADDRESS_DRAFT,
      onQuoteChange,
    })

    await waitFor(() => expect(areaRequests()).toHaveLength(1))
    await user.click(screen.getByRole('combobox', { name: 'Delivery area' }))
    await user.click(await screen.findByRole('option', { name: 'Salmiya' }))
    await waitFor(() => expect(pending).toHaveLength(1))
    expect(quoteRequests()[0]).toMatchObject({ destination: { areaId: AREA_SALMIYA.id } })

    await user.click(screen.getByRole('combobox', { name: 'Delivery area' }))
    await user.click(await screen.findByRole('option', { name: 'Hawally' }))
    await waitFor(() => expect(pending).toHaveLength(2))
    expect(quoteRequests()[1]).toMatchObject({ destination: { areaId: AREA_HAWALLY.id } })
    expect(screen.getByText('Calculating the delivery fee')).toBeInTheDocument()
    expect(screen.queryByTestId('delivery-quote-estimated-fee')).toBeNull()

    const hawally = makeQuote({
      areaId: AREA_HAWALLY.id,
      areaNameAr: 'حولي',
      areaNameEn: 'Hawally',
      baseFee: '1.250',
      ordinaryFee: '1.250',
      deliveryFee: '1.250',
      amountDue: '7.250',
      quoteFingerprint: '2'.repeat(64),
    })
    await act(async () => {
      pending[1](jsonResponse(hawally))
    })
    await waitFor(() =>
      expect(screen.getByTestId('delivery-quote-estimated-fee')).toHaveTextContent('1.250'),
    )
    expect(screen.getByTestId('delivery-quote-estimated-total')).toHaveTextContent('7.250')
    expect(onQuoteChange).toHaveBeenLastCalledWith(hawally)

    // The older Salmiya answer arrives late and must not replace the Hawally quote.
    const salmiya = makeQuote()
    await act(async () => {
      pending[0](jsonResponse(salmiya))
    })
    expect(screen.getByTestId('delivery-quote-estimated-fee')).toHaveTextContent('1.250')
    expect(screen.getByTestId('delivery-quote-estimated-total')).toHaveTextContent('7.250')
    expect(onQuoteChange).not.toHaveBeenCalledWith(salmiya)
  })

  it('shows a failed quotation with retry and recovers on the next answer', async () => {
    const user = userEvent.setup({ delay: null })
    let attempt = 0
    mockDeliveryRoutes({
      mode: 'manual',
      quote: () => {
        attempt += 1
        if (attempt === 1) return { ok: false, status: 500, body: { error: 'Failed' } }
        return { body: MANUAL_QUOTE }
      },
    })
    const onQuoteChange = jest.fn()
    renderQuote({
      branchId: 'branch-1',
      quoteItems: [{ itemId: 'item-1', quantity: 1 }],
      initial: MANUAL_QUOTE_INITIAL,
      onQuoteChange,
    })

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not calculate the delivery fee')
    expect(onQuoteChange).toHaveBeenLastCalledWith(null)

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() =>
      expect(screen.getByTestId('delivery-quote-estimated-fee')).toHaveTextContent('1.500'),
    )
    expect(screen.queryByRole('alert')).toBeNull()
    expect(onQuoteChange).toHaveBeenLastCalledWith(MANUAL_QUOTE)
  })

  it('treats an unreadable quotation response as a failure', async () => {
    mockDeliveryRoutes({ quote: () => ({ body: { outcome: 'ELIGIBLE' } }) })
    const onQuoteChange = jest.fn()
    renderQuote({
      orderId: 'order-1',
      order: draftOrder(),
      initial: { ...ADDRESS_DRAFT, deliveryAreaId: AREA_SALMIYA.id },
      onQuoteChange,
    })

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not calculate the delivery fee')
    expect(onQuoteChange).toHaveBeenLastCalledWith(null)
    expect(screen.queryByTestId('delivery-quote-estimated-fee')).toBeNull()
  })

  it('translates a refused quotation with its minimum and shortfall', async () => {
    const refusal = makeQuote({
      outcome: 'REJECTED',
      code: 'DELIVERY_MINIMUM_NOT_MET',
      minimum: '3.000',
      shortfall: '0.500',
      baseFee: null,
      freeDeliveryFrom: null,
      ordinaryFee: null,
      deliveryFee: null,
      amountDue: null,
      quoteFingerprint: '3'.repeat(64),
    })
    mockDeliveryRoutes({ quote: () => ({ body: refusal }) })
    const onQuoteChange = jest.fn()
    renderQuote({
      orderId: 'order-1',
      order: draftOrder(),
      initial: { ...ADDRESS_DRAFT, deliveryAreaId: AREA_SALMIYA.id },
      onConfirmDelivery: jest.fn(),
      onQuoteChange,
    })

    const alert = await screen.findByTestId('delivery-quote-refusal')
    expect(alert).toHaveTextContent('The order does not meet the minimum order amount.')
    expect(alert).toHaveTextContent('Minimum order')
    expect(alert).toHaveTextContent('3.000')
    expect(alert).toHaveTextContent('Shortfall')
    expect(alert).toHaveTextContent('0.500')
    expect(onQuoteChange).toHaveBeenLastCalledWith(refusal)
    expect(screen.getByTestId('delivery-quote-confirm')).toBeDisabled()
    expect(screen.queryByTestId('delivery-quote-estimated-fee')).toBeNull()
  })

  it('shows the refusal in Arabic when the interface is Arabic', async () => {
    const refusal = makeQuote({
      outcome: 'REJECTED',
      code: 'DELIVERY_MINIMUM_NOT_MET',
      deliveryFee: null,
      amountDue: null,
      minimum: '3.000',
      shortfall: '0.500',
    })
    mockDeliveryRoutes({ quote: () => ({ body: refusal }) })
    renderQuote(
      {
        orderId: 'order-1',
        order: draftOrder(),
        initial: { ...ADDRESS_DRAFT, deliveryAreaId: AREA_SALMIYA.id },
      },
      'ar',
    )

    expect(await screen.findByTestId('delivery-quote-refusal')).toHaveTextContent(
      'الحد الأدنى لقيمة الطلب غير مكتمل.',
    )
  })

  it('shows the generic failure for a refusal code without a message', async () => {
    const refusal = makeQuote({
      outcome: 'REJECTED',
      code: 'NOT_A_DELIVERY_CODE',
      deliveryFee: null,
      amountDue: null,
    })
    mockDeliveryRoutes({ quote: () => ({ body: refusal }) })
    renderQuote({
      orderId: 'order-1',
      order: draftOrder(),
      initial: { ...ADDRESS_DRAFT, deliveryAreaId: AREA_SALMIYA.id },
    })

    expect(await screen.findByTestId('delivery-quote-refusal')).toHaveTextContent(
      'Could not calculate the delivery fee',
    )
  })

  it('offers confirmation only for a draft with a confirmation handler', async () => {
    const onConfirmDelivery = jest.fn(async () => ({ id: 'order-1' }))
    mockDeliveryRoutes({ quote: () => ({ body: makeQuote() }) })
    const props = {
      orderId: 'order-1',
      order: draftOrder(),
      initial: { ...ADDRESS_DRAFT, deliveryAreaId: AREA_SALMIYA.id },
      onConfirmDelivery,
    }
    const view = renderQuote({ ...props, onConfirmDelivery: undefined })

    await waitFor(() =>
      expect(screen.getByTestId('delivery-quote-estimated-fee')).toBeInTheDocument(),
    )
    expect(screen.queryByTestId('delivery-quote-confirm')).toBeNull()

    view.rerender(<StatefulQuote {...props} />)
    expect(await screen.findByTestId('delivery-quote-confirm')).toBeInTheDocument()

    view.rerender(
      <StatefulQuote
        {...props}
        order={draftOrder({ deliveryPolicyState: 'accepted', deliveryFee: '0.750' })}
      />,
    )
    expect(screen.queryByTestId('delivery-quote-confirm')).toBeNull()
  })

  it('disables confirmation while pending and reports a failed confirmation', async () => {
    const user = userEvent.setup({ delay: null })
    mockDeliveryRoutes({ quote: () => ({ body: makeQuote() }) })
    let resolveConfirm!: (value: unknown) => void
    const onConfirmDelivery = jest.fn(() => new Promise<unknown>((resolve) => {
      resolveConfirm = resolve
    }))
    renderQuote({
      orderId: 'order-1',
      order: draftOrder(),
      initial: { ...ADDRESS_DRAFT, deliveryAreaId: AREA_SALMIYA.id },
      onConfirmDelivery,
    })

    const confirm = await screen.findByTestId('delivery-quote-confirm')
    await waitFor(() => expect(confirm).toBeEnabled())
    await user.click(confirm)
    expect(confirm).toBeDisabled()
    expect(confirm).toHaveTextContent('Confirming delivery')
    await act(async () => {
      resolveConfirm(null)
      await Promise.resolve()
    })
    expect(screen.getByRole('alert')).toHaveTextContent('Could not confirm the delivery')
    await waitFor(() => expect(screen.getByTestId('delivery-quote-confirm')).toBeEnabled())

    onConfirmDelivery.mockRejectedValueOnce(new Error('network'))
    await user.click(screen.getByTestId('delivery-quote-confirm'))
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Could not confirm the delivery'),
    )
  })

  it('fails closed when the permission is missing: no branch read, no quote and no confirm', async () => {
    allowedMock.mockReturnValue(false)
    pendingMock.mockReturnValue(false)
    const onConfirmDelivery = jest.fn(async () => ({ id: 'order-1' }))
    renderQuote({
      orderId: 'order-1',
      order: draftOrder(),
      initial: { ...ADDRESS_DRAFT, deliveryFee: '1.500', deliveryAreaId: AREA_SALMIYA.id },
      onConfirmDelivery,
    })

    await act(async () => {
      await Promise.resolve()
    })
    expect(allowedMock).toHaveBeenCalledWith('takeRestaurantOrders')
    expect(areaRequests()).toHaveLength(0)
    expect(quoteRequests()).toHaveLength(0)
    expect(screen.queryByTestId('delivery-quote-estimated-fee')).toBeNull()
    expect(screen.getByTestId('delivery-quote-confirm')).toBeDisabled()

    fireEvent.change(screen.getByLabelText('Uncovered area'), { target: { value: 'Nowhere' } })
    await act(async () => {
      await Promise.resolve()
    })
    expect(quoteRequests()).toHaveLength(0)
    expect(screen.getByTestId('delivery-quote-confirm')).toBeDisabled()
    expect(onConfirmDelivery).not.toHaveBeenCalled()
  })

  it('keeps confirmation disabled while the effective permissions are pending', async () => {
    allowedMock.mockReturnValue(true)
    pendingMock.mockReturnValue(true)
    mockDeliveryRoutes({ quote: () => ({ body: makeQuote() }) })
    const onConfirmDelivery = jest.fn(async () => ({ id: 'order-1' }))
    renderQuote({
      orderId: 'order-1',
      order: draftOrder(),
      initial: { ...ADDRESS_DRAFT, deliveryAreaId: AREA_SALMIYA.id },
      onConfirmDelivery,
    })

    await waitFor(() =>
      expect(screen.getByTestId('delivery-quote-estimated-fee')).toBeInTheDocument(),
    )
    expect(screen.getByTestId('delivery-quote-confirm')).toBeDisabled()
  })
})
