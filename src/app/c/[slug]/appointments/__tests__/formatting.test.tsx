/**
 * Station 2.7 (T067): the days and the times of an appointment.
 *
 * The day of an appointment is the civil day it names, and the time of an
 * appointment is the wall time it carries, read in the clock of the tenant.
 * A stored business date never moves with the zone of the reader.
 */

import * as React from 'react'
import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'

const mockAppointments = [
  {
    id: 'a1',
    scheduledDate: '2024-01-15',
    scheduledTime: '14:30',
    durationMinutes: 30,
    status: 'scheduled',
    notes: null,
    customerId: null,
    vehicleId: null,
    serviceTypeId: null,
    workOrderId: null,
    cancellationReason: null,
    recurrencePattern: null,
    recurrenceEndDate: null,
    parentAppointmentId: null,
    customer: null,
    vehicle: null,
    serviceType: null,
    workOrder: null,
  },
]

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  useParams: () => ({ slug: 'test-shop', id: 'a1' }),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => {},
}))

jest.mock('@/hooks/useExport', () => ({
  useExport: () => ({
    showExportDialog: false,
    openExport: jest.fn(),
    closeExport: jest.fn(),
  }),
}))

jest.mock('@/hooks', () => ({
  usePaginatedData: () => ({
    data: mockAppointments,
    pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
    loading: false,
    search: '',
    setSearch: jest.fn(),
    setPage: jest.fn(),
    setPageSize: jest.fn(),
    refresh: jest.fn(),
  }),
  useRealtimeData: () => {},
}))

jest.mock('@/components/appointments', () => ({
  AppointmentCalendar: () => null,
}))

jest.mock('@/components/modals', () => ({
  CancellationReasonModal: () => null,
}))

jest.mock('@/components/ui/document-comments', () => ({
  DocumentCommentsAndActivity: () => null,
}))

jest.mock('@/components/layout/ListPageLayout', () => ({
  ListPageLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))

import AppointmentsPage from '@/app/c/[slug]/appointments/page'
import AppointmentDetailPage from '@/app/c/[slug]/appointments/[id]/page'

const COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'auto_service',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
  timezone: 'Asia/Kuwait',
}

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

describe('the appointments through the shared formatting layer', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/appointments/a1') {
        return { ok: true, status: 200, json: async () => mockAppointments[0] } as Response
      }
      if (url.startsWith('/api/tenant')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ timezone: 'Asia/Kuwait' }),
        } as Response
      }
      return { ok: true, status: 200, json: async () => ([]) } as Response
    }) as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it.each([
    ['list', AppointmentsPage],
    ['detail', AppointmentDetailPage],
  ])('names the full appointment date in Arabic on the %s page', async (_page, Page) => {
    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <Page />
      </CompanyContextProvider>,
      { locale: 'ar' },
    )

    // The day of an appointment is the day it names, in the words of the
    // language of the screen.
    expect(await screen.findByText('الاثنين، 15 يناير 2024')).toBeInTheDocument()
  })

  it('writes the time of an appointment in the clock of the tenant', async () => {
    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <AppointmentsPage />
      </CompanyContextProvider>,
      { locale: 'ar' },
    )

    // The stored wall time of 14:30 is the two of the afternoon in the clock
    // of the tenant.
    expect(await screen.findByText('2:30 م')).toBeInTheDocument()
    expect(screen.queryByText('14:30')).toBeNull()
  })
})
