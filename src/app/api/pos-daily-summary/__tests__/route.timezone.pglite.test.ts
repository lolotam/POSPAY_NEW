/** @jest-environment node */

/**
 * Station 2.7d (T039): the zone of the authorized branch in the answer of the
 * POS daily summary.
 *
 * The summary route reads the zone of the branch it has just authorized, once,
 * with an explicit tenant predicate and the resolved branch id, and hands it
 * over as optional response metadata. The answer of the route itself never
 * changes: the same JSON, the same status codes and the same parameters.
 *
 * The suite runs against a real PGlite database with two tenants, so a zone of
 * another tenant can never reach an answer.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { eq, sql } from 'drizzle-orm'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool>

/** The statements the application sent to the database. */
let statements: string[] = []

function getTestPool() {
  if (!testPool) {
    throw new Error('PGlite testPool is not initialized yet')
  }
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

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

import { authWithCompany } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { GET as getPosDailySummary } from '../route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '22222222-2222-4222-8222-222222222222'
const USER_A = '33333333-3333-4333-8333-333333333331'
const USER_C = '33333333-3333-4333-8333-333333333333'
const USER_B = '33333333-3333-4333-8333-333333333332'

const ACT_A = 'aaaa1111-1111-4111-8111-111111111111'
const ACT_B = 'bbbb1111-1111-4111-8111-111111111111'

/** The branch of the first tenant with a zone the runtime knows. */
const BRANCH_A = 'aaaa2222-2222-4222-8222-222222222221'
/** The branch of the first tenant without a zone. */
const BRANCH_A_NULL = 'aaaa2222-2222-4222-8222-222222222222'
/** The branch of the first tenant with a zone the runtime does not know. */
const BRANCH_A_INVALID = 'aaaa2222-2222-4222-8222-222222222223'
/** The branch of the first tenant with a numeric offset, which is not a zone. */
const BRANCH_A_OFFSET = 'aaaa2222-2222-4222-8222-222222222224'
/** A closed branch of the first tenant: its history stays readable. */
const BRANCH_A_CLOSED = 'aaaa2222-2222-4222-8222-222222222225'
/** A branch of the first tenant outside the scope of the scoped person. */
const BRANCH_A_OTHER = 'aaaa2222-2222-4222-8222-222222222226'
/** The branch of the second tenant. */
const BRANCH_B = 'bbbb2222-2222-4222-8222-222222222221'

const WH_A = 'cccc1111-1111-4111-8111-111111111111'
const WH_OTHER = 'cccc1111-1111-4111-8111-111111111112'
const PROF_A = 'dddd1111-1111-4111-8111-111111111111'
const PROF_OTHER = 'dddd1111-1111-4111-8111-111111111112'

const OPEN_A = 'f0000000-0000-4000-8000-000000000001'
const OPEN_A2 = 'f0000000-0000-4000-8000-000000000002'
const OPEN_OTHER = 'f0000000-0000-4000-8000-000000000003'
const CLOSE_A = 'f1000000-0000-4000-8000-000000000001'
const CLOSE_A2 = 'f1000000-0000-4000-8000-000000000002'
const CLOSE_OTHER = 'f1000000-0000-4000-8000-000000000003'

const REPORT_DATE = '2026-06-15'
const OPENING = new Date('2026-06-15T10:00:00Z')

function buildSession(
  tenantId: string,
  role: 'owner' | 'manager' = 'owner',
  userId: string = USER_A,
) {
  return {
    user: {
      id: userId,
      accountId: null,
      email: 'user@example.com',
      name: 'User',
      role,
      tenantId,
      tenantSlug: tenantId === TENANT_A ? 'reports-a' : 'reports-b',
      tenantName: tenantId === TENANT_A ? 'Reports A' : 'Reports B',
      businessType: 'retail' as const,
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }
}

function makeRequest(url: string): NextRequest {
  return new NextRequest(url, { method: 'GET' })
}

function summaryUrl(branchId?: string): string {
  return `http://localhost/api/pos-daily-summary?date=${REPORT_DATE}${
    branchId ? `&branchId=${branchId}` : ''
  }`
}

async function seedFixture() {
  await withoutTenant(async (tx) => {
    await tx.delete(schema.posClosingReconciliation)
    await tx.delete(schema.posClosingEntries)
    await tx.delete(schema.posOpeningEntries)
    await tx.delete(schema.posProfiles)
    await tx.delete(schema.warehouses)
    await tx.delete(schema.userScopes)
    await tx.delete(schema.branches)
    await tx.delete(schema.activities)

    await tx.insert(schema.activities).values([
      {
        id: ACT_A,
        tenantId: TENANT_A,
        name: 'Retail A',
        businessType: 'retail',
        isDefault: true,
        isActive: true,
      },
      {
        id: ACT_B,
        tenantId: TENANT_B,
        name: 'Retail B',
        businessType: 'retail',
        isDefault: true,
        isActive: true,
      },
    ])

    await tx.insert(schema.branches).values([
      {
        id: BRANCH_A,
        tenantId: TENANT_A,
        activityId: ACT_A,
        name: 'Main',
        code: 'MAIN',
        timezone: 'Asia/Kuwait',
        isDefault: true,
        isActive: true,
      },
      {
        id: BRANCH_A_NULL,
        tenantId: TENANT_A,
        activityId: ACT_A,
        name: 'No zone',
        code: 'NOZONE',
        timezone: null,
        isDefault: false,
        isActive: true,
      },
      {
        id: BRANCH_A_INVALID,
        tenantId: TENANT_A,
        activityId: ACT_A,
        name: 'Bad zone',
        code: 'BADZONE',
        timezone: 'Not/AZone',
        isDefault: false,
        isActive: true,
      },
      {
        id: BRANCH_A_OFFSET,
        tenantId: TENANT_A,
        activityId: ACT_A,
        name: 'Offset zone',
        code: 'OFFSET',
        timezone: '+03:00',
        isDefault: false,
        isActive: true,
      },
      {
        id: BRANCH_A_CLOSED,
        tenantId: TENANT_A,
        activityId: ACT_A,
        name: 'Closed branch',
        code: 'CLOSED',
        timezone: 'Asia/Dubai',
        isDefault: false,
        isActive: false,
      },
      {
        id: BRANCH_A_OTHER,
        tenantId: TENANT_A,
        activityId: ACT_A,
        name: 'Other branch',
        code: 'OTHER',
        timezone: 'Asia/Dubai',
        isDefault: false,
        isActive: true,
      },
      {
        id: BRANCH_B,
        tenantId: TENANT_B,
        activityId: ACT_B,
        name: 'Foreign branch',
        code: 'FOREIGN',
        timezone: 'America/New_York',
        isDefault: true,
        isActive: true,
      },
    ])

    await tx.insert(schema.warehouses).values([
      { id: WH_A, tenantId: TENANT_A, branchId: BRANCH_A, name: 'WH A', code: 'WHA', isDefault: true, isActive: true },
      { id: WH_OTHER, tenantId: TENANT_A, branchId: BRANCH_A_OTHER, name: 'WH O', code: 'WHO', isDefault: false, isActive: true },
    ])

    await tx.insert(schema.posProfiles).values([
      { id: PROF_A, tenantId: TENANT_A, branchId: BRANCH_A, warehouseId: WH_A, name: 'Reg A', code: 'REGA', status: 'active', isDefault: true },
      { id: PROF_OTHER, tenantId: TENANT_A, branchId: BRANCH_A_OTHER, warehouseId: WH_OTHER, name: 'Reg O', code: 'REGO', status: 'active', isDefault: false },
    ])

    await tx.insert(schema.posOpeningEntries).values([
      { id: OPEN_A, tenantId: TENANT_A, entryNumber: 'OP-A', posProfileId: PROF_A, userId: USER_A, warehouseId: WH_A, branchId: BRANCH_A, status: 'closed', openingTime: OPENING },
      { id: OPEN_A2, tenantId: TENANT_A, entryNumber: 'OP-A2', posProfileId: PROF_A, userId: USER_A, warehouseId: WH_A, branchId: BRANCH_A, status: 'closed', openingTime: OPENING },
      { id: OPEN_OTHER, tenantId: TENANT_A, entryNumber: 'OP-O', posProfileId: PROF_OTHER, userId: USER_C, warehouseId: WH_OTHER, branchId: BRANCH_A_OTHER, status: 'closed', openingTime: OPENING },
    ])

    await tx.insert(schema.posClosingEntries).values([
      {
        id: CLOSE_A,
        tenantId: TENANT_A,
        entryNumber: 'CL-A',
        openingEntryId: OPEN_A,
        posProfileId: PROF_A,
        userId: USER_A,
        branchId: BRANCH_A,
        openingTime: OPENING,
        closingTime: OPENING,
        totalSales: '105.000',
        totalReturns: '0.000',
        netSales: '105.000',
        totalTransactions: 1,
        status: 'submitted',
      },
      {
        id: CLOSE_A2,
        tenantId: TENANT_A,
        entryNumber: 'CL-A2',
        openingEntryId: OPEN_A2,
        posProfileId: PROF_A,
        userId: USER_A,
        branchId: BRANCH_A,
        openingTime: OPENING,
        closingTime: OPENING,
        totalSales: '20.000',
        totalReturns: '0.000',
        netSales: '20.000',
        totalTransactions: 1,
        status: 'submitted',
      },
      {
        id: CLOSE_OTHER,
        tenantId: TENANT_A,
        entryNumber: 'CL-O',
        openingEntryId: OPEN_OTHER,
        posProfileId: PROF_OTHER,
        userId: USER_C,
        branchId: BRANCH_A_OTHER,
        openingTime: OPENING,
        closingTime: OPENING,
        totalSales: '7.000',
        totalReturns: '0.000',
        netSales: '7.000',
        totalTransactions: 1,
        status: 'submitted',
      },
    ])

    await tx.insert(schema.posClosingReconciliation).values([
      { tenantId: TENANT_A, closingEntryId: CLOSE_A, paymentMethod: 'cash', openingAmount: '0.000', expectedAmount: '105.000', actualAmount: '105.000' },
      { tenantId: TENANT_A, closingEntryId: CLOSE_A2, paymentMethod: 'cash', openingAmount: '0.000', expectedAmount: '20.000', actualAmount: '20.000' },
      { tenantId: TENANT_A, closingEntryId: CLOSE_OTHER, paymentMethod: 'cash', openingAmount: '0.000', expectedAmount: '7.000', actualAmount: '7.000' },
    ])

    // The grant of the scoped person: the branch of its scope.
    await tx.insert(schema.userScopes).values({
      tenantId: TENANT_A,
      userId: USER_C,
      branchId: BRANCH_A,
      createdBy: USER_A,
    })
  })
}

/**
 * The statements that read the zone of a branch.
 *
 * The scope of the person joins the branches table too, so the read of the
 * zone is counted by the column it asks for.
 */
function timezoneStatements(): string[] {
  return statements.filter((text) => /"timezone" from "branches"/i.test(text))
}

const originalAppRole = process.env.DATABASE_APP_ROLE

describe('Station 2.7d: the zone of the authorized branch in the daily summary (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    // The pool of the application, over the same session, keeping the
    // statements that reach the database.
    const basePool = pgliteAsPool(pglite)
    testPool = {
      ...basePool,
      async connect() {
        const client = await basePool.connect()
        return {
          async query(
            queryOrText: string | { text: string; values?: unknown[] },
            values?: unknown[],
          ) {
            statements.push(
              typeof queryOrText === 'string' ? queryOrText : queryOrText.text,
            )
            return client.query(queryOrText, values)
          },
          release: () => client.release(),
        }
      },
    }

    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values([
        {
          id: TENANT_A,
          name: 'Reports A',
          slug: 'reports-a',
          email: 'a@example.com',
          businessType: 'retail',
          currency: 'KWD',
          taxRate: '0',
          taxInclusive: false,
        },
        {
          id: TENANT_B,
          name: 'Reports B',
          slug: 'reports-b',
          email: 'b@example.com',
          businessType: 'retail',
          currency: 'KWD',
          taxRate: '0',
          taxInclusive: false,
        },
      ])
      await tx.insert(schema.users).values([
        { id: USER_A, tenantId: TENANT_A, email: 'a@example.com', passwordHash: 'hash', fullName: 'Owner A', role: 'owner' },
        { id: USER_C, tenantId: TENANT_A, email: 'c@example.com', passwordHash: 'hash', fullName: 'Scoped C', role: 'manager', accessMode: 'scoped' },
        { id: USER_B, tenantId: TENANT_B, email: 'b@example.com', passwordHash: 'hash', fullName: 'Owner B', role: 'owner' },
      ])
    })
  }, 240_000)

  beforeEach(async () => {
    jest.clearAllMocks()
    statements = []
    process.env.DATABASE_APP_ROLE = 'app_user'
    mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_A, 'owner'))
    await seedFixture()
  })

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  it('hands the zone of the authorized branch over as response metadata', async () => {
    const res = await getPosDailySummary(makeRequest(summaryUrl(BRANCH_A)))

    expect(res.status).toBe(200)
    expect(res.headers.get('X-PosPay-Branch-Timezone')).toBe('Asia/Kuwait')
  })

  it('keeps the answer of the route exactly as it was', async () => {
    const res = await getPosDailySummary(makeRequest(summaryUrl(BRANCH_A)))
    const body = (await res.json()) as {
      date: string
      totalShifts: number
      summary: { totalSales: string; netSales: string; totalVariance: string }
      shifts: Array<{ id: string; openingTime: string; closingTime: string }>
    }

    expect(body.date).toBe(REPORT_DATE)
    expect(body.totalShifts).toBe(2)
    expect(body.summary.totalSales).toBe('125.000')
    expect(body.summary.netSales).toBe('125.000')
    expect(body.shifts.map((shift) => shift.id)).toEqual([CLOSE_A, CLOSE_A2])
    // The timestamps of the answer stay the timestamps of the database.
    const stored = await withoutTenant(async (tx) => {
      const rows = await tx
        .select({ openingTime: schema.posClosingEntries.openingTime })
        .from(schema.posClosingEntries)
        .where(eq(schema.posClosingEntries.id, CLOSE_A))
      return rows[0].openingTime.toISOString()
    })
    expect(body.shifts[0].openingTime).toBe(stored)
  })

  it('includes sub-millisecond closes before tenant midnight and excludes the next day', async () => {
    await withoutTenant(async (tx) => {
      await tx.update(schema.posClosingEntries)
        .set({ closingTime: sql`timestamp '2026-06-15 20:59:59.999999'` })
        .where(eq(schema.posClosingEntries.id, CLOSE_A))
      await tx.update(schema.posClosingEntries)
        .set({ closingTime: sql`timestamp '2026-06-15 21:00:00'` })
        .where(eq(schema.posClosingEntries.id, CLOSE_A2))
    })

    const res = await getPosDailySummary(makeRequest(summaryUrl(BRANCH_A)))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ totalShifts: 1, shifts: [{ id: CLOSE_A }] })
  })

  it('sends no metadata for a branch without a zone', async () => {
    const res = await getPosDailySummary(makeRequest(summaryUrl(BRANCH_A_NULL)))

    expect(res.status).toBe(200)
    expect(res.headers.get('X-PosPay-Branch-Timezone')).toBeNull()
  })

  it('sends no metadata for a branch with a zone the runtime does not know', async () => {
    const res = await getPosDailySummary(makeRequest(summaryUrl(BRANCH_A_INVALID)))

    expect(res.status).toBe(200)
    expect(res.headers.get('X-PosPay-Branch-Timezone')).toBeNull()
  })

  it('sends no metadata for a branch with a numeric offset', async () => {
    const res = await getPosDailySummary(makeRequest(summaryUrl(BRANCH_A_OFFSET)))

    expect(res.status).toBe(200)
    expect(res.headers.get('X-PosPay-Branch-Timezone')).toBeNull()
  })

  it('sends no metadata for the aggregate selection and reads no branch at all', async () => {
    const res = await getPosDailySummary(makeRequest(summaryUrl()))

    expect(res.status).toBe(200)
    expect(res.headers.get('X-PosPay-Branch-Timezone')).toBeNull()
    // The aggregate selection performs no selected-branch zone lookup.
    expect(timezoneStatements()).toHaveLength(0)
  })

  it('sends no metadata for the "all" selection', async () => {
    const res = await getPosDailySummary(makeRequest(summaryUrl('all')))

    expect(res.status).toBe(200)
    expect(res.headers.get('X-PosPay-Branch-Timezone')).toBeNull()
  })

  it('sends no metadata for a branch of another tenant', async () => {
    const res = await getPosDailySummary(makeRequest(summaryUrl(BRANCH_B)))

    expect(res.status).toBe(404)
    expect(res.headers.get('X-PosPay-Branch-Timezone')).toBeNull()
  })

  it('sends no metadata for a refused request', async () => {
    mockAuthWithCompany.mockResolvedValue(null)
    const unauthenticated = await getPosDailySummary(makeRequest(summaryUrl(BRANCH_A)))
    expect(unauthenticated.status).toBe(401)
    expect(unauthenticated.headers.get('X-PosPay-Branch-Timezone')).toBeNull()

    // A person whose scope does not hold the branch: a refusal, never a
    // fallback answer.
    mockAuthWithCompany.mockResolvedValue(
      buildSession(TENANT_A, 'manager', USER_C),
    )
    const refused = await getPosDailySummary(
      makeRequest(summaryUrl(BRANCH_A_OTHER)),
    )
    expect(refused.status).toBe(403)
    expect(refused.headers.get('X-PosPay-Branch-Timezone')).toBeNull()
  })

  it('keeps the metadata of a closed branch of the tenant', async () => {
    const res = await getPosDailySummary(makeRequest(summaryUrl(BRANCH_A_CLOSED)))

    expect(res.status).toBe(200)
    expect(res.headers.get('X-PosPay-Branch-Timezone')).toBe('Asia/Dubai')
  })

  it('reads the zone of the branch once, whatever the number of shifts', async () => {
    statements = []
    const withShifts = await getPosDailySummary(makeRequest(summaryUrl(BRANCH_A)))
    const withShiftsReads = timezoneStatements().length

    statements = []
    const withoutShifts = await getPosDailySummary(makeRequest(summaryUrl(BRANCH_A_CLOSED)))
    const withoutShiftsReads = timezoneStatements().length

    // One read of the zone of the branch, and the number of shifts never adds
    // a read.
    expect(withShifts.status).toBe(200)
    expect(withoutShifts.status).toBe(200)
    expect(withShiftsReads).toBe(1)
    expect(withoutShiftsReads).toBe(1)
  })

  it('never shows the zone of the branch of another tenant', async () => {
    mockAuthWithCompany.mockResolvedValue(buildSession(TENANT_B, 'owner', USER_B))

    const res = await getPosDailySummary(makeRequest(summaryUrl(BRANCH_B)))

    expect(res.status).toBe(200)
    // The zone of the branch of the other tenant is the zone of that tenant.
    expect(res.headers.get('X-PosPay-Branch-Timezone')).toBe('America/New_York')
  })
})
