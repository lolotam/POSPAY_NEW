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

export let pg: Awaited<ReturnType<typeof createMigratedPglite>>
let pool: ReturnType<typeof pgliteAsPool>
const lockOrderViolations: string[] = []
export const observedAdvisoryLocks: string[] = []
/**
 * The statements that took the lock of the accounts of the ledger, in the
 * order they were sent. The accounts of ONE voucher are taken by ONE
 * statement that orders them by their identifier (docs/pospay/LOCK_ORDER.md,
 * slot 13), so the order of the statements is the order of the locks.
 */
export const observedAccountLocks: { text: string; params: unknown[] }[] = []

// Observe the SQL emitted by the actual booking, collection, refund, checkout and worker routes.
function observingPool(base: ReturnType<typeof pgliteAsPool>): ReturnType<typeof pgliteAsPool> {
  return {
    connect: async () => {
      const client = await base.connect()
      const staffKeys = new Set<string>()
      let queueLocked = false
      let depositLocked = false
      return {
        ...client,
        async query(query, values) {
          const text = typeof query === 'string' ? query : query.text
          const params = values ?? (typeof query === 'string' ? undefined : query.values) ?? []
          // The lock of the accounts of the ledger: a test watches the order in
          // which the accounts of a voucher are taken.
          if (/chart_of_accounts/i.test(text) && /FOR (NO KEY )?UPDATE/i.test(text)) {
            observedAccountLocks.push({ text, params })
          }
          if (/^BEGIN\b/i.test(text)) {
            staffKeys.clear()
            queueLocked = false
            depositLocked = false
          }
          const advisory = /pg_advisory_xact_lock\(hashtextextended/i.test(text)
          const key = String(params[0])
          if (advisory && key.startsWith('service-booking-staff:') && !staffKeys.has(key)) {
            if (depositLocked) lockOrderViolations.push('Booking staff key after deposit key')
            if (queueLocked) lockOrderViolations.push('Booking staff key after waitlist queue key')
            staffKeys.add(key)
            observedAdvisoryLocks.push('staff')
          }
          if (advisory && key.startsWith('service-waitlist:') && !queueLocked) {
            if (depositLocked) lockOrderViolations.push('Waitlist queue key after deposit key')
            queueLocked = true
            observedAdvisoryLocks.push('waitlist')
          }
          if (text.includes('/* service-deposit */')) {
            if (!staffKeys.size) lockOrderViolations.push('Deposit key before booking staff key')
            depositLocked = true
            observedAdvisoryLocks.push('deposit')
          }
          return client.query(query, values)
        },
      }
    },
  }
}

afterEach(() => {
  observedAdvisoryLocks.splice(0)
  observedAccountLocks.splice(0)
  const violations = lockOrderViolations.splice(0)
  expect(violations).toEqual([])
})
export let a: Awaited<ReturnType<typeof seedBookingCompany>>
export let b: typeof a
const today = new Date().toISOString().slice(0, 10)
export function bookingFixtureDay(days = 30) {
  return new Date(Date.parse(today) + days * 86_400_000).toISOString().slice(0, 10)
}

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  pg = await createMigratedPglite()
  pool = observingPool(pgliteAsPool(pg))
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

