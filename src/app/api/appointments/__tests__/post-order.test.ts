/** @jest-environment node */
// APPT-POST-ORDER-TEST

jest.mock('@/lib/appointments/guard', () => ({
  openServiceCenterSession: async () => ({ session: { user: { tenantId: '44444444-4444-4444-8444-444444444444' } } }),
}))
jest.mock('@/lib/db', () => ({
  withTenantTransaction: (_ctx: unknown, run: (db: typeof mockTx) => Promise<unknown>) => run(mockTx),
}))
jest.mock('@/lib/branches/writers', () => ({ branchOfDefault: async () => '55555555-5555-4555-8555-555555555555' }))
jest.mock('@/lib/branches/scope', () => ({
  scopeOf: () => ({}),
  requireBranchAccess: () => undefined,
}))
jest.mock('@/lib/auth', () => ({ resolveUserIdRequired: jest.fn() }))
jest.mock('@/lib/validation/tenant-references', () => ({
  assertReferencesAvailable: jest.fn(),
  referenceErrorResponse: () => null,
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: () => null }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: async () => undefined }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: async () => undefined }))

import { NextRequest } from 'next/server'
import { resolveUserIdRequired } from '@/lib/auth'
import { appointments } from '@/lib/db/schema'
import { assertReferencesAvailable } from '@/lib/validation/tenant-references'
import { POST } from '../route'

const TENANT_ID = '44444444-4444-4444-8444-444444444444'
const USER_ID = '66666666-6666-4666-8666-666666666666'
const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111'
const VEHICLE_ID = '22222222-2222-4222-8222-222222222222'
const SERVICE_TYPE_ID = '33333333-3333-4333-8333-333333333333'
const PARENT_ID = '77777777-7777-4777-8777-777777777777'
const session = { user: { tenantId: TENANT_ID } }
const payload = {
  customerId: CUSTOMER_ID,
  vehicleId: VEHICLE_ID,
  serviceTypeId: SERVICE_TYPE_ID,
  scheduledDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
  scheduledTime: '10:00',
  durationMinutes: 60,
  recurrencePattern: 'none',
}
const parent = { id: PARENT_ID, ...payload }
const insert = jest.fn(() => ({ values: () => ({ returning: async () => [parent] }) }))
const mockTx = {
  query: {
    tenants: { findFirst: async () => ({ timezone: 'UTC' }) },
    customers: { findFirst: async () => ({ id: CUSTOMER_ID }) },
    vehicles: { findFirst: async () => ({ id: VEHICLE_ID, customerId: CUSTOMER_ID }) },
    serviceTypes: { findFirst: async () => ({ id: SERVICE_TYPE_ID }) },
  },
  insert,
}
const request = () =>
  new NextRequest('http://localhost/api/appointments', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })

describe('POST /api/appointments', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('resolves actor before locking references and creates a nonrecurring appointment', async () => {
    const events: string[] = []
    jest.mocked(resolveUserIdRequired).mockImplementationOnce(async () => {
      await Promise.resolve()
      events.push('actor:done')
      return USER_ID
    })
    jest.mocked(assertReferencesAvailable).mockImplementationOnce(async () => {
      events.push('references:start')
    })

    const response = await POST(request())
    if (!response) throw new Error('Expected POST /api/appointments to return a response')
    const body = await response.json()

    expect(events).toEqual(['actor:done', 'references:start'])
    expect(resolveUserIdRequired).toHaveBeenCalledTimes(1)
    expect(resolveUserIdRequired).toHaveBeenCalledWith(session)
    expect(assertReferencesAvailable).toHaveBeenCalledTimes(1)
    expect(assertReferencesAvailable).toHaveBeenCalledWith(mockTx, session, [
      { kind: 'customer', id: CUSTOMER_ID },
      { kind: 'vehicle', id: VEHICLE_ID },
      { kind: 'serviceType', id: SERVICE_TYPE_ID },
    ])
    expect(insert).toHaveBeenCalledTimes(1)
    expect(insert).toHaveBeenCalledWith(appointments)
    expect(response.status).toBe(200)
    expect(body).toEqual({ appointment: parent, totalCreated: 1, isRecurring: false })
  })

  it('returns 400 and skips reference checks and inserts on USER_NOT_FOUND', async () => {
    jest.mocked(resolveUserIdRequired).mockRejectedValueOnce(new Error('USER_NOT_FOUND'))

    const response = await POST(request())
    if (!response) throw new Error('Expected POST /api/appointments to return a response')
    const body = await response.json()

    expect(resolveUserIdRequired).toHaveBeenCalledTimes(1)
    expect(resolveUserIdRequired).toHaveBeenCalledWith(session)
    expect(response.status).toBe(400)
    expect(body.error).toBe('User not found for this tenant. Please log out and log in again.')
    expect(assertReferencesAvailable).not.toHaveBeenCalled()
    expect(insert).not.toHaveBeenCalled()
  })
})
