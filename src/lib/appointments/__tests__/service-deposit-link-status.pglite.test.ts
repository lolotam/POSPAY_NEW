/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import { branchScopeSetting, loadBranchScope } from '@/lib/branches/scope'
import type { TenantDb } from '@/lib/db/tenant-context'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import { reserveFixture, seedBookingCompany } from '../booking/test-support/fixtures'
import { readDeposit } from '../deposits/collection'

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({}))
jest.mock('@/lib/db/pool', () => {
  const forbidden = () => { throw new Error('Only the in-memory PGlite session is allowed') }
  return { getTenantPool: forbidden, getSharedPool: forbidden }
})
jest.mock('@/lib/websocket/broadcast', () => ({ broadcastChange: jest.fn(), logAndBroadcast: jest.fn() }))

type Company = Awaited<ReturnType<typeof seedBookingCompany>>
type Fixture = { appointmentId: string; depositId: string; attemptId: string }
const dayMs = 86_400_000
const inertUrl = 'https://link-status.invalid/fixture'
const connectionId = 'synthetic-link-status-connection'
let db: Awaited<ReturnType<typeof createMigratedPglite>>
let a: Company, b: Company
let current: Fixture, expired: Fixture, noAttempt: Fixture, awaiting: Fixture, west: Fixture, foreign: Fixture
let now: number, liveDeadline: string, pastDeadline: string

async function seed(company: Company, time: string, kind: 'current' | 'expired' | 'missing' | 'closed', branch = company.east) {
  const appointmentId = await reserveFixture(db.query.bind(db), company, {
    time, branch, staff: branch === company.east ? company.staff : company.otherStaff,
    day: new Date(now + 30 * dayMs).toISOString().slice(0, 10),
  })
  const depositId = randomUUID()
  const attemptId = randomUUID()
  await db.query(`INSERT INTO service_deposits (id, tenant_id, appointment_id, customer_id,
    created_by, currency, quoted_total, agreed_amount, quote_lines, state)
    VALUES ($1,$2,$3,$4,$5,'KWD',8,2,'[]',$6)`,
  [depositId, company.tenantId, appointmentId, company.customer, company.actor,
    kind === 'closed' ? 'awaiting' : 'link_pending'])
  if (kind !== 'missing') {
    const closed = kind === 'closed'
    await db.query(`INSERT INTO gateway_transactions (id, tenant_id, owner_scope, provider, connection_id,
      order_ref, amount, currency, status, period_months, deposit_id, deposit_branch_id, deposit_expires_at,
      created_at, payment_url, deposit_closed_at, deposit_close_reason)
      VALUES ($1,$2,'tenant','tap',$3,$4,2,'KWD',$5,NULL,$6,$7,$8,$9,$10,$11,$12)`,
    [attemptId, company.tenantId, connectionId, `inert-${attemptId}`, closed ? 'cancelled' : 'pending',
      depositId, branch, kind === 'expired' ? pastDeadline : liveDeadline, new Date(now - 2 * dayMs).toISOString(),
      inertUrl, closed ? new Date(now).toISOString() : null, closed ? 'staff_cancelled' : null])
  }
  return { appointmentId, depositId, attemptId }
}

beforeAll(async () => {
  db = await createMigratedPglite()
  const { rows: [clock] } = await db.query<{ now: string }>('SELECT clock_timestamp()::text AS now')
  now = Date.parse(clock.now)
  liveDeadline = new Date(now + dayMs).toISOString()
  pastDeadline = new Date(now - dayMs).toISOString()
  a = await seedBookingCompany(db.query.bind(db))
  b = await seedBookingCompany(db.query.bind(db))
  for (const { tenantId } of [a, b]) {
    await db.query("UPDATE tenants SET currency='KWD', country='KW' WHERE id=$1", [tenantId])
  }
  await db.query("UPDATE users SET role='report_user', access_mode='scoped' WHERE tenant_id=$1 AND id=$2",
    [a.tenantId, a.otherStaff])
  await db.query('INSERT INTO user_scopes (tenant_id, user_id, branch_id) VALUES ($1,$2,$3)',
    [a.tenantId, a.otherStaff, a.east])
  current = await seed(a, '09:00', 'current')
  expired = await seed(a, '10:00', 'expired')
  noAttempt = await seed(a, '11:00', 'missing')
  awaiting = await seed(a, '12:00', 'closed')
  west = await seed(a, '13:00', 'current', a.west)
  foreign = await seed(b, '09:00', 'current')
}, 120_000)

afterAll(async () => { await db?.close() })

function read(company: Company, actor: string, fixture: Fixture) {
  return db.transaction(async session => {
    await session.exec('SET TRANSACTION READ ONLY')
    await session.query("SELECT set_config('app.tenant_id', $1, true)", [company.tenantId])
    const tx = drizzle({
      query: async (config: { text: string; rowMode?: 'array' }, params: unknown[]) =>
        session.query(config.text, params, config.rowMode ? { rowMode: config.rowMode } : undefined),
    } as never) as unknown as TenantDb
    const scope = await loadBranchScope(tx, company.tenantId, actor)
    await session.query("SELECT set_config('app.branch_ids', $1, true)", [branchScopeSetting(scope)])
    await session.exec('SET LOCAL ROLE app_user')
    return readDeposit(tx, { user: { tenantId: company.tenantId, id: actor } }, scope, fixture.appointmentId)
  })
}

async function responseBody(company: Company, actor: string, fixture: Fixture) {
  const response = await read(company, actor, fixture)
  expect(response.status).toBe(200)
  return response.json()
}

it('projects the exact current deadline to a viewer without collection controls', async () => {
  const body = await responseBody(a, a.otherStaff, current)
  expect(body.deposit).toMatchObject({ state: 'link_pending', pendingLinkExpiresAt: liveDeadline })
})

it('does not present a live deadline for a still-pending attempt already expired before any sweep', async () => {
  const body = await responseBody(a, a.otherStaff, expired)
  expect(body.deposit).toMatchObject({ state: 'link_pending', collected: '0.000' })
  expect(body.deposit).toHaveProperty('pendingLinkExpiresAt')
  expect([null, pastDeadline]).toContain(body.deposit.pendingLinkExpiresAt)
})

it('projects null when a pending deposit has no current attempt', async () => {
  const body = await responseBody(a, a.otherStaff, noAttempt)
  expect(body.deposit).toMatchObject({ state: 'link_pending', pendingLinkExpiresAt: null })
})

it('omits the deadline outside link_pending even with a historical attempt', async () => {
  const body = await responseBody(a, a.otherStaff, awaiting)
  expect(body.deposit).toMatchObject({ state: 'awaiting', collected: '0.000' })
  expect(body.deposit).not.toHaveProperty('pendingLinkExpiresAt')
})

it('exposes no link or connector metadata and preserves ordinary viewer and collector behavior', async () => {
  const viewer = await responseBody(a, a.otherStaff, current)
  const collector = await responseBody(a, a.actor, current)
  expect(viewer).toMatchObject({ branchId: a.east, methods: [], openings: [], canApprove: false, history: [],
    deposit: { id: current.depositId, state: 'link_pending', collected: '0.000' } })
  expect(collector).toMatchObject({ branchId: a.east, methods: ['cash'], history: [],
    deposit: { id: current.depositId, state: 'link_pending', collected: '0.000' } })
  for (const body of [viewer, collector]) {
    expect(Object.keys(body).sort()).toEqual([
      'adjustmentOpenings', 'appointmentVersion', 'branchId', 'canAgree', 'canApprove', 'currency',
      'deposit', 'history', 'methods', 'openings', 'quotedTotal', 'salonMobile',
    ].sort())
    expect(Object.keys(body.deposit).filter(key => key !== 'pendingLinkExpiresAt').sort()).toEqual([
      'agreedAmount', 'applied', 'collected', 'collectingBranchId', 'credited', 'currency', 'earnedBranchId',
      'free', 'id', 'quotedTotal', 'refunded', 'remaining', 'reserved', 'state', 'version',
    ].sort())
    expect(JSON.stringify(body)).not.toContain(current.attemptId)
    expect(JSON.stringify(body)).not.toContain(inertUrl)
    expect(JSON.stringify(body)).not.toContain(connectionId)
  }
})

it('retains the ordinary out-of-branch and cross-tenant not-found responses', async () => {
  const withinBranch = await responseBody(a, a.actor, west)
  const withinTenant = await responseBody(b, b.actor, foreign)
  expect(withinBranch.deposit.id).toBe(west.depositId)
  expect(withinTenant.deposit.id).toBe(foreign.depositId)
  for (const fixture of [west, foreign]) {
    const response = await read(a, a.otherStaff, fixture)
    expect(response.status).toBe(404)
    expect(await response.json()).toStrictEqual({ code: 'NOT_FOUND' })
  }
})
