/**
 * The create flow of an appointment (QA walk of the auto service).
 *
 * The route of the appointments answers the parent appointment under the
 * `appointment` field, so a reader that asks the root of the answer for an id
 * finds nothing. The screen then built the address of an appointment that does
 * not exist: /appointments/undefined.
 */

import * as React from 'react'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import {
  readCreatedAppointmentId,
  appointmentDetailPath,
} from '@/lib/appointments/created-appointment'

const mockRouter = { push: jest.fn(), replace: jest.fn(), prefetch: jest.fn(), back: jest.fn() }

jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  usePathname: () => '/c/test-shop/appointments/new',
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ slug: 'test-shop', id: 'new' }),
}))

jest.mock('@/hooks', () => ({
  useRealtimeData: () => {},
}))

jest.mock('@/components/modals', () => ({
  CancellationReasonModal: () => null,
  CustomerFormModal: () => null,
  VehicleModal: () => null,
  ServiceTypeModal: () => null,
}))

jest.mock('@/components/ui/document-comments', () => ({
  DocumentCommentsAndActivity: () => null,
}))

jest.mock('@/components/ui/creatable-select', () => ({
  CreatableSelect: () => null,
}))

const mockToast = { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() }

jest.mock('@/components/ui/toast', () => ({
  toast: mockToast,
}))

import TenantAppointmentPage from '@/app/c/[slug]/appointments/[id]/page'
import DashboardAppointmentPage from '@/app/(dashboard)/appointments/[id]/page'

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

const CREATED_APPOINTMENT_ID = 'appt-created-1'

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
})

beforeEach(() => {
  jest.clearAllMocks()
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url === '/api/appointments' && init && init.method === 'POST') {
      // The shape of the answer of the route: the parent appointment lives
      // under `appointment`, and the root of the answer carries no id.
      return {
        ok: true,
        status: 201,
        json: async () => ({
          appointment: { id: CREATED_APPOINTMENT_ID },
          totalCreated: 1,
          isRecurring: false,
        }),
      } as Response
    }
    if (url === '/api/appointments/check-conflicts') {
      return { ok: true, status: 200, json: async () => ({ conflicts: [] }) } as Response
    }
    return { ok: true, status: 200, json: async () => [] } as Response
  }) as unknown as typeof fetch
})

/** Renders the create form, fills the two fields the route requires and submits. */
async function submitCreateForm(
  Page: React.ComponentType,
  company: CompanyContext,
): Promise<HTMLElement> {
  const result = renderWithIntl(
    <CompanyContextProvider value={company}>
      <Page />
    </CompanyContextProvider>,
    { locale: 'en' },
  )

  const date = result.container.querySelector('input[type="date"]') as HTMLInputElement | null
  const time = result.container.querySelector('input[type="time"]') as HTMLInputElement | null
  expect(date).not.toBeNull()
  expect(time).not.toBeNull()

  fireEvent.change(date!, { target: { value: '2026-03-20' } })
  fireEvent.change(time!, { target: { value: '10:30' } })

  fireEvent.click(screen.getByRole('button', { name: 'Create Appointment' }))

  return result.container
}

describe('the create flow of an appointment', () => {
  it('opens the appointment the route created inside the company of the reader', async () => {
    await submitCreateForm(TenantAppointmentPage, COMPANY)

    await waitFor(() => {
      expect(mockRouter.replace).toHaveBeenCalledTimes(1)
    })

    const target = mockRouter.replace.mock.calls[0][0] as string
    expect(target).toBe('/c/test-shop/appointments/' + CREATED_APPOINTMENT_ID)
    expect(target).not.toContain('undefined')
  })

  it('opens the appointment the route created on the plain dashboard route', async () => {
    await submitCreateForm(DashboardAppointmentPage, { ...COMPANY, tenantSlug: '' })

    await waitFor(() => {
      expect(mockRouter.replace).toHaveBeenCalledTimes(1)
    })

    const target = mockRouter.replace.mock.calls[0][0] as string
    expect(target).toBe('/appointments/' + CREATED_APPOINTMENT_ID)
    expect(target).not.toContain('undefined')
  })

  it('reads the id of the answer of the route from the appointment it names', () => {
    // The route answers the parent appointment and the number of the
    // recurring children; a reader that asks the root finds nothing.
    expect(
      readCreatedAppointmentId({
        appointment: { id: CREATED_APPOINTMENT_ID },
        totalCreated: 1,
        isRecurring: false,
      }),
    ).toBe(CREATED_APPOINTMENT_ID)

    // A route that answers the appointment directly is still read.
    expect(readCreatedAppointmentId({ id: CREATED_APPOINTMENT_ID })).toBe(CREATED_APPOINTMENT_ID)
    expect(readCreatedAppointmentId({})).toBeNull()
  })

  it('builds the address of the appointment inside the company of the reader', () => {
    expect(appointmentDetailPath('test-shop', 'appt-1')).toBe('/c/test-shop/appointments/appt-1')
    expect(appointmentDetailPath('', 'appt-1')).toBe('/appointments/appt-1')
    expect(appointmentDetailPath(undefined, 'appt-1')).toBe('/appointments/appt-1')
  })
})
