import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { signToken } from '../token'
import { reading, seedAreas } from './attendance-controls'
import { coordinateWindow } from '../windows'
import { attendanceFixture, signingFixture, type Company, type Fixture } from './fixtures'

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => fixture.pool }))

export let fixture: Fixture
beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  Object.assign(process.env, signingFixture())
  fixture = await attendanceFixture()
}, 120000)
afterAll(async () => { await fixture?.pg.close() })

export function login(c: Company, user = c.employee) {
  jest.mocked(authWithCompany).mockResolvedValue(c.session(user) as Awaited<ReturnType<typeof authWithCompany>>)
}

export function request(method: string, body?: unknown, key?: string, query = '') {
  const headers = new Headers({ 'Content-Type': 'application/json' })
  if (key !== undefined) headers.set('Idempotency-Key', key)
  return new NextRequest('https://example.test/api/attendance' + query, { method, headers, body: JSON.stringify(body) })
}

export async function challenge(c: Company, branchId = c.branchId) {
  const window = await withTenantTransaction(c.session(c.owner), tx => coordinateWindow(tx, c.tenantId, branchId, 'display'))
  return { branchId, token: signToken({ tenantId: c.tenantId, branchId, ...window }) }
}

export const scan = (qr: { branchId: string; token: string }, id?: string, key: string = randomUUID(), reading?: unknown) =>
  request('POST', { ...qr, ...(reading !== undefined && { reading }),
    ...(id ? { action: 'clock_out', expectedAttendanceId: id } : { action: 'clock_in' }) }, key)

export function setupCheckedScans() {
  beforeAll(async () => {
    for (const company of [fixture.a, fixture.b]) await seedAreas(fixture.pg, company)
  })
  return (qr: Parameters<typeof scan>[0], id?: string, key?: string) =>
    scan(qr, id, key, reading(fixture.now()))
}

export async function result(response: Response, status = 200) {
  expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  const data = await response.json()
  expect([response.status, data.code]).toEqual([status, status === 200 ? undefined : expect.any(String)])
  return data
}
