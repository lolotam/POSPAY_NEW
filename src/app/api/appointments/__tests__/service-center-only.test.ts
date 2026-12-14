/**
 * @jest-environment node
 */

/**
 * QA-021: the module of the service center belongs to the auto service and to
 * the dealership.
 *
 * The appointments were reachable by their address in a company of another
 * business type (a salon), and the screen of the auto service answered in
 * English. A company that does not own the module gets 404 and not 403: the
 * answer does not disclose that the route exists, and nothing of the company
 * is read before the refusal.
 *
 * The order of the refusals is the order of the house (station 4.13, the
 * staff file): the session (401), then the permission (403), then the business
 * type of the company (404), and only then the body of the request (400).
 *
 * The SAME request proves the order, route by route: a malformed request
 * answers 404 for a salon and 400 for a company that owns the module. A guard
 * that ran after the validation would answer 400 for the salon as well, and a
 * guard that never ran would answer 400 for everybody.
 */

import { NextRequest, NextResponse } from 'next/server'

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(async () => '11111111-1111-4111-8111-111111111111'),
  resolveUserId: jest.fn(async () => '11111111-1111-4111-8111-111111111111'),
}))

// The permission of the module is the second refusal of the order of the
// house: a person without it is refused with 403 before the business type of
// the company is read (404). The permission is held by default here, so the
// case that proves the order may take it away.
jest.mock('@/lib/auth/roles', () => {
  const actual = jest.requireActual('@/lib/auth/roles')
  return {
    ...actual,
    requirePermission: jest.fn(() => null),
  }
})

// The database is not read: the refusal of the business type comes first, and
// the answer of the routes of a company that owns the module is not the
// subject of this test.
//
// The write of an appointment runs in a transaction, and the transaction of the
// route is the one the guard opened: the session is read once and the same
// session runs the transaction. The handle of the transaction is not read in
// this test (the body of the request is refused before the first read), so a
// handle without a query is enough.
jest.mock('@/lib/db', () => ({
  withAuthTenant: jest.fn(async () => null),
  withAuthTenantTransaction: jest.fn(async () => null),
  withTenantTransaction: jest.fn(async (_session: unknown, cb: (tx: unknown, db: unknown) => unknown) =>
    cb({}, {}),
  ),
  db: {},
}))

// The quota of the storage is not the subject of this test, and the quota is
// read from the database.
jest.mock('@/lib/db/storage-quota', () => ({
  ...jest.requireActual('@/lib/db/storage-quota'),
  requireQuota: jest.fn(async () => null),
}))

// The default branch of the company is resolved inside the transaction of the
// write, before the body of the request is read (station 1.8 and 1.9).
jest.mock('@/lib/branches/writers', () => ({
  ...jest.requireActual('@/lib/branches/writers'),
  branchOfDefault: jest.fn(async () => '44444444-4444-4444-8444-4444444444c1'),
}))

// The scope of the person is loaded inside the transaction of the server, and
// the transaction of this test never loads it. The person of this test is a
// company person, so the scope is the scope of the company.
jest.mock('@/lib/branches/scope', () => ({
  ...jest.requireActual('@/lib/branches/scope'),
  scopeOf: jest.fn(() => ({ mode: 'company' as const })),
  requireBranchAccess: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { GET as listAppointments, POST as createAppointment } from '../route'
import { GET as readAppointment, PUT as updateAppointment, DELETE as deleteAppointment } from '../[id]/route'
import { POST as checkConflicts } from '../check-conflicts/route'
import { POST as checkCustomer } from '../check-customer/route'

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

/** A request of the module. */
function request(url: string, method = 'GET'): NextRequest {
  return new NextRequest(new Request('http://localhost' + url, { method }))
}

/** A request of the module with a body. */
function jsonRequest(url: string, method: string, body: unknown): NextRequest {
  return new NextRequest(
    new Request('http://localhost' + url, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )
}

/** The parameters of the route of one appointment. */
const appointmentParams = { params: Promise.resolve({ id: BAD_ID }) }

/**
 * Every route of the module, the way to call it, and the answer of a company
 * that owns the module.
 *
 * The request of every case is malformed on purpose: the answer of a company
 * that owns the module is then the 400 of the validation, and the answer of a
 * company that does not own it is the 404 of the business type.
 */
const ROUTES: Array<{
  name: string
  call: () => Promise<Response | undefined>
  ownerStatus: number
}> = [
  {
    name: 'GET /api/appointments',
    call: () => listAppointments(request('/api/appointments?workOrderId=not-a-uuid')),
    ownerStatus: 400,
  },
  {
    name: 'POST /api/appointments',
    call: () => createAppointment(jsonRequest('/api/appointments', 'POST', {})),
    ownerStatus: 400,
  },
  {
    name: 'GET /api/appointments/{id}',
    call: () =>
      readAppointment(request('/api/appointments/' + BAD_ID), appointmentParams),
    ownerStatus: 400,
  },
  {
    name: 'PUT /api/appointments/{id}',
    call: () =>
      updateAppointment(request('/api/appointments/' + BAD_ID, 'PUT'), appointmentParams),
    ownerStatus: 400,
  },
  {
    name: 'DELETE /api/appointments/{id}',
    call: () =>
      deleteAppointment(request('/api/appointments/' + BAD_ID, 'DELETE'), appointmentParams),
    ownerStatus: 400,
  },
  {
    name: 'POST /api/appointments/check-conflicts',
    call: () => checkConflicts(jsonRequest('/api/appointments/check-conflicts', 'POST', {})),
    ownerStatus: 400,
  },
  {
    name: 'POST /api/appointments/check-customer',
    call: () =>
      checkCustomer(
        jsonRequest('/api/appointments/check-customer', 'POST', { vehicleId: 'not-a-uuid' }),
      ),
    ownerStatus: 400,
  },
]

/** The business types that do not own the module. */
const OTHER_BUSINESS_TYPES = ['salon', 'retail', 'restaurant', 'supermarket']

describe('the routes of the module of the service center', () => {
  beforeEach(() => {
    ;(requirePermission as jest.Mock).mockReturnValue(null)
  })

  afterEach(() => {
    jest.clearAllMocks()
  })

  it.each(OTHER_BUSINESS_TYPES)(
    '%s gets 404 from every route of the module',
    async (businessType) => {
      ;(authWithCompany as jest.Mock).mockResolvedValue(sessionOf(businessType))

      for (const route of ROUTES) {
        const response = await route.call()
        expect(response?.status).toBe(404)
      }
    },
  )

  it.each(ROUTES)(
    '$name answers the old 400 to auto_service, the business type comes after the body',
    async ({ call, ownerStatus }) => {
      ;(authWithCompany as jest.Mock).mockResolvedValue(sessionOf('auto_service'))

      const response = await call()

      // The company owns the module: the refusal of the business type is not
      // the answer, and the request is refused by the validation as before.
      expect(response?.status).toBe(ownerStatus)
    },
  )

  it.each(ROUTES)(
    '$name answers the old 400 to a dealership, the business type comes after the body',
    async ({ call, ownerStatus }) => {
      ;(authWithCompany as jest.Mock).mockResolvedValue(sessionOf('dealership'))

      const response = await call()

      expect(response?.status).toBe(ownerStatus)
    },
  )

  it.each(ROUTES)(
    '$name answers 401 without a session, before the business type',
    async ({ call }) => {
      ;(authWithCompany as jest.Mock).mockResolvedValue(null)

      const response = await call()

      expect(response?.status).toBe(401)
    },
  )

  it.each(ROUTES)(
    '$name answers 403 to a person without the permission of the module, before the business type',
    async ({ call }) => {
      // The company does not own the module AND the person holds no
      // permission: the refusal of the permission (403) comes first, and the
      // body of the request is never read.
      ;(authWithCompany as jest.Mock).mockResolvedValue(sessionOf('salon'))
      ;(requirePermission as jest.Mock).mockReturnValue(
        NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 }),
      )

      const response = await call()

      expect(response?.status).toBe(403)
    },
  )
})
