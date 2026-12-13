import * as React from 'react'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'

jest.setTimeout(20000)

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      writable: true,
      value: () => [],
    })
  }
})

const mockPush = jest.fn()
const mockRouter = {
  push: mockPush,
  replace: jest.fn(),
  prefetch: jest.fn(),
  back: jest.fn(),
}
const mockUseRealtimeDataMultiple = jest.fn()

jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn(),
  },
}))

jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  usePathname: () => '/c/acme/work-orders/wo-1',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: {
      user: {
        id: 'user-1',
        name: 'Owner',
        role: 'owner',
        businessType: 'auto_service',
        accountId: 'acct-1',
        tenantName: 'Acme Auto',
      },
    },
    status: 'authenticated',
  }),
}))

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({
    tenantId: 'tenant-1',
    tenantSlug: 'acme',
    tenantName: 'Acme Auto',
    businessType: 'auto_service',
    role: 'owner',
    isOwner: true,
    currency: 'KWD',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
  }),
  useCompanyOptional: () => ({
    tenantId: 'tenant-1',
    tenantSlug: 'acme',
    tenantName: 'Acme Auto',
    businessType: 'auto_service',
    role: 'owner',
    isOwner: true,
    currency: 'KWD',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
  }),
}))

const mockToastSuccess = jest.fn()
jest.mock('@/components/ui/toast', () => ({
  toast: { success: (...args: unknown[]) => mockToastSuccess(...args), error: jest.fn() },
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeDataMultiple: (...args: unknown[]) => mockUseRealtimeDataMultiple(...args),
  useRealtimeData: jest.fn(() => ({ refresh: jest.fn(), isRealtime: false, isConnected: false })),
  useRealtimeDocument: jest.fn(() => ({ refresh: jest.fn(), otherUsers: [], isRealtime: false, isConnected: false })),
}))

jest.mock('@/components/print', () => ({
  PrintPreview: () => null,
  WorkOrderTemplate: () => null,
}))

jest.mock('@/components/ui/document-comments', () => ({
  DocumentCommentsAndActivity: () => null,
}))

jest.mock('@/components/inspection', () => ({
  InspectionSummaryCard: () => null,
  InspectionModal: () => null,
}))

jest.mock('@/components/modals', () => ({
  ServiceTypeModal: () => null,
  ItemModal: () => null,
  CancellationReasonModal: () => null,
  CustomerFormModal: () => null,
  VehicleModal: () => null,
}))

import WorkOrderDetailPage from '@/app/c/[slug]/work-orders/[id]/page'

interface WorkOrderFixture {
  id: string
  orderNo: string
  status: 'draft' | 'confirmed' | 'in_progress' | 'completed' | 'invoiced' | 'cancelled'
  priority: string
  odometerIn: number | null
  customerComplaint: string | null
  diagnosis: string | null
  subtotal: string
  taxAmount: string
  total: string
  saleId: string | null
  customerId: string | null
  vehicleId: string | null
  warehouseId: string | null
  costCenterId: string | null
  createdAt: string
  updatedAt: string | null
  customer: { id: string; name: string; phone: string | null; email: string | null } | null
  vehicle: {
    id: string
    make: string
    model: string
    year: number | null
    licensePlate: string | null
    currentMileage: number | null
    customerId: string | null
    vehicleTypeId: string | null
    vehicleType: null
  } | null
  warehouse: { id: string; name: string; code: string } | null
  assignedUser: null
  createdByUser: null
  services: Array<{
    id: string
    serviceTypeId: string | null
    description: string | null
    hours: string
    rate: string
    amount: string
    serviceType: { id: string; name: string; defaultHours: string | null; defaultRate: string | null } | null
    technician: null
  }>
  parts: Array<{
    id: string
    itemId: string
    quantity: string
    unitPrice: string
    total: string
    coreCharge: string | null
    item: {
      id: string
      name: string
      sellingPrice: string
      currentStock: string
      reservedStock: string
      availableStock: string
    } | null
  }>
  cancellationReason: string | null
}

const T1 = '2026-01-01T10:00:00.000Z'
const T2 = '2026-01-01T10:05:00.000Z'
const T3 = '2026-01-01T10:10:00.000Z'

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function makeWorkOrder(overrides: Partial<WorkOrderFixture> = {}): WorkOrderFixture {
  return {
    id: 'wo-1',
    orderNo: 'WO-0001',
    status: 'draft',
    priority: 'normal',
    odometerIn: 45000,
    customerComplaint: 'Engine noise',
    diagnosis: 'Initial diagnosis',
    subtotal: '125.00',
    taxAmount: '0.00',
    total: '125.00',
    saleId: null,
    customerId: 'cust-1',
    vehicleId: 'veh-1',
    warehouseId: 'wh-1',
    costCenterId: null,
    createdAt: '2026-01-01T09:00:00.000Z',
    updatedAt: T1,
    customer: { id: 'cust-1', name: 'John Doe', phone: '555-0100', email: null },
    vehicle: {
      id: 'veh-1',
      make: 'Toyota',
      model: 'Camry',
      year: 2022,
      licensePlate: 'ABC-123',
      currentMileage: 45000,
      customerId: 'cust-1',
      vehicleTypeId: null,
      vehicleType: null,
    },
    warehouse: { id: 'wh-1', name: 'Main Warehouse', code: 'MAIN' },
    assignedUser: null,
    createdByUser: null,
    services: [
      {
        id: 'svc-1',
        serviceTypeId: 'st-1',
        description: null,
        hours: '2.50',
        rate: '40.00',
        amount: '100.00',
        serviceType: { id: 'st-1', name: 'Oil Change', defaultHours: '2.50', defaultRate: '40.00' },
        technician: null,
      },
    ],
    parts: [
      {
        id: 'part-1',
        itemId: 'item-1',
        quantity: '1',
        unitPrice: '25.00',
        total: '25.00',
        coreCharge: null,
        item: {
          id: 'item-1',
          name: 'Oil Filter',
          sellingPrice: '25.00',
          currentStock: '10',
          reservedStock: '0',
          availableStock: '10',
        },
      },
    ],
    cancellationReason: null,
    ...overrides,
  }
}

let latestRealtimeFns: Array<() => void | Promise<void>> = []
let currentWorkOrder: WorkOrderFixture
let workOrderGetCalls: number
let putRequests: Array<{ url: string; body: Record<string, unknown> }>
let nextWorkOrderGetQueue: Array<() => Promise<WorkOrderFixture>>
let nextWorkOrderPutQueue: Array<(body: Record<string, unknown>) => Promise<Response> | Response>

function setupFetchMock() {
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    const method = (init?.method || 'GET').toUpperCase()

    if (url === '/api/work-orders/wo-1' && method === 'GET') {
      workOrderGetCalls += 1
      const nextGet = nextWorkOrderGetQueue.shift()
      const payload = nextGet ? await nextGet() : currentWorkOrder
      return {
        ok: true,
        status: 200,
        json: async () => payload,
      } as Response
    }

    if (url === '/api/work-orders/wo-1' && method === 'PUT') {
      const parsed = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
      putRequests.push({ url, body: parsed })
      const nextPut = nextWorkOrderPutQueue.shift()
      if (nextPut) {
        return await nextPut(parsed)
      }
      currentWorkOrder = {
        ...currentWorkOrder,
        diagnosis: parsed.diagnosis !== undefined ? (parsed.diagnosis as string | null) : currentWorkOrder.diagnosis,
        customerComplaint: parsed.customerComplaint !== undefined ? (parsed.customerComplaint as string | null) : currentWorkOrder.customerComplaint,
        updatedAt: T2,
      }
      return {
        ok: true,
        status: 200,
        json: async () => currentWorkOrder,
      } as Response
    }

    if (url === '/api/work-orders/wo-1/invoice' && method === 'POST') {
      return { ok: true, status: 200, json: async () => ({ id: 'inv-1' }) } as Response
    }

    if (url === '/api/work-orders/wo-1/services' && method === 'PUT') {
      const parsed = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
      const serviceId = String(parsed.serviceId || '')
      const hoursNum = Number(parsed.hours ?? 0)
      const rateNum = Number(parsed.rate ?? 0)
      currentWorkOrder = {
        ...currentWorkOrder,
        updatedAt: T2,
        services: currentWorkOrder.services.map((s) =>
          s.id === serviceId
            ? {
                ...s,
                hours: hoursNum.toFixed(2),
                rate: rateNum.toFixed(2),
                amount: (hoursNum * rateNum).toFixed(2),
              }
            : s,
        ),
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ workOrderUpdatedAt: T2 }),
      } as Response
    }

    if (url.startsWith('/api/customers')) {
      return {
        ok: true,
        status: 200,
        json: async () => [{ id: 'cust-1', name: 'John Doe', phone: '555-0100', email: null }],
      } as Response
    }

    if (url.startsWith('/api/vehicles?all=true')) {
      return {
        ok: true,
        status: 200,
        json: async () => [
          {
            id: 'veh-1',
            make: 'Toyota',
            model: 'Camry',
            year: 2022,
            licensePlate: 'ABC-123',
            currentMileage: 45000,
            customerId: 'cust-1',
            vehicleTypeId: null,
            vehicleType: null,
          },
        ],
      } as Response
    }

    if (url.startsWith('/api/service-types')) {
      return {
        ok: true,
        status: 200,
        json: async () => [{ id: 'st-1', name: 'Oil Change', defaultHours: '2.50', defaultRate: '40.00' }],
      } as Response
    }

    return {
      ok: true,
      status: 200,
      json: async () => [],
    } as Response
  }) as unknown as typeof fetch
}

async function triggerBackgroundRefresh() {
  await act(async () => {
    await Promise.all(latestRealtimeFns.map((fn) => fn()))
  })
}

async function startBackgroundRefresh(): Promise<{ done: Promise<unknown[]> }> {
  let promise!: Promise<unknown[]>
  await act(async () => {
    promise = Promise.all(latestRealtimeFns.map((fn) => fn()))
    await Promise.resolve()
  })
  return { done: promise }
}

async function renderLoadedWorkOrder() {
  const params = Promise.resolve({ slug: 'acme', id: 'wo-1' })
  let view!: ReturnType<typeof render>
  await act(async () => {
    view = render(
      <React.Suspense fallback={null}>
        <WorkOrderDetailPage params={params} />
      </React.Suspense>,
    )
  })
  await screen.findByRole('heading', { name: 'WO-0001' })
  await waitFor(() => {
    expect(screen.getByPlaceholderText('Enter diagnosis...')).toHaveValue('Initial diagnosis')
  })
  return view
}

beforeEach(() => {
  jest.clearAllMocks()
  latestRealtimeFns = []
  currentWorkOrder = makeWorkOrder()
  workOrderGetCalls = 0
  putRequests = []
  nextWorkOrderGetQueue = []
  nextWorkOrderPutQueue = []
  mockUseRealtimeDataMultiple.mockImplementation((fetchFns: Array<() => void | Promise<void>>) => {
    latestRealtimeFns = fetchFns
    return { refreshAll: jest.fn(), isRealtime: false, isConnected: false }
  })
  setupFetchMock()
})

afterEach(() => {
  jest.useRealTimers()
  cleanup()
})

describe('WorkOrderDetailPage background refresh', () => {
  it.each([
    ['Hours', 'Services', '2.5'],
    ['Qty', 'Parts', '1'],
  ])('shows zero when %s is cleared and keeps other unsaved edits', async (_field, heading, quantity) => {
    await renderLoadedWorkOrder()
    const diagnosis = screen.getByPlaceholderText('Enter diagnosis...')
    fireEvent.change(diagnosis, { target: { value: 'Unsaved diagnosis' } })

    const section = screen.getByRole('heading', { name: heading }).closest('div')?.parentElement
    const row = within(within(section as HTMLElement).getAllByRole('row')[1])
    fireEvent.click(row.getByText(quantity, { selector: 'div' }))
    const input = row.getByRole('spinbutton')
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.blur(input)

    expect(row.getByText('0.000')).toBeInTheDocument()
    expect(diagnosis).toHaveValue('Unsaved diagnosis')

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })) })

    const writes = jest.mocked(global.fetch).mock.calls.filter(([, options]) =>
      options?.method && options.method !== 'GET',
    )
    expect(writes).toEqual([])
    expect(await screen.findByText('Enter valid hours and quantities greater than zero before saving.')).toBeVisible()
    expect(diagnosis).toHaveValue('Unsaved diagnosis')
  })

  it.each([
    ['Hours', 'Services', '2.5', '100.000'],
    ['Qty', 'Parts', '1', '25.000'],
  ])('rejects an over-precision %s edit at the cell', async (_field, heading, quantity, total) => {
    await renderLoadedWorkOrder()
    const section = screen.getByRole('heading', { name: heading }).closest('div')?.parentElement
    const row = within(within(section as HTMLElement).getAllByRole('row')[1])
    fireEvent.click(row.getByText(quantity, { selector: 'div' }))
    const input = row.getByRole('spinbutton')
    fireEvent.change(input, { target: { value: '1.1234567890123456' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(row.getAllByText(total)).not.toHaveLength(0)
    fireEvent.click(row.getByText(quantity, { selector: 'div' }))
    expect(row.getByRole('spinbutton')).toHaveValue(Number(quantity))
  })

  it('shows exact KWD part lines and a footer summed after rounding each line', async () => {
    jest.useFakeTimers({
      now: new Date(T1),
      doNotFake: ['performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    })
    const [part] = currentWorkOrder.parts
    currentWorkOrder = makeWorkOrder({
      parts: [
        { ...part, quantity: '3', unitPrice: '0.100', total: '0.300' },
        { ...part, id: 'part-2', quantity: '0.5', unitPrice: '0.001', total: '0.001' },
        { ...part, id: 'part-3', quantity: '0.5', unitPrice: '0.001', total: '0.001' },
      ],
    })
    await renderLoadedWorkOrder()

    const section = screen.getByRole('heading', { name: 'Parts' }).closest('div')?.parentElement
    const rows = within(section as HTMLElement).getAllByRole('row')
    expect(within(rows[1]).getByText('0.300')).toBeInTheDocument()
    expect(within(rows[2]).getAllByText('0.001')).toHaveLength(2)
    expect(within(rows[3]).getAllByText('0.001')).toHaveLength(2)
    expect(within(rows[4]).getByText('0.302')).toBeInTheDocument()

    fireEvent.click(within(rows[1]).getByText('0.100'))
    const price = within(rows[1]).getByRole('spinbutton')
    fireEvent.change(price, { target: { value: '0.101' } })
    fireEvent.blur(price)
    expect(within(rows[1]).getByText('0.303')).toBeInTheDocument()
    expect(within(rows[4]).getByText('0.305')).toBeInTheDocument()
  })

  it('preserves unsaved header edits when a background refresh arrives', async () => {
    const user = userEvent.setup({ delay: null })
    await renderLoadedWorkOrder()

    const diagnosisField = screen.getByPlaceholderText('Enter diagnosis...')
    await user.clear(diagnosisField)
    await user.type(diagnosisField, 'Local edit')

    currentWorkOrder = makeWorkOrder({
      diagnosis: 'Server overwrote diagnosis',
      updatedAt: T2,
    })

    await triggerBackgroundRefresh()

    expect(diagnosisField).toHaveValue('Local edit')
  })

  it('preserves unsaved service row edits when a background refresh returns a different services list', async () => {
    const user = userEvent.setup({ delay: null })
    await renderLoadedWorkOrder()

    const servicesSection = screen.getByRole('heading', { name: 'Services' }).closest('div')?.parentElement
    expect(servicesSection).not.toBeNull()
    const servicesScope = within(servicesSection as HTMLElement)

    await user.click(servicesScope.getByText('2.5'))
    const hoursInput = servicesScope.getByRole('spinbutton')
    await user.clear(hoursInput)
    await user.type(hoursInput, '5{Enter}')

    await waitFor(() => {
      expect(servicesScope.getAllByText('200.000')).toHaveLength(2)
    })

    currentWorkOrder = makeWorkOrder({
      updatedAt: T2,
      services: [
        {
          id: 'svc-2',
          serviceTypeId: 'st-2',
          description: null,
          hours: '3.00',
          rate: '80.00',
          amount: '240.00',
          serviceType: { id: 'st-2', name: 'Brake Replacement', defaultHours: '3.00', defaultRate: '80.00' },
          technician: null,
        },
      ],
    })

    await triggerBackgroundRefresh()

    expect(servicesScope.getByText('Oil Change')).toBeInTheDocument()
    expect(servicesScope.getAllByText('200.000')).toHaveLength(2)
    expect(servicesScope.queryByText('Brake Replacement')).not.toBeInTheDocument()
  })

  it('keeps the original expectedUpdatedAt for the conflict check after a skipped background refresh', async () => {
    const user = userEvent.setup({ delay: null })
    await renderLoadedWorkOrder()

    const diagnosisField = screen.getByPlaceholderText('Enter diagnosis...')
    await user.clear(diagnosisField)
    await user.type(diagnosisField, 'Local edit')

    currentWorkOrder = makeWorkOrder({
      diagnosis: 'Concurrent server edit',
      updatedAt: T2,
    })

    await triggerBackgroundRefresh()

    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(putRequests).toHaveLength(1)
    })
    expect(putRequests[0].url).toBe('/api/work-orders/wo-1')
    expect(putRequests[0].body.expectedUpdatedAt).toBe(T1)
    expect(putRequests[0].body.expectedUpdatedAt).not.toBe(T2)
  })

  it('applies background refresh updates when the page has no unsaved edits', async () => {
    await renderLoadedWorkOrder()

    currentWorkOrder = makeWorkOrder({
      diagnosis: 'Fresh server diagnosis',
      updatedAt: T2,
    })

    await triggerBackgroundRefresh()

    await waitFor(() => {
      expect(screen.getByPlaceholderText('Enter diagnosis...')).toHaveValue('Fresh server diagnosis')
    })
  })

  it('catches up with the server state after Discard when a background refresh was skipped', async () => {
    const user = userEvent.setup({ delay: null })
    await renderLoadedWorkOrder()

    const diagnosisField = screen.getByPlaceholderText('Enter diagnosis...')
    await user.clear(diagnosisField)
    await user.type(diagnosisField, 'Temp edit')

    currentWorkOrder = makeWorkOrder({
      diagnosis: 'Newer server diagnosis',
      updatedAt: T2,
    })

    await triggerBackgroundRefresh()
    expect(diagnosisField).toHaveValue('Temp edit')

    const callsBeforeDiscard = workOrderGetCalls
    expect(callsBeforeDiscard).toBe(1)
    await user.click(screen.getByRole('button', { name: 'Discard' }))

    await waitFor(() => {
      expect(workOrderGetCalls).toBe(callsBeforeDiscard + 1)
      expect(diagnosisField).toHaveValue('Newer server diagnosis')
    })
  })

  it('drops an in-flight background response when an edit starts before it resolves', async () => {
    const user = userEvent.setup({ delay: null })
    await renderLoadedWorkOrder()

    const deferredGet = createDeferred<WorkOrderFixture>()
    nextWorkOrderGetQueue.push(() => deferredGet.promise)

    const bgRefresh = await startBackgroundRefresh()

    const diagnosisField = screen.getByPlaceholderText('Enter diagnosis...')
    await user.clear(diagnosisField)
    await user.type(diagnosisField, 'Edited while in flight')

    await act(async () => {
      deferredGet.resolve(
        makeWorkOrder({
          diagnosis: 'Stale server diagnosis',
          updatedAt: T2,
        }),
      )
      await bgRefresh.done
    })

    expect(diagnosisField).toHaveValue('Edited while in flight')

    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(putRequests).toHaveLength(1)
    })
    expect(putRequests[0].body.expectedUpdatedAt).toBe(T1)
  })

  it('preserves an uncommitted grid cell draft during background refresh and keeps original expectedUpdatedAt on save', async () => {
    const user = userEvent.setup({ delay: null })
    await renderLoadedWorkOrder()

    const servicesSection = screen.getByRole('heading', { name: 'Services' }).closest('div')?.parentElement
    expect(servicesSection).not.toBeNull()
    const servicesScope = within(servicesSection as HTMLElement)

    await user.click(servicesScope.getByText('2.5'))
    const hoursInput = servicesScope.getByRole('spinbutton')
    await user.clear(hoursInput)
    await user.type(hoursInput, '4')
    expect(hoursInput).toHaveValue(4)

    currentWorkOrder = makeWorkOrder({
      updatedAt: T2,
      services: [
        {
          id: 'svc-1',
          serviceTypeId: 'st-1',
          description: null,
          hours: '6.00',
          rate: '40.00',
          amount: '240.00',
          serviceType: { id: 'st-1', name: 'Oil Change', defaultHours: '2.50', defaultRate: '40.00' },
          technician: null,
        },
      ],
    })

    await triggerBackgroundRefresh()

    expect(hoursInput).toBeInTheDocument()
    expect(hoursInput).toHaveValue(4)

    await user.keyboard('{Enter}')

    await waitFor(() => {
      expect(servicesScope.getAllByText('160.000')).toHaveLength(2)
    })

    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(putRequests).toHaveLength(1)
    })
    expect(putRequests[0].body.expectedUpdatedAt).toBe(T1)
  })

  it('retries a skipped background refresh after an open grid cell is closed with Escape', async () => {
    jest.useFakeTimers({ doNotFake: ['performance'] })
    const user = userEvent.setup({ delay: null, advanceTimers: jest.advanceTimersByTime })
    try {
      await renderLoadedWorkOrder()
      const callsAfterLoad = workOrderGetCalls
      expect(callsAfterLoad).toBe(1)

      const servicesSection = screen.getByRole('heading', { name: 'Services' }).closest('div')?.parentElement
      expect(servicesSection).not.toBeNull()
      const servicesScope = within(servicesSection as HTMLElement)

      await user.click(servicesScope.getByText('2.5'))
      expect(servicesScope.getByRole('spinbutton')).toBeInTheDocument()

      currentWorkOrder = makeWorkOrder({
        updatedAt: T2,
        services: [
          {
            id: 'svc-1',
            serviceTypeId: 'st-1',
            description: null,
            hours: '4.50',
            rate: '40.00',
            amount: '180.00',
            serviceType: { id: 'st-1', name: 'Oil Change', defaultHours: '2.50', defaultRate: '40.00' },
            technician: null,
          },
        ],
      })

      await triggerBackgroundRefresh()
      expect(workOrderGetCalls).toBe(callsAfterLoad)

      await user.keyboard('{Escape}')
      expect(servicesScope.queryByRole('spinbutton')).not.toBeInTheDocument()

      await act(async () => {
        jest.advanceTimersByTime(2100)
        await Promise.resolve()
      })

      await waitFor(() => {
        expect(servicesScope.getByText('4.5')).toBeInTheDocument()
        expect(servicesScope.getAllByText('180.000')).toHaveLength(2)
      })
      expect(workOrderGetCalls).toBe(callsAfterLoad + 1)
    } finally {
      jest.useRealTimers()
    }
  })

  it('ignores an older out-of-order background response when a newer one already applied', async () => {
    await renderLoadedWorkOrder()

    const firstDeferred = createDeferred<WorkOrderFixture>()
    const secondDeferred = createDeferred<WorkOrderFixture>()
    nextWorkOrderGetQueue.push(() => firstDeferred.promise, () => secondDeferred.promise)

    const firstBg = await startBackgroundRefresh()
    const secondBg = await startBackgroundRefresh()

    await act(async () => {
      secondDeferred.resolve(
        makeWorkOrder({
          diagnosis: 'Newer second diagnosis',
          updatedAt: T3,
        }),
      )
      await secondBg.done
    })

    const diagnosisField = screen.getByPlaceholderText('Enter diagnosis...')
    expect(diagnosisField).toHaveValue('Newer second diagnosis')

    await act(async () => {
      firstDeferred.resolve(
        makeWorkOrder({
          diagnosis: 'Older first diagnosis',
          updatedAt: T2,
        }),
      )
      await firstBg.done
    })

    expect(diagnosisField).toHaveValue('Newer second diagnosis')
  })

  it('drops a stale pre-save background response that resolves after a successful save', async () => {
    const user = userEvent.setup({ delay: null })
    await renderLoadedWorkOrder()

    const staleDeferred = createDeferred<WorkOrderFixture>()
    nextWorkOrderGetQueue.push(() => staleDeferred.promise)

    const staleBg = await startBackgroundRefresh()

    const diagnosisField = screen.getByPlaceholderText('Enter diagnosis...')
    await user.clear(diagnosisField)
    await user.type(diagnosisField, 'Saved diagnosis')

    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(putRequests).toHaveLength(1)
      expect(screen.getByRole('button', { name: 'Submit' })).toBeInTheDocument()
    })

    await act(async () => {
      staleDeferred.resolve(
        makeWorkOrder({
          diagnosis: 'Initial diagnosis',
          updatedAt: T1,
        }),
      )
      await staleBg.done
    })

    expect(diagnosisField).toHaveValue('Saved diagnosis')
  })

  it('shows a success toast after Submit & Create Invoice (journey: no success message)', async () => {
    const user = userEvent.setup({ delay: null })
    await renderLoadedWorkOrder()

    await user.click(screen.getByRole('button', { name: 'Submit' }))
    await user.click(await screen.findByRole('button', { name: 'Submit & Create Invoice' }))

    await waitFor(() => {
      expect(mockToastSuccess).toHaveBeenCalledWith('Work order submitted and invoice created')
    })
  })

  it('retries a failed background refresh after the retry delay and shows the new data', async () => {
    jest.useFakeTimers({ doNotFake: ['performance'] })
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await renderLoadedWorkOrder()
      const callsAfterLoad = workOrderGetCalls
      expect(callsAfterLoad).toBe(1)

      nextWorkOrderGetQueue.push(() => Promise.reject(new Error('Network error')))
      currentWorkOrder = makeWorkOrder({
        diagnosis: 'Recovered after retry',
        updatedAt: T2,
      })

      await triggerBackgroundRefresh()
      expect(workOrderGetCalls).toBe(callsAfterLoad + 1)
      expect(screen.getByPlaceholderText('Enter diagnosis...')).toHaveValue('Initial diagnosis')

      await act(async () => {
        jest.advanceTimersByTime(2100)
        await Promise.resolve()
      })

      await waitFor(() => {
        expect(workOrderGetCalls).toBe(callsAfterLoad + 2)
        expect(screen.getByPlaceholderText('Enter diagnosis...')).toHaveValue('Recovered after retry')
      })
    } finally {
      consoleErrorSpy.mockRestore()
      jest.useRealTimers()
    }
  })

  it('keeps local edit when a pre-save background GET resolves after a failed save and reloads on Discard', async () => {
    const user = userEvent.setup({ delay: null })
    await renderLoadedWorkOrder()

    const preSaveDeferred = createDeferred<WorkOrderFixture>()
    nextWorkOrderGetQueue.push(() => preSaveDeferred.promise)

    const preSaveBg = await startBackgroundRefresh()

    const diagnosisField = screen.getByPlaceholderText('Enter diagnosis...')
    await user.clear(diagnosisField)
    await user.type(diagnosisField, 'Typed edit before failed save')

    currentWorkOrder = makeWorkOrder({
      diagnosis: 'Latest server diagnosis',
      updatedAt: T2,
    })
    nextWorkOrderPutQueue.push(() => ({
      ok: false,
      status: 409,
      json: async () => ({ error: 'Conflict' }),
    } as Response))

    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(putRequests).toHaveLength(1)
      expect(screen.getByText('Conflict')).toBeInTheDocument()
    })

    await act(async () => {
      preSaveDeferred.resolve(
        makeWorkOrder({
          diagnosis: 'Stale pre-save diagnosis',
          updatedAt: T1,
        }),
      )
      await preSaveBg.done
    })

    expect(diagnosisField).toHaveValue('Typed edit before failed save')

    await user.click(screen.getByRole('button', { name: 'OK' }))
    const callsBeforeDiscard = workOrderGetCalls

    await user.click(screen.getByRole('button', { name: 'Discard' }))

    await waitFor(() => {
      expect(workOrderGetCalls).toBe(callsBeforeDiscard + 1)
      expect(diagnosisField).toHaveValue('Latest server diagnosis')
    })
  })

  it('drops an in-flight catch-up GET after Discard when a new edit starts before it resolves', async () => {
    const user = userEvent.setup({ delay: null })
    await renderLoadedWorkOrder()

    const diagnosisField = screen.getByPlaceholderText('Enter diagnosis...')
    await user.clear(diagnosisField)
    await user.type(diagnosisField, 'First edit')

    currentWorkOrder = makeWorkOrder({
      diagnosis: 'Server diagnosis',
      updatedAt: T2,
    })

    await triggerBackgroundRefresh()
    expect(diagnosisField).toHaveValue('First edit')

    const catchUpDeferred = createDeferred<WorkOrderFixture>()
    nextWorkOrderGetQueue.push(() => catchUpDeferred.promise)

    const callsBeforeDiscard = workOrderGetCalls
    await user.click(screen.getByRole('button', { name: 'Discard' }))

    await waitFor(() => {
      expect(workOrderGetCalls).toBe(callsBeforeDiscard + 1)
    })

    await user.clear(diagnosisField)
    await user.type(diagnosisField, 'Second edit while catch-up in flight')

    await act(async () => {
      catchUpDeferred.resolve(
        makeWorkOrder({
          diagnosis: 'Server diagnosis overwriting second edit',
          updatedAt: T2,
        }),
      )
      await Promise.resolve()
    })

    expect(diagnosisField).toHaveValue('Second edit while catch-up in flight')
  })

  it('makes no further GET requests after unmount when an in-flight background GET resolves and timers advance', async () => {
    jest.useFakeTimers({ doNotFake: ['performance'] })
    try {
      const { unmount } = await renderLoadedWorkOrder()

      const deferredBg = createDeferred<WorkOrderFixture>()
      nextWorkOrderGetQueue.push(() => deferredBg.promise)

      const bgRefresh = await startBackgroundRefresh()
      const callsAfterBgStart = workOrderGetCalls
      expect(callsAfterBgStart).toBe(2)

      unmount()

      await act(async () => {
        deferredBg.resolve(
          makeWorkOrder({
            diagnosis: 'Should not apply after unmount',
            updatedAt: T2,
          }),
        )
        await bgRefresh.done
      })

      await act(async () => {
        jest.advanceTimersByTime(10000)
        await Promise.resolve()
      })

      expect(workOrderGetCalls).toBe(callsAfterBgStart)
    } finally {
      jest.useRealTimers()
    }
  })
})
