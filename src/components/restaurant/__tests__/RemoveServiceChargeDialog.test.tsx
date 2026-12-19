import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { RemoveServiceChargeDialog } from '@/components/restaurant/RemoveServiceChargeDialog'
import type { ServiceChargeView } from '@/components/restaurant/ServiceChargeRow'
import type { ComponentProps } from 'react'

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  HTMLElement.prototype.checkVisibility = function () { return !this.closest('[hidden]') }
  global.CSS = { ...global.CSS, supports: () => false } as typeof CSS
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', { configurable: true, value: () => [] })
  }
})

const originalFetch = global.fetch

const view: ServiceChargeView = {
  visible: true, available: true, eligible: true, removed: false,
  amount: '1.000', removedAmount: null, rateBps: 1000, percentage: '10.00', currency: 'KWD',
}

const accepted = {
  id: 'order-1',
  updatedAt: '2026-12-19T10:05:00.000Z',
  serviceCharge: {
    percentage: '10.00', base: '10.000', amount: '0.000', removed: true,
    removalId: 'removal-1',
  },
  total: '10.000',
}

function response(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }
}

function renderDialog(overrides: Partial<ComponentProps<typeof RemoveServiceChargeDialog>> = {}) {
  const onRemoved = jest.fn()
  const onRefresh = jest.fn()
  const onOpenChange = jest.fn()
  const view_ = renderWithIntl(
    <RemoveServiceChargeDialog
      open
      onOpenChange={onOpenChange}
      orderId="order-1"
      expectedUpdatedAt="2026-12-19T10:00:00.000Z"
      view={view}
      currency="KWD"
      total="11.000"
      canRemove
      permissionsPending={false}
      onRemoved={onRemoved}
      onRefresh={onRefresh}
      {...overrides}
    />,
    { locale: 'en' },
  )
  return { ...view_, onRemoved, onRefresh, onOpenChange }
}

afterEach(() => {
  global.fetch = originalFetch
  jest.restoreAllMocks()
})

describe('RemoveServiceChargeDialog', () => {
  it('shows the current charge, accepted rate and revised payable and fails closed without permission', () => {
    const denied = renderDialog({ canRemove: false })
    expect(screen.getByTestId('remove-service-charge-dialog')).toBeInTheDocument()
    expect(screen.getByTestId('service-charge-removal-payable')).toHaveTextContent(/10/)
    expect(screen.getByTestId('service-charge-removal-submit')).toBeDisabled()
    expect(screen.getByTestId('service-charge-removal-reason')).toBeDisabled()
    expect(screen.getByTestId('service-charge-removal-rate')).toHaveTextContent(/^10%$/)
    expect(screen.getByTestId('service-charge-removal-current')).toHaveTextContent(/1/)
    denied.unmount()

    renderDialog({ canRemove: true })
    expect(screen.getByTestId('service-charge-removal-submit')).not.toBeDisabled()
    expect(screen.getByTestId('service-charge-removal-reason')).not.toBeDisabled()
  })

  it('keeps the control pending and disabled while the permissions are pending', () => {
    renderDialog({ canRemove: true, permissionsPending: true })
    expect(screen.getByTestId('service-charge-removal-pending')).toHaveTextContent('Checking permissions...')
    expect(screen.getByTestId('service-charge-removal-submit')).toBeDisabled()
    expect(screen.getByTestId('service-charge-removal-reason')).toBeDisabled()
  })

  it('validates the mandatory trimmed reason before sending anything', async () => {
    const fetchMock = jest.fn()
    global.fetch = fetchMock as unknown as typeof fetch
    renderDialog()
    const user = userEvent.setup()
    await user.click(screen.getByTestId('service-charge-removal-submit'))
    expect(screen.getByTestId('service-charge-removal-status')).toHaveTextContent('A reason is required.')
    fireEvent.input(screen.getByTestId('service-charge-removal-reason'), { target: { value: '   ' } })
    await user.click(screen.getByTestId('service-charge-removal-submit'))
    expect(screen.getByTestId('service-charge-removal-status')).toHaveTextContent('A reason is required.')
    expect(fetchMock).not.toHaveBeenCalled()

    fireEvent.input(screen.getByTestId('service-charge-removal-reason'), { target: { value: 'x'.repeat(501) } })
    await user.click(screen.getByTestId('service-charge-removal-submit'))
    expect(screen.getByTestId('service-charge-removal-status')).toHaveTextContent(
      'The reason must be 500 characters or fewer.',
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('submits the trimmed reason with the accepted version and an idempotency key', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce(response(200, accepted))
    global.fetch = fetchMock as unknown as typeof fetch
    const { onRemoved, onRefresh } = renderDialog()
    const user = userEvent.setup()
    fireEvent.input(screen.getByTestId('service-charge-removal-reason'), {
      target: { value: '  Guest complaint  ' },
    })
    await user.click(screen.getByTestId('service-charge-removal-submit'))
    await waitFor(() => expect(onRemoved).toHaveBeenCalledWith(accepted))
    expect(screen.getByTestId('service-charge-removal-status')).toHaveTextContent('Service charge removed.')
    expect(onRefresh).not.toHaveBeenCalled()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/restaurant-orders/order-1/service-charge/remove')
    expect(init.method).toBe('POST')
    const headers = init.headers as Record<string, string>
    expect(headers['Content-Type']).toBe('application/json')
    expect(headers['Idempotency-Key']).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    )
    expect(JSON.parse(String(init.body))).toEqual({
      expectedUpdatedAt: '2026-12-19T10:00:00.000Z',
      reason: 'Guest complaint',
    })
  })

  it('translates refusals, refreshes on conflicts and reuses the key only for the same request', async () => {
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(response(409, { error: 'Changed', code: 'CONFLICT' }))
      .mockResolvedValueOnce(response(409, { error: 'Changed', code: 'CONFLICT' }))
      .mockResolvedValueOnce(response(403, { error: 'Forbidden', code: 'SERVICE_CHARGE_REMOVAL_FORBIDDEN' }))
    global.fetch = fetchMock as unknown as typeof fetch
    const { onRemoved, onRefresh } = renderDialog()
    const user = userEvent.setup()
    const reason = screen.getByTestId('service-charge-removal-reason')
    fireEvent.input(reason, { target: { value: 'Guest complaint' } })
    await user.click(screen.getByTestId('service-charge-removal-submit'))
    await waitFor(() => expect(screen.getByTestId('service-charge-removal-status'))
      .toHaveTextContent('The bill changed. Refresh it and try again.'))
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(onRemoved).not.toHaveBeenCalled()

    // The same unchanged request keeps its idempotency key.
    await user.click(screen.getByTestId('service-charge-removal-submit'))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(2))
    const firstHeaders = (fetchMock.mock.calls[0] as [string, RequestInit])[1].headers as Record<string, string>
    const secondHeaders = (fetchMock.mock.calls[1] as [string, RequestInit])[1].headers as Record<string, string>
    expect(secondHeaders['Idempotency-Key']).toBe(firstHeaders['Idempotency-Key'])

    // A changed reason is a different operation with a new key.
    fireEvent.input(reason, { target: { value: 'Another reason' } })
    await user.click(screen.getByTestId('service-charge-removal-submit'))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))
    const thirdHeaders = (fetchMock.mock.calls[2] as [string, RequestInit])[1].headers as Record<string, string>
    expect(thirdHeaders['Idempotency-Key']).not.toBe(firstHeaders['Idempotency-Key'])
    await waitFor(() => expect(screen.getByTestId('service-charge-removal-status'))
      .toHaveTextContent('You do not have permission to remove the service charge.'))
    expect(onRefresh).toHaveBeenCalledTimes(2)
    expect(onRemoved).not.toHaveBeenCalled()
  })
})
