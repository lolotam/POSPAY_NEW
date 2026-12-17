/** @jest-environment node */
import { NextRequest } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedBookingCompany, seedBookingShift } from '@/lib/appointments/booking/test-support/fixtures'
jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => pool, getSharedPool: () => pool }))
jest.mock('@/lib/websocket/broadcast', () => ({ broadcastChange: jest.fn(), logAndBroadcast: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/appointments/booking/access', () => {
  const actual = jest.requireActual<typeof import('@/lib/appointments/booking/access')>('@/lib/appointments/booking/access')
  return { ...actual, authorizeBooking: actual.createBookingAccess(async () => true) }
})
jest.mock('@/lib/appointments/booking/transaction', () => ({
  ...jest.requireActual('@/lib/appointments/booking/transaction'),
  bookingClosePolicy: async () => true,
}))

export let pg: Awaited<ReturnType<typeof createMigratedPglite>>
let pool: ReturnType<typeof pgliteAsPool>
export let a: Awaited<ReturnType<typeof seedBookingCompany>>
export let b: typeof a
const today = new Date().toISOString().slice(0, 10)
export function bookingFixtureDay(days = 30) {
  return new Date(Date.parse(today) + days * 86_400_000).toISOString().slice(0, 10)
}

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  pg = await createMigratedPglite()
  pool = pgliteAsPool(pg)
  a = await seedBookingCompany(pg.query.bind(pg))
  b = await seedBookingCompany(pg.query.bind(pg))
  await seedBookingShift(pg.query.bind(pg), a, { day: bookingFixtureDay() })
}, 120000)

afterAll(async () => { await pg?.close() })

export function login(company = a, actor = company.actor) {
  jest.mocked(authWithCompany).mockResolvedValue({
    user: { id: actor, tenantId: company.tenantId, tenantSlug: company.tenantId, role: 'manager' },
  } as Awaited<ReturnType<typeof authWithCompany>>)
}

export function request(method = 'GET', body?: object, key?: string, query?: Record<string, string>, contract = false) {
  return new NextRequest('https://example.test/api/service-appointments?' + new URLSearchParams(query), {
    method, body: body === undefined ? undefined : JSON.stringify(body), headers: {
      'Content-Type': 'application/json', ...(key && { 'Idempotency-Key': key }), ...(contract && { 'X-PosPay-Error-Contract': '1' }),
    },
  })
}

export async function result(response: Response, status: number) {
  const data = await response.json()
  expect({ status: response.status, data }).toMatchObject({ status })
  return data
}

