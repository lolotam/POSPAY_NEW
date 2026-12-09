/** @jest-environment node */

/**
 * Station 1.9a — K1: Full audit run under systemTenant over seeded sales in two branches (PGlite).
 *
 * Verifies that `startFullAudit` runs all audit modules under `systemTenant`
 * (setting `app.branch_ids = '*'` under `app_user`), sees sales across both
 * branches, and records non-zero findings in `getAuditProgress` and `ai_alerts`.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq, sql } from 'drizzle-orm'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[]
  ) => Promise<unknown>
}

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

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

import { withoutTenant, __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import * as schema from '@/lib/db/schema'
import { getAuditProgress, isAuditRunning, startFullAudit } from '@/lib/audit/runner'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACT_ID = '22222222-2222-4222-8222-222222222221'
const BRANCH_A = '33333333-3333-4333-8333-333333333331'
const BRANCH_B = '33333333-3333-4333-8333-333333333332'
const SALE_A = '44444444-4444-4444-8444-444444444441'
const SALE_B = '44444444-4444-4444-8444-444444444442'

async function waitForAuditCompletion(tenantId: string, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const progress = getAuditProgress(tenantId)
    if (progress.status === 'completed' || progress.status === 'error') {
      return progress
    }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error(`Audit for ${tenantId} did not finish within ${timeoutMs}ms`)
}

describe('Station 1.9a: K1 full audit run under systemTenant (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    testPool = {
      ...basePool,
      async query(queryOrText, values) {
        const client = await basePool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }

    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: TENANT_ID,
        name: 'Audit K1 Tenant',
        slug: 'audit-k1-tenant',
        email: 'audit-k1@example.com',
        businessType: 'retail',
      })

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

      // Seed completed sales with arithmetic mismatches in two different branches
      // (plus no activity_logs / payments), ensuring saleAuditModule inspects both branches.
      await tx.insert(schema.sales).values([
        {
          id: SALE_A,
          tenantId: TENANT_ID,
          invoiceNo: 'INV-K1-A',
          branchId: BRANCH_A,
          subtotal: '10.000',
          discountAmount: '0.000',
          taxAmount: '0.000',
          total: '25.000',
          paidAmount: '10.000',
          status: 'completed',
        },
        {
          id: SALE_B,
          tenantId: TENANT_ID,
          invoiceNo: 'INV-K1-B',
          branchId: BRANCH_B,
          subtotal: '15.000',
          discountAmount: '0.000',
          taxAmount: '0.000',
          total: '40.000',
          paidAmount: '15.000',
          status: 'completed',
        },
      ])
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  it('completes startFullAudit under systemTenant and returns non-zero findings across both branches', async () => {
    expect(isAuditRunning(TENANT_ID)).toBe(false)

    startFullAudit(TENANT_ID)
    const progress = await waitForAuditCompletion(TENANT_ID)

    expect(progress.status).toBe('completed')
    expect(progress.completedCategories).toBe(progress.totalCategories)
    expect(progress.totalFindings).toBeGreaterThan(0)

    const alerts = await withoutTenant((tx) =>
      tx
        .select()
        .from(schema.aiAlerts)
        .where(
          and(
            eq(schema.aiAlerts.tenantId, TENANT_ID),
            sql`${schema.aiAlerts.metadata}->>'auditId' IS NOT NULL`
          )
        )
    )

    expect(alerts.length).toBeGreaterThan(0)
    expect(alerts.length).toBe(progress.totalFindings)

    const saleAlerts = alerts.filter((a) => a.entityType === 'sale')
    const alertedSaleIds = new Set(saleAlerts.map((a) => a.entityId))
    expect(alertedSaleIds.has(SALE_A)).toBe(true)
    expect(alertedSaleIds.has(SALE_B)).toBe(true)
  })

  // Exposes pre-existing production bug at src/lib/audit/accounting-audit.ts:106-116:
  // the query selects nonexistent column `chart_of_accounts.allow_negative`, causing
  // accountingAuditModule to fail with SQLSTATE 42703 and emit a type='error' alert.
  it.todo(
    'completes every audit module without type=error alerts (blocked by src/lib/audit/accounting-audit.ts:106-116 querying nonexistent allow_negative column)'
  )
})
