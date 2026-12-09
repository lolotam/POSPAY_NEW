/** @jest-environment node */

/**
 * Station 1.9a — K5: Daily shift counters (POS-YYYYMMDD / CLOSE-YYYYMMDD) in document_counters (PGlite):
 * 1. Parallel daily-counter numbering across two branches under scoped sessions produces unique, gap-free numbers.
 * 2. The 0146_scoped_permissions.sql seed sets counters above existing shift numbers across branches.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

let pglite: PGliteType
let poolLocked = false
const poolWaiters: Array<() => void> = []

function acquirePoolSlot(): Promise<void> {
  if (!poolLocked) {
    poolLocked = true
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    poolWaiters.push(resolve)
  })
}

function releasePoolSlot() {
  const next = poolWaiters.shift()
  if (next) {
    next()
  } else {
    poolLocked = false
  }
}

jest.mock('@/lib/db/pool', () => {
  const makePool = () => {
    const basePool = pgliteAsPool(pglite)
    return {
      connect: async () => {
        // PGlite is single-session, so serialize pooled checkouts across Promise.all calls.
        await acquirePoolSlot()
        const client = await basePool.connect()
        let released = false
        return {
          query: (q: string | { text: string; values?: unknown[]; rowMode?: 'array' }, v?: unknown[]) =>
            client.query(q, v),
          release: () => {
            client.release()
            if (!released) {
              released = true
              releasePoolSlot()
            }
          },
        }
      },
      query: async (q: string | { text: string; values?: unknown[]; rowMode?: 'array' }, v?: unknown[]) => {
        await acquirePoolSlot()
        try {
          const client = await basePool.connect()
          try {
            return await client.query(q, v)
          } finally {
            client.release()
          }
        } finally {
          releasePoolSlot()
        }
      },
    }
  }
  return {
    getSharedPool: makePool,
    getTenantPool: makePool,
    closeSharedPool: jest.fn(),
  }
})

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant, withTenant, __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import * as schema from '@/lib/db/schema'
import { counterDayStamp, nextDailyCounterNumber } from '@/lib/db/document-number'
import { POST as openPosShift } from '@/app/api/pos-opening-entries/route'
import { POST as closePosShift } from '@/app/api/pos-opening-entries/[id]/close/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const USER_A = '22222222-2222-4222-8222-222222222221'
const USER_B = '22222222-2222-4222-8222-222222222222'
const ACT_ID = '33333333-3333-4333-8333-333333333331'
const BRANCH_A = '44444444-4444-4444-8444-444444444441'
const BRANCH_B = '44444444-4444-4444-8444-444444444442'
const WH_A = '55555555-5555-4555-8555-555555555551'
const WH_B = '55555555-5555-4555-8555-555555555552'
const PROF_A = '66666666-6666-4666-8666-666666666661'
const PROF_B = '66666666-6666-4666-8666-666666666662'
const COST_CENTER_ID = '77777777-7777-4777-8777-777777777771'

function buildSession(userId: string) {
  return {
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@example.com`,
      name: `User ${userId}`,
      role: 'manager' as const,
      tenantId: TENANT_ID,
      tenantSlug: 'k5-test',
      tenantName: 'K5 Test',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: false,
      mode: 'company' as const,
    },
  }
}

function makeRequest(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function applySqlFile(db: PGliteType, sqlPath: string) {
  const statements = fs
    .readFileSync(sqlPath, 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter(Boolean)
  for (const statement of statements) {
    await db.exec(statement)
  }
}

describe('Station 1.9a: K5 parallel daily-counter numbering across branches (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = await createMigratedPglite()
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: TENANT_ID,
        name: 'K5 Tenant',
        slug: 'k5-tenant',
        email: 'k5@example.com',
        businessType: 'retail',
        currency: 'KWD',
      })

      await tx.insert(schema.users).values([
        {
          id: USER_A,
          tenantId: TENANT_ID,
          email: 'user-a@example.com',
          passwordHash: 'hash',
          fullName: 'User A',
          role: 'manager',
          accessMode: 'scoped',
        },
        {
          id: USER_B,
          tenantId: TENANT_ID,
          email: 'user-b@example.com',
          passwordHash: 'hash',
          fullName: 'User B',
          role: 'manager',
          accessMode: 'scoped',
        },
      ])

      await tx.insert(schema.activities).values({
        id: ACT_ID,
        tenantId: TENANT_ID,
        name: 'Retail',
        businessType: 'retail',
        isDefault: true,
        isActive: true,
      })

      await tx.insert(schema.branches).values([
        { id: BRANCH_A, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch A', code: 'BR-A', isDefault: true, isActive: true },
        { id: BRANCH_B, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch B', code: 'BR-B', isDefault: false, isActive: true },
      ])

      await tx.insert(schema.warehouses).values([
        { id: WH_A, tenantId: TENANT_ID, branchId: BRANCH_A, name: 'WH A', code: 'WH-A', isDefault: true, isActive: true },
        { id: WH_B, tenantId: TENANT_ID, branchId: BRANCH_B, name: 'WH B', code: 'WH-B', isDefault: false, isActive: true },
      ])

      await tx.insert(schema.costCenters).values({
        id: COST_CENTER_ID,
        tenantId: TENANT_ID,
        name: 'Main',
      })

      await tx.insert(schema.posProfiles).values([
        { id: PROF_A, tenantId: TENANT_ID, branchId: BRANCH_A, name: 'Reg A', code: 'REG-A', warehouseId: WH_A, costCenterId: COST_CENTER_ID, status: 'active', isDefault: true },
        { id: PROF_B, tenantId: TENANT_ID, branchId: BRANCH_B, name: 'Reg B', code: 'REG-B', warehouseId: WH_B, costCenterId: COST_CENTER_ID, status: 'active', isDefault: false },
      ])

      await tx.insert(schema.posProfileUsers).values([
        { tenantId: TENANT_ID, posProfileId: PROF_A, userId: USER_A, isDefault: true },
        { tenantId: TENANT_ID, posProfileId: PROF_B, userId: USER_B, isDefault: true },
      ])

      await tx.insert(schema.userScopes).values([
        { tenantId: TENANT_ID, userId: USER_A, activityId: null, branchId: BRANCH_A },
        { tenantId: TENANT_ID, userId: USER_B, activityId: null, branchId: BRANCH_B },
      ])
    })
  }, 240_000)

  beforeEach(async () => {
    jest.clearAllMocks()
    process.env.DATABASE_APP_ROLE = 'app_user'
    await withoutTenant(async (tx) => {
      await tx.delete(schema.posClosingReconciliation)
      await tx.delete(schema.posClosingEntries)
      await tx.delete(schema.posOpeningBalances)
      await tx.delete(schema.posOpeningEntries)
      await tx.delete(schema.documentCounters)
    })
  })

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  it('produces unique, gap-free POS-YYYYMMDD and CLOSE-YYYYMMDD numbers in parallel across two scoped branches', async () => {
    const fixedDate = new Date(2026, 11, 9) // 2026-12-09 local
    const stamp = counterDayStamp(fixedDate)
    expect(stamp).toBe('20261209')

    const posNumbers = await Promise.all([
      withTenant(buildSession(USER_A), (tx) => nextDailyCounterNumber(tx, TENANT_ID, 'POS', fixedDate)),
      withTenant(buildSession(USER_B), (tx) => nextDailyCounterNumber(tx, TENANT_ID, 'POS', fixedDate)),
      withTenant(buildSession(USER_A), (tx) => nextDailyCounterNumber(tx, TENANT_ID, 'POS', fixedDate)),
      withTenant(buildSession(USER_B), (tx) => nextDailyCounterNumber(tx, TENANT_ID, 'POS', fixedDate)),
      withTenant(buildSession(USER_A), (tx) => nextDailyCounterNumber(tx, TENANT_ID, 'POS', fixedDate)),
      withTenant(buildSession(USER_B), (tx) => nextDailyCounterNumber(tx, TENANT_ID, 'POS', fixedDate)),
    ])

    expect(new Set(posNumbers).size).toBe(6)
    expect([...posNumbers].sort()).toEqual([
      'POS-20261209-001',
      'POS-20261209-002',
      'POS-20261209-003',
      'POS-20261209-004',
      'POS-20261209-005',
      'POS-20261209-006',
    ])

    const closeNumbers = await Promise.all([
      withTenant(buildSession(USER_A), (tx) => nextDailyCounterNumber(tx, TENANT_ID, 'CLOSE', fixedDate)),
      withTenant(buildSession(USER_B), (tx) => nextDailyCounterNumber(tx, TENANT_ID, 'CLOSE', fixedDate)),
      withTenant(buildSession(USER_A), (tx) => nextDailyCounterNumber(tx, TENANT_ID, 'CLOSE', fixedDate)),
      withTenant(buildSession(USER_B), (tx) => nextDailyCounterNumber(tx, TENANT_ID, 'CLOSE', fixedDate)),
    ])

    expect(new Set(closeNumbers).size).toBe(4)
    expect([...closeNumbers].sort()).toEqual([
      'CLOSE-20261209-001',
      'CLOSE-20261209-002',
      'CLOSE-20261209-003',
      'CLOSE-20261209-004',
    ])

    const counters = await withoutTenant((tx) =>
      tx.select().from(schema.documentCounters).where(eq(schema.documentCounters.tenantId, TENANT_ID))
    )
    const bySeries = new Map(counters.map((c) => [c.series, Number(c.lastValue)]))
    expect(bySeries.get('POS-20261209')).toBe(6)
    expect(bySeries.get('CLOSE-20261209')).toBe(4)
  })

  it('opening and closing shifts via API across two scoped branches assigns unique, gap-free entry numbers', async () => {
    const todayStamp = counterDayStamp(new Date())

    mockAuthWithCompany
      .mockResolvedValueOnce(buildSession(USER_A))
      .mockResolvedValueOnce(buildSession(USER_B))
    mockResolveUserIdRequired
      .mockResolvedValueOnce(USER_A)
      .mockResolvedValueOnce(USER_B)

    const [openResA, openResB] = await Promise.all([
      openPosShift(
        makeRequest('http://localhost/api/pos-opening-entries', {
          posProfileId: PROF_A,
          openingBalances: [{ paymentMethod: 'cash', amount: 100 }],
        })
      ),
      openPosShift(
        makeRequest('http://localhost/api/pos-opening-entries', {
          posProfileId: PROF_B,
          openingBalances: [{ paymentMethod: 'cash', amount: 100 }],
        })
      ),
    ])

    expect(openResA.status).toBe(200)
    expect(openResB.status).toBe(200)
    const openA = (await openResA.json()) as { id: string; entryNumber: string }
    const openB = (await openResB.json()) as { id: string; entryNumber: string }

    expect([openA.entryNumber, openB.entryNumber].sort()).toEqual([
      `POS-${todayStamp}-001`,
      `POS-${todayStamp}-002`,
    ])

    mockAuthWithCompany
      .mockResolvedValueOnce(buildSession(USER_A))
      .mockResolvedValueOnce(buildSession(USER_B))
    mockResolveUserIdRequired
      .mockResolvedValueOnce(USER_A)
      .mockResolvedValueOnce(USER_B)

    const [closeResA, closeResB] = await Promise.all([
      closePosShift(
        makeRequest(`http://localhost/api/pos-opening-entries/${openA.id}/close`, {
          actualAmounts: [{ paymentMethod: 'cash', amount: 100 }],
        }),
        { params: Promise.resolve({ id: openA.id }) }
      ),
      closePosShift(
        makeRequest(`http://localhost/api/pos-opening-entries/${openB.id}/close`, {
          actualAmounts: [{ paymentMethod: 'cash', amount: 100 }],
        }),
        { params: Promise.resolve({ id: openB.id }) }
      ),
    ])

    expect(closeResA.status).toBe(200)
    expect(closeResB.status).toBe(200)
    const closeA = (await closeResA.json()) as { closingEntry: { entryNumber: string } }
    const closeB = (await closeResB.json()) as { closingEntry: { entryNumber: string } }

    expect([closeA.closingEntry.entryNumber, closeB.closingEntry.entryNumber].sort()).toEqual([
      `CLOSE-${todayStamp}-001`,
      `CLOSE-${todayStamp}-002`,
    ])
  })
})

describe('Station 1.9a: 0146_scoped_permissions.sql counter seed (PGlite)', () => {
  it('seeds POS-YYYYMMDD and CLOSE-YYYYMMDD counters above existing shift numbers across branches', async () => {
    const freshDb = new PGlite()
    try {
      const drizzleDir = path.join(process.cwd(), 'drizzle')
      const journal = JSON.parse(
        fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')
      ) as { entries: Array<{ tag: string }> }

      const idx0146 = journal.entries.findIndex((e) => e.tag === '0146_scoped_permissions')
      expect(idx0146).toBeGreaterThan(0)

      for (const entry of journal.entries.slice(0, idx0146)) {
        await applySqlFile(freshDb, path.join(drizzleDir, `${entry.tag}.sql`))
      }

      // Seed existing shifts across two branches before applying 0146
      await freshDb.query(
        `INSERT INTO tenants (id, name, slug, email, business_type)
         VALUES ($1, 'Seed Tenant', 'seed-0146', 'seed@example.com', 'retail')`,
        [TENANT_ID]
      )
      await freshDb.query(
        `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role)
         VALUES ($1, $2, 'seed-user@example.com', 'hash', 'Seed User', 'owner')`,
        [USER_A, TENANT_ID]
      )
      await freshDb.query(
        `INSERT INTO activities (id, tenant_id, name, business_type, is_default, is_active)
         VALUES ($1, $2, 'Retail', 'retail', true, true)`,
        [ACT_ID, TENANT_ID]
      )
      await freshDb.query(
        `INSERT INTO branches (id, tenant_id, activity_id, name, code, is_default, is_active)
         VALUES ($1, $3, $4, 'Branch A', 'BR-A', true, true),
                ($2, $3, $4, 'Branch B', 'BR-B', false, true)`,
        [BRANCH_A, BRANCH_B, TENANT_ID, ACT_ID]
      )
      await freshDb.query(
        `INSERT INTO warehouses (id, tenant_id, branch_id, name, code, is_default, is_active)
         VALUES ($1, $3, $4, 'WH A', 'WH-A', true, true),
                ($2, $3, $5, 'WH B', 'WH-B', false, true)`,
        [WH_A, WH_B, TENANT_ID, BRANCH_A, BRANCH_B]
      )
      await freshDb.query(
        `INSERT INTO pos_profiles (id, tenant_id, branch_id, name, code, warehouse_id, status, is_default)
         VALUES ($1, $3, $4, 'Reg A', 'REG-A', $6, 'active', true),
                ($2, $3, $5, 'Reg B', 'REG-B', $7, 'active', false)`,
        [PROF_A, PROF_B, TENANT_ID, BRANCH_A, BRANCH_B, WH_A, WH_B]
      )

      const open1 = '88888888-8888-4888-8888-888888888881'
      const open2 = '88888888-8888-4888-8888-888888888882'
      const open3 = '88888888-8888-4888-8888-888888888883'
      const open4 = '88888888-8888-4888-8888-888888888884'

      await freshDb.query(
        `INSERT INTO pos_opening_entries (id, tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, branch_id, status)
         VALUES
           ($1, $5, 'POS-20261209-002', $6, $8, $9,  $11, 'closed'),
           ($2, $5, 'POS-20261209-009', $7, $8, $10, $12, 'closed'),
           ($3, $5, 'POS-20261208-004', $6, $8, $9,  $11, 'closed'),
           ($4, $5, 'POS-LEGACY-999',   $6, $8, $9,  $11, 'closed')`,
        [open1, open2, open3, open4, TENANT_ID, PROF_A, PROF_B, USER_A, WH_A, WH_B, BRANCH_A, BRANCH_B]
      )

      await freshDb.query(
        `INSERT INTO pos_closing_entries (id, tenant_id, entry_number, opening_entry_id, pos_profile_id, user_id, branch_id, opening_time, status)
         VALUES
           ('99999999-9999-4999-8999-999999999991', $1, 'CLOSE-20261209-003', $2, $5, $7, $8, NOW(), 'submitted'),
           ('99999999-9999-4999-8999-999999999992', $1, 'CLOSE-20261209-014', $3, $6, $7, $9, NOW(), 'submitted'),
           ('99999999-9999-4999-8999-999999999993', $1, 'CLOSE-LEGACY-999',   $4, $5, $7, $8, NOW(), 'submitted')`,
        [TENANT_ID, open1, open2, open3, PROF_A, PROF_B, USER_A, BRANCH_A, BRANCH_B]
      )

      // Pre-existing higher counter for 2026-12-08 must stay at 10 via GREATEST
      await freshDb.query(
        `INSERT INTO document_counters (tenant_id, series, last_value)
         VALUES ($1, 'POS-20261208', 10)`,
        [TENANT_ID]
      )

      await applySqlFile(freshDb, path.join(drizzleDir, '0146_scoped_permissions.sql'))

      const counterRows = await freshDb.query<{ series: string; last_value: string }>(
        `SELECT series, last_value::text FROM document_counters WHERE tenant_id = $1 ORDER BY series`,
        [TENANT_ID]
      )
      const map = new Map(counterRows.rows.map((r) => [r.series, Number(r.last_value)]))

      expect(map.get('POS-20261209')).toBe(9)
      expect(map.get('POS-20261208')).toBe(10)
      expect(map.get('CLOSE-20261209')).toBe(14)
      expect(map.has('POS-LEGACY-999')).toBe(false)
      expect(map.has('CLOSE-LEGACY-999')).toBe(false)

      // Next allocated numbers for 2026-12-09 must be strictly above the existing maxes
      const freshClient = await pgliteAsPool(freshDb).connect()
      const freshDrizzle = drizzle(freshClient as never, { schema })
      const nextPos = await freshDrizzle.transaction((tx) =>
        nextDailyCounterNumber(tx as never, TENANT_ID, 'POS', new Date(2026, 11, 9))
      )
      const nextClose = await freshDrizzle.transaction((tx) =>
        nextDailyCounterNumber(tx as never, TENANT_ID, 'CLOSE', new Date(2026, 11, 9))
      )
      freshClient.release()

      expect(nextPos).toBe('POS-20261209-010')
      expect(nextClose).toBe('CLOSE-20261209-015')
    } finally {
      await freshDb.close()
    }
  }, 240_000)
})
