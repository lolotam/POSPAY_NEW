import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Retractions } from '@/components/restaurant/Retractions'
import { renderWithIntl } from '@/test-utils/intl'

const BRANCH_ID = '10000000-0000-4000-8000-000000000001'
const GRILL_ID = '20000000-0000-4000-8000-000000000001'
const INACTIVE_PASTRY_ID = '20000000-0000-4000-8000-000000000009'
const ORDER_1_ID = '30000000-0000-4000-8000-000000000001'
const ORDER_2_ID = '30000000-0000-4000-8000-000000000002'
const ORDER_LEGACY_ID = '30000000-0000-4000-8000-000000000003'
const NOTICE_1_ID = '60000000-0000-4000-8000-000000000001'
const NOTICE_2_ID = '60000000-0000-4000-8000-000000000002'
const NOTICE_LEGACY_ID = '60000000-0000-4000-8000-000000000003'

const ACK_TIMESTAMP = '2026-12-25T10:10:00.000Z'

function makeNotice(overrides: Record<string, unknown> = {}) {
  return {
    id: NOTICE_1_ID,
    kitchenOrderId: ORDER_1_ID,
    branchId: BRANCH_ID,
    orderNo: 'RO-001001',
    batchNo: 2,
    itemName: 'Grilled Kofta',
    quantity: 1,
    reason: 'Wrong order',
    routingVersion: 1,
    stationPortionId: '40000000-0000-4000-8000-000000000001',
    stationId: GRILL_ID,
    stationName: 'Grill',
    stationNameAr: 'مشويات',
    ...overrides,
  }
}

function okResponse(body: unknown, headers?: Record<string, string>) {
  return {
    ok: true,
    status: 200,
    headers: new Headers(headers),
    json: async () => body,
  } as unknown as Response
}

function errorResponse(status: number, body: unknown = {}) {
  return {
    ok: false,
    status,
    headers: new Headers(),
    json: async () => body,
  } as unknown as Response
}

describe('KitchenStationRetractions (T063)', () => {
  it.each([
    {
      locale: 'en' as const,
      stationLabel: 'Station: Grill',
      ackLabel: 'Acknowledge',
    },
    {
      locale: 'ar' as const,
      stationLabel: 'المحطة: مشويات',
      ackLabel: 'تأكيد الاطلاع',
    },
  ])('AC-056/AC-118: scopes fetch, displays original station badge in $locale, sends stationId with Idempotency-Key, and leaves sibling unacknowledged', async ({ locale, stationLabel, ackLabel }) => {
    const first = makeNotice({ id: NOTICE_1_ID, itemName: 'Grilled Kofta' })
    const second = makeNotice({ id: NOTICE_2_ID, itemName: 'Chicken Tikka', orderNo: 'RO-001002' })
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce(okResponse([first, second]))
      .mockResolvedValueOnce(okResponse({ id: NOTICE_1_ID, acknowledged: true, acknowledgedAt: ACK_TIMESTAMP }))
      .mockResolvedValueOnce(okResponse([second]))

    const user = userEvent.setup()
    renderWithIntl(<Retractions fetcher={fetcher} branchId={BRANCH_ID} stationId={GRILL_ID} />, { locale })

    const badges = await screen.findAllByText(stationLabel, { selector: 'bdi' })
    expect(badges).toHaveLength(2)
    expect(fetcher).toHaveBeenCalledWith(
      `/api/kitchen-orders/retractions?branchId=${BRANCH_ID}&stationId=${GRILL_ID}`,
    )

    const buttons = screen.getAllByRole('button', { name: ackLabel })
    expect(buttons).toHaveLength(2)
    for (const button of buttons) {
      expect(button).toHaveClass('min-h-[44px]', 'min-w-[44px]')
    }

    await user.click(buttons[0])
    await waitFor(() => expect(screen.getAllByRole('button', { name: ackLabel })).toHaveLength(1))

    const ackCall = fetcher.mock.calls[1] as [string, RequestInit]
    expect(ackCall[0]).toBe(`/api/kitchen-orders/retractions/${NOTICE_1_ID}/acknowledge`)
    expect(ackCall[1].method).toBe('POST')
    expect(JSON.parse(String(ackCall[1].body))).toEqual({ stationId: GRILL_ID })
    const headers = ackCall[1].headers as Record<string, string>
    expect(headers['Idempotency-Key']).toBeTruthy()
    expect(screen.getByText(/Chicken Tikka/)).toBeVisible()
  })

  it('AC-056/AC-109: shows inactive historical and legacy General notices in all-stations mode and acknowledges independently', async () => {
    const grillNotice = makeNotice({
      id: NOTICE_1_ID,
      kitchenOrderId: ORDER_1_ID,
      orderNo: 'RO-001001',
      stationId: GRILL_ID,
      stationName: 'Grill',
      stationNameAr: 'مشويات',
      itemName: 'Kebab',
    })
    const inactiveHistorical = makeNotice({
      id: NOTICE_2_ID,
      kitchenOrderId: ORDER_2_ID,
      orderNo: 'RO-001002',
      stationId: INACTIVE_PASTRY_ID,
      stationName: 'Old Pastry',
      stationNameAr: 'حلويات سابقة',
      itemName: 'Kunafa',
    })
    const legacyNotice = makeNotice({
      id: NOTICE_LEGACY_ID,
      kitchenOrderId: ORDER_LEGACY_ID,
      orderNo: 'RO-001003',
      routingVersion: 0,
      stationPortionId: null,
      stationId: null,
      stationName: null,
      stationNameAr: null,
      itemName: 'Legacy Bread',
    })

    const fetcher = jest
      .fn()
      .mockResolvedValueOnce(okResponse([grillNotice, inactiveHistorical, legacyNotice]))
      .mockResolvedValueOnce(okResponse({ id: NOTICE_2_ID, acknowledged: true, acknowledgedAt: ACK_TIMESTAMP }))
      .mockResolvedValueOnce(okResponse([grillNotice, legacyNotice]))

    const user = userEvent.setup()
    renderWithIntl(<Retractions fetcher={fetcher} branchId={BRANCH_ID} allStations />, { locale: 'en' })

    expect(await screen.findByText('Station: Grill', { selector: 'bdi' })).toBeVisible()
    expect(screen.getByText('Station: Old Pastry', { selector: 'bdi' })).toBeVisible()
    expect(screen.getByText('Station: General', { selector: 'bdi' })).toBeVisible()
    expect(fetcher).toHaveBeenCalledWith(`/api/kitchen-orders/retractions?branchId=${BRANCH_ID}`)

    const buttons = screen.getAllByRole('button', { name: 'Acknowledge' })
    expect(buttons).toHaveLength(3)
    await user.click(buttons[1])
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Acknowledge' })).toHaveLength(2))

    const ackCall = fetcher.mock.calls[1] as [string, RequestInit]
    expect(ackCall[0]).toBe(`/api/kitchen-orders/retractions/${NOTICE_2_ID}/acknowledge`)
    expect(JSON.parse(String(ackCall[1].body))).toEqual({ allStations: true })
    expect(screen.getByText(/Kebab/)).toBeVisible()
    expect(screen.getByText(/Legacy Bread/)).toBeVisible()
  })

  it('AC-057: keeps the same Idempotency-Key across network error and 503 retries', async () => {
    const notice = makeNotice({ id: NOTICE_1_ID })
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce(okResponse([notice]))
      .mockRejectedValueOnce(new Error('Network lost'))
      .mockResolvedValueOnce(errorResponse(503))
      .mockResolvedValueOnce(okResponse({ id: NOTICE_1_ID, acknowledged: true, acknowledgedAt: ACK_TIMESTAMP }))
      .mockResolvedValueOnce(okResponse([]))

    const user = userEvent.setup()
    renderWithIntl(<Retractions fetcher={fetcher} branchId={BRANCH_ID} stationId={GRILL_ID} />, { locale: 'en' })

    const button = await screen.findByRole('button', { name: 'Acknowledge' })
    await user.click(button)
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not confirm withdrawals')

    await user.click(button)
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not confirm withdrawals')

    await user.click(button)
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Acknowledge' })).toBeNull())

    const ackCalls = fetcher.mock.calls.filter(([url]) => String(url).endsWith('/acknowledge'))
    expect(ackCalls).toHaveLength(3)
    const keys = ackCalls.map(([, init]) => (init.headers as Record<string, string>)['Idempotency-Key'])
    expect(keys[0]).toBeTruthy()
    expect(keys[1]).toBe(keys[0])
    expect(keys[2]).toBe(keys[0])
  })

  it.each([
    { locale: 'en' as const, mismatch: 'This notice belongs to another station. Refreshing notices.', ackLabel: 'Acknowledge' },
    { locale: 'ar' as const, mismatch: 'هذا التنبيه يخص محطة أخرى. جارٍ تحديث التنبيهات.', ackLabel: 'تأكيد الاطلاع' },
  ])('AC-057/AC-119: resets key, shows localized noticeMismatch alert, and reloads notices on 409 KITCHEN_STATION_MISMATCH in $locale', async ({ locale, mismatch, ackLabel }) => {
    const notice = makeNotice({ id: NOTICE_1_ID })
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce(okResponse([notice]))
      .mockResolvedValueOnce(errorResponse(409, { code: 'KITCHEN_STATION_MISMATCH' }))
      .mockResolvedValueOnce(okResponse([notice]))
      .mockResolvedValueOnce(okResponse({ id: NOTICE_1_ID, acknowledged: true, acknowledgedAt: ACK_TIMESTAMP }))
      .mockResolvedValueOnce(okResponse([]))

    const user = userEvent.setup()
    renderWithIntl(<Retractions fetcher={fetcher} branchId={BRANCH_ID} stationId={GRILL_ID} />, { locale })

    await user.click(await screen.findByRole('button', { name: ackLabel }))
    await waitFor(() => {
      const reads = fetcher.mock.calls.filter(([url]) => String(url).startsWith('/api/kitchen-orders/retractions?'))
      expect(reads).toHaveLength(2)
    })
    expect(await screen.findByRole('alert')).toHaveTextContent(mismatch)

    await user.click(screen.getByRole('button', { name: ackLabel }))
    await waitFor(() => expect(screen.queryByRole('button', { name: ackLabel })).toBeNull())

    const ackCalls = fetcher.mock.calls.filter(([url]) => String(url).endsWith('/acknowledge'))
    expect(ackCalls).toHaveLength(2)
    const keys = ackCalls.map(([, init]) => (init.headers as Record<string, string>)['Idempotency-Key'])
    expect(keys[0]).toBeTruthy()
    expect(keys[1]).not.toBe(keys[0])
  })

  it('AC-108/AC-119: clears stale notices and shows alert when X-Kitchen-Scope mismatches expectedScope', async () => {
    const notice = makeNotice({ id: NOTICE_1_ID, itemName: 'Stale Dish' })
    const fetcher = jest.fn().mockResolvedValueOnce(okResponse([notice], { 'X-Kitchen-Scope': 'other-scope' }))
    renderWithIntl(
      <Retractions fetcher={fetcher} branchId={BRANCH_ID} stationId={GRILL_ID} expectedScope="grill-scope" />,
      { locale: 'en' },
    )

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not confirm withdrawals')
    expect(screen.queryByText(/Stale Dish/)).toBeNull()
  })

  it('AC-036/AC-108: hides acknowledge buttons when readOnly is true', async () => {
    const fetcher = jest.fn().mockResolvedValueOnce(okResponse([makeNotice({ id: NOTICE_1_ID })]))
    renderWithIntl(<Retractions fetcher={fetcher} branchId={BRANCH_ID} stationId={GRILL_ID} readOnly />, { locale: 'en' })
    expect(await screen.findByText(/Grilled Kofta/)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Acknowledge' })).toBeNull()
  })
})
