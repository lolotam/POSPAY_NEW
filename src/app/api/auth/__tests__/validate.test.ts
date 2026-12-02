/** @jest-environment node */
jest.mock('@/lib/auth', () => ({
  auth: jest.fn(),
}))

jest.mock('@/lib/db', () => ({
  db: {
    query: {
      tenants: {
        findFirst: jest.fn(),
      },
    },
  },
  withTenant: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { auth } from '@/lib/auth'
import { db, withTenant } from '@/lib/db'
import { GET } from '@/app/api/auth/validate/route'

const mockAuth = auth as jest.Mock
const mockTenantsFindFirst = db.query.tenants.findFirst as jest.Mock
const mockWithTenant = withTenant as jest.Mock

describe('GET /api/auth/validate', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  // Regression: A2 empty tenantId in invalidated session must return 401 valid: false
  it('returns 401 and valid: false when session user.tenantId is empty string', async () => {
    mockAuth.mockResolvedValue({
      user: {
        id: 'user-1',
        tenantId: '',
      },
    })

    const response = await GET()
    expect(response.status).toBe(401)

    const body = await response.json()
    expect(body).toMatchObject({ valid: false })
  })

  it('returns 200 and valid: true for an active tenant and active recent user', async () => {
    mockAuth.mockResolvedValue({
      user: {
        id: 'user-1',
        tenantId: '11111111-1111-4111-8111-11111111111a',
      },
    })

    mockTenantsFindFirst.mockResolvedValue({
      id: '11111111-1111-4111-8111-11111111111a',
    })

    mockWithTenant.mockImplementation(async (_tenantId: string, cb: (tdb: unknown) => Promise<unknown>) =>
      cb({
        query: {
          users: {
            findFirst: jest.fn().mockResolvedValue({
              id: 'user-1',
              lastActiveAt: new Date(),
            }),
          },
        },
      })
    )

    const response = await GET()
    expect(response.status).toBe(200)

    const body = await response.json()
    expect(body).toEqual({ valid: true })
  })
})
