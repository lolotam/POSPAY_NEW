/** @jest-environment node */
import crypto from 'crypto'
import { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { db, withoutTenant } from '@/lib/db'
import { GET as getTenantCurrency } from '@/app/api/tenants/[tenantId]/currency/route'
import { GET as getAccountCurrency } from '@/app/api/accounts/[accountId]/currency/route'
import { POST as createVehicleMake } from '@/app/api/vehicle-makes/route'

jest.mock('@/lib/auth', () => ({
  // SEC-PERM-2: the routes load the session through authWithCompany.
  authWithCompany: (...args: unknown[]) => jest.requireMock('@/lib/auth').auth(...args),
  auth: jest.fn(),
}))

jest.mock('@/lib/db', () => {
  // The vehicle makes are a company screen (station 1.9b, disposition C): the
  // route refuses a branch-limited person with the scope of the request, which
  // the real withTenant loads. This stand-in loads the company scope, which is
  // the actor of every case of this file, and hands the callback the same
  // privileged handle the route uses for its own reads.
  const { setRequestScope, COMPANY_SCOPE } =
    jest.requireActual<typeof import('@/lib/branches/scope')>('@/lib/branches/scope')

  const db = {
    insert: jest.fn(),
    query: {},
  }

  return {
    withoutTenant: jest.fn(),
    db,
    withTenant: jest.fn(async (ctx: object, cb: (tx: unknown) => Promise<unknown>) => {
      setRequestScope(ctx, COMPANY_SCOPE)
      return cb(db)
    }),
  }
})

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
}))

const mockAuth = auth as jest.Mock
const mockWithoutTenant = withoutTenant as jest.Mock
const mockDbInsert = db.insert as jest.Mock

function buildSessionUser(overrides: {
  tenantId: string
  accountId: string | null
  isSuperAdmin: boolean
  role?: string
  isOwner?: boolean
}) {
  return {
    id: crypto.randomUUID(),
    email: 'user@example.com',
    name: 'Test User',
    role: overrides.role ?? 'owner',
    tenantId: overrides.tenantId,
    tenantSlug: 'test-tenant',
    tenantName: 'Test Tenant',
    businessType: 'auto_service',
    aiEnabled: false,
    isSuperAdmin: overrides.isSuperAdmin,
    isOwner: overrides.isOwner ?? true,
    accountId: overrides.accountId,
    mode: overrides.tenantId ? ('company' as const) : ('account' as const),
  }
}

describe('WSR-009: Tenant and Account Currency Authorization', () => {
  const idA = crypto.randomUUID()
  const idB = crypto.randomUUID()

  beforeEach(() => {
    jest.clearAllMocks()
    mockWithoutTenant.mockImplementation(
      async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          query: {
            tenants: { findFirst: async () => ({ currency: 'KWD' }) },
            accounts: { findFirst: async () => ({ currency: 'KWD' }) },
          },
        })
    )
  })

  describe('GET /api/tenants/[tenantId]/currency', () => {
    test.each([
      {
        name: "account-level session cannot read another tenant's currency",
        sessionUser: { tenantId: '', accountId: idA, isSuperAdmin: false },
        expectedStatus: 403,
        expectDbCall: false,
      },
      {
        name: 'tenant member can read their own tenant currency',
        sessionUser: { tenantId: idB, accountId: null, isSuperAdmin: false },
        expectedStatus: 200,
        expectDbCall: true,
      },
      {
        name: 'super admin can read any tenant currency',
        sessionUser: { tenantId: '', accountId: null, isSuperAdmin: true },
        expectedStatus: 200,
        expectDbCall: true,
      },
    ])('$name', async ({ sessionUser, expectedStatus, expectDbCall }) => {
      mockAuth.mockResolvedValue({ user: buildSessionUser(sessionUser) })

      const request = new NextRequest(`http://localhost/api/tenants/${idB}/currency`)
      const response = await getTenantCurrency(request, {
        params: Promise.resolve({ tenantId: idB }),
      })

      expect(response.status).toBe(expectedStatus)
      const body = await response.json()

      if (expectedStatus === 200) {
        expect(body).toEqual({ currency: 'KWD' })
      }
      if (expectDbCall) {
        expect(mockWithoutTenant).toHaveBeenCalledTimes(1)
      } else {
        expect(mockWithoutTenant).not.toHaveBeenCalled()
      }
    })
  })

  describe('GET /api/accounts/[accountId]/currency', () => {
    test.each([
      {
        name: "account-level session cannot read another account's currency",
        sessionUser: { tenantId: '', accountId: idA, isSuperAdmin: false },
        expectedStatus: 403,
        expectDbCall: false,
      },
      {
        // WSR-009 regression: the old check was skipped when the session had no accountId
        name: 'tenant staff session without an account cannot read an account currency',
        sessionUser: { tenantId: idA, accountId: null, isSuperAdmin: false },
        expectedStatus: 403,
        expectDbCall: false,
      },
      {
        name: 'account owner can read their own account currency',
        sessionUser: { tenantId: '', accountId: idB, isSuperAdmin: false },
        expectedStatus: 200,
        expectDbCall: true,
      },
      {
        name: 'super admin can read any account currency',
        sessionUser: { tenantId: '', accountId: null, isSuperAdmin: true },
        expectedStatus: 200,
        expectDbCall: true,
      },
    ])('$name', async ({ sessionUser, expectedStatus, expectDbCall }) => {
      mockAuth.mockResolvedValue({ user: buildSessionUser(sessionUser) })

      const request = new NextRequest(`http://localhost/api/accounts/${idB}/currency`)
      const response = await getAccountCurrency(request, {
        params: Promise.resolve({ accountId: idB }),
      })

      expect(response.status).toBe(expectedStatus)
      const body = await response.json()

      if (expectedStatus === 200) {
        expect(body).toEqual({ currency: 'KWD' })
      }
      if (expectDbCall) {
        expect(mockWithoutTenant).toHaveBeenCalledTimes(1)
      } else {
        expect(mockWithoutTenant).not.toHaveBeenCalled()
      }
    })
  })
})

describe('WSR-010: Vehicle Makes Shared Data Authorization', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  test('non-super-admin tenant owner cannot create a vehicle make', async () => {
    const tenantA = crypto.randomUUID()
    mockAuth.mockResolvedValue({
      user: buildSessionUser({
        tenantId: tenantA,
        accountId: null,
        isSuperAdmin: false,
        role: 'owner',
        isOwner: true,
      }),
    })

    const request = new NextRequest('http://localhost/api/vehicle-makes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Toyota', country: 'Japan' }),
    })

    const response = await createVehicleMake(request)

    expect(response.status).toBe(403)
    const body = await response.json()
    expect(body.error).toContain('platform administrator')
    expect(mockDbInsert).not.toHaveBeenCalled()
  })
})
