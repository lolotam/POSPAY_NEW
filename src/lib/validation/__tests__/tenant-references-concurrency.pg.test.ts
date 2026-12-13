/** @jest-environment node */

/**
 * Spec 007, T026 and T067a: the real race between two writers of an estimate.
 *
 * Why this file is a `*.pg.test.ts` (constitution III, rule K2):
 *
 * PGlite hands the same session to every checkout, so two transactions of a
 * suite run one after the other on one connection. A PGlite suite can
 * therefore prove the SEQUENTIAL behaviour of two writers (the second one sees
 * the state the first one committed), but it can never prove what happens
 * when two transactions really interleave. The two PGlite suites of spec 007
 * that claimed to prove the race were renamed: they are the sequential checks
 * now, and this file is the race.
 *
 * The suite runs against a local throwaway PostgreSQL (the connection string
 * is read from the environment variable `TICKETA_PG_URL`, and the suite is
 * skipped when it is not set). It creates its own database, applies the
 * journaled migrations into it and drops it again.
 *
 * The two transactions of every case are independent: each one runs on its own
 * connection of the pool, and a barrier tells them when to meet:
 *
 *   - the first transaction stops right after it took the lock of the rows it
 *     reads (the hook of the pool below), and waits there;
 *   - the second transaction starts and has to wait for that lock;
 *   - the suite proves that the second transaction really waits (its backend
 *     is blocked by the first one in `pg_stat_activity`), and only then
 *     releases the first one.
 *
 * Two races are proved:
 *
 *   (a) the conversion of an estimate against a concurrent edit of one of its
 *       lines, in both orderings: the second writer waits, and the reference
 *       is refused when the edit wins;
 *   (b) a validated reference against a concurrent invalidation of the
 *       referenced row: the invalidation waits until the validation commits
 *       or rolls back, and the validation refuses the reference when the
 *       invalidation wins.
 */

import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { NextRequest } from 'next/server'
import { Pool, type QueryConfig } from 'pg'
import { and, eq, sql } from 'drizzle-orm'
import {
  IDS,
  branchActorA,
  companyActorA,
} from '@/lib/db/test-support/tenant-reference-fixtures'
import { readRaw, type RawResponse } from '@/lib/db/test-support/tenant-reference-equivalence'

let mockPool: Pool

/**
 * The hook that stops the first transaction right after it read the lines of
 * the estimate with a lock. The pid of that backend is the blocker of the
 * second transaction.
 */
let afterEstimateLinesLock: ((pid: number) => Promise<void>) | undefined

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => mockPool,
  getTenantPool: () => ({
    async connect() {
      const client = await mockPool.connect()
      return {
        release: () => client.release(),
        async query(query: string | QueryConfig, values?: unknown[]) {
          const result = await client.query(query, values)
          const text = typeof query === 'string' ? query : query.text
          if (afterEstimateLinesLock && /from "insurance_estimate_items"[\s\S]*for update/i.test(text)) {
            const afterLock = afterEstimateLinesLock
            afterEstimateLinesLock = undefined
            const { rows } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
            await afterLock(rows[0].pid)
          }
          return result
        },
      }
    },
  }),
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
import { withoutTenant, withTenant } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { lockReferences, type TenantReference } from '@/lib/validation/tenant-references'
import { POST as convertEstimate } from '@/app/api/insurance-estimates/[id]/convert/route'
import {
  PUT as updateEstimateItem,
  DELETE as deleteEstimateItem,
} from '@/app/api/insurance-estimates/[id]/items/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const testPgUrl = process.env.TICKETA_PG_URL
const describeIf = testPgUrl ? describe : describe.skip

/** The estimate and the lines the conversion reads. */
const ESTIMATE = '0f000000-0000-4000-8000-0000000005a1'
const LINE_ELIGIBLE = '0f000000-0000-4000-8000-0000000005a2'
const LINE_REJECTED = '0f000000-0000-4000-8000-0000000005a3'

/** The order number of the work order the refused conversion must not write. */
const PROBE_ORDER_NO = 'WO-RACE-PROBE'

const originalAppRole = process.env.DATABASE_APP_ROLE

async function applyMigrations(pool: Pool) {
  const migrations = readMigrationFiles({ migrationsFolder: path.join(process.cwd(), 'drizzle') })
  for (const migration of migrations) {
    for (const statement of migration.sql) {
      if (!statement.trim()) continue
      try {
        await pool.query(statement)
      } catch (error) {
        throw new Error('Migration replay failed at ' + migration.folderMillis + ': ' + String(error), {
          cause: error,
        })
      }
    }
  }
}

/**
 * The company of the suite: one tenant with two branches, so a scoped person
 * can be given a stock location outside of the scope of the request.
 */
async function seedCompany(pool: Pool): Promise<void> {
  await pool.query(
    `INSERT INTO tenants (id, name, slug, email, business_type, currency) VALUES
      ('${IDS.tenantA}', 'Alpha Garage', 'alpha-garage', 'owner@alpha.test', 'auto_service', 'KWD')`,
  )
  await pool.query(
    `INSERT INTO activities (id, tenant_id, name, business_type, is_default, is_active) VALUES
      ('${IDS.activityA}', '${IDS.tenantA}', 'Auto Service', 'auto_service', true, true)`,
  )
  await pool.query(
    `INSERT INTO branches (id, tenant_id, activity_id, name, code, is_default, is_active) VALUES
      ('${IDS.branchA1}', '${IDS.tenantA}', '${IDS.activityA}', 'Alpha One', 'A1', true, true),
      ('${IDS.branchA2}', '${IDS.tenantA}', '${IDS.activityA}', 'Alpha Two', 'A2', false, true)`,
  )
  await pool.query(
    `INSERT INTO warehouses (id, tenant_id, branch_id, name, code, is_default, is_active) VALUES
      ('${IDS.warehouseA1}', '${IDS.tenantA}', '${IDS.branchA1}', 'Alpha Bay One', 'A1-WH', true, true),
      ('${IDS.warehouseA2}', '${IDS.tenantA}', '${IDS.branchA2}', 'Alpha Bay Two', 'A2-WH', false, true)`,
  )
  await pool.query(
    `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role, is_active, access_mode) VALUES
      ('${IDS.ownerA}', '${IDS.tenantA}', 'owner@alpha.test', 'hash', 'Alpha Owner', 'owner', true, 'company'),
      ('${IDS.branchUserA}', '${IDS.tenantA}', 'branch@alpha.test', 'hash', 'Alpha Advisor', 'manager', true, 'scoped')`,
  )
  await pool.query(
    `INSERT INTO user_scopes (id, tenant_id, user_id, activity_id, branch_id) VALUES
      ('0f000000-0000-4000-8000-0000000002a1', '${IDS.tenantA}', '${IDS.branchUserA}', NULL, '${IDS.branchA1}')`,
  )
  await pool.query(
    `INSERT INTO customers (id, tenant_id, name) VALUES
      ('${IDS.customerA}', '${IDS.tenantA}', 'Alpha Driver')`,
  )
  await pool.query(
    `INSERT INTO vehicle_types (id, tenant_id, name, body_type, is_system_default, is_active) VALUES
      ('${IDS.vehicleTypeA}', '${IDS.tenantA}', 'Alpha SUV', 'suv', false, true)`,
  )
  await pool.query(
    `INSERT INTO vehicles (id, tenant_id, customer_id, vehicle_type_id, make, model, year, license_plate, vin) VALUES
      ('${IDS.vehicleA}', '${IDS.tenantA}', '${IDS.customerA}', '${IDS.vehicleTypeA}', 'Toyota', 'Land Cruiser', 2022, 'ALPHA-1', 'VIN-ALPHA-0001')`,
  )
  await pool.query(
    `INSERT INTO cost_centers (id, tenant_id, name, is_active) VALUES
      ('${IDS.costCenterA}', '${IDS.tenantA}', 'Alpha Service', true)`,
  )
  await pool.query(
    `INSERT INTO service_types (id, tenant_id, name, is_active) VALUES
      ('${IDS.serviceTypeA}', '${IDS.tenantA}', 'Alpha Alignment', true)`,
  )
  await pool.query(
    `INSERT INTO items (id, tenant_id, name, track_stock, cost_price, selling_price) VALUES
      ('${IDS.itemA}', '${IDS.tenantA}', 'Alpha Shock Absorber', true, '30.000', '45.000')`,
  )
  await pool.query(
    `INSERT INTO warehouse_stock (id, tenant_id, warehouse_id, item_id, current_stock, min_stock) VALUES
      ('0f000000-0000-4000-8000-0000000003a1', '${IDS.tenantA}', '${IDS.warehouseA1}', '${IDS.itemA}', '100.000', '0.000')`,
  )
  await pool.query(
    `INSERT INTO insurance_companies (id, tenant_id, name, is_active) VALUES
      ('${IDS.insuranceCompanyA}', '${IDS.tenantA}', 'Alpha Insurance', true)`,
  )
  await pool.query(
    `INSERT INTO insurance_assessors (id, tenant_id, insurance_company_id, name, is_active) VALUES
      ('${IDS.assessorA}', '${IDS.tenantA}', '${IDS.insuranceCompanyA}', 'Alpha Assessor', true)`,
  )
  await pool.query(
    `INSERT INTO work_orders (id, tenant_id, order_no, customer_id, vehicle_id, warehouse_id, branch_id, status, created_by) VALUES
      ('${IDS.workOrderA1}', '${IDS.tenantA}', 'WO-A1', '${IDS.customerA}', '${IDS.vehicleA}', '${IDS.warehouseA1}', '${IDS.branchA1}', 'draft', '${IDS.ownerA}')`,
  )
}

/** A partially approved estimate of tenant A in the warehouse of branch A1. */
async function seedEstimate(): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.delete(schema.insuranceEstimateItems)
    await tx.delete(schema.insuranceEstimates)
    await tx.insert(schema.insuranceEstimates).values({
      id: ESTIMATE,
      tenantId: IDS.tenantA,
      estimateNo: 'EST-RACE-0001',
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
    await tx.insert(schema.insuranceEstimateItems).values([
      {
        id: LINE_ELIGIBLE,
        tenantId: IDS.tenantA,
        estimateId: ESTIMATE,
        itemType: 'part',
        itemId: IDS.itemA,
        partName: 'Alpha Shock Absorber',
        quantity: '2.000',
        unitPrice: '45.000',
        originalAmount: '90.000',
        approvedAmount: '90.000',
        status: 'approved',
        convertedToWorkOrderId: null,
        sortOrder: 0,
      },
      {
        id: LINE_REJECTED,
        tenantId: IDS.tenantA,
        estimateId: ESTIMATE,
        itemType: 'part',
        itemId: IDS.itemA,
        partName: 'Alpha Shock Absorber',
        quantity: '1.000',
        unitPrice: '45.000',
        originalAmount: '45.000',
        approvedAmount: null,
        status: 'rejected',
        convertedToWorkOrderId: null,
        sortOrder: 1,
      },
    ])
  })
}

interface ConversionState {
  workOrders: number
  stockMovements: number
  estimateStatus: string | null
  lines: Array<{ id: string; convertedToWorkOrderId: string | null }>
}

/** Everything the conversion may write, read without the tenant scope. */
async function conversionState(): Promise<ConversionState> {
  return withoutTenant(async (tx) => {
    const [workOrders, stockMovements, estimate, lines] = await Promise.all([
      tx.select({ id: schema.workOrders.id }).from(schema.workOrders),
      tx.select({ id: schema.stockMovements.id }).from(schema.stockMovements),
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
      stockMovements: stockMovements.length,
      estimateStatus: estimate?.status ?? null,
      lines: [...lines].sort((a, b) => a.id.localeCompare(b.id)),
    }
  })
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

function deleteItemRequest(id: string, lineId: string): [NextRequest, { params: Promise<{ id: string }> }] {
  return [
    new NextRequest('http://localhost/api/insurance-estimates/' + id + '/items?itemId=' + lineId, {
      method: 'DELETE',
    }),
    idParams(id),
  ]
}

describeIf('the writers of an estimate against each other (PostgreSQL)', () => {
  let adminPool: Pool
  let databaseName: string | undefined

  beforeAll(async () => {
    const url = new URL(testPgUrl!)
    adminPool = new Pool({ connectionString: url.toString() })
    const name = 'qa_ticket_a_refs_' + randomUUID().replaceAll('-', '')
    await adminPool.query('CREATE DATABASE "' + name + '" TEMPLATE template0')
    databaseName = name

    url.pathname = '/' + name
    mockPool = new Pool({ connectionString: url.toString(), max: 6, statement_timeout: 30_000 })
    await applyMigrations(mockPool)
    await seedCompany(mockPool)

    // The tenant login of the suite is the owner of the database: the RLS
    // policies are not the subject of this suite, the locks are.
    delete process.env.DATABASE_APP_ROLE

    mockAuthWithCompany.mockResolvedValue(companyActorA())
    mockResolveUserIdRequired.mockResolvedValue(IDS.ownerA)
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    try {
      await mockPool?.end()
      if (databaseName) await adminPool.query('DROP DATABASE "' + databaseName + '"')
    } finally {
      await adminPool?.end()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(companyActorA())
    mockResolveUserIdRequired.mockResolvedValue(IDS.ownerA)
    afterEstimateLinesLock = undefined
    await seedEstimate()
    await withoutTenant(async (tx) => {
      // The leftovers of a previous case: the work order and the movement a
      // conversion wrote are removed, and the stock it consumed is restored.
      await tx.delete(schema.stockMovements)
      await tx.delete(schema.workOrderParts)
      await tx.delete(schema.workOrderServices)
      await tx.delete(schema.workOrders)
      await tx
        .update(schema.warehouseStock)
        .set({ currentStock: '100.000' })
        .where(eq(schema.warehouseStock.warehouseId, IDS.warehouseA1))
      // The stock location of branch A1 is the reference of the invalidation
      // cases: every case starts with it in its own branch.
      await tx
        .update(schema.warehouses)
        .set({ branchId: IDS.branchA1 })
        .where(eq(schema.warehouses.id, IDS.warehouseA1))
    })
  })

  /**
   * True when a backend of this database waits for the lock of the backend
   * with the given pid.
   */
  async function waitForBlockedBackend(blocker: number): Promise<void> {
    const deadline = Date.now() + 10_000
    while (Date.now() < deadline) {
      const { rows } = await adminPool.query<{ waiting: boolean }>(
        'SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = $1 AND $2 = ANY(pg_blocking_pids(pid))) AS waiting',
        [databaseName, blocker],
      )
      if (rows[0].waiting) return
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    throw new Error('The second writer never waited for the lock of the first one')
  }

  describe('the conversion of an estimate against a concurrent edit of one of its lines', () => {
    it('makes the edit wait for the conversion, and refuses it afterwards', async () => {
      const locked = Promise.withResolvers<number>()
      const resume = Promise.withResolvers<void>()
      afterEstimateLinesLock = async (pid) => {
        locked.resolve(pid)
        await resume.promise
      }

      const conversion = convertEstimate(...convertRequest(ESTIMATE))
      let edit: Promise<Response | undefined> | undefined
      try {
        const blocker = await Promise.race([
          locked.promise,
          conversion.then((response) => {
            throw new Error('The conversion returned before it locked the lines: ' + response?.status)
          }),
        ])
        edit = updateEstimateItem(...putItemRequest(ESTIMATE, { itemId: LINE_ELIGIBLE, quantity: '3' }))
        await waitForBlockedBackend(blocker)
      } finally {
        afterEstimateLinesLock = undefined
        resume.resolve()
        await Promise.allSettled(edit ? [conversion, edit] : [conversion])
      }

      const converted: RawResponse = await readRaw(await conversion)
      const refused: RawResponse = await readRaw(await edit!)

      expect(converted.status).toBe(200)

      // The edit waited for the conversion, and found the line converted: it
      // is refused and it writes nothing.
      expect(refused.status).toBe(400)
      expect(JSON.parse(refused.body)).toMatchObject({ code: 'CONVERTED_ITEM' })

      const state = await conversionState()
      expect(state.estimateStatus).toBe('work_order_created')
      expect(state.lines.find((line) => line.id === LINE_ELIGIBLE)?.convertedToWorkOrderId).toBeTruthy()
      expect(state.lines.find((line) => line.id === LINE_REJECTED)?.convertedToWorkOrderId).toBeNull()
    }, 60_000)

    it('makes the conversion wait for the removal of the line, and refuses it afterwards', async () => {
      const before = await conversionState()
      const locked = Promise.withResolvers<number>()
      const resume = Promise.withResolvers<void>()
      afterEstimateLinesLock = async (pid) => {
        locked.resolve(pid)
        await resume.promise
      }

      const removal = deleteEstimateItem(...deleteItemRequest(ESTIMATE, LINE_ELIGIBLE))
      let conversion: Promise<Response | undefined> | undefined
      try {
        const blocker = await Promise.race([
          locked.promise,
          removal.then((response) => {
            throw new Error('The removal returned before it locked the line: ' + response?.status)
          }),
        ])
        conversion = convertEstimate(...convertRequest(ESTIMATE))
        await waitForBlockedBackend(blocker)
      } finally {
        afterEstimateLinesLock = undefined
        resume.resolve()
        await Promise.allSettled(conversion ? [removal, conversion] : [removal])
      }

      const removed: RawResponse = await readRaw(await removal)
      const refused: RawResponse = await readRaw(await conversion!)

      expect(removed.status).toBe(200)
      expect(before.workOrders).toBe(0)

      // The conversion waited for the removal, and the line it had read is
      // gone: it is refused, and it writes no work order and no movement.
      expect(refused.status).toBe(400)
      expect(JSON.parse(refused.body)).toMatchObject({
        error: 'No items to convert. All eligible items may have already been converted.',
      })

      const state = await conversionState()
      expect(state.workOrders).toBe(before.workOrders)
      expect(state.stockMovements).toBe(before.stockMovements)
      expect(state.estimateStatus).toBe('partially_approved')
      expect(state.lines.map((line) => line.id)).toEqual([LINE_REJECTED])
      expect(state.lines.every((line) => line.convertedToWorkOrderId === null)).toBe(true)
    }, 60_000)
  })

  describe('a validated reference against a concurrent invalidation', () => {
    /** The stock location of branch A1, the reference of the validation. */
    const warehouseReference: TenantReference[] = [{ kind: 'warehouse', id: IDS.warehouseA1 }]

    /**
     * The validation of the reference, in its own transaction, stopped after
     * it took the lock of the row.
     */
    async function validateAndHold(options: {
      actor: { user: Record<string, unknown> }
      hold: Promise<void>
      onLocked: (pid: number) => void
      fail?: boolean
    }): Promise<void> {
      await withTenant(options.actor as never, async (tx) => {
        await lockReferences(tx as never, options.actor as never, warehouseReference)
        const result = (await tx.execute(sql`select pg_backend_pid() as pid`)) as {
          rows: Array<{ pid: number }>
        }
        options.onLocked(Number(result.rows[0].pid))
        await options.hold
        if (options.fail) throw new Error('The operation fails after the validation')
      })
    }

    /** The invalidation: the stock location moves to another branch. */
    async function invalidate(): Promise<void> {
      await withTenant(companyActorA() as never, async (tx) => {
        await tx
          .update(schema.warehouses)
          .set({ branchId: IDS.branchA2 })
          .where(and(eq(schema.warehouses.id, IDS.warehouseA1), eq(schema.warehouses.tenantId, IDS.tenantA)))
      })
    }

    async function branchOfWarehouse(): Promise<string | null> {
      const rows = await withoutTenant((tx) =>
        tx
          .select({ branchId: schema.warehouses.branchId })
          .from(schema.warehouses)
          .where(eq(schema.warehouses.id, IDS.warehouseA1)),
      )
      return rows[0]?.branchId ?? null
    }

    it('blocks the invalidation until the validation commits', async () => {
      const locked = Promise.withResolvers<number>()
      const resume = Promise.withResolvers<void>()
      const actor = branchActorA()

      const validation = validateAndHold({
        actor,
        hold: resume.promise,
        onLocked: (pid) => locked.resolve(pid),
      })

      const blocker = await Promise.race([
        locked.promise,
        validation.then(() => {
          throw new Error('The validation returned before it held the lock of the row')
        }),
      ])

      const invalidation = invalidate()
      await waitForBlockedBackend(blocker)
      resume.resolve()
      await validation
      await invalidation

      // The invalidation ran after the validation committed.
      expect(await branchOfWarehouse()).toBe(IDS.branchA2)
    }, 60_000)

    it('blocks the invalidation until the validation rolls back', async () => {
      const locked = Promise.withResolvers<number>()
      const resume = Promise.withResolvers<void>()
      const actor = branchActorA()

      const validation = validateAndHold({
        actor,
        hold: resume.promise,
        onLocked: (pid) => locked.resolve(pid),
        fail: true,
      })

      const blocker = await Promise.race([
        locked.promise,
        validation.then(() => {
          throw new Error('The validation returned before it held the lock of the row')
        }),
      ])

      const invalidation = invalidate()
      await waitForBlockedBackend(blocker)
      resume.resolve()
      await validation.catch(() => undefined)
      await invalidation

      // The rollback released the lock, so the invalidation ran.
      expect(await branchOfWarehouse()).toBe(IDS.branchA2)
    }, 60_000)

    it('refuses the reference without effects when the invalidation wins', async () => {
      const actor = branchActorA()
      const reached = Promise.withResolvers<void>()
      const resume = Promise.withResolvers<void>()

      // The transaction of the request is open before the invalidation commits.
      const validation = withTenant(actor as never, async (tx) => {
        reached.resolve()
        await resume.promise
        await lockReferences(tx as never, actor as never, warehouseReference)
        // Never reached: the reference is refused before the first write.
        await tx.insert(schema.workOrders).values({
          tenantId: IDS.tenantA,
          orderNo: PROBE_ORDER_NO,
          branchId: IDS.branchA1,
          status: 'draft',
          createdBy: IDS.ownerA,
        })
      })

      await reached.promise
      await invalidate()
      resume.resolve()

      const error = await validation.then(
        () => null,
        (failure: unknown) => failure,
      )
      expect((error as Error)?.name).toBe('ReferenceUnavailableError')

      const probes = await withoutTenant((tx) =>
        tx.select({ id: schema.workOrders.id }).from(schema.workOrders).where(eq(schema.workOrders.orderNo, PROBE_ORDER_NO)),
      )
      expect(probes).toHaveLength(0)
    }, 60_000)
  })
})
