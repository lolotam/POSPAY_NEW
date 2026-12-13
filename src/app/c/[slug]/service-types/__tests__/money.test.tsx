/**
 * Station 2.7d (PM money rule): the money of the lines of a service type.
 *
 * The route of the work orders (`src/app/api/work-orders/route.ts`) prices
 * the line of a service with the hours times the rate, rounded once at the
 * decimals of the currency. The screen of the service types must read the
 * line the same way.
 */

import { cleanup, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { mulMoney } from '@/lib/money'

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))

import ServiceTypesPage from '../page'

const KWD_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'auto_service',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const SERVICE_TYPE = {
  id: 'st-1',
  name: 'Oil change',
  description: null,
  defaultHours: '2.30',
  defaultRate: '0.255',
  groupId: null,
  group: null,
  isActive: true,
}

const fetchMock = jest.fn()

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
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
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      writable: true,
      value: () => [],
    })
  }
})

beforeEach(() => {
  fetchMock.mockReset()
  global.fetch = fetchMock as unknown as typeof fetch
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/api/service-types')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: [SERVICE_TYPE],
          pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
        }),
      } as Response
    }
    if (url.includes('/api/service-type-groups')) {
      return { ok: true, status: 200, json: async () => [] } as Response
    }
    return { ok: true, status: 200, json: async () => [] } as Response
  })
})

afterEach(() => {
  cleanup()
})

describe('The money of the lines of a service type (station 2.7d)', () => {
  it('prices the line the way the route of the work orders prices it', async () => {
    renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ServiceTypesPage />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    expect(await screen.findByText('Oil change')).toBeInTheDocument()

    // The route of the work orders: the hours times the rate, rounded once at
    // the decimals of the currency.
    const expected = mulMoney(
      SERVICE_TYPE.defaultHours,
      SERVICE_TYPE.defaultRate,
      'KWD',
    )
    expect(expected).toBe('0.587')

    await waitFor(() => {
      expect(screen.getByText(expected)).toBeInTheDocument()
    })
  })
})
