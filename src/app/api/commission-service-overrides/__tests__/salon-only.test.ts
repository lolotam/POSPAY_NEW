/**
 * @jest-environment node
 */

/**
 * QA-020: the routes of the service overrides are routes of a salon company.
 *
 * A company of another business type gets 404 and not 403: the answer does not
 * disclose that the route exists, and nothing of the company is read.
 *
 * The order of the refusals is the order of the house (station 4.13, the staff
 * file): the session (401), then the scope of the screen and the permission of
 * the station (403), then the business type of the company (404), and only
 * then the body of the request (400).
 *
 * The SAME request proves the order, route by route: a malformed request
 * answers 404 for a company that is not a salon and 400 for a salon.
 */

import { NextRequest, NextResponse } from 'next/server'

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
}))

jest.mock('@/lib/branches/scope', () => ({
  requireCompanyScreen: jest.fn(),
  scopeOf: jest.fn(() => ({ mode: 'company' })),
  COMPANY_SCOPE: { mode: 'company' },
}))

jest.mock('@/lib/db/tenant-context', () => ({
  withTenant: jest.fn(async (_session: unknown, callback: (db: unknown) => unknown) => callback({})),
  withTenantTransaction: jest.fn(),
}))

jest.mock('@/lib/db', () => ({
  withTenant: jest.fn(async (_session: unknown, callback: (db: unknown) => unknown) => callback({})),
  db: {},
}))

// The permission of the company is held: the subject of this test is the
// refusal of the business type, so the permission may not decide the answer.
jest.mock('@/lib/auth/roles', () => ({
  requirePermission: jest.fn(() => null),
  hasPermission: jest.fn(() => true),
}))

// The refusal of the business type answers before the work of the handler, so
// the log of the handler is never reached in the case of a salon company.
jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { requireCompanyScreen } from '@/lib/branches/scope'
import { BranchScopeError } from '@/lib/branches/errors'
import { GET as listOverrides, POST as createOverride } from '../route'
import { DELETE as deleteOverride } from '../[id]/route'

const TENANT_ID = '22222222-2222-4222-8222-222222222222'
const USER_ID = '11111111-1111-4111-8111-111111111111'

/** An id that is not the id of a row: the validation of the route refuses it. */
const BAD_ID = 'not-a-uuid'

/** A session of a company of the given business type. */
function sessionOf(businessType: string) {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'owner@example.com',
      name: 'Owner',
      role: 'owner',
      customRoleId: null,
      tenantId: TENANT_ID,
      tenantSlug: 'acme',
      tenantName: 'Acme',
      businessType,
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

/** A request of the station. */
function request(url: string, method = 'GET'): NextRequest {
  return new NextRequest(new Request('http://localhost' + url, { method }))
}

/** A request of the station with a body. */
function jsonRequest(url: string, method: string, body: unknown): NextRequest {
  return new NextRequest(
    new Request('http://localhost' + url, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )
}

/** The parameters of the route of one override. */
const overrideParams = { params: Promise.resolve({ id: BAD_ID }) }

/**
 * Every route of the station, the way to call it, and the answer of a salon
 * company.
 *
 * The request of every case is malformed on purpose: the answer of a salon is
 * then the 400 of the validation, and the answer of a company that is not a
 * salon is the 404 of the business type.
 */
const ROUTES: Array<{
  name: string
  call: () => Promise<Response>
  salonStatus: number
}> = [
  {
    name: 'GET /api/commission-service-overrides',
    call: () => listOverrides(request('/api/commission-service-overrides?userId=not-a-uuid')),
    salonStatus: 400,
  },
  {
    name: 'POST /api/commission-service-overrides',
    call: () => createOverride(jsonRequest('/api/commission-service-overrides', 'POST', {})),
    salonStatus: 400,
  },
  {
    name: 'DELETE /api/commission-service-overrides/{id}',
    call: () =>
      deleteOverride(
        request('/api/commission-service-overrides/' + BAD_ID, 'DELETE'),
        overrideParams,
      ),
    salonStatus: 400,
  },
]

/** The business types that do not own the station. */
const OTHER_BUSINESS_TYPES = ['auto_service', 'retail', 'restaurant', 'supermarket']

describe('the routes of the service overrides', () => {
  beforeEach(() => {
    ;(requirePermission as jest.Mock).mockReturnValue(null)
    ;(requireCompanyScreen as jest.Mock).mockImplementation(() => undefined)
  })

  afterEach(() => {
    jest.clearAllMocks()
  })

  it.each(ROUTES)('$name answers 404 to a company that is not a salon', async ({ call }) => {
    ;(authWithCompany as jest.Mock).mockResolvedValue(sessionOf('auto_service'))

    const response = await call()

    expect(response.status).toBe(404)
  })

  it.each(OTHER_BUSINESS_TYPES)(
    '%s gets 404 from every route of the station',
    async (businessType) => {
      ;(authWithCompany as jest.Mock).mockResolvedValue(sessionOf(businessType))

      for (const route of ROUTES) {
        const response = await route.call()
        expect(response.status).toBe(404)
      }
    },
  )

  it.each(ROUTES)(
    '$name answers the old 400 to a salon, the business type comes after the body',
    async ({ call, salonStatus }) => {
      ;(authWithCompany as jest.Mock).mockResolvedValue(sessionOf('salon'))

      const response = await call()

      // The refusal of the business type is not the answer of a salon: the
      // gate let the company through, and the request is refused by the
      // validation as before.
      expect(response.status).toBe(salonStatus)
    },
  )

  it.each(ROUTES)('$name answers 401 without a session, before the business type', async ({ call }) => {
    ;(authWithCompany as jest.Mock).mockResolvedValue(null)

    const response = await call()

    expect(response.status).toBe(401)
  })

  it.each(ROUTES)(
    '$name answers 403 to a branch-limited person, before the business type',
    async ({ call }) => {
      // The company does not own the station AND the person is limited to
      // some branches: the refusal of the scope (403) comes first, and the
      // body of the request is never read.
      ;(authWithCompany as jest.Mock).mockResolvedValue(sessionOf('auto_service'))
      ;(requireCompanyScreen as jest.Mock).mockImplementation(() => {
        throw new BranchScopeError(
          'COMPANY_SCOPE_REQUIRED',
          'This screen is only available to company-wide users.',
        )
      })

      const response = await call()

      expect(response.status).toBe(403)
    },
  )

  it.each(ROUTES)(
    '$name answers 403 to a person without the permission of the station, before the business type',
    async ({ call }) => {
      // The company does not own the station AND the person holds no
      // permission: the refusal of the permission (403) comes first.
      ;(authWithCompany as jest.Mock).mockResolvedValue(sessionOf('auto_service'))
      ;(requirePermission as jest.Mock).mockReturnValue(
        NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 }),
      )

      const response = await call()

      expect(response.status).toBe(403)
    },
  )
})
