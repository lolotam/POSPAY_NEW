/** @jest-environment node */

import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { NextRequest } from 'next/server'
import { Pool } from 'pg'
import { POST } from '@/app/api/pos/payment-attempts/route'
import { authWithCompany } from '@/lib/auth'
import { localhostUrl, withOfflineBootstrap } from '@/lib/db/test-support/offline-bootstrap'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'

let mockPool: Pool
jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => mockPool,
  getTenantPool: () => mockPool,
}))
jest.mock('@/lib/auth', () => ({
  ...jest.requireActual('@/lib/auth/resolve-user'),
  authWithCompany: jest.fn(),
}))

const url = process.env.DATABASE_URL
const describeLocal = url && (() => {
  try { return !!localhostUrl(url) } catch { return false }
})() ? describe : describe.skip

describeLocal('Ordinary POS terminal attempts on PostgreSQL', () => {
  let admin: Pool
  let database: string | undefined
  let fixture: Awaited<ReturnType<typeof seedRestaurantFixture>>
  let attemptFunctionOids: string[] = []
  const oldRole = process.env.DATABASE_APP_ROLE
  const attemptKey = randomUUID()
  const protectedFixtureKey = randomUUID()

  beforeAll(async () => {
    const target = localhostUrl(url!)
    admin = new Pool({ connectionString: target.toString() })
    const name = 'qa_pos_attempt_' + randomUUID().replaceAll('-', '')
    await withOfflineBootstrap(admin, async client => {
      await client.query('CREATE DATABASE "' + name + '" TEMPLATE template0')
      database = name
      target.pathname = '/' + name
      mockPool = new Pool({ connectionString: target.toString(), max: 4, statement_timeout: 20_000 })
      for (const migration of readMigrationFiles({ migrationsFolder: path.join(process.cwd(), 'drizzle') })) {
        const createsAttempts = migration.sql.some(statement =>
          /^CREATE TABLE\s+pos_payment_attempts\s*\(/i.test(statement.trim()))
        const priorFunctions = createsAttempts ? await functionOids() : null
        for (const statement of migration.sql) if (statement.trim()) await mockPool.query(statement)
        if (priorFunctions) {
          attemptFunctionOids = [...await functionOids()].filter(oid => !priorFunctions.has(oid))
        }
      }
    })
    fixture = await seedRestaurantFixture(mockPool)
    await mockPool.query("UPDATE tenants SET currency = 'KWD' WHERE id = $1", [fixture.a.tenantId])
    await mockPool.query(`INSERT INTO pos_payment_attempts (tenant_id, branch_id, attempt_key, actor, terms, amount, currency, state)
      VALUES ($1,$2,$3,$4,'{}',1.25,'KWD','pending')`,
    [fixture.a.tenantId, fixture.a1.branchId, protectedFixtureKey, fixture.cashier])
    process.env.DATABASE_APP_ROLE = 'app_user'
  }, 120_000)

  afterAll(async () => {
    if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = oldRole
    try {
      await mockPool?.end()
      // Other pools from the code under test may still hold sessions; FORCE ends them.
      if (database) await admin.query('DROP DATABASE "' + database + '" WITH (FORCE)')
    } finally {
      await admin?.end()
    }
  }, 60_000)

  async function asApp(tenantId: string, statement: string, args: unknown[] = []) {
    const client = await mockPool.connect()
    try {
      await client.query('BEGIN')
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
      // The attempt carries the branch scope policy: a company user sees
      // every branch of the company, a scoped user only its own branches.
      await client.query("SELECT set_config('app.branch_ids', '*', true)")
      await client.query('SET LOCAL ROLE app_user')
      return await client.query(statement, args)
    } finally {
      await client.query('ROLLBACK')
      client.release()
    }
  }

  async function functionOids() {
    const { rows } = await mockPool.query<{ oid: string }>('SELECT oid::text FROM pg_proc')
    return new Set(rows.map(row => row.oid))
  }

  it('grants exactly SELECT, INSERT, and the allowed column UPDATE privileges', async () => {
    const { rows: columns } = await mockPool.query<{ column_name: string }>(`
      SELECT column_name FROM information_schema.column_privileges
      WHERE table_schema = 'public' AND table_name = 'pos_payment_attempts'
        AND grantee = 'app_user' AND privilege_type = 'UPDATE'
    `)
    expect(columns.map(row => row.column_name).sort()).toEqual([
      'resolved_at', 'resolved_by', 'results', 'sale_id', 'state', 'updated_at', 'version',
    ])

    const { rows: table } = await mockPool.query<{ privilege_type: string }>(`
      SELECT privilege_type FROM information_schema.table_privileges
      WHERE table_schema = 'public' AND table_name = 'pos_payment_attempts' AND grantee = 'app_user'
    `)
    expect(table.map(row => row.privilege_type).sort()).toEqual(['INSERT', 'SELECT'])
  })

  it('enables and forces RLS on the attempt table', async () => {
    const { rows } = await mockPool.query(`
      SELECT relrowsecurity, relforcerowsecurity FROM pg_class
      WHERE oid = 'public.pos_payment_attempts'::regclass
    `)
    expect(rows).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }])
  })

  it('creates the RESTRICTIVE branch policy of the attempt table', async () => {
    const { rows } = await mockPool.query<{
      permissive: string
      roles: string
      cmd: string
      qual: string
      with_check: string
    }>(`
      SELECT permissive, roles::text, cmd, qual, with_check FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'pos_payment_attempts'
        AND policyname = 'branch_scope_policy'
    `)
    expect(rows).toHaveLength(1)
    expect(rows[0].permissive).toBe('RESTRICTIVE')
    expect(rows[0].roles).toBe('{app_user}')
    expect(rows[0].cmd).toBe('ALL')
    expect(rows[0].qual).toContain('pospay_branch_scope_all()')
    expect(rows[0].qual).toContain('branch_id')
    expect(rows[0].with_check).toContain('pospay_branch_scope_all()')
    expect(rows[0].with_check).toContain('branch_id')
  })

  it('hides the attempt of another branch from a scoped person', async () => {
    const { a, a1, a2 } = fixture
    // The attempt of the fixture belongs to branch A1 (see beforeAll); a second
    // attempt belongs to branch A2.
    const otherBranchKey = randomUUID()
    await mockPool.query(`INSERT INTO pos_payment_attempts (tenant_id, branch_id, attempt_key, actor, terms, amount, currency, state)
      VALUES ($1,$2,$3,$4,'{}',1.25,'KWD','pending')`,
    [a.tenantId, a2.branchId, otherBranchKey, fixture.cashier])

    // The settings are the ones withTenant sets: app.tenant_id, then the csv of
    // app.branch_ids (branchScopeSetting), then SET LOCAL ROLE app_user.
    const visible = async (branchIds: string) => {
      const client = await mockPool.connect()
      try {
        await client.query('BEGIN')
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [a.tenantId])
        await client.query("SELECT set_config('app.branch_ids', $1, true)", [branchIds])
        await client.query('SET LOCAL ROLE app_user')
        const own = await client.query<{ id: string }>(
          'SELECT id FROM pos_payment_attempts WHERE attempt_key=$1', [protectedFixtureKey])
        const other = await client.query<{ id: string }>(
          'SELECT id FROM pos_payment_attempts WHERE attempt_key=$1', [otherBranchKey])
        return { own: own.rows, other: other.rows }
      } finally {
        await client.query('ROLLBACK')
        client.release()
      }
    }

    // A person limited to A2 reads no attempt of A1, and the attempt of A2 is his.
    const scopedToA2 = await visible(a2.branchId)
    expect(scopedToA2.own).toEqual([])
    expect(scopedToA2.other).toHaveLength(1)
    // A person limited to A1 reads the attempt of A1 and no attempt of A2.
    const scopedToA1 = await visible(a1.branchId)
    expect(scopedToA1.own).toHaveLength(1)
    expect(scopedToA1.other).toEqual([])
    // A company user reads both.
    const company = await visible('*')
    expect(company.own).toHaveLength(1)
    expect(company.other).toHaveLength(1)
  })

  it('creates both guards and uses SECURITY INVOKER for every function in the migration', async () => {
    const { rows } = await mockPool.query<{ proname: string; prosecdef: boolean }>(`
      SELECT proname, prosecdef FROM pg_proc WHERE oid = ANY($1::oid[])
    `, [attemptFunctionOids])
    expect(rows.map(row => row.proname)).toEqual(expect.arrayContaining([
      'pos_payment_attempt_guard', 'pos_terminal_payment_write_guard',
    ]))
    expect(rows.filter(row => row.prosecdef !== false)).toEqual([])
  })

  it('concurrent protect requests create exactly one attempt and authorize charging once', async () => {
    const { cashier, a, openings } = fixture
    jest.mocked(authWithCompany).mockResolvedValue({ user: {
      id: cashier, tenantId: a.tenantId, tenantSlug: 'kitchen-a', role: 'owner',
      mode: 'company', businessType: 'retail', isOwner: true,
    } } as Awaited<ReturnType<typeof authWithCompany>>)
    const protect = () => POST(new NextRequest('http://localhost/api/pos/payment-attempts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'protect_payment', operation: 'pos_sale', attemptKey,
        posOpeningEntryId: openings[0].id, total: '1.250', currency: 'KWD',
        payments: [{ method: 'card', amount: '1.250', terminalId: 'P1', businessDate: '2026-12-18' }],
      }),
    }))
    const responses = await Promise.all([protect(), protect()])
    expect(responses.map(response => response.status)).toEqual([200, 200])
    const results = await Promise.all(responses.map(response => response.json()))
    expect(results.map(result => result.created).sort()).toEqual([false, true])
    expect((await asApp(a.tenantId, 'SELECT id FROM pos_payment_attempts WHERE attempt_key=$1', [attemptKey])).rowCount).toBe(1)
  })

  it('refuses a redemption below the minimum of the program before the terminal is charged', async () => {
    const { a, cashier, openings } = fixture
    const { rows: member } = await mockPool.query<{ id: string }>(
      'INSERT INTO customers (tenant_id, name, loyalty_points) VALUES ($1,$2,1000) RETURNING id',
      [a.tenantId, 'Redemption member'])
    await mockPool.query(`INSERT INTO loyalty_programs (tenant_id, name, min_redemption_points, conversion_factor, status)
      VALUES ($1,'Attempts rewards',100,'0.0100','active')`, [a.tenantId])
    jest.mocked(authWithCompany).mockResolvedValue({ user: {
      id: cashier, tenantId: a.tenantId, tenantSlug: 'kitchen-a', role: 'owner',
      mode: 'company', businessType: 'retail', isOwner: true,
    } } as Awaited<ReturnType<typeof authWithCompany>>)
    const key = randomUUID()
    const response = await POST(new NextRequest('http://localhost/api/pos/payment-attempts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'protect_payment', operation: 'pos_sale', attemptKey: key,
        posOpeningEntryId: openings[0].id, total: '0.260', currency: 'KWD',
        customerId: member[0].id, loyaltyPointsRedeemed: 99,
        payments: [{ method: 'card', amount: '0.260', terminalId: 'P1', businessDate: '2026-12-18' }],
      }),
    }))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'LOYALTY_BELOW_MINIMUM' })
    // No attempt row: the terminal is never charged for a refused sale.
    expect((await asApp(a.tenantId, 'SELECT id FROM pos_payment_attempts WHERE attempt_key=$1', [key])).rowCount).toBe(0)
  })

  it('stores the snapshot of the sale with the terms of the attempt', async () => {
    const { a, cashier, openings } = fixture
    jest.mocked(authWithCompany).mockResolvedValue({ user: {
      id: cashier, tenantId: a.tenantId, tenantSlug: 'kitchen-a', role: 'owner',
      mode: 'company', businessType: 'retail', isOwner: true,
    } } as Awaited<ReturnType<typeof authWithCompany>>)
    const key = randomUUID()
    const sale = { posOpeningEntryId: openings[0].id, total: '1.250', subtotal: '1.250',
      amountPaid: '1.250', paymentMethod: 'card', cartItems: [] }
    const response = await POST(new NextRequest('http://localhost/api/pos/payment-attempts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'protect_payment', operation: 'pos_sale', attemptKey: key,
        posOpeningEntryId: openings[0].id, total: '1.250', currency: 'KWD', sale,
        payments: [{ method: 'card', amount: '1.250', terminalId: 'P1', businessDate: '2026-12-18' }],
      }),
    }))
    expect(response.status).toBe(200)
    // The snapshot is immutable: the terms of an attempt are written once.
    const { rows } = await asApp(a.tenantId,
      'SELECT terms->\'sale\' AS sale FROM pos_payment_attempts WHERE attempt_key=$1', [key])
    expect(rows[0].sale).toMatchObject({ total: '1.250', paymentMethod: 'card' })
  })

  it('refuses a verified approval when the terms carry no snapshot', async () => {
    const { a, cashier, openings } = fixture
    jest.mocked(authWithCompany).mockResolvedValue({ user: {
      id: cashier, tenantId: a.tenantId, tenantSlug: 'kitchen-a', role: 'owner',
      mode: 'company', businessType: 'retail', isOwner: true,
    } } as Awaited<ReturnType<typeof authWithCompany>>)
    const key = randomUUID()
    const post = (body: object) => POST(new NextRequest('http://localhost/api/pos/payment-attempts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }))
    const identity = { terminalId: 'P1', businessDate: '2026-12-18' }
    expect((await post({ action: 'protect_payment', operation: 'pos_sale', attemptKey: key,
      posOpeningEntryId: openings[0].id, total: '1.250', currency: 'KWD',
      payments: [{ method: 'card', amount: '1.250', ...identity }] })).status).toBe(200)
    expect((await post({ action: 'record_terminal_evidence', attemptKey: key,
      expectedAttemptRevision: 1, legIndex: 0, ...identity, currency: 'KWD', actualAmount: '1.250',
      reference: 'REF-' + key, outcome: 'approved', capturedAt: '2026-12-18T12:00:00+03:00' })).status).toBe(200)
    // Without a snapshot there is no sale to create: the approval is refused
    // and the attempt stays open for review_required / verified_compensated.
    const decision = await post({ action: 'resolve_terminal_payment', attemptKey: key,
      expectedAttemptRevision: 2, decisionId: randomUUID(), decision: 'verified_approved',
      evidenceReference: 'Terminal report', reason: 'Checked the terminal',
      terminalResults: [{ ...identity, legIndex: 0, method: 'card', amount: '1.250', currency: 'KWD',
        reference: 'REF-' + key, result: 'approved' }] })
    expect(decision.status).toBe(409)
    expect(await decision.json()).toMatchObject({ code: 'POS_ATTEMPT_SALE_SNAPSHOT_MISSING' })
    const { rows } = await asApp(a.tenantId,
      'SELECT state, sale_id FROM pos_payment_attempts WHERE attempt_key=$1', [key])
    expect(rows[0]).toMatchObject({ state: 'approved', sale_id: null })
  })

  it.each(['terms = terms', 'amount = amount'])('denies app_user UPDATE %s', async assignment => {
    await expect(asApp(fixture.a.tenantId, 'UPDATE pos_payment_attempts SET ' + assignment + ' WHERE attempt_key=$1', [protectedFixtureKey]))
      .rejects.toMatchObject({ code: '42501' })
  })

  it('refuses a transition out of a terminal state', async () => {
    const { a, a1, cashier } = fixture
    const closed = randomUUID()
    await mockPool.query(`INSERT INTO pos_payment_attempts (tenant_id, branch_id, attempt_key, actor, terms, amount, currency, state)
      VALUES ($1,$2,$3,$4,'{}',1.25,'KWD','declined')`, [a.tenantId, a1.branchId, closed, cashier])
    await expect(asApp(a.tenantId, "UPDATE pos_payment_attempts SET state='pending' WHERE attempt_key=$1", [closed]))
      .rejects.toMatchObject({ code: '23514', message: 'POS_ATTEMPT_TRANSITION' })
  })

  it.each([
    "terms = '{\"changed\":true}'::jsonb",
    'amount = amount + 1',
    'attempt_key = gen_random_uuid()',
    'tenant_id = gen_random_uuid()',
    'branch_id = gen_random_uuid()',
    'actor = gen_random_uuid()',
  ])('refuses %s at the trigger even with a privileged connection', async assignment => {
    await expect(mockPool.query(
      'UPDATE pos_payment_attempts SET ' + assignment + ' WHERE tenant_id=$1 AND attempt_key=$2',
      [fixture.a.tenantId, protectedFixtureKey],
    )).rejects.toMatchObject({ code: '23514', message: 'POS_ATTEMPT_IMMUTABLE' })
  })

  it('hides the attempt from another tenant', async () => {
    const statement = 'SELECT id FROM pos_payment_attempts WHERE attempt_key=$1'
    expect((await asApp(fixture.a.tenantId, statement, [protectedFixtureKey])).rowCount).toBe(1)
    expect((await asApp(fixture.b.tenantId, statement, [protectedFixtureKey])).rowCount).toBe(0)
  })
})
