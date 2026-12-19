import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'

let mockCanManage = true
let mockPending = false
jest.mock('@/hooks/usePermission', () => ({
  useResolvedPermission: () => mockCanManage,
  usePermissionsPending: () => mockPending,
}))

import { ServiceChargeSettings } from '@/components/settings/ServiceChargeSettings'

function response(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }
}

const policy = {
  enabled: true, percentage: '12.50', rateBps: 1250, revision: '3', updatedAt: '2026-12-12T10:00:00.000Z',
}

beforeEach(() => {
  mockCanManage = true
  mockPending = false
})

afterEach(() => {
  jest.restoreAllMocks()
})

describe('restaurant service charge settings component', () => {
  it('loads the server defaults and saves with the expected revision', async () => {
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(response(200, policy))
      .mockResolvedValueOnce(response(200, { ...policy, percentage: '12.50', revision: '4' }))
    global.fetch = fetchMock as unknown as typeof fetch
    const user = userEvent.setup()
    renderWithIntl(<ServiceChargeSettings />, { locale: 'en' })
    const save = await screen.findByTestId('service-charge-save')
    await waitFor(() => expect(save).not.toBeDisabled())
    expect(screen.getByTestId('service-charge-enabled')).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('service-charge-percentage')).toHaveValue('12.50')
    await user.click(save)
    await waitFor(() => expect(screen.getByTestId('service-charge-status')).toHaveTextContent('Service charge policy saved.'))
    expect(fetchMock).toHaveBeenLastCalledWith('/api/tenant/service-charge', expect.objectContaining({
      method: 'PUT',
      body: JSON.stringify({ enabled: true, percentage: '12.50', expectedRevision: '3' }),
    }))
  })

  it('shows the disabled default and enables the rate only when checked', async () => {
    global.fetch = jest.fn(async () => response(200, {
      enabled: false, percentage: '0.00', rateBps: 0, revision: '0', updatedAt: null,
    })) as unknown as typeof fetch
    renderWithIntl(<ServiceChargeSettings />, { locale: 'en' })
    const save = await screen.findByTestId('service-charge-save')
    await waitFor(() => expect(save).not.toBeDisabled())
    expect(screen.getByTestId('service-charge-enabled')).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByTestId('service-charge-percentage')).toBeDisabled()
  })

  it('fails closed without effective manageSettings and while permissions are pending', async () => {
    global.fetch = jest.fn(async () => response(200, policy)) as unknown as typeof fetch
    mockCanManage = false
    const first = renderWithIntl(<ServiceChargeSettings />, { locale: 'en' })
    expect(await screen.findByTestId('service-charge-save')).toBeDisabled()
    expect(first.getByTestId('service-charge-enabled')).toBeDisabled()
    expect(first.getByText('You do not hold the settings permission.')).toBeVisible()
    first.unmount()

    mockCanManage = true
    mockPending = true
    renderWithIntl(<ServiceChargeSettings />, { locale: 'en' })
    expect(await screen.findByTestId('service-charge-save')).toBeDisabled()
  })

  it('refuses invalid percentages before sending an update', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce(response(200, policy))
    global.fetch = fetchMock as unknown as typeof fetch
    renderWithIntl(<ServiceChargeSettings />, { locale: 'en' })
    const save = await screen.findByTestId('service-charge-save')
    await waitFor(() => expect(save).not.toBeDisabled())
    const input = screen.getByTestId('service-charge-percentage')
    fireEvent.change(input, { target: { value: '0' } })
    const user = userEvent.setup()
    await user.click(save)
    expect(await screen.findByTestId('service-charge-status')).toHaveTextContent(/valid/i)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reports a stale revision and a forbidden refusal', async () => {
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(response(200, policy))
      .mockResolvedValueOnce(response(409, { error: 'Changed', code: 'CONFLICT' }))
      .mockResolvedValueOnce(response(403, { error: 'Forbidden', code: 'SERVICE_CHARGE_FORBIDDEN' }))
    global.fetch = fetchMock as unknown as typeof fetch
    const user = userEvent.setup()
    renderWithIntl(<ServiceChargeSettings />, { locale: 'en' })
    const save = await screen.findByTestId('service-charge-save')
    await waitFor(() => expect(save).not.toBeDisabled())
    await user.click(save)
    await waitFor(() => expect(screen.getByTestId('service-charge-status')).toHaveTextContent('Settings changed. Reload the page before saving.'))
    expect(screen.getByTestId('service-charge-status')).toHaveTextContent(/changed/i)
    await user.click(save)
    await waitFor(() => expect(screen.getByTestId('service-charge-status')).toHaveTextContent(/permission/i))
  })
})

