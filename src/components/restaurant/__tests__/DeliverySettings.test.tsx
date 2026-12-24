import type { ReactNode } from 'react'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import DeliverySettingsPage from '@/app/c/[slug]/restaurant/delivery-settings/page'

let mockCanConfigure = true
let mockPermissionsPending = false

jest.mock('@/hooks/usePermission', () => ({
  useCanConfigureDelivery: () => mockCanConfigure,
  usePermissionsPending: () => mockPermissionsPending,
}))

jest.mock('@/components/pospay/CompanyScopeGuard', () => ({
  CompanyScopeGuard: ({ children }: { children: ReactNode }) => <>{children}</>,
}))

const BRANCH = { id: 'branch-a', name: 'Salmiya Branch', nameAr: 'فرع السالمية', code: 'A1' }
const AREA_ID = '11111111-1111-4111-8111-111111111111'
const POLICY_URL = `/api/branches/${BRANCH.id}/delivery-policy`

interface MockResponse {
  ok: boolean
  status: number
  json: () => Promise<unknown>
}

type FetchHandler = (url: string, init?: RequestInit) => MockResponse | Promise<MockResponse>

function response(body: unknown, status = 200): MockResponse {
  return { ok: status >= 200 && status < 300, status, json: async () => body }
}

function mockFetch(handler: FetchHandler) {
  const fn = jest.fn(async (input: unknown, init?: RequestInit) =>
    (await handler(String(input), init)) as unknown as Response,
  )
  global.fetch = fn as unknown as typeof fetch
  return fn
}

function areaFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: AREA_ID,
    nameAr: 'السالمية',
    nameEn: 'Salmiya',
    normalizedNameAr: 'السالمية',
    normalizedNameEn: 'salmiya',
    fee: '0.750',
    minimumOrder: '3.000',
    freeDeliveryFrom: '8.000',
    isActive: true,
    ...overrides,
  }
}

function weeklyFixture() {
  const open = () => ({ mode: 'periods' as const, periods: [{ open: '10:00', close: '23:00' }] })
  return {
    sunday: open(),
    monday: open(),
    tuesday: open(),
    wednesday: open(),
    thursday: open(),
    friday: { mode: 'periods' as const, periods: [{ open: '14:00', close: '23:00' }] },
    saturday: { mode: 'closed' as const },
  }
}

function policyView(overrides: Record<string, unknown> = {}) {
  return {
    branch: { id: BRANCH.id, name: BRANCH.name, nameAr: BRANCH.nameAr, code: BRANCH.code },
    currency: 'KWD',
    timeZone: 'Asia/Kuwait',
    revision: 3,
    isActive: false,
    activatedAt: null,
    weeklyHours: weeklyFixture(),
    areas: [areaFixture()],
    calendarExceptions: [{ localDate: '2026-12-31', hours: { mode: 'closed' } }],
    updatedAt: '2026-12-19T00:00:00.000Z',
    updatedBy: 'user-1',
    ...overrides,
  }
}

describe('delivery settings screen', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
    mockCanConfigure = true
    mockPermissionsPending = false
  })

  it('fails closed without configuration authority and does not read branch settings', () => {
    mockCanConfigure = false
    const fetchMock = mockFetch(() => response([]))
    renderWithIntl(<DeliverySettingsPage />)
    expect(screen.getByRole('alert')).toHaveTextContent(
      /permission to configure delivery settings/i,
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('waits for resolved permissions before reading', () => {
    mockPermissionsPending = true
    const fetchMock = mockFetch(() => response([]))
    renderWithIntl(<DeliverySettingsPage />)
    expect(screen.getByRole('status')).toHaveTextContent(/loading delivery settings/i)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('blocks activation while settings are incomplete and sends no update', async () => {
    const user = userEvent.setup()
    const view = policyView({ weeklyHours: null })
    const fetchMock = mockFetch((url, init) => {
      if (url === '/api/branches/options') return response([BRANCH])
      if (url === POLICY_URL && !init?.method) return response(view)
      throw new Error('unexpected request: ' + url)
    })
    renderWithIntl(<DeliverySettingsPage />)
    const toggle = await screen.findByRole('switch', { name: /Activate delivery policy/i })
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    await user.click(screen.getByRole('button', { name: /Save and activate/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/incomplete/i)
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false)
  })

  it('rejects excessive currency precision before sending an update', async () => {
    const user = userEvent.setup()
    const view = policyView()
    const fetchMock = mockFetch((url, init) => {
      if (url === '/api/branches/options') return response([BRANCH])
      if (url === POLICY_URL && !init?.method) return response(view)
      throw new Error('unexpected request: ' + url)
    })
    renderWithIntl(<DeliverySettingsPage />)
    const fee = await screen.findByLabelText('Delivery fee')
    fireEvent.input(fee, { target: { value: '0.7501' } })
    await user.click(screen.getByRole('button', { name: /Save configuration/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/invalid/i)
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false)
  })

  it('rejects duplicate active coverage before sending an update', async () => {
    const user = userEvent.setup()
    const view = policyView()
    const fetchMock = mockFetch((url, init) => {
      if (url === '/api/branches/options') return response([BRANCH])
      if (url === POLICY_URL && !init?.method) return response(view)
      throw new Error('unexpected request: ' + url)
    })
    renderWithIntl(<DeliverySettingsPage />)
    await user.click(await screen.findByRole('button', { name: /Add area/i }))
    const group = screen.getByRole('group', { name: /Delivery area 2/i })
    fireEvent.input(within(group).getByLabelText('Arabic name'), {
      target: { value: 'سالمية' },
    })
    fireEvent.input(within(group).getByLabelText('English name'), {
      target: { value: '  salmiya ' },
    })
    fireEvent.input(within(group).getByLabelText('Delivery fee'), {
      target: { value: '0.500' },
    })
    await user.click(screen.getByRole('button', { name: /Save configuration/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/unique/i)
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false)
  })

  it('shows a translated refusal when the server rejects publication and keeps edits', async () => {
    const user = userEvent.setup()
    const view = policyView()
    const fetchMock = mockFetch((url, init) => {
      if (url === '/api/branches/options') return response([BRANCH])
      if (url === POLICY_URL) {
        if (init?.method === 'PUT') {
          return response({ error: 'Opening hours invalid', code: 'DELIVERY_HOURS_INVALID' }, 400)
        }
        return response(view)
      }
      throw new Error('unexpected request: ' + url)
    })
    renderWithIntl(<DeliverySettingsPage />)
    const fee = await screen.findByLabelText('Delivery fee')
    fireEvent.input(fee, { target: { value: '0.850' } })
    await user.click(screen.getByRole('button', { name: /Save configuration/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/opening hours are invalid/i)
    expect(screen.getByLabelText('Delivery fee')).toHaveValue('0.850')
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(true)
  })

  it('activates a complete policy and shows the saved active revision', async () => {
    const user = userEvent.setup()
    const view = policyView({ revision: 3, isActive: false })
    const activeView = policyView({
      revision: 4,
      isActive: true,
      activatedAt: '2026-12-20T08:00:00.000Z',
    })
    const fetchMock = mockFetch((url, init) => {
      if (url === '/api/branches/options') return response([BRANCH])
      if (url === POLICY_URL) {
        if (init?.method === 'PUT') return response(activeView)
        return response(view)
      }
      throw new Error('unexpected request: ' + url)
    })
    renderWithIntl(<DeliverySettingsPage />)
    const toggle = await screen.findByRole('switch', { name: /Activate delivery policy/i })
    await user.click(toggle)
    await user.click(screen.getByRole('button', { name: /Save and activate/i }))
    expect(await screen.findByText(/Delivery settings saved/i)).toBeVisible()
    expect(screen.getByText('Revision 4')).toBeVisible()
    expect(screen.queryByText('Inactive draft')).toBeNull()
    expect(screen.getByRole('button', { name: /^Save configuration$/i })).toBeEnabled()

    const putCall = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')
    expect(putCall).toBeDefined()
    const body = JSON.parse(String(putCall?.[1]?.body))
    expect(body).toMatchObject({
      expectedRevision: 3,
      isActive: true,
      areas: [
        expect.objectContaining({
          id: AREA_ID,
          nameAr: 'السالمية',
          nameEn: 'Salmiya',
          fee: '0.750',
          minimumOrder: '3.000',
          freeDeliveryFrom: '8.000',
          isActive: true,
        }),
      ],
      calendarExceptions: [{ localDate: '2026-12-31', hours: { mode: 'closed' } }],
    })
    expect(body.weeklyHours.monday).toEqual({
      mode: 'periods',
      periods: [{ open: '10:00', close: '23:00' }],
    })
    expect(body.weeklyHours.saturday).toEqual({ mode: 'closed' })
  })

  it('recovers from a concurrent update by reloading the latest revision', async () => {
    const user = userEvent.setup()
    const initial = policyView({ revision: 3, isActive: false })
    const latest = policyView({
      revision: 5,
      isActive: false,
      areas: [areaFixture({ fee: '0.900' })],
    })
    let gets = 0
    const fetchMock = mockFetch((url, init) => {
      if (url === '/api/branches/options') return response([BRANCH])
      if (url === POLICY_URL) {
        if (init?.method === 'PUT') {
          return response({ error: 'Conflict', code: 'CONFLICT', currentRevision: 5 }, 409)
        }
        gets += 1
        return response(gets === 1 ? initial : latest)
      }
      throw new Error('unexpected request: ' + url)
    })
    renderWithIntl(<DeliverySettingsPage />)
    expect(await screen.findByText('Revision 3')).toBeVisible()
    await user.click(screen.getByRole('button', { name: /Save configuration/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/changed by another user/i)
    expect(screen.getByRole('button', { name: /Save configuration/i })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: /Reload latest/i }))
    await waitFor(() => expect(screen.getByText('Revision 5')).toBeVisible())
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByLabelText('Delivery fee')).toHaveValue('0.900')
    expect(gets).toBe(2)
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(true)
  })

  it('normalizes three-decimal stored SAR amounts on load and keeps consecutive saves normalized', async () => {
    const user = userEvent.setup()
    const initial = policyView({
      currency: 'SAR',
      revision: 3,
      areas: [
        areaFixture({ fee: '1.000', minimumOrder: '3.000', freeDeliveryFrom: '10.000' }),
      ],
    })
    const afterFirstSave = policyView({
      currency: 'SAR',
      revision: 4,
      areas: [
        areaFixture({ fee: '1.000', minimumOrder: '3.000', freeDeliveryFrom: '10.000' }),
      ],
    })
    const afterSecondSave = policyView({
      currency: 'SAR',
      revision: 5,
      areas: [
        areaFixture({ fee: '1.000', minimumOrder: '3.000', freeDeliveryFrom: '10.000' }),
      ],
    })
    const fetchMock = mockFetch((url, init) => {
      if (url === '/api/branches/options') return response([BRANCH])
      if (url === POLICY_URL) {
        if (init?.method === 'PUT') {
          const body = JSON.parse(String(init.body)) as { expectedRevision: number }
          return response(body.expectedRevision === 3 ? afterFirstSave : afterSecondSave)
        }
        return response(initial)
      }
      throw new Error('unexpected request: ' + url)
    })
    renderWithIntl(<DeliverySettingsPage />)
    expect(await screen.findByLabelText('Delivery fee')).toHaveValue('1.00')
    expect(screen.getByLabelText('Minimum order')).toHaveValue('3.00')
    expect(screen.getByLabelText('Free delivery from')).toHaveValue('10.00')

    await user.click(screen.getByRole('button', { name: /Save configuration/i }))
    expect(await screen.findByText(/Delivery settings saved/i)).toBeVisible()
    expect(await screen.findByText('Revision 4')).toBeVisible()
    const firstPut = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')
    expect(firstPut).toBeDefined()
    expect(JSON.parse(String(firstPut?.[1]?.body))).toMatchObject({
      expectedRevision: 3,
      areas: [
        expect.objectContaining({
          id: AREA_ID,
          fee: '1.00',
          minimumOrder: '3.00',
          freeDeliveryFrom: '10.00',
        }),
      ],
    })
    expect(screen.getByLabelText('Delivery fee')).toHaveValue('1.00')
    expect(screen.getByLabelText('Minimum order')).toHaveValue('3.00')
    expect(screen.getByLabelText('Free delivery from')).toHaveValue('10.00')

    await user.click(screen.getByRole('button', { name: /Save configuration/i }))
    await waitFor(() => expect(screen.getByText('Revision 5')).toBeVisible())
    const putCalls = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')
    expect(putCalls).toHaveLength(2)
    expect(JSON.parse(String(putCalls[1]?.[1]?.body))).toMatchObject({
      expectedRevision: 4,
      areas: [
        expect.objectContaining({
          id: AREA_ID,
          fee: '1.00',
          minimumOrder: '3.00',
          freeDeliveryFrom: '10.00',
        }),
      ],
    })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('keeps a non-zero third decimal SAR amount unrounded and blocks saving', async () => {
    const user = userEvent.setup()
    const view = policyView({
      currency: 'SAR',
      areas: [
        areaFixture({ fee: '1.255', minimumOrder: '3.000', freeDeliveryFrom: '10.000' }),
      ],
    })
    const fetchMock = mockFetch((url, init) => {
      if (url === '/api/branches/options') return response([BRANCH])
      if (url === POLICY_URL && !init?.method) return response(view)
      throw new Error('unexpected request: ' + url)
    })
    renderWithIntl(<DeliverySettingsPage />)
    const fee = await screen.findByLabelText('Delivery fee')
    expect(fee).toHaveValue('1.255')
    expect(screen.getByLabelText('Minimum order')).toHaveValue('3.00')
    expect(screen.getByLabelText('Free delivery from')).toHaveValue('10.00')
    await user.click(screen.getByRole('button', { name: /Save configuration/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/invalid/i)
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false)
  })
})
