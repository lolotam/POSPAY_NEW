/** @jest-environment node */

/**
 * Spec 007, T067a: the SEQUENTIAL behaviour of the conversion of an insurance
 * estimate against an edit of one of its lines.
 *
 * What this suite proves, and what it does not:
 *
 * PGlite hands the same session to every checkout (`pgliteAsPool`), so two
 * overlapping tenant transactions cannot be interleaved on this fixture: the
 * second transaction would run on the session of the first. The suite
 * therefore proves the two SEQUENTIAL orderings deterministically — the
 * conversion first and the line edit afterwards, and the line edit first and
 * the conversion afterwards — and asserts the only two legal outcomes: the
 * conversion happens with references that were valid when it ran, or it is
 * refused and no work order, no stock movement and no line link is written.
 *
 * It does NOT prove the race. A real parallel interleaving of two sessions is
 * not reproducible on PGlite, and a suite that waits for the first request to
 * finish before it starts the second one proves nothing about the locks: it
 * would pass with the locks removed. The race is proved by
 * `src/lib/validation/__tests__/tenant-references-concurrency.pg.test.ts`, on a
 * local throwaway PostgreSQL (constitution III, rule K2), with two independent
 * connections and a barrier between them.
 */

import { NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
import {
  IDS,
  createTenantReferenceFixture,
  companyActorA,
  type TenantReferenceFixture,
} from '@/lib/db/test-support/tenant-reference-fixtures'
import { readRaw, type RawResponse } from '@/lib/db/test-support/tenant-reference-equivalence'

let fixture: TenantReferenceFixture
let testPool: TenantReferenceFixture['pool']

function getTestPool() {
  if (!testPool) throw new Error('The PGlite pool is not initialized yet')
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
  invalidateStorageCache: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import * as schema from '@/lib/db/schema'
import { POST as convertEstimate } from '@/app/api/insurance-estimates/[id]/convert/route'
import {
  PUT as updateEstimateItem,
  DELETE as deleteEstimateItem,
} from '@/app/api/insurance-estimates/[id]/items/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const mockLogAndBroadcast = logAndBroadcast as jest.Mock

const originalAppRole = process.env.DATABASE_APP_ROLE

/** The estimate and the lines of the two orderings. */
const ESTIMATE = '0a000000-0000-4000-8000-0000000005a1'
const LINE_ELIGIBLE = '0a000000-0000-4000-8000-0000000005a2'
const LINE_REJECTED = '0a000000-0000-4000-8000-0000000005a3'

function actAs(actor: { user: Record<string, unknown> }): void {
  mockAuthWithCompany.mockResolvedValue(actor)
  mockResolveUserIdRequired.mockResolvedValue(actor.user.id)
}

function idParams(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) }
}

function convertRequest(id: string): [NextRequest, { params: Promise<{ id: string }> }] {
  return [
    new NextRequest('http://localhost/api/insurance-estimates/' + id + '/convert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }),
    idParams(id),
  ]
}

function deleteItemRequest(id: string, lineId: string): [NextRequest, { params: Promise<{ id: string }> }] {
  return [
    new NextRequest('http://localhost/api/insurance-estimates/' + id + '/items?itemId=' + lineId, {
      method: 'DELETE',
    }),
    idParams(id),
  ]
}

function putItemRequest(
  id: string,
  body: Record<string, unknown>,
): [NextRequest, { params: Promise<{ id: string }> }] {
  return [
    new NextRequest('http://localhost/api/insurance-estimates/' + id + '/items', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    idParams(id),
  ]
}

/** A partially approved estimate of tenant A in the warehouse of branch A1. */
async function seedEstimate(): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.insuranceEstimates).values({
      id: ESTIMATE,
      tenantId: IDS.tenantA,
      estimateNo: 'EST-CONC-0001',
      estimateType: 'insurance',
      customerId: IDS.customerA,
      vehicleId: IDS.vehicleA,
      warehouseId: IDS.warehouseA1,
      insuranceCompanyId: IDS.insuranceCompanyA,
      policyNumber: 'POL-ALPHA-001',
      claimNumber: 'CLM-ALPHA-001',
      status: 'partially_approved',
      revisionNumber: 1,
      originalSubtotal: '150.000',
      originalTaxAmount: '0.000',
      originalTotal: '150.000',
      approvedSubtotal: '90.000',
      approvedTaxAmount: '0.000',
      approvedTotal: '90.000',
      createdBy: IDS.ownerA,
      workOrderId: null,
      workOrderIds: [],
      holdStock: false,
    })
  })
}

async function seedLine(options: {
  id: string
  status: 'approved' | 'rejected'
  quantity: string
}): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.insuranceEstimateItems).values({
      id: options.id,
      tenantId: IDS.tenantA,
      estimateId: ESTIMATE,
      itemType: 'part',
      itemId: IDS.itemA,
      partName: 'Alpha Shock Absorber',
      quantity: options.quantity,
      unitPrice: '45.000',
      originalAmount: '90.000',
      approvedAmount: options.status === 'approved' ? '90.000' : null,
      status: options.status,
      convertedToWorkOrderId: null,
      sortOrder: 0,
    })
  })
}

interface ConversionState {
  workOrders: number
  workOrderParts: number
  workOrderServices: number
  stockMovements: number
  counters: number
  estimateStatus: string | null
  estimateWorkOrderIds: string[]
  links: Array<{ id: string; convertedToWorkOrderId: string | null }>
}

/** Everything the conversion may write, read without the tenant scope. */
async function conversionState(): Promise<ConversionState> {
  return withoutTenant(async (tx) => {
    const [workOrders, workOrderParts, workOrderServices, stockMovements, counters, estimate, links] =
      await Promise.all([
        tx.select({ id: schema.workOrders.id }).from(schema.workOrders),
        tx.select({ id: schema.workOrderParts.id }).from(schema.workOrderParts),
        tx.select({ id: schema.workOrderServices.id }).from(schema.workOrderServices),
        tx.select({ id: schema.stockMovements.id }).from(schema.stockMovements),
        tx.select({ series: schema.documentCounters.series }).from(schema.documentCounters),
        tx.query.insuranceEstimates.findFirst({
          where: (table, { eq: equals }) => equals(table.id, ESTIMATE),
        }),
        tx
          .select({
            id: schema.insuranceEstimateItems.id,
            convertedToWorkOrderId: schema.insuranceEstimateItems.convertedToWorkOrderId,
          })
          .from(schema.insuranceEstimateItems)
          .where(eq(schema.insuranceEstimateItems.estimateId, ESTIMATE)),
      ])

    return {
      workOrders: workOrders.length,
      workOrderParts: workOrderParts.length,
      workOrderServices: workOrderServices.length,
      stockMovements: stockMovements.length,
      counters: counters.length,
      estimateStatus: estimate?.status ?? null,
      estimateWorkOrderIds: estimate?.workOrderIds ?? [],
      links: [...links].sort((a, b) => a.id.localeCompare(b.id)),
    }
  })
}

describe('spec 007 slice 1: the sequential behaviour of the conversion of an estimate and a line edit (T067a)', () => {
  beforeAll(async () => {
    fixture = await createTenantReferenceFixture()
    testPool = fixture.pool
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (fixture) await fixture.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    process.env.DATABASE_APP_ROLE = 'app_user'
    await fixture.reseed()
  })

  describe('ordering 1: the conversion commits first, the edit runs afterwards', () => {
    it('converts with valid references and refuses the later removal of the converted line', async () => {
      await seedEstimate()
      await seedLine({ id: LINE_ELIGIBLE, status: 'approved', quantity: '2.000' })
      await seedLine({ id: LINE_REJECTED, status: 'rejected', quantity: '1.000' })
      actAs(companyActorA())

      const before = await conversionState()
      const converted: RawResponse = await readRaw(await convertEstimate(...convertRequest(ESTIMATE)))
      expect(converted.status).toBe(200)

      const afterConversion = await conversionState()
      expect(afterConversion.workOrders).toBe(before.workOrders + 1)
      expect(afterConversion.estimateStatus).toBe('work_order_created')
      expect(afterConversion.links.find((line) => line.id === LINE_ELIGIBLE)?.convertedToWorkOrderId).toBeTruthy()
      expect(afterConversion.links.find((line) => line.id === LINE_REJECTED)?.convertedToWorkOrderId).toBeNull()
      const broadcastsAfterConversion = mockLogAndBroadcast.mock.calls.length

      // The line edit that arrives afterwards: the estimate is converted now.
      const edit = await readRaw(await deleteEstimateItem(...deleteItemRequest(ESTIMATE, LINE_ELIGIBLE)))
      expect(edit.status).toBe(400)
      expect(await conversionState()).toEqual(afterConversion)
      expect(mockLogAndBroadcast.mock.calls.length).toBe(broadcastsAfterConversion)
    })

    it('refuses a later edit of the converted line with CONVERTED_ITEM', async () => {
      await seedEstimate()
      await seedLine({ id: LINE_ELIGIBLE, status: 'approved', quantity: '2.000' })
      await seedLine({ id: LINE_REJECTED, status: 'rejected', quantity: '1.000' })
      actAs(companyActorA())

      const converted = await readRaw(await convertEstimate(...convertRequest(ESTIMATE)))
      expect(converted.status).toBe(200)
      const afterConversion = await conversionState()
      const broadcastsAfterConversion = mockLogAndBroadcast.mock.calls.length

      const edit = await readRaw(
        await updateEstimateItem(...putItemRequest(ESTIMATE, { itemId: LINE_ELIGIBLE, quantity: '3' })),
      )
      expect(edit.status).toBe(400)
      expect(JSON.parse(edit.body)).toMatchObject({ code: 'CONVERTED_ITEM' })
      expect(await conversionState()).toEqual(afterConversion)
      expect(mockLogAndBroadcast.mock.calls.length).toBe(broadcastsAfterConversion)
    })
  })

  describe('ordering 2: the line edit commits first, the conversion runs afterwards', () => {
    it('refuses the conversion and writes no work order, stock movement or line link', async () => {
      await seedEstimate()
      await seedLine({ id: LINE_ELIGIBLE, status: 'approved', quantity: '2.000' })
      await seedLine({ id: LINE_REJECTED, status: 'rejected', quantity: '1.000' })
      actAs(companyActorA())

      const before = await conversionState()
      const edit = await readRaw(await deleteEstimateItem(...deleteItemRequest(ESTIMATE, LINE_ELIGIBLE)))
      expect(edit.status).toBe(200)
      expect((await conversionState()).links.map((line) => line.id)).toEqual([LINE_REJECTED])
      const broadcastsAfterEdit = mockLogAndBroadcast.mock.calls.length

      const converted = await readRaw(await convertEstimate(...convertRequest(ESTIMATE)))
      expect(converted.status).toBe(400)
      expect(JSON.parse(converted.body)).toMatchObject({
        error: 'No items to convert. All eligible items may have already been converted.',
      })

      const after = await conversionState()
      expect(after.workOrders).toBe(before.workOrders)
      expect(after.workOrderParts).toBe(before.workOrderParts)
      expect(after.workOrderServices).toBe(before.workOrderServices)
      expect(after.stockMovements).toBe(before.stockMovements)
      expect(after.counters).toBe(before.counters)
      expect(after.estimateStatus).toBe('partially_approved')
      expect(after.estimateWorkOrderIds).toEqual([])
      expect(after.links.every((line) => line.convertedToWorkOrderId === null)).toBe(true)
      expect(mockLogAndBroadcast.mock.calls.length).toBe(broadcastsAfterEdit)
    })

    it('converts the eligible line with valid references when the removed line was not eligible', async () => {
      await seedEstimate()
      await seedLine({ id: LINE_ELIGIBLE, status: 'approved', quantity: '2.000' })
      await seedLine({ id: LINE_REJECTED, status: 'rejected', quantity: '1.000' })
      actAs(companyActorA())

      const before = await conversionState()
      const edit = await readRaw(await deleteEstimateItem(...deleteItemRequest(ESTIMATE, LINE_REJECTED)))
      expect(edit.status).toBe(200)

      const converted = await readRaw(await convertEstimate(...convertRequest(ESTIMATE)))
      expect(converted.status).toBe(200)

      const after = await conversionState()
      expect(after.workOrders).toBe(before.workOrders + 1)
      expect(after.estimateStatus).toBe('work_order_created')
      expect(after.links.map((line) => line.id)).toEqual([LINE_ELIGIBLE])
      expect(after.links[0].convertedToWorkOrderId).toBeTruthy()
    })
  })
})
