/** @jest-environment node */
import { leaveFixture, type LeaveFixture } from '@/lib/leave/test-support/leave-overtime'
import { login, intent, opening, pending } from '@/lib/leave/test-support/routes'
import { decide } from '@/lib/leave/test-support/decisions'
jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => f.pool }))
let f: LeaveFixture
beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  f = await leaveFixture()
}, 120000)
afterAll(async () => { await f?.pg.close() })
import { drizzle } from 'drizzle-orm/pglite'
import { NextRequest } from 'next/server'
import { GET, POST } from '../account/notifications/route'
import { randomUUID } from 'node:crypto'
jest.mock('@/lib/db', () => ({ get db() { return drizzle(f.pg) } }))
jest.mock('@/lib/auth/account-auth', () => ({ accountAuth: async () => ({ user: { accountId: f.a.member.accountId } }) }))
jest.mock('@/lib/websocket/broadcast', () => ({ broadcastAccountChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

test('generic private recipient copy, routed company destination and no client forgery or recreation', async () => {
  const { a, pg } = f
  const id = await pending(f, intent(f, await opening(f, a.member.id)), a.member.id)
  login(f, a.owner)
  const key = randomUUID()
  expect((await decide(id, 'reject', key)).status).toBe(200)
  const url = 'http://localhost/api/account/notifications'
  const body = { type: 'salon_leave_decision', title: 'fake', message: 'fake' }
  expect((await POST(new NextRequest(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }))).status).toBe(400)
  for (const locale of ['ar', 'en']) {
    await pg.query('update accounts set language=$1 where id=$2', [locale, a.member.accountId])
    const { notifications } = await (await GET(new NextRequest(url))).json()
    expect(notifications).toHaveLength(1)
    expect(notifications[0]).toMatchObject({ link: '/c/salon-a/leave', type: body.type, metadata: { tenantId: a.tenantId } })
    expect(notifications[0].title).toMatch(locale === 'ar' ? /إجازة/ : /leave/i)
    expect(JSON.stringify(notifications)).not.toMatch(/private|rejected|staff\.leave|2026-12-26/)
  }
  await pg.query('delete from account_notifications where account_id=$1', [a.member.accountId])
  expect((await decide(id, 'reject', key)).headers.get('Idempotent-Replay')).toBe('true')
  expect((await pg.query('select * from account_notifications')).rows).toEqual([])
})
