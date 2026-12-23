/** @jest-environment node */
/**
 * Real two-tenant PGlite integration tests for the read-only
 * PAYMENT-METHOD-DUPLICATES inventory (T012 / FR-003, station 034).
 *
 * Verifies tenant isolation under forced RLS (`app_user`), optional
 * `posProfileId` scoping, exact conflict reporting with real `chart_of_accounts`
 * foreign keys, and zero mutations against `pos_profile_payment_methods`.
 */
import type { PGlite } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/pglite'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'
import { systemTenant } from '@/lib/db/system-tenant'

let testPool: ReturnType<typeof pgliteAsPool> | undefined

function getTestPool() {
  if (!testPool) {
    throw new Error('PGlite pool is not initialized yet')
  }
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
}))

import { __resetAppRoleCheckForTests, withTenant } from '@/lib/db/tenant-context'
import { inventoryTenantPaymentMethodDuplicates } from '@/lib/pos/payment-method-duplicates-audit'

const PROFILE_A1 = '11111111-1111-4111-8111-0000000000a1'
const PROFILE_A2 = '11111111-1111-4111-8111-0000000000a2'
const PROFILE_B1 = '22222222-2222-4222-8222-0000000000b1'

const ACCOUNT_A1 = 'aaaa0000-0000-4000-8000-000000000001'
const ACCOUNT_A2 = 'aaaa0000-0000-4000-8000-000000000002'
const ACCOUNT_B1 = 'bbbb0000-0000-4000-8000-000000000001'

const A1_CASH_1 = 'a1000000-0000-4000-8000-000000000001'
const A1_CASH_2 = 'a1000000-0000-4000-8000-000000000002'
const A1_CARD_1 = 'a1000000-0000-4000-8000-000000000011'
const A1_CARD_2 = 'a1000000-0000-4000-8000-000000000012'
const A1_BANK_1 = 'a1000000-0000-4000-8000-000000000021'
const A2_GIFT_1 = 'a2000000-0000-4000-8000-000000000001'
const A2_GIFT_2 = 'a2000000-0000-4000-8000-000000000002'
const B1_CASH_1 = 'b1000000-0000-4000-8000-000000000001'
const B1_CASH_2 = 'b1000000-0000-4000-8000-000000000002'

type Fixture = Awaited<ReturnType<typeof seedRestaurantFixture>>

async function snapshotTenantRows(pg: PGlite, tenantId: string) {
  const result = await pg.query(
    'select * from pos_profile_payment_methods where tenant_id = $1 order by id',
    [tenantId],
  )
  return result.rows
}

describe('inventoryTenantPaymentMethodDuplicates (PGlite, two tenants, read-only)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE
  let pg: PGlite
  let fixture: Fixture
  let baselineCountA: number
  let baselineCountB: number
  let beforeA: Awaited<ReturnType<typeof snapshotTenantRows>>
  let beforeB: Awaited<ReturnType<typeof snapshotTenantRows>>

  beforeAll(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    pg = await createMigratedPglite()
    testPool = pgliteAsPool(pg)
    fixture = await seedRestaurantFixture(pg)

    // Capture what `seedRestaurantFixture` already inserted (each opened shift
    // inserts 3 unique methods: cash, card, knet — 9 rows in A, 3 rows in B).
    baselineCountA = (await snapshotTenantRows(pg, fixture.a.tenantId)).length
    baselineCountB = (await snapshotTenantRows(pg, fixture.b.tenantId)).length

    const ownerDb = drizzle(pg, { schema })

    await ownerDb.insert(schema.chartOfAccounts).values([
      {
        id: ACCOUNT_A1,
        tenantId: fixture.a.tenantId,
        name: 'Audit Cash A1',
        accountNumber: '1010',
        rootType: 'asset',
        accountType: 'cash',
      },
      {
        id: ACCOUNT_A2,
        tenantId: fixture.a.tenantId,
        name: 'Audit Gift Card Liability A2',
        accountNumber: '2010',
        rootType: 'liability',
        accountType: 'payable',
      },
      {
        id: ACCOUNT_B1,
        tenantId: fixture.b.tenantId,
        name: 'Audit Cash B1',
        accountNumber: '1010',
        rootType: 'asset',
        accountType: 'cash',
      },
    ])

    await ownerDb.insert(schema.posProfiles).values([
      {
        id: PROFILE_A1,
        tenantId: fixture.a.tenantId,
        branchId: fixture.a1.branchId,
        warehouseId: fixture.a1.warehouseId,
        name: 'Audit Profile A1',
        status: 'active',
      },
      {
        id: PROFILE_A2,
        tenantId: fixture.a.tenantId,
        branchId: fixture.a2.branchId,
        warehouseId: fixture.a2.warehouseId,
        name: 'Audit Profile A2',
        status: 'active',
      },
      {
        id: PROFILE_B1,
        tenantId: fixture.b.tenantId,
        branchId: fixture.b1.branchId,
        warehouseId: fixture.b1.warehouseId,
        name: 'Audit Profile B1',
        status: 'active',
      },
    ])

    await ownerDb.insert(schema.posProfilePaymentMethods).values([
      // Tenant A / Profile A1: 2 conflicting cash, 2 non-conflicting card, 1 unique bank_transfer.
      {
        id: A1_CASH_1,
        tenantId: fixture.a.tenantId,
        posProfileId: PROFILE_A1,
        paymentMethod: 'cash',
        isDefault: false,
        allowInReturns: false,
        sortOrder: 1,
        accountId: ACCOUNT_A1,
      },
      {
        id: A1_CASH_2,
        tenantId: fixture.a.tenantId,
        posProfileId: PROFILE_A1,
        paymentMethod: 'cash',
        isDefault: true,
        allowInReturns: true,
        sortOrder: 2,
        accountId: null,
      },
      {
        id: A1_CARD_1,
        tenantId: fixture.a.tenantId,
        posProfileId: PROFILE_A1,
        paymentMethod: 'card',
        isDefault: false,
        allowInReturns: true,
        sortOrder: 10,
        accountId: ACCOUNT_A1,
      },
      {
        id: A1_CARD_2,
        tenantId: fixture.a.tenantId,
        posProfileId: PROFILE_A1,
        paymentMethod: 'card',
        isDefault: false,
        allowInReturns: true,
        sortOrder: 10,
        accountId: ACCOUNT_A1,
      },
      {
        id: A1_BANK_1,
        tenantId: fixture.a.tenantId,
        posProfileId: PROFILE_A1,
        paymentMethod: 'bank_transfer',
        isDefault: false,
        allowInReturns: false,
        sortOrder: 20,
        accountId: null,
      },
      // Tenant A / Profile A2: 2 conflicting gift_card (different Tenant A account_ids).
      {
        id: A2_GIFT_1,
        tenantId: fixture.a.tenantId,
        posProfileId: PROFILE_A2,
        paymentMethod: 'gift_card',
        isDefault: false,
        allowInReturns: true,
        sortOrder: 5,
        accountId: ACCOUNT_A2,
      },
      {
        id: A2_GIFT_2,
        tenantId: fixture.a.tenantId,
        posProfileId: PROFILE_A2,
        paymentMethod: 'gift_card',
        isDefault: false,
        allowInReturns: true,
        sortOrder: 5,
        accountId: ACCOUNT_A1,
      },
      // Tenant B / Profile B1: 2 conflicting cash with Tenant B's own account_id.
      {
        id: B1_CASH_1,
        tenantId: fixture.b.tenantId,
        posProfileId: PROFILE_B1,
        paymentMethod: 'cash',
        isDefault: true,
        allowInReturns: false,
        sortOrder: 1,
        accountId: ACCOUNT_B1,
      },
      {
        id: B1_CASH_2,
        tenantId: fixture.b.tenantId,
        posProfileId: PROFILE_B1,
        paymentMethod: 'cash',
        isDefault: false,
        allowInReturns: true,
        sortOrder: 4,
        accountId: null,
      },
    ])

    beforeA = await snapshotTenantRows(pg, fixture.a.tenantId)
    beforeB = await snapshotTenantRows(pg, fixture.b.tenantId)
  }, 120000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    await pg?.close()
  })

  it('inventories Tenant A in full with exact conflict groups and zero Tenant B leakage', async () => {
    expect(baselineCountA).toBe(9)

    // Tenant A full inventory (explicit tenant predicate + RLS under app_user).
    const reportA = await withTenant(
      systemTenant(fixture.a.tenantId, 'payment method duplicate inventory audit'),
      (db) => inventoryTenantPaymentMethodDuplicates(db, fixture.a.tenantId),
    )

    expect(reportA.totalRowsScanned).toBe(baselineCountA + 7)
    expect(reportA.duplicateGroupCount).toBe(3)
    expect(reportA.duplicateRowCount).toBe(6)
    expect(reportA.conflictingGroupCount).toBe(2)
    expect(reportA.conflictCounts).toEqual({
      isDefault: 1,
      accountId: 2,
      allowInReturns: 1,
      sortOrder: 1,
    })

    const serializedA = JSON.stringify(reportA)
    expect(serializedA).not.toContain(fixture.b.tenantId)
    expect(serializedA).not.toContain(PROFILE_B1)
    expect(serializedA).not.toContain(ACCOUNT_B1)
    expect(serializedA).not.toContain(B1_CASH_1)
    expect(serializedA).not.toContain(B1_CASH_2)

    expect(reportA.groups).toEqual([
      {
        tenantId: fixture.a.tenantId,
        posProfileId: PROFILE_A1,
        paymentMethod: 'card',
        rowCount: 2,
        conflicts: {
          isDefault: false,
          accountId: false,
          allowInReturns: false,
          sortOrder: false,
          hasAnyConflict: false,
        },
        distinctValues: {
          isDefault: [false],
          accountId: [ACCOUNT_A1],
          allowInReturns: [true],
          sortOrder: [10],
        },
        rows: [
          {
            id: A1_CARD_1,
            tenantId: fixture.a.tenantId,
            posProfileId: PROFILE_A1,
            paymentMethod: 'card',
            isDefault: false,
            allowInReturns: true,
            sortOrder: 10,
            accountId: ACCOUNT_A1,
          },
          {
            id: A1_CARD_2,
            tenantId: fixture.a.tenantId,
            posProfileId: PROFILE_A1,
            paymentMethod: 'card',
            isDefault: false,
            allowInReturns: true,
            sortOrder: 10,
            accountId: ACCOUNT_A1,
          },
        ],
      },
      {
        tenantId: fixture.a.tenantId,
        posProfileId: PROFILE_A1,
        paymentMethod: 'cash',
        rowCount: 2,
        conflicts: {
          isDefault: true,
          accountId: true,
          allowInReturns: true,
          sortOrder: true,
          hasAnyConflict: true,
        },
        distinctValues: {
          isDefault: [false, true],
          accountId: [ACCOUNT_A1, null],
          allowInReturns: [false, true],
          sortOrder: [1, 2],
        },
        rows: [
          {
            id: A1_CASH_1,
            tenantId: fixture.a.tenantId,
            posProfileId: PROFILE_A1,
            paymentMethod: 'cash',
            isDefault: false,
            allowInReturns: false,
            sortOrder: 1,
            accountId: ACCOUNT_A1,
          },
          {
            id: A1_CASH_2,
            tenantId: fixture.a.tenantId,
            posProfileId: PROFILE_A1,
            paymentMethod: 'cash',
            isDefault: true,
            allowInReturns: true,
            sortOrder: 2,
            accountId: null,
          },
        ],
      },
      {
        tenantId: fixture.a.tenantId,
        posProfileId: PROFILE_A2,
        paymentMethod: 'gift_card',
        rowCount: 2,
        conflicts: {
          isDefault: false,
          accountId: true,
          allowInReturns: false,
          sortOrder: false,
          hasAnyConflict: true,
        },
        distinctValues: {
          isDefault: [false],
          accountId: [ACCOUNT_A1, ACCOUNT_A2],
          allowInReturns: [true],
          sortOrder: [5],
        },
        rows: [
          {
            id: A2_GIFT_1,
            tenantId: fixture.a.tenantId,
            posProfileId: PROFILE_A2,
            paymentMethod: 'gift_card',
            isDefault: false,
            allowInReturns: true,
            sortOrder: 5,
            accountId: ACCOUNT_A2,
          },
          {
            id: A2_GIFT_2,
            tenantId: fixture.a.tenantId,
            posProfileId: PROFILE_A2,
            paymentMethod: 'gift_card',
            isDefault: false,
            allowInReturns: true,
            sortOrder: 5,
            accountId: ACCOUNT_A1,
          },
        ],
      },
    ])
  }, 30000)

  it('scopes Tenant A inventory to PROFILE_A1 only', async () => {
    // Tenant A scoped to PROFILE_A1: excludes PROFILE_A2 and Tenant B.
    const reportA1 = await withTenant(
      systemTenant(fixture.a.tenantId, 'payment method duplicate inventory audit (profile A1)'),
      (db) =>
        inventoryTenantPaymentMethodDuplicates(db, fixture.a.tenantId, {
          posProfileId: PROFILE_A1,
        }),
    )

    expect(reportA1.totalRowsScanned).toBe(5)
    expect(reportA1.duplicateGroupCount).toBe(2)
    expect(reportA1.duplicateRowCount).toBe(4)
    expect(reportA1.conflictingGroupCount).toBe(1)
    expect(reportA1.conflictCounts).toEqual({
      isDefault: 1,
      accountId: 1,
      allowInReturns: 1,
      sortOrder: 1,
    })
    expect(reportA1.groups.map((group) => [group.posProfileId, group.paymentMethod])).toEqual([
      [PROFILE_A1, 'card'],
      [PROFILE_A1, 'cash'],
    ])
  }, 30000)

  it('inventories Tenant B in full with exact conflict groups and zero Tenant A leakage', async () => {
    expect(baselineCountB).toBe(3)

    // Tenant B full inventory: zero Tenant A leak.
    const reportB = await withTenant(
      systemTenant(fixture.b.tenantId, 'payment method duplicate inventory audit'),
      (db) => inventoryTenantPaymentMethodDuplicates(db, fixture.b.tenantId),
    )

    expect(reportB.totalRowsScanned).toBe(baselineCountB + 2)
    expect(reportB.duplicateGroupCount).toBe(1)
    expect(reportB.duplicateRowCount).toBe(2)
    expect(reportB.conflictingGroupCount).toBe(1)
    expect(reportB.conflictCounts).toEqual({
      isDefault: 1,
      accountId: 1,
      allowInReturns: 1,
      sortOrder: 1,
    })

    const serializedB = JSON.stringify(reportB)
    expect(serializedB).not.toContain(fixture.a.tenantId)
    expect(serializedB).not.toContain(PROFILE_A1)
    expect(serializedB).not.toContain(PROFILE_A2)
    expect(serializedB).not.toContain(ACCOUNT_A1)
    expect(serializedB).not.toContain(ACCOUNT_A2)

    expect(reportB.groups).toEqual([
      {
        tenantId: fixture.b.tenantId,
        posProfileId: PROFILE_B1,
        paymentMethod: 'cash',
        rowCount: 2,
        conflicts: {
          isDefault: true,
          accountId: true,
          allowInReturns: true,
          sortOrder: true,
          hasAnyConflict: true,
        },
        distinctValues: {
          isDefault: [false, true],
          accountId: [ACCOUNT_B1, null],
          allowInReturns: [false, true],
          sortOrder: [1, 4],
        },
        rows: [
          {
            id: B1_CASH_1,
            tenantId: fixture.b.tenantId,
            posProfileId: PROFILE_B1,
            paymentMethod: 'cash',
            isDefault: true,
            allowInReturns: false,
            sortOrder: 1,
            accountId: ACCOUNT_B1,
          },
          {
            id: B1_CASH_2,
            tenantId: fixture.b.tenantId,
            posProfileId: PROFILE_B1,
            paymentMethod: 'cash',
            isDefault: false,
            allowInReturns: true,
            sortOrder: 4,
            accountId: null,
          },
        ],
      },
    ])
  }, 30000)

  it('returns an empty report for cross-tenant reads under forced RLS (app_user)', async () => {
    await withTenant(
      systemTenant(fixture.a.tenantId, 'forced RLS second-wall check'),
      async (db) => {
        const whoami = await db.execute<{ current_user: string }>(sql`select current_user`)
        expect(whoami.rows).toEqual([{ current_user: 'app_user' }])

        const crossTenantReport = await inventoryTenantPaymentMethodDuplicates(
          db,
          fixture.b.tenantId,
        )
        expect(crossTenantReport).toEqual({
          totalRowsScanned: 0,
          duplicateGroupCount: 0,
          duplicateRowCount: 0,
          conflictingGroupCount: 0,
          conflictCounts: { isDefault: 0, accountId: 0, allowInReturns: 0, sortOrder: 0 },
          groups: [],
        })
      },
    )
  }, 30000)

  it('leaves all rows for both tenants unchanged after all read checks', async () => {
    // Read-only guarantee: exact row-for-row equality for both tenants.
    const afterA = await snapshotTenantRows(pg, fixture.a.tenantId)
    const afterB = await snapshotTenantRows(pg, fixture.b.tenantId)
    expect(afterA).toEqual(beforeA)
    expect(afterB).toEqual(beforeB)
  }, 30000)
})
