/** @jest-environment node */
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { readBookingNavigation } from '@/lib/appointments/booking/read'
import Page from '../page'

jest.mock('next/navigation', () => ({ notFound: () => { throw Error('NEXT_NOT_FOUND') } }))
jest.mock('next-intl/server', () => ({ getLocale: async () => 'en' }))
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/branches/scope', () => ({ scopeOf: () => ({ mode: 'company' }) }))
jest.mock('@/lib/db', () => ({ withTenant: jest.fn((_session, run) => run({})) }))
jest.mock('@/lib/appointments/booking/read', () => ({ readBookingNavigation: jest.fn(async () => []), readBookingBranch: jest.fn() }))
jest.mock('@/components/appointments/ServiceAppointments', () => ({ ScopedServiceAppointments: jest.fn() }))

const params = (slug: string) => ({ params: Promise.resolve({ slug }) })

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(authWithCompany).mockResolvedValue({ user: { tenantSlug: 'salon-a', tenantId: 'tenant-A', id: 'actor' } } as
    Awaited<ReturnType<typeof authWithCompany>>)
})

it('rejects another tenant slug before any booking lookup', async () => {
  await expect(Page(params('salon-b'))).rejects.toThrow('NEXT_NOT_FOUND')
  expect(withTenant).not.toHaveBeenCalled()
})

it('requires current booking visibility on the correct tenant slug', async () => {
  await expect(Page(params('salon-a'))).rejects.toThrow('NEXT_NOT_FOUND')
  expect(readBookingNavigation).toHaveBeenCalledTimes(1)
})
