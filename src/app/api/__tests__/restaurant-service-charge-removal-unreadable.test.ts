/** @jest-environment node */
import { NextRequest } from 'next/server'

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
}))
jest.mock('@/lib/auth/require-fresh-permission', () => ({
  requireFreshPermission: jest.fn(),
}))
jest.mock('@/lib/attendance/access', () => ({
  localUser: jest.fn(),
}))
jest.mock('@/lib/db', () => ({
  withTenant: jest.fn(async (_session: unknown, cb: (db: unknown) => Promise<unknown>) => cb(mockDb)),
}))
jest.mock('@/lib/idempotency', () => ({
  ...jest.requireActual<typeof import('@/lib/idempotency')>('@/lib/idempotency'),
  resolveMembership: jest.fn(),
  runIdempotentWrite: jest.fn(),
}))
jest.mock('@/lib/pos/restaurant-service-removal', () => ({
  removeServiceCharge: jest.fn(),
}))
jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
}))
jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import {
  requireFreshPermission,
  type FreshPermissionRefused,
} from '@/lib/auth/require-fresh-permission'
import { localUser } from '@/lib/attendance/access'
import { resolveMembership, runIdempotentWrite } from '@/lib/idempotency'
import { removeServiceCharge } from '@/lib/pos/restaurant-service-removal'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { POST } from '../restaurant-orders/[id]/service-charge/remove/route'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const ACCOUNT_ID = '33333333-3333-4333-8333-333333333333'
const MEMBERSHIP_ID = '44444444-4444-4444-8444-444444444444'
const ORDER_ID = '55555555-5555-4555-8555-555555555555'
const IDEMPOTENCY_KEY = '66666666-6666-4666-8666-666666666666'

const mockDb = {
  select: jest.fn(() => {
    throw new Error('Unexpected database select after PERMISSION_UNREADABLE')
  }),
}

describe('restaurant service charge removal route when permission read is unreadable (AC-066)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(authWithCompany).mockResolvedValue({
      user: {
        id: USER_ID,
        tenantId: TENANT_ID,
        accountId: ACCOUNT_ID,
        tenantSlug: 'kitchen-a',
        role: 'cashier',
        mode: 'company',
        isOwner: false,
        businessType: 'restaurant',
      },
    } as Awaited<ReturnType<typeof authWithCompany>>)
    jest.mocked(localUser).mockResolvedValue({ id: USER_ID, accountId: ACCOUNT_ID } as Awaited<ReturnType<typeof localUser>>)
    jest.mocked(resolveMembership).mockResolvedValue({ id: MEMBERSHIP_ID, isActive: true } as Awaited<ReturnType<typeof resolveMembership>>)
  })

  // Unit boundary test only: mocks PERMISSION_UNREADABLE and does not exercise a real database read failure.
  it('returns 403 SERVICE_CHARGE_REMOVAL_FORBIDDEN without removing service or logging success', async () => {
    const unreadable: FreshPermissionRefused = {
      kind: 'refused',
      code: 'PERMISSION_UNREADABLE',
      reason: 'The permissions of the company could not be read.',
      permission: 'removeServiceCharge',
    }
    jest.mocked(requireFreshPermission).mockResolvedValueOnce(unreadable)

    const request = new NextRequest(
      'http://localhost/api/restaurant-orders/' + ORDER_ID + '/service-charge/remove',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'Idempotency-Key': IDEMPOTENCY_KEY,
        },
        body: JSON.stringify({
          expectedUpdatedAt: '2026-12-15T10:00:00.000Z',
          reason: 'Guest complaint',
        }),
      },
    )

    const response = await POST(request, { params: Promise.resolve({ id: ORDER_ID }) })

    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({
      error: 'Forbidden',
      code: 'SERVICE_CHARGE_REMOVAL_FORBIDDEN',
    })

    expect(authWithCompany).toHaveBeenCalledTimes(1)
    expect(localUser).toHaveBeenCalledWith(mockDb, TENANT_ID, USER_ID, ACCOUNT_ID)
    expect(resolveMembership).toHaveBeenCalledWith(mockDb, ACCOUNT_ID, TENANT_ID)
    expect(requireFreshPermission).toHaveBeenCalledTimes(1)
    expect(requireFreshPermission).toHaveBeenCalledWith(mockDb, {
      userId: USER_ID,
      accountId: ACCOUNT_ID,
      permission: 'removeServiceCharge',
    })

    expect(mockDb.select).not.toHaveBeenCalled()
    expect(runIdempotentWrite).not.toHaveBeenCalled()
    expect(removeServiceCharge).not.toHaveBeenCalled()
    expect(logAndBroadcast).not.toHaveBeenCalled()
    expect(logError).not.toHaveBeenCalled()
  })
})
