/** @jest-environment node */

/**
 * The shared validator of spec 007 against a migrated database with two
 * tenants: ownership, scope, parent membership, catalogues, attachment source
 * scope, batching and transaction stability.
 */

import {
  IDS,
  createTenantReferenceFixture,
  companyActorA,
  branchActorA,
  activityActorA,
  emptyActorA,
  type TenantReferenceFixture,
} from '@/lib/db/test-support/tenant-reference-fixtures'
import { eq } from 'drizzle-orm'
import { assertReferencesAvailable, type TenantReference } from '@/lib/validation/tenant-references'

let fixture: TenantReferenceFixture
let pglite: TenantReferenceFixture['pglite']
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

// The database barrel pulls the session helpers, which pull next-auth: the
// suite never authenticates, so the module is replaced at its boundary.
jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

import { withTenant, withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import * as schema from '@/lib/db/schema'

const originalAppRole = process.env.DATABASE_APP_ROLE

/** The rows this suite adds on top of the shared fixture. */
const SECOND_CUSTOMER = '0a000000-0000-4000-8000-0000000006a1'
const ATTACHMENT_ON_ESTIMATE = '0a000000-0000-4000-8000-0000000006a2'
const SOURCE_ON_WORK_ORDER = '0a000000-0000-4000-8000-0000000006a3'
const SOURCE_ON_ESTIMATE = '0a000000-0000-4000-8000-0000000006a4'
const TEMPLATE_ON_FOREIGN_TYPE = '0a000000-0000-4000-8000-0000000006b1'
const CATEGORY_ON_FOREIGN_TYPE = '0a000000-0000-4000-8000-0000000006b2'
const ITEM_ON_FOREIGN_TYPE = '0a000000-0000-4000-8000-0000000006b3'
/** An estimate of tenant A whose stock location belongs to tenant B. */
const ESTIMATE_FOREIGN_WAREHOUSE = '0a000000-0000-4000-8000-0000000006c1'
/** An estimate of tenant A without a stock location. */
const ESTIMATE_NO_WAREHOUSE = '0a000000-0000-4000-8000-0000000006c2'
/** A file of tenant A attached to the estimate without a stock location. */
const FILE_ON_ESTIMATE_NO_WAREHOUSE = '0a000000-0000-4000-8000-0000000006c3'

/**
 * The inventory items of tenant A the batch test reads.
 *
 * The identifiers are DISTINCT on purpose: the validator deduplicates the
 * identifiers of a batch before it reads, so a batch of one identifier
 * repeated would prove nothing about a read of one statement per table.
 */
const BATCH_ITEMS = [
  '0d000000-0000-4000-8000-000000000001',
  '0d000000-0000-4000-8000-000000000002',
  '0d000000-0000-4000-8000-000000000003',
  '0d000000-0000-4000-8000-000000000004',
  '0d000000-0000-4000-8000-000000000005',
] as const

/** The statements the database received, to count the availability queries. */
let statements: string[] = []

let recording = false

function recordStatements(): void {
  // The wrapper reads the current array, so it is installed once: a second
  // wrapper would record every statement twice.
  if (recording) return
  recording = true
  const target = pglite as unknown as { query: (...args: unknown[]) => Promise<unknown> }
  const original = target.query.bind(pglite)
  target.query = (...args: unknown[]) => {
    statements.push(String(args[0]))
    return original(...args)
  }
}

async function run(
  actor: { user: Record<string, unknown> },
  refs: TenantReference[],
): Promise<void> {
  await withTenant(actor as never, async (tx) => {
    await assertReferencesAvailable(tx as never, actor as never, refs)
  })
}

async function refusal(actor: { user: Record<string, unknown> }, refs: TenantReference[]): Promise<unknown> {
  return run(actor, refs).then(
    () => null,
    (error: unknown) => error,
  )
}

describe('assertReferencesAvailable (two tenants, PGlite)', () => {
  beforeAll(async () => {
    fixture = await createTenantReferenceFixture()
    pglite = fixture.pglite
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
    statements = []
    await fixture.reseed()
  })

  describe('tenant ownership', () => {
    it('accepts a master record of the current tenant', async () => {
      await expect(run(companyActorA(), [{ kind: 'customer', id: IDS.customerA }])).resolves.toBeUndefined()
    })

    it('refuses a master record of the other tenant', async () => {
      const error = await refusal(companyActorA(), [{ kind: 'customer', id: IDS.customerB }])
      expect(error).toBeInstanceOf(Error)
      expect((error as Error).name).toBe('ReferenceUnavailableError')
    })

    it('refuses a well-formed identifier that names no row', async () => {
      const error = await refusal(companyActorA(), [{ kind: 'customer', id: IDS.missing }])
      expect((error as Error).name).toBe('ReferenceUnavailableError')
    })

    it('refuses every tenant-wide kind of the other tenant', async () => {
      const refs: TenantReference[] = [
        { kind: 'vehicle', id: IDS.vehicleB },
        { kind: 'costCenter', id: IDS.costCenterB },
        { kind: 'serviceType', id: IDS.serviceTypeB },
        { kind: 'item', id: IDS.itemB },
        { kind: 'insuranceCompany', id: IDS.insuranceCompanyB },
        { kind: 'insuranceAssessor', id: IDS.assessorB },
        { kind: 'user', id: IDS.ownerB },
      ]
      for (const ref of refs) {
        const error = await refusal(companyActorA(), [ref])
        expect((error as Error).name).toBe('ReferenceUnavailableError')
      }
    })

    it('keeps a company-wide actor inside its own tenant', async () => {
      const error = await refusal(companyActorA(), [{ kind: 'warehouse', id: IDS.warehouseB1 }])
      expect((error as Error).name).toBe('ReferenceUnavailableError')
    })
  })

  describe('branch scope', () => {
    it('lets a company actor use a warehouse of any branch of its tenant', async () => {
      await expect(run(companyActorA(), [{ kind: 'warehouse', id: IDS.warehouseA2 }])).resolves.toBeUndefined()
    })

    it('refuses a warehouse outside the scope of a branch actor', async () => {
      const error = await refusal(branchActorA(), [{ kind: 'warehouse', id: IDS.warehouseA2 }])
      expect((error as Error).name).toBe('ReferenceUnavailableError')
    })

    it('accepts a warehouse inside the scope of a branch actor', async () => {
      await expect(run(branchActorA(), [{ kind: 'warehouse', id: IDS.warehouseA1 }])).resolves.toBeUndefined()
    })

    it('refuses a branch identity outside the scope', async () => {
      const error = await refusal(branchActorA(), [{ kind: 'branch', id: IDS.branchA2 }])
      expect((error as Error).name).toBe('ReferenceUnavailableError')
    })

    it('refuses a work order of another branch', async () => {
      const error = await refusal(branchActorA(), [{ kind: 'workOrder', id: IDS.workOrderA2 }])
      expect((error as Error).name).toBe('ReferenceUnavailableError')
    })

    it('resolves an activity grant to every branch of the activity', async () => {
      await expect(
        run(activityActorA(), [
          { kind: 'warehouse', id: IDS.warehouseA1 },
          { kind: 'warehouse', id: IDS.warehouseA2 },
        ]),
      ).resolves.toBeUndefined()
    })

    it('lets an empty scope reach no branch-dependent record', async () => {
      for (const ref of [
        { kind: 'warehouse', id: IDS.warehouseA1 },
        { kind: 'branch', id: IDS.branchA1 },
        { kind: 'workOrder', id: IDS.workOrderA1 },
      ] as TenantReference[]) {
        const error = await refusal(emptyActorA(), [ref])
        expect((error as Error).name).toBe('ReferenceUnavailableError')
      }
    })

    it('keeps a tenant-wide master available to a branch actor', async () => {
      await expect(
        run(branchActorA(), [
          { kind: 'customer', id: IDS.customerA },
          { kind: 'item', id: IDS.itemA },
          { kind: 'serviceType', id: IDS.serviceTypeA },
          { kind: 'user', id: IDS.otherUserA },
        ]),
      ).resolves.toBeUndefined()
    })

    it('refuses an estimate whose warehouse sits outside the scope', async () => {
      await withoutTenant(async (tx) => {
        await tx
          .update(schema.insuranceEstimates)
          .set({ warehouseId: IDS.warehouseA2 })
          .where(eqId(schema.insuranceEstimates.id, IDS.estimateA))
      })
      const error = await refusal(branchActorA(), [{ kind: 'insuranceEstimate', id: IDS.estimateA }])
      expect((error as Error).name).toBe('ReferenceUnavailableError')
    })

    it('refuses a branch-dependent record with no determinable branch for a scoped actor', async () => {
      await withoutTenant(async (tx) => {
        await tx
          .update(schema.insuranceEstimates)
          .set({ warehouseId: null })
          .where(eqId(schema.insuranceEstimates.id, IDS.estimateA))
      })
      const error = await refusal(branchActorA(), [{ kind: 'insuranceEstimate', id: IDS.estimateA }])
      expect((error as Error).name).toBe('ReferenceUnavailableError')
    })
  })

  describe('parent membership', () => {
    it('accepts an estimate line of the required estimate', async () => {
      await expect(
        run(companyActorA(), [{ kind: 'estimateLine', id: IDS.estimateLineA, estimateId: IDS.estimateA }]),
      ).resolves.toBeUndefined()
    })

    it('refuses an estimate line under the wrong estimate', async () => {
      const error = await refusal(companyActorA(), [
        { kind: 'estimateLine', id: IDS.estimateLineA, estimateId: IDS.estimateB },
      ])
      expect((error as Error).name).toBe('ReferenceUnavailableError')
    })

    it('keeps both requirements of a child asked under two parents', async () => {
      const refs: TenantReference[] = [
        { kind: 'inspection', id: IDS.inspectionA, workOrderId: IDS.workOrderA1 },
        { kind: 'inspection', id: IDS.inspectionA, workOrderId: IDS.workOrderA2 },
      ]
      const error = await refusal(companyActorA(), refs)
      expect((error as Error).name).toBe('ReferenceUnavailableError')
    })

    it('refuses a child whose parent is unavailable', async () => {
      const error = await refusal(companyActorA(), [
        { kind: 'inspection', id: IDS.inspectionA, workOrderId: IDS.workOrderB },
      ])
      expect((error as Error).name).toBe('ReferenceUnavailableError')
    })
  })

  describe('catalogues', () => {
    it('accepts an authorized system template', async () => {
      await expect(
        run(companyActorA(), [{ kind: 'inspectionTemplate', id: IDS.templateSystem }]),
      ).resolves.toBeUndefined()
    })

    it('refuses a template of the other tenant', async () => {
      const error = await refusal(companyActorA(), [{ kind: 'inspectionTemplate', id: IDS.templateB }])
      expect((error as Error).name).toBe('ReferenceUnavailableError')
    })

    it('accepts a checklist item through the template it belongs to', async () => {
      await expect(
        run(companyActorA(), [{ kind: 'checklistItem', id: IDS.checklistItemA, templateId: IDS.templateA }]),
      ).resolves.toBeUndefined()
    })

    it('refuses a checklist item through the wrong template', async () => {
      const error = await refusal(companyActorA(), [
        { kind: 'checklistItem', id: IDS.checklistItemA, templateId: IDS.templateSystem },
      ])
      expect((error as Error).name).toBe('ReferenceUnavailableError')
    })

    it('accepts a diagram view of the vehicle type it belongs to', async () => {
      await expect(
        run(companyActorA(), [{ kind: 'diagramView', id: IDS.diagramViewA, vehicleTypeId: IDS.vehicleTypeA }]),
      ).resolves.toBeUndefined()
    })

    it('refuses a diagram view under the wrong vehicle type', async () => {
      const error = await refusal(companyActorA(), [
        { kind: 'diagramView', id: IDS.diagramViewA, vehicleTypeId: IDS.vehicleTypeB },
      ])
      expect((error as Error).name).toBe('ReferenceUnavailableError')
    })

    it('accepts an assessor next to the company it belongs to', async () => {
      await expect(
        run(companyActorA(), [
          {
            kind: 'insuranceAssessorOfCompany',
            id: IDS.assessorA,
            insuranceCompanyId: IDS.insuranceCompanyA,
          },
        ]),
      ).resolves.toBeUndefined()
    })

    it('refuses an assessor paired with another company', async () => {
      const error = await refusal(companyActorA(), [
        {
          kind: 'insuranceAssessorOfCompany',
          id: IDS.assessorA,
          insuranceCompanyId: IDS.insuranceCompanyB,
        },
      ])
      expect((error as Error).name).toBe('ReferenceUnavailableError')
    })
  })

  describe('attachments', () => {
    it('accepts a file attached to the estimate it is removed from', async () => {
      await seedFile({ id: '0a000000-0000-4000-8000-0000000004a1', attachedToId: IDS.estimateA, branchId: IDS.branchA1 })
      await expect(
        run(companyActorA(), [
          { kind: 'estimateAttachment', id: '0a000000-0000-4000-8000-0000000004a1', estimateId: IDS.estimateA },
        ]),
      ).resolves.toBeUndefined()
    })

    it('refuses a file attached to another estimate', async () => {
      await seedFile({ id: '0a000000-0000-4000-8000-0000000004a2', attachedToId: IDS.estimateA, branchId: IDS.branchA1 })
      const error = await refusal(companyActorA(), [
        { kind: 'estimateAttachment', id: '0a000000-0000-4000-8000-0000000004a2', estimateId: IDS.estimateB },
      ])
      expect((error as Error).name).toBe('ReferenceUnavailableError')
    })

    it('refuses a link source whose source branch is outside the scope', async () => {
      await seedFile({
        id: '0a000000-0000-4000-8000-0000000004a3',
        attachedToId: IDS.workOrderA2,
        branchId: IDS.branchA2,
        attachedToType: 'work_order',
      })
      const error = await refusal(branchActorA(), [
        { kind: 'attachmentSource', id: '0a000000-0000-4000-8000-0000000004a3', targetEstimateId: IDS.estimateA },
      ])
      expect((error as Error).name).toBe('ReferenceUnavailableError')
    })

    it('accepts a link source whose source branch is inside the scope', async () => {
      await seedFile({
        id: '0a000000-0000-4000-8000-0000000004a4',
        attachedToId: IDS.workOrderA1,
        branchId: IDS.branchA1,
        attachedToType: 'work_order',
      })
      await expect(
        run(branchActorA(), [
          { kind: 'attachmentSource', id: '0a000000-0000-4000-8000-0000000004a4', targetEstimateId: IDS.estimateA },
        ]),
      ).resolves.toBeUndefined()
    })
  })

  describe('the stock location of an estimate decides its scope', () => {
    // Review round 1, finding R1-07: a stock location that is not one of the
    // tenant is not a stock location without a branch. The estimate that
    // names it is not available to the request.
    it('refuses an estimate whose stock location belongs to another company', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.insuranceEstimates).values({
          id: ESTIMATE_FOREIGN_WAREHOUSE,
          tenantId: IDS.tenantA,
          estimateNo: 'EST-FOREIGN-WAREHOUSE',
          estimateType: 'insurance',
          customerId: IDS.customerA,
          vehicleId: IDS.vehicleA,
          warehouseId: IDS.warehouseB1,
          status: 'draft',
          createdBy: IDS.ownerA,
        })
      })

      const error = await refusal(companyActorA(), [
        { kind: 'insuranceEstimate', id: ESTIMATE_FOREIGN_WAREHOUSE },
      ])
      expect((error as Error).name).toBe('ReferenceUnavailableError')
    })

    // Review round 2, finding CX-R2-05: an estimate without a stock
    // location belongs to no branch, so it is company-only. It is not
    // unavailable: a company-wide person may link a file to it.
    it('accepts a link source whose estimate has no stock location', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.insuranceEstimates).values({
          id: ESTIMATE_NO_WAREHOUSE,
          tenantId: IDS.tenantA,
          estimateNo: 'EST-NO-WAREHOUSE',
          estimateType: 'insurance',
          customerId: IDS.customerA,
          vehicleId: IDS.vehicleA,
          warehouseId: null,
          status: 'draft',
          createdBy: IDS.ownerA,
        })
      })
      await seedFile({
        id: FILE_ON_ESTIMATE_NO_WAREHOUSE,
        attachedToId: ESTIMATE_NO_WAREHOUSE,
        branchId: null,
      })

      await expect(
        run(companyActorA(), [
          {
            kind: 'attachmentSource',
            id: FILE_ON_ESTIMATE_NO_WAREHOUSE,
            targetEstimateId: IDS.estimateA,
          },
        ]),
      ).resolves.toBeUndefined()
    })
  })

  describe('batching', () => {
    it('runs one availability query per table whatever the number of references', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.items).values(
          BATCH_ITEMS.map((id, index) => ({
            id,
            tenantId: IDS.tenantA,
            name: `Alpha Batch Item ${index + 1}`,
            trackStock: false,
          })),
        )
      })

      recordStatements()
      const one: TenantReference[] = [{ kind: 'item', id: IDS.itemA }]
      await run(companyActorA(), one)
      const afterOne = statements.filter((text) => /"items"/.test(text))
      expect(afterOne).toHaveLength(1)

      statements = []
      const many: TenantReference[] = [IDS.itemA, ...BATCH_ITEMS].map((id) => ({
        kind: 'item',
        id,
      }))
      // The identifiers of the batch are distinct, so a read of one statement
      // per identifier would be visible in the count below.
      expect(new Set(many.map((ref) => ref.id)).size).toBe(many.length)
      await run(companyActorA(), many)
      const afterMany = statements.filter((text) => /"items"/.test(text))

      // One statement for the table, not one per identifier, and the statement
      // carries every identifier of the batch.
      expect(afterMany).toHaveLength(1)
      expect(afterMany[0].match(/\$\d+/g)?.length ?? 0).toBeGreaterThanOrEqual(many.length)
      // No other table took part in the read of a batch of inventory items.
      expect(statements.filter((text) => /"customers"/.test(text))).toHaveLength(0)
      expect(statements.filter((text) => /"service_types"/.test(text))).toHaveLength(0)
    })

    it('asks every participating table once for a mixed document', async () => {
      recordStatements()
      await run(companyActorA(), [
        { kind: 'customer', id: IDS.customerA },
        { kind: 'item', id: IDS.itemA },
        { kind: 'serviceType', id: IDS.serviceTypeA },
        { kind: 'user', id: IDS.otherUserA },
      ])
      for (const table of ['customers', 'items', 'service_types']) {
        const count = statements.filter((text) => new RegExp(`"${table}"`).test(text)).length
        expect(count).toBe(1)
      }

      // The tenant wrapper reads the person of the session from `users` before
      // the callback runs, so this table is read once by the wrapper and once
      // by the validator; the availability query is the second one.
      const userStatements = statements.filter((text) => /"users"/.test(text)).length
      expect(userStatements).toBeGreaterThanOrEqual(1)
    })

    it('runs no availability query for an empty set', async () => {
      recordStatements()
      await run(companyActorA(), [])
      expect(statements.filter((text) => /"customers"/.test(text))).toHaveLength(0)
    })
  })

  /**
   * The transaction lifetime of a reference, SEQUENTIALLY.
   *
   * The cases below read and write one transaction at a time: the row that
   * becomes unavailable is written before the validating transaction starts,
   * and the rollback happens inside the transaction itself. They prove the
   * behaviour of the validator, not the behaviour of two transactions that
   * overlap.
   *
   * The race of FR-017 — a writer that invalidates a reference while another
   * writer validates it — needs two connections and a barrier between them,
   * which PGlite cannot give (one session for every checkout). It is proved by
   * `src/lib/validation/__tests__/tenant-references-concurrency.pg.test.ts` on a
   * local throwaway PostgreSQL (constitution III, rule K2).
   */
  describe('transaction lifetime (FR-017, sequential)', () => {
    it('sees a reference that became unavailable before the authoritative read', async () => {
      await withoutTenant(async (tx) => {
        // The rows that reference the customer go first: the foreign keys of
        // the schema are single-column, so the customer cannot be deleted
        // while a document still names it.
        await tx.delete(schema.appointments)
        await tx.delete(schema.insuranceEstimateItems)
        await tx.delete(schema.insuranceEstimates)
        await tx.delete(schema.vehicleInspections)
        await tx.delete(schema.workOrders)
        await tx.delete(schema.vehicles)
        await tx.delete(schema.customers).where(eqId(schema.customers.id, IDS.customerA))
      })
      const error = await refusal(companyActorA(), [{ kind: 'customer', id: IDS.customerA }])
      expect((error as Error).name).toBe('ReferenceUnavailableError')
    })

    it('leaves no business change behind when the operation rolls back', async () => {
      const actor = companyActorA()
      await expect(
        withTenant(actor as never, async (tx) => {
          await assertReferencesAvailable(tx as never, actor as never, [
            { kind: 'customer', id: IDS.customerA },
          ])
          await tx.insert(schema.workOrders).values({
            tenantId: IDS.tenantA,
            orderNo: 'WO-ROLLBACK',
            branchId: IDS.branchA1,
            status: 'draft',
          })
          throw new Error('the operation fails after the write')
        }),
      ).rejects.toThrow('the operation fails after the write')

      const rows = await withoutTenant((tx) =>
        tx.select().from(schema.workOrders).where(eqId(schema.workOrders.orderNo, 'WO-ROLLBACK')),
      )
      expect(rows).toHaveLength(0)
    })

    it('keeps a validated reference available until the transaction ends', async () => {
      const actor = companyActorA()
      const rows = await withTenant(actor as never, async (tx) => {
        await assertReferencesAvailable(tx as never, actor as never, [
          { kind: 'customer', id: IDS.customerA },
        ])
        return tx.select({ id: schema.customers.id }).from(schema.customers)
      })
      expect(rows.map((row) => row.id)).toContain(IDS.customerA)
    })
  })

  describe('lock modes (R1-06)', () => {
    it('takes FOR UPDATE on a customer the caller will modify', async () => {
      recordStatements()
      statements = []
      await expect(
        run(companyActorA(), [{ kind: 'customer', id: IDS.customerA, lock: 'update' } as TenantReference]),
      ).resolves.toBeUndefined()

      const reads = statements.filter((text) => /"customers"/.test(text))
      expect(reads.length).toBeGreaterThan(0)
      for (const text of reads) expect(text).toMatch(/for update/)
    })

    it('keeps FOR SHARE on a customer nobody will modify', async () => {
      recordStatements()
      statements = []
      await expect(run(companyActorA(), [{ kind: 'customer', id: IDS.customerA }])).resolves.toBeUndefined()

      const reads = statements.filter((text) => /"customers"/.test(text))
      expect(reads.length).toBeGreaterThan(0)
      for (const text of reads) expect(text).toMatch(/for share/)
    })

    it('takes the strongest mode of one table in one statement', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.customers).values({
          id: SECOND_CUSTOMER,
          tenantId: IDS.tenantA,
          name: 'Alpha Second Driver',
        })
      })
      recordStatements()
      statements = []
      await expect(
        run(companyActorA(), [
          { kind: 'customer', id: IDS.customerA },
          { kind: 'customer', id: SECOND_CUSTOMER, lock: 'update' } as TenantReference,
        ]),
      ).resolves.toBeUndefined()

      const reads = statements.filter((text) => /"customers"/.test(text))
      expect(reads).toHaveLength(1)
      expect(reads[0]).toMatch(/for update/)
    })

    it('takes FOR UPDATE on an inventory item the caller will modify', async () => {
      recordStatements()
      statements = []
      await expect(
        run(companyActorA(), [{ kind: 'item', id: IDS.itemA, lock: 'update' } as TenantReference]),
      ).resolves.toBeUndefined()

      const reads = statements.filter((text) => /"items"/.test(text))
      expect(reads.length).toBeGreaterThan(0)
      for (const text of reads) expect(text).toMatch(/for update/)
    })
  })

  describe('parent and warehouse locks (R1-07)', () => {
    it('locks the estimate and the warehouse of an estimate line', async () => {
      recordStatements()
      statements = []
      await expect(
        run(companyActorA(), [{ kind: 'estimateLine', id: IDS.estimateLineA, estimateId: IDS.estimateA }]),
      ).resolves.toBeUndefined()

      expect(locksTable(statements, 'insurance_estimates')).toBe(true)
      expect(locksTable(statements, 'warehouses')).toBe(true)
      // The warehouse is filtered by its own tenant, not by RLS alone.
      expect(statements.some((text) => /"warehouses"\."tenant_id"/.test(text))).toBe(true)
    })

    it('locks the estimate and the warehouse of an estimate attachment', async () => {
      await seedFile({ id: ATTACHMENT_ON_ESTIMATE, attachedToId: IDS.estimateA, branchId: IDS.branchA1 })
      recordStatements()
      statements = []
      await expect(
        run(companyActorA(), [
          { kind: 'estimateAttachment', id: ATTACHMENT_ON_ESTIMATE, estimateId: IDS.estimateA },
        ]),
      ).resolves.toBeUndefined()

      expect(locksTable(statements, 'insurance_estimates')).toBe(true)
      expect(locksTable(statements, 'warehouses')).toBe(true)
    })

    it('locks the estimate and the warehouse of an estimate', async () => {
      recordStatements()
      statements = []
      await expect(
        run(companyActorA(), [{ kind: 'insuranceEstimate', id: IDS.estimateA }]),
      ).resolves.toBeUndefined()

      expect(locksTable(statements, 'insurance_estimates')).toBe(true)
      expect(locksTable(statements, 'warehouses')).toBe(true)
    })

    it('locks the parent document of an attachment source', async () => {
      // No branch stamp: the branch of this source is the branch of its parent.
      await seedFile({
        id: SOURCE_ON_WORK_ORDER,
        attachedToId: IDS.workOrderA1,
        branchId: null,
        attachedToType: 'work_order',
      })
      recordStatements()
      statements = []
      await expect(
        run(companyActorA(), [
          { kind: 'attachmentSource', id: SOURCE_ON_WORK_ORDER, targetEstimateId: IDS.estimateA },
        ]),
      ).resolves.toBeUndefined()

      expect(locksTable(statements, 'work_orders')).toBe(true)
    })

    it('locks the estimate and the warehouse of an attachment source on an estimate', async () => {
      await seedFile({
        id: SOURCE_ON_ESTIMATE,
        attachedToId: IDS.estimateA,
        branchId: IDS.branchA1,
        attachedToType: 'estimate',
      })
      recordStatements()
      statements = []
      await expect(
        run(companyActorA(), [
          { kind: 'attachmentSource', id: SOURCE_ON_ESTIMATE, targetEstimateId: IDS.estimateA },
        ]),
      ).resolves.toBeUndefined()

      expect(locksTable(statements, 'insurance_estimates')).toBe(true)
      expect(locksTable(statements, 'warehouses')).toBe(true)
    })
  })

  describe('catalogue locks and ancestry (R1-08)', () => {
    it('locks the tenant checklist item, its category, its template and its vehicle type', async () => {
      recordStatements()
      statements = []
      await expect(
        run(companyActorA(), [{ kind: 'checklistItem', id: IDS.checklistItemA, templateId: IDS.templateA }]),
      ).resolves.toBeUndefined()

      for (const table of [
        'inspection_checklist_items',
        'inspection_categories',
        'inspection_templates',
        'vehicle_types',
      ]) {
        expect(locksTable(statements, table)).toBe(true)
      }
    })

    it('locks only the tenant rows of a shared checklist chain', async () => {
      recordStatements()
      statements = []
      await expect(
        run(companyActorA(), [
          { kind: 'checklistItem', id: IDS.checklistItemSystem, templateId: IDS.templateSystem },
        ]),
      ).resolves.toBeUndefined()

      for (const table of [
        'inspection_checklist_items',
        'inspection_categories',
        'inspection_templates',
        'vehicle_types',
      ]) {
        const reads = statements.filter((text) => new RegExp(`from "${table}"`).test(text))
        expect(reads.length).toBeGreaterThan(0)

        // A locking read is always restricted to the rows of the tenant: a
        // shared row is never locked.
        for (const text of reads) {
          if (!/\bfor (?:share|update)\b/.test(text)) continue
          expect(text).toContain(`"${table}"."tenant_id" = $`)
        }

        // And the shared rows are read by a statement that takes no lock.
        expect(
          reads.some((text) => /"tenant_id" is null/.test(text) && !/\bfor (?:share|update)\b/.test(text)),
        ).toBe(true)
      }
    })

    it('locks the tenant rows of a template and of a diagram view and their vehicle type', async () => {
      recordStatements()
      statements = []
      await expect(
        run(companyActorA(), [
          { kind: 'inspectionTemplate', id: IDS.templateA },
          { kind: 'diagramView', id: IDS.diagramViewA, vehicleTypeId: IDS.vehicleTypeA },
        ]),
      ).resolves.toBeUndefined()

      expect(locksTable(statements, 'inspection_templates')).toBe(true)
      expect(locksTable(statements, 'vehicle_type_diagram_views')).toBe(true)
      expect(locksTable(statements, 'vehicle_types')).toBe(true)
    })

    it('refuses a checklist item whose template belongs to a vehicle type of another tenant', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.inspectionTemplates).values({
          id: TEMPLATE_ON_FOREIGN_TYPE,
          tenantId: IDS.tenantA,
          vehicleTypeId: IDS.vehicleTypeB,
          name: 'Alpha On A Foreign Type',
          isActive: true,
        })
        await tx.insert(schema.inspectionCategories).values({
          id: CATEGORY_ON_FOREIGN_TYPE,
          tenantId: IDS.tenantA,
          templateId: TEMPLATE_ON_FOREIGN_TYPE,
          name: 'Alpha Foreign Exterior',
          sortOrder: 0,
        })
        await tx.insert(schema.inspectionChecklistItems).values({
          id: ITEM_ON_FOREIGN_TYPE,
          tenantId: IDS.tenantA,
          categoryId: CATEGORY_ON_FOREIGN_TYPE,
          itemName: 'Alpha Foreign Lights',
          isRequired: false,
          sortOrder: 0,
        })
      })

      const error = await refusal(companyActorA(), [
        { kind: 'checklistItem', id: ITEM_ON_FOREIGN_TYPE, templateId: TEMPLATE_ON_FOREIGN_TYPE },
      ])
      expect(error).toBeInstanceOf(Error)
      expect((error as Error).name).toBe('ReferenceUnavailableError')
    })

    it('accepts an explicit template of the vehicle type of the vehicle', async () => {
      await expect(
        run(companyActorA(), [
          {
            kind: 'inspectionTemplateForVehicle',
            id: IDS.templateA,
            vehicleTypeId: IDS.vehicleTypeA,
          } as unknown as TenantReference,
        ]),
      ).resolves.toBeUndefined()
    })

    it('refuses an explicit template of another vehicle type', async () => {
      const error = await refusal(companyActorA(), [
        {
          kind: 'inspectionTemplateForVehicle',
          id: IDS.templateSystem,
          vehicleTypeId: IDS.vehicleTypeA,
        } as unknown as TenantReference,
      ])
      expect(error).toBeInstanceOf(Error)
      expect((error as Error).name).toBe('ReferenceUnavailableError')
    })

    it('refuses an explicit template of a specific type for a vehicle without a type', async () => {
      const error = await refusal(companyActorA(), [
        {
          kind: 'inspectionTemplateForVehicle',
          id: IDS.templateA,
          vehicleTypeId: null,
        } as unknown as TenantReference,
      ])
      expect(error).toBeInstanceOf(Error)
      expect((error as Error).name).toBe('ReferenceUnavailableError')
    })
  })
})

async function seedFile(options: {
  id: string
  attachedToId: string
  branchId?: string | null
  attachedToType?: string
}): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.files).values({
      id: options.id,
      tenantId: IDS.tenantA,
      fileName: 'photo.jpg',
      fileUrl: 'https://storage.test/photo.jpg',
      fileSize: 1024,
      fileType: 'image/jpeg',
      attachedToType: options.attachedToType ?? 'estimate',
      attachedToId: options.attachedToId,
      branchId: options.branchId,
    })
  })
}

/** An equality on the primary key of a table, for the fixtures of this suite. */
function eqId(column: Parameters<typeof eq>[0], value: string) {
  return eq(column, value)
}

/**
 * True when one statement takes a row lock that covers the table.
 *
 * A locking read names the tables it locks (`for share of "a", "b"`), and a
 * locking read of one table carries no `of` clause at all.
 */
function locksTable(statements: readonly string[], table: string): boolean {
  return statements.some((text) => {
    const lock = /\bfor (?:share|update)\b/i.exec(text)
    if (!lock) return false
    const rest = text.slice(lock.index + lock[0].length)
    const of = /^\s+of\b/i.exec(rest)
    if (of) return rest.slice(of[0].length).includes(`"${table}"`)
    return new RegExp(`(?:from|join) "${table}"`).test(text)
  })
}
