/** @jest-environment node */

/**
 * Station 1.8 dispatch 5 (commit fd06a9a):
 * Resource moves with history (K8), open-shift and agreement refusals,
 * closed-shift reopen refusal after move, old-sale void refusal after
 * warehouse move, and subsequent payment on an old invoice keeping the
 * original branch stamp.
 */

import crypto from 'node:crypto'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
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

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))

jest.mock('@/lib/ai/calculation-auditor', () => ({
  auditSaleCalculation: jest.fn(),
}))

jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditSaleIntegrity: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { PATCH as patchBranchAssignments } from '@/app/api/branches/[id]/assignments/route'
import { POST as openPosShift } from '@/app/api/pos-opening-entries/route'
import { POST as closePosShift } from '@/app/api/pos-opening-entries/[id]/close/route'
import { PUT as updatePosClosingEntry } from '@/app/api/pos-closing-entries/[id]/route'
import { POST as createSale } from '@/app/api/sales/route'
import { PUT as voidSale } from '@/app/api/sales/[id]/route'
import { POST as addSalePayment } from '@/app/api/sales/[id]/payments/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const mockLogAndBroadcast = logAndBroadcast as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222221'
const COST_CENTER_ID = '33333333-3333-4333-8333-333333333331'
const CUSTOMER_ID = '44444444-4444-4444-8444-444444444441'
const ITEM_ID = '55555555-5555-4555-8555-555555555551'

const ACT_ID = 'aaaa1111-1111-4111-8111-111111111111'
const BRANCH_A = 'bbbb1111-1111-4111-8111-111111111111'
const BRANCH_B = 'bbbb2222-2222-4222-8222-222222222222'
const WH_A = 'cccc1111-1111-4111-8111-111111111111'
const WH_B = 'cccc2222-2222-4222-8222-222222222222'
const PROFILE_A = 'dddd1111-1111-4111-8111-111111111111'
/** The shift the collector opens after the move (owner decision B). */
const COLLECTOR_SHIFT_ID = 'eeee1111-1111-4111-8111-111111111111'

function makeRequest(
  url: string,
  method: string,
  body?: unknown,
  headers?: Record<string, string>
): NextRequest {
  return new NextRequest(url, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

function idParams(id: string) {
  return { params: Promise.resolve({ id }) }
}

async function seedBaseline() {
  await withoutTenant(async (tx) => {
    await tx.delete(schema.idempotencyKeys)
    await tx.delete(schema.refunds)
    await tx.delete(schema.payments)
    await tx.delete(schema.saleItems)
    await tx.delete(schema.sales)
    await tx.delete(schema.heldSales)
    await tx.delete(schema.stockMovements)
    await tx.delete(schema.warehouseStock)
    await tx.delete(schema.posClosingReconciliation)
    await tx.delete(schema.posClosingEntries)
    await tx.delete(schema.posOpeningBalances)
    await tx.delete(schema.posOpeningEntries)
    await tx.delete(schema.posProfileUsers)
    await tx.delete(schema.posProfilePaymentMethods)
    await tx.delete(schema.posProfiles)
    await tx.delete(schema.warehouses)
    await tx.delete(schema.branches)
    await tx.delete(schema.activities)
    await tx.delete(schema.documentCounters)
    await tx.delete(schema.activityLogs)

    await tx.insert(schema.activities).values({
      id: ACT_ID,
      tenantId: TENANT_ID,
      name: 'Main Retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })

    await tx.insert(schema.branches).values([
      {
        id: BRANCH_A,
        tenantId: TENANT_ID,
        activityId: ACT_ID,
        name: 'Branch A',
        code: 'BR-A',
        isDefault: true,
        isActive: true,
      },
      {
        id: BRANCH_B,
        tenantId: TENANT_ID,
        activityId: ACT_ID,
        name: 'Branch B',
        code: 'BR-B',
        isDefault: false,
        isActive: true,
      },
    ])

    await tx.insert(schema.warehouses).values([
      {
        id: WH_A,
        tenantId: TENANT_ID,
        branchId: BRANCH_A,
        name: 'Warehouse A',
        code: 'WH-A',
        isDefault: true,
        isActive: true,
      },
      {
        id: WH_B,
        tenantId: TENANT_ID,
        branchId: BRANCH_B,
        name: 'Warehouse B',
        code: 'WH-B',
        isDefault: false,
        isActive: true,
      },
    ])

    await tx.insert(schema.posProfiles).values({
      id: PROFILE_A,
      tenantId: TENANT_ID,
      branchId: BRANCH_A,
      name: 'Register A',
      code: 'REG-A',
      warehouseId: WH_A,
      costCenterId: COST_CENTER_ID,
      status: 'active',
      isDefault: true,
    })

    await tx.insert(schema.posProfileUsers).values({
      tenantId: TENANT_ID,
      posProfileId: PROFILE_A,
      userId: USER_ID,
      isDefault: true,
    })

    await tx.insert(schema.warehouseStock).values({
      tenantId: TENANT_ID,
      warehouseId: WH_A,
      itemId: ITEM_ID,
      currentStock: '20',
      minStock: '0',
    })
  })
}

async function createClosedShiftWithPartialSale() {
  const openRes = await openPosShift(
    makeRequest('http://localhost/api/pos-opening-entries', 'POST', {
      posProfileId: PROFILE_A,
      openingBalances: [{ paymentMethod: 'cash', amount: 50 }],
    })
  )
  expect(openRes.status).toBe(200)
  const opening = (await openRes.json()) as { id: string }

  const saleRes = await createSale(
    makeRequest('http://localhost/api/sales', 'POST', {
      customerId: CUSTOMER_ID,
      posOpeningEntryId: opening.id,
      warehouseId: WH_A,
      cartItems: [
        { itemId: ITEM_ID, name: 'Brake Pad', quantity: 2, unitPrice: 10, discount: 0 },
      ],
      paymentMethod: 'cash',
      subtotal: 20,
      discount: 0,
      tax: 0,
      total: 20,
      amountPaid: 5,
    })
  )
  expect(saleRes.status).toBe(200)
  const sale = (await saleRes.json()) as { id: string }

  const closeRes = await closePosShift(
    makeRequest(`http://localhost/api/pos-opening-entries/${opening.id}/close`, 'POST', {
      posProfileId: PROFILE_A,
      actualAmounts: [{ paymentMethod: 'cash', amount: 55 }],
    }),
    idParams(opening.id)
  )
  expect(closeRes.status).toBe(200)
  const closeBody = (await closeRes.json()) as { closingEntry: { id: string } }

  return { openingId: opening.id, saleId: sale.id, closingId: closeBody.closingEntry.id }
}

/**
 * An open shift of the collector: the cash of a later collection counts in
 * the drawer of the collector and not in the drawer of the shift of the
 * invoice (owner decision B of 2026-12-11).
 */
async function openCollectorShift(branchId: string) {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.posOpeningEntries).values({
      id: COLLECTOR_SHIFT_ID,
      tenantId: TENANT_ID,
      branchId,
      entryNumber: 'OPEN-000002',
      posProfileId: PROFILE_A,
      userId: USER_ID,
      warehouseId: WH_A,
      status: 'open',
    })
  })
}

describe('Station 1.8 dispatch 5: branch moves with history & post-move refusals (PGlite)', () => {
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
        name: 'Move Test Co',
        slug: 'move-test-co',
        email: 'owner@example.com',
        businessType: 'retail',
        currency: 'KWD',
        taxRate: '0',
        taxInclusive: false,
      })

      await tx.insert(schema.users).values({
        id: USER_ID,
        tenantId: TENANT_ID,
        email: 'owner@example.com',
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: 'Owner',
        role: 'owner',
      })

      await tx.insert(schema.costCenters).values({
        id: COST_CENTER_ID,
        tenantId: TENANT_ID,
        name: 'Main CC',
      })

      await tx.insert(schema.customers).values({
        id: CUSTOMER_ID,
        tenantId: TENANT_ID,
        name: 'Customer One',
      })

      await tx.insert(schema.items).values({
        id: ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Brake Pad',
        trackStock: true,
        costPrice: '5.000',
        sellingPrice: '10.000',
      })
    })
  }, 240_000)

  beforeEach(async () => {
    jest.clearAllMocks()
    process.env.DATABASE_APP_ROLE = 'app_user'
    mockAuthWithCompany.mockResolvedValue({
      user: {
        id: USER_ID,
        accountId: null,
        email: 'owner@example.com',
        name: 'Owner',
        role: 'owner',
        tenantId: TENANT_ID,
        tenantSlug: 'move-test-co',
        tenantName: 'Move Test Co',
        businessType: 'retail',
        aiEnabled: false,
        isSuperAdmin: false,
        isOwner: true,
        mode: 'company' as const,
      },
    })
    mockResolveUserIdRequired.mockResolvedValue(USER_ID)
    await seedBaseline()
  })

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  it('allows moving register+warehouse together after a closed shift while preserving old stamps on opening, closing, sale, payment, and movements', async () => {
    const { openingId, saleId, closingId } = await createClosedShiftWithPartialSale()

    const moveRes = await patchBranchAssignments(
      makeRequest(`http://localhost/api/branches/${BRANCH_B}/assignments`, 'PATCH', {
        warehouseIds: [WH_A],
        posProfileIds: [PROFILE_A],
      }),
      idParams(BRANCH_B)
    )
    expect(moveRes.status).toBe(200)

    const [whRow] = await withoutTenant((tx) =>
      tx.select().from(schema.warehouses).where(eq(schema.warehouses.id, WH_A))
    )
    const [profRow] = await withoutTenant((tx) =>
      tx.select().from(schema.posProfiles).where(eq(schema.posProfiles.id, PROFILE_A))
    )
    const [openRow] = await withoutTenant((tx) =>
      tx.select().from(schema.posOpeningEntries).where(eq(schema.posOpeningEntries.id, openingId))
    )
    const [closeRow] = await withoutTenant((tx) =>
      tx.select().from(schema.posClosingEntries).where(eq(schema.posClosingEntries.id, closingId))
    )
    const [saleRow] = await withoutTenant((tx) =>
      tx.select().from(schema.sales).where(eq(schema.sales.id, saleId))
    )
    const payRows = await withoutTenant((tx) =>
      tx.select().from(schema.payments).where(eq(schema.payments.saleId, saleId))
    )
    const movRows = await withoutTenant((tx) =>
      tx.select().from(schema.stockMovements).where(eq(schema.stockMovements.referenceId, saleId))
    )

    expect(whRow.branchId).toBe(BRANCH_B)
    expect(profRow.branchId).toBe(BRANCH_B)
    expect(openRow.branchId).toBe(BRANCH_A)
    expect(closeRow.branchId).toBe(BRANCH_A)
    expect(saleRow.branchId).toBe(BRANCH_A)
    expect(payRows).toHaveLength(1)
    expect(payRows[0].branchId).toBe(BRANCH_A)
    expect(movRows).toHaveLength(1)
    expect(movRows[0].branchId).toBe(BRANCH_A)
  })

  it('refuses moving register or warehouse while a shift is open (409) and leaves both resources unchanged', async () => {
    const openRes = await openPosShift(
      makeRequest('http://localhost/api/pos-opening-entries', 'POST', {
        posProfileId: PROFILE_A,
        openingBalances: [{ paymentMethod: 'cash', amount: 10 }],
      })
    )
    expect(openRes.status).toBe(200)

    mockLogAndBroadcast.mockClear()
    const moveBothRes = await patchBranchAssignments(
      makeRequest(`http://localhost/api/branches/${BRANCH_B}/assignments`, 'PATCH', {
        warehouseIds: [WH_A],
        posProfileIds: [PROFILE_A],
      }),
      idParams(BRANCH_B)
    )
    expect(moveBothRes.status).toBe(409)
    expect(await moveBothRes.json()).toMatchObject({ reason: 'PROFILE_HAS_OPEN_SHIFT' })
    expect(mockLogAndBroadcast).not.toHaveBeenCalled()

    const moveWhOnlyRes = await patchBranchAssignments(
      makeRequest(`http://localhost/api/branches/${BRANCH_B}/assignments`, 'PATCH', {
        warehouseIds: [WH_A],
        posProfileIds: [],
      }),
      idParams(BRANCH_B)
    )
    expect(moveWhOnlyRes.status).toBe(409)
    expect(await moveWhOnlyRes.json()).toMatchObject({ reason: 'WAREHOUSE_HAS_OPEN_SHIFT' })

    const [whRow] = await withoutTenant((tx) =>
      tx.select().from(schema.warehouses).where(eq(schema.warehouses.id, WH_A))
    )
    const [profRow] = await withoutTenant((tx) =>
      tx.select().from(schema.posProfiles).where(eq(schema.posProfiles.id, PROFILE_A))
    )
    expect(whRow.branchId).toBe(BRANCH_A)
    expect(profRow.branchId).toBe(BRANCH_A)
  })

  it('refuses moving only the warehouse when its linked profile stays behind (409 BRANCH_MISMATCH)', async () => {
    await createClosedShiftWithPartialSale()

    mockLogAndBroadcast.mockClear()
    const moveRes = await patchBranchAssignments(
      makeRequest(`http://localhost/api/branches/${BRANCH_B}/assignments`, 'PATCH', {
        warehouseIds: [WH_A],
        posProfileIds: [],
      }),
      idParams(BRANCH_B)
    )
    expect(moveRes.status).toBe(409)
    expect(await moveRes.json()).toMatchObject({ reason: 'BRANCH_MISMATCH' })
    expect(mockLogAndBroadcast).not.toHaveBeenCalled()

    const [whRow] = await withoutTenant((tx) =>
      tx.select().from(schema.warehouses).where(eq(schema.warehouses.id, WH_A))
    )
    const [profRow] = await withoutTenant((tx) =>
      tx.select().from(schema.posProfiles).where(eq(schema.posProfiles.id, PROFILE_A))
    )
    expect(whRow.branchId).toBe(BRANCH_A)
    expect(profRow.branchId).toBe(BRANCH_A)
  })

  it('refuses reopening (cancelling closing) a shift whose register+warehouse moved (409 BRANCH_MISMATCH) and keeps closing submitted', async () => {
    const { openingId, closingId } = await createClosedShiftWithPartialSale()

    const moveRes = await patchBranchAssignments(
      makeRequest(`http://localhost/api/branches/${BRANCH_B}/assignments`, 'PATCH', {
        warehouseIds: [WH_A],
        posProfileIds: [PROFILE_A],
      }),
      idParams(BRANCH_B)
    )
    expect(moveRes.status).toBe(200)

    mockLogAndBroadcast.mockClear()
    const reopenRes = await updatePosClosingEntry(
      makeRequest(`http://localhost/api/pos-closing-entries/${closingId}`, 'PUT', {
        status: 'cancelled',
        cancellationReason: 'Recount needed',
      }),
      idParams(closingId)
    )
    if (!reopenRes) throw new Error('Expected reopen response')
    expect(reopenRes.status).toBe(409)
    expect(await reopenRes.json()).toMatchObject({ reason: 'BRANCH_MISMATCH' })
    expect(mockLogAndBroadcast).not.toHaveBeenCalled()

    const [closeRow] = await withoutTenant((tx) =>
      tx.select().from(schema.posClosingEntries).where(eq(schema.posClosingEntries.id, closingId))
    )
    const [openRow] = await withoutTenant((tx) =>
      tx.select().from(schema.posOpeningEntries).where(eq(schema.posOpeningEntries.id, openingId))
    )
    const reconRows = await withoutTenant((tx) =>
      tx
        .select()
        .from(schema.posClosingReconciliation)
        .where(eq(schema.posClosingReconciliation.closingEntryId, closingId))
    )
    expect(closeRow.status).toBe('submitted')
    expect(closeRow.cancellationReason).toBeNull()
    expect(openRow.status).toBe('closed')
    expect(reconRows).toHaveLength(1)
  })

  it('refuses voiding an old sale whose warehouse moved (409 BRANCH_MISMATCH) with no stock or money change, while payment on that old invoice still stamps the old branch', async () => {
    const { saleId } = await createClosedShiftWithPartialSale()

    const moveRes = await patchBranchAssignments(
      makeRequest(`http://localhost/api/branches/${BRANCH_B}/assignments`, 'PATCH', {
        warehouseIds: [WH_A],
        posProfileIds: [PROFILE_A],
      }),
      idParams(BRANCH_B)
    )
    expect(moveRes.status).toBe(200)

    // Voiding the old sale fails atomically
    mockLogAndBroadcast.mockClear()
    const voidRes = await voidSale(
      makeRequest(`http://localhost/api/sales/${saleId}`, 'PUT', {
        voidReason: 'Void after warehouse move',
      }),
      idParams(saleId)
    )
    expect(voidRes.status).toBe(409)
    expect(await voidRes.json()).toMatchObject({ reason: 'BRANCH_MISMATCH' })
    expect(mockLogAndBroadcast).not.toHaveBeenCalled()

    const [saleBeforePay] = await withoutTenant((tx) =>
      tx.select().from(schema.sales).where(eq(schema.sales.id, saleId))
    )
    const [stockAfterVoidFail] = await withoutTenant((tx) =>
      tx.select().from(schema.warehouseStock).where(eq(schema.warehouseStock.warehouseId, WH_A))
    )
    const voidMovements = await withoutTenant((tx) =>
      tx
        .select()
        .from(schema.stockMovements)
        .where(and(eq(schema.stockMovements.referenceId, saleId), eq(schema.stockMovements.referenceType, 'sale_void')))
    )
    const paymentsBeforePay = await withoutTenant((tx) =>
      tx.select().from(schema.payments).where(eq(schema.payments.saleId, saleId))
    )
    expect(saleBeforePay.status).toBe('partial')
    expect(saleBeforePay.voidedAt).toBeNull()
    expect(parseFloat(stockAfterVoidFail.currentStock)).toBe(18)
    expect(voidMovements).toHaveLength(0)
    expect(paymentsBeforePay).toHaveLength(1)
    expect(paymentsBeforePay[0].voidedAt).toBeNull()

    // The collector opens a shift of his own: the cash of the collection
    // belongs to the drawer of the collector (owner decision B of
    // 2026-12-11). The shift of the invoice is closed and cannot take it.
    //
    // Fix round 2, P1-6: the shift of the collector has to be an open shift
    // in the branch of the invoice he collects on, so this one is opened in
    // BRANCH_A (the branch the invoice still carries after the move).
    await openCollectorShift(BRANCH_A)

    // Paying the remaining balance on the old invoice after the warehouse moved still stamps BRANCH_A
    const idemKey = crypto.randomUUID()
    const payRes = await addSalePayment(
      makeRequest(
        `http://localhost/api/sales/${saleId}/payments`,
        'POST',
        { amount: 15, method: 'cash' },
        { 'Idempotency-Key': idemKey }
      ),
      idParams(saleId)
    )
    expect(payRes.status).toBe(200)
    const payBody = (await payRes.json()) as { status: string; totalPaid: number }
    expect(payBody.status).toBe('completed')
    expect(payBody.totalPaid).toBe(20)

    const allPayments = await withoutTenant((tx) =>
      tx.select().from(schema.payments).where(eq(schema.payments.saleId, saleId))
    )
    const [idemRow] = await withoutTenant((tx) =>
      tx
        .select()
        .from(schema.idempotencyKeys)
        .where(and(eq(schema.idempotencyKeys.tenantId, TENANT_ID), eq(schema.idempotencyKeys.key, idemKey)))
    )
    expect(allPayments).toHaveLength(2)
    for (const p of allPayments) {
      expect(p.branchId).toBe(BRANCH_A)
    }
    expect(idemRow.branchId).toBe(BRANCH_A)
  })
})
