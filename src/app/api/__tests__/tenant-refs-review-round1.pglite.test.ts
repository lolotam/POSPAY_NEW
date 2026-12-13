/** @jest-environment node */

/**
 * Review round 1 of spec 007, slice 1: the findings R1-01, R1-04, R1-05,
 * R1-09, R1-11, R1-12 and R1-13.
 *
 * The suite runs against two tenants on migrated PGlite storage, through the
 * real tenant transaction and the real scope loader, so the row level
 * security of the tenant connection is in force during route execution.
 *
 * Every case states the rule it proves and the state it leaves behind.
 */

import { NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
import {
  IDS,
  createTenantReferenceFixture,
  companyActorA,
  branchActorA,
  type TenantReferenceFixture,
} from '@/lib/db/test-support/tenant-reference-fixtures'
import { contractHeaders, readRaw, type ContractMode } from '@/lib/db/test-support/tenant-reference-equivalence'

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
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/notifications/auto-trigger', () => ({
  triggerNotification: jest.fn(async () => undefined),
}))

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkWorkOrderAnomalies: jest.fn(async () => undefined),
}))

jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditWorkOrderInvoiceIntegrity: jest.fn(),
}))

jest.mock('@/lib/accounting/auto-post', () => ({
  postVoidToGL: jest.fn(async () => null),
  postSaleToGL: jest.fn(async () => null),
  postWorkOrderInvoiceWipToGL: jest.fn(async () => null),
}))

jest.mock('@/lib/accounting/validate-config', () => ({
  requireAccountingConfig: jest.fn(async () => null),
  requireOverpaymentAdvanceAccount: jest.fn(async () => null),
}))

jest.mock('@/lib/utils/file-cleanup', () => ({
  deleteWorkOrderInspectionFiles: jest.fn(async () => undefined),
  deleteFilesByDocument: jest.fn(async () => undefined),
  releaseDocumentFiles: jest.fn(async () => []),
  deleteInspectionPhotoFiles: jest.fn(async () => ({ deleted: 0, errors: [] })),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { triggerNotification } from '@/lib/notifications/auto-trigger'
import * as schema from '@/lib/db/schema'
import {
  DELETE as deleteInspection,
} from '@/app/api/work-orders/[id]/inspections/[inspectionId]/route'
import {
  PUT as updateWorkOrder,
  DELETE as deleteWorkOrder,
} from '@/app/api/work-orders/[id]/route'
import { POST as addPart } from '@/app/api/work-orders/[id]/parts/route'
import { POST as addService } from '@/app/api/work-orders/[id]/services/route'
import { POST as createInvoice } from '@/app/api/work-orders/[id]/invoice/route'
import {
  POST as createEstimate,
} from '@/app/api/insurance-estimates/route'
import {
  PUT as updateEstimate,
} from '@/app/api/insurance-estimates/[id]/route'
import {
  POST as addEstimateItem,
  PUT as updateEstimateItem,
  DELETE as deleteEstimateItem,
} from '@/app/api/insurance-estimates/[id]/items/route'
import { POST as applyTemplate } from '@/app/api/insurance-estimates/[id]/apply-template/route'
import { POST as submitEstimate } from '@/app/api/insurance-estimates/[id]/submit/route'
import { POST as reviseEstimate } from '@/app/api/insurance-estimates/[id]/revise/route'
import { PUT as reviewEstimate } from '@/app/api/insurance-estimates/[id]/review/route'
import { POST as convertEstimate } from '@/app/api/insurance-estimates/[id]/convert/route'
import { POST as saveResponses } from '@/app/api/work-orders/[id]/inspections/[inspectionId]/responses/route'
import { PUT as updateAppointment } from '@/app/api/appointments/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const mockTriggerNotification = triggerNotification as jest.Mock

const originalAppRole = process.env.DATABASE_APP_ROLE

/** The statements the database received, to read the lock order of a writer. */
let recordedStatements: string[] = []

let recording = false

function recordStatements(): void {
  if (recording) return
  recording = true
  const target = fixture.pglite as unknown as { query: (...args: unknown[]) => Promise<unknown> }
  const original = target.query.bind(target)
  target.query = (...args: unknown[]) => {
    recordedStatements.push(String(args[0]))
    return original(...args)
  }
}

function actAs(actor: { user: Record<string, unknown> } | null): void {
  mockAuthWithCompany.mockResolvedValue(actor)
  mockResolveUserIdRequired.mockResolvedValue(actor ? actor.user.id : null)
}

function jsonRequest(url: string, method: string, body: unknown, mode: ContractMode = 'absent'): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...contractHeaders(mode) },
    body: JSON.stringify(body),
  })
}

function idParams(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) }
}

function inspectionParams(id: string, inspectionId: string): { params: Promise<{ id: string; inspectionId: string }> } {
  return { params: Promise.resolve({ id, inspectionId }) }
}

/** The identifiers this suite adds to the shared fixture. */
const LOCAL = {
  /** A response of tenant B that points at the inspection of tenant A. */
  foreignResponse: '0b000000-0000-4000-8000-0000000006b1',
  /** A photo of tenant B that points at the inspection of tenant A. */
  foreignPhoto: '0b000000-0000-4000-8000-0000000006b2',
  /** A damage mark of tenant B that points at the inspection of tenant A. */
  foreignDamageMark: '0b000000-0000-4000-8000-0000000006b3',
  /** The claim number the two branches of tenant A share. */
  sharedClaimNumber: 'CLM-ALPHA-SHARED',
  /** The estimate of branch A2 that holds the shared claim number. */
  estimateOfBranchA2: '0a000000-0000-4000-8000-0000000006c1',
  /** A second insurance company of tenant A. */
  insuranceCompanyA2: '0a000000-0000-4000-8000-0000000006c2',
  /** An assessor of tenant A that belongs to the second insurance company. */
  assessorA2: '0a000000-0000-4000-8000-0000000006c3',
  /** A draft estimate of tenant A with one line. */
  draftEstimate: '0a000000-0000-4000-8000-0000000006d1',
  draftEstimateLine: '0a000000-0000-4000-8000-0000000006d2',
  /** A second line of the draft estimate. */
  secondLine: '0a000000-0000-4000-8000-0000000006d3',
  /** A submitted estimate of tenant A whose stored customer belongs to tenant B. */
  submittedEstimate: '0a000000-0000-4000-8000-0000000006e1',
  submittedEstimateLine: '0a000000-0000-4000-8000-0000000006e2',
  /** A draft estimate of tenant A whose stored assessor belongs to another company. */
  inconsistentEstimate: '0a000000-0000-4000-8000-0000000006e3',
  inconsistentEstimateLine: '0a000000-0000-4000-8000-0000000006e4',
  /** A rejected estimate of tenant A with one line. */
  rejectedEstimate: '0a000000-0000-4000-8000-0000000006f1',
  rejectedEstimateLine: '0a000000-0000-4000-8000-0000000006f2',
  /** An estimate of tenant A that is under review. */
  reviewEstimate: '0a000000-0000-4000-8000-0000000006f3',
  reviewEstimateLine: '0a000000-0000-4000-8000-0000000006f4',
  /** An appointment of tenant A whose stored customer belongs to tenant B. */
  appointmentWithForeignCustomer: '0a000000-0000-4000-8000-000000000701',
  /** A payment of the invoice of branch A1 that was recorded on branch A2. */
  legacyPayment: '0a000000-0000-4000-8000-000000000704',
  /** A template of tenant A whose items carry the type the route writes. */
  estimateTemplate: '0a000000-0000-4000-8000-000000000705',
} as const

/**
 * A payment of the invoice that was recorded on another branch.
 *
 * The branch of a payment is bound to the branch of its invoice by the
 * constraint of migration 0143, so the row of another branch is legacy data:
 * a payment that was written before that constraint existed. The constraint is
 * dropped for the seeding and restored afterwards, so the rest of the suite
 * runs against the schema of the repository.
 */
async function seedLegacyPaymentOnAnotherBranch(): Promise<void> {
  const sale = await withoutTenant((tx) =>
    tx.query.sales.findFirst({ columns: { id: true } }),
  )
  if (!sale) throw new Error('The invoice of the test was not created')

  await fixture.pglite.exec(
    'ALTER TABLE "payments" DROP CONSTRAINT "payments_tenant_id_branch_id_sale_id_fkey"',
  )
  try {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.payments).values({
        id: LOCAL.legacyPayment,
        tenantId: IDS.tenantA,
        saleId: sale.id,
        branchId: IDS.branchA2,
        amount: '5.000',
        method: 'cash',
        receivedBy: IDS.ownerA,
      })
    })
  } finally {
    // The constraint is restored without the validation of the rows that
    // already exist: the row of the other branch is legacy data, and the
    // constraint of the repository keeps its force on every row that is
    // written from now on.
    await fixture.pglite.exec(
      'ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_branch_id_sale_id_fkey" FOREIGN KEY ("tenant_id","branch_id","sale_id") REFERENCES "public"."sales"("tenant_id","branch_id","id") ON DELETE no action ON UPDATE no action NOT VALID',
    )
  }
}

/** A dependent row of another tenant that points at the inspection of tenant A. */
async function seedForeignInspectionChildren(): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.inspectionResponses).values({
      id: LOCAL.foreignResponse,
      tenantId: IDS.tenantB,
      inspectionId: IDS.inspectionA,
      checklistItemId: IDS.checklistItemB,
      response: 'ok',
    })
    await tx.insert(schema.inspectionDamageMarks).values({
      id: LOCAL.foreignDamageMark,
      tenantId: IDS.tenantB,
      inspectionId: IDS.inspectionA,
      diagramViewId: IDS.diagramViewB,
      positionX: '10',
      positionY: '20',
      damageType: 'scratch',
      severity: 'minor',
      isPreExisting: false,
    })
    await tx.insert(schema.inspectionPhotos).values({
      id: LOCAL.foreignPhoto,
      tenantId: IDS.tenantB,
      inspectionId: IDS.inspectionA,
      photoUrl: 'https://r2.test/beta-garage/bb/foreign.png',
      caption: 'foreign',
    })
  })
}

/** The dependent rows of the inspection of tenant A, as plain strings. */
async function inspectionChildren(): Promise<string> {
  return withoutTenant(async (tx) => {
    const [responses, marks, photos] = await Promise.all([
      tx
        .select({ id: schema.inspectionResponses.id, tenantId: schema.inspectionResponses.tenantId })
        .from(schema.inspectionResponses),
      tx
        .select({ id: schema.inspectionDamageMarks.id, tenantId: schema.inspectionDamageMarks.tenantId })
        .from(schema.inspectionDamageMarks),
      tx
        .select({ id: schema.inspectionPhotos.id, tenantId: schema.inspectionPhotos.tenantId })
        .from(schema.inspectionPhotos),
    ])
    return JSON.stringify({ responses, marks, photos })
  })
}

/** The rows of the inspection of tenant A. */
async function inspectionRows(): Promise<string> {
  return withoutTenant(async (tx) => {
    const rows = await tx
      .select({ id: schema.vehicleInspections.id })
      .from(schema.vehicleInspections)
    return JSON.stringify(rows)
  })
}

interface EstimateSeed {
  id: string
  status: 'draft' | 'submitted' | 'under_review' | 'rejected'
  customerId?: string | null
  insuranceCompanyId?: string | null
  assessorId?: string | null
  lineId?: string
  estimateNo?: string
}

/** Inserts an estimate of tenant A with one line. */
async function seedEstimate(seed: EstimateSeed): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.insuranceEstimates).values({
      id: seed.id,
      tenantId: IDS.tenantA,
      estimateNo: seed.estimateNo ?? `EST-${seed.id.slice(-4).toUpperCase()}`,
      estimateType: 'insurance',
      customerId: seed.customerId === undefined ? IDS.customerA : seed.customerId,
      vehicleId: IDS.vehicleA,
      warehouseId: IDS.warehouseA1,
      insuranceCompanyId:
        seed.insuranceCompanyId === undefined ? IDS.insuranceCompanyA : seed.insuranceCompanyId,
      assessorId: seed.assessorId === undefined ? IDS.assessorA : seed.assessorId,
      claimNumber: `CLM-${seed.id.slice(-4).toUpperCase()}`,
      status: seed.status,
      revisionNumber: 1,
      createdBy: IDS.ownerA,
    })
    if (seed.lineId) {
      await tx.insert(schema.insuranceEstimateItems).values({
        id: seed.lineId,
        tenantId: IDS.tenantA,
        estimateId: seed.id,
        itemType: 'part',
        itemId: IDS.itemA,
        partName: 'Alpha Shock Absorber',
        quantity: '2.000',
        unitPrice: '45.000',
        originalAmount: '90.000',
        status: 'pending',
        sortOrder: 0,
      })
    }
  })
}

/** The second insurance company of tenant A and its assessor. */
async function seedSecondCompany(): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.insuranceCompanies).values({
      id: LOCAL.insuranceCompanyA2,
      tenantId: IDS.tenantA,
      name: 'Alpha Second Insurance',
      isActive: true,
    })
    await tx.insert(schema.insuranceAssessors).values({
      id: LOCAL.assessorA2,
      tenantId: IDS.tenantA,
      insuranceCompanyId: LOCAL.insuranceCompanyA2,
      name: 'Alpha Second Assessor',
      isActive: true,
    })
  })
}

/**
 * A template of tenant A whose items carry the type the route writes.
 *
 * The template of the shared fixture carries only the identifiers of its
 * items, so the route writes a line without a type and the insert refuses
 * it. This template is complete.
 */
async function seedEstimateTemplate(): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.estimateTemplates).values({
      id: LOCAL.estimateTemplate,
      tenantId: IDS.tenantA,
      name: 'Alpha Complete Template',
      itemsTemplate: [
        {
          itemType: 'part',
          itemId: IDS.itemA,
          partName: 'Alpha Shock Absorber',
          quantity: 2,
          unitPrice: 45,
        },
      ],
      isActive: true,
    })
  })
}

async function seedEstimateOfBranchA2(): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.insuranceEstimates).values({
      id: LOCAL.estimateOfBranchA2,
      tenantId: IDS.tenantA,
      estimateNo: 'EST-SHARED-A2',
      estimateType: 'insurance',
      customerId: IDS.customerA,
      vehicleId: IDS.vehicleA,
      warehouseId: IDS.warehouseA2,
      insuranceCompanyId: IDS.insuranceCompanyA,
      claimNumber: LOCAL.sharedClaimNumber,
      status: 'draft',
      revisionNumber: 1,
      createdBy: IDS.ownerA,
    })
  })
}

/** The number of the estimates of the tenant. */
async function estimateCount(): Promise<number> {
  return withoutTenant(async (tx) => {
    const rows = await tx.select({ id: schema.insuranceEstimates.id }).from(schema.insuranceEstimates)
    return rows.length
  })
}

/**
 * Runs a writer and keeps only the statements of the request itself.
 *
 * The statements of the seeding of the test are not part of the lock order
 * of the writer, so they are dropped before the request runs.
 */
async function recordOnly<T>(run: () => Promise<T>): Promise<T> {
  recordedStatements = []
  return run()
}

function expectEstimateLockedBeforeItsLines(): void {
  const estimateIndex = recordedStatements.findIndex(
    (text) => text.includes('"insurance_estimates"') && /for update/i.test(text),
  )
  const firstEstimateStatement = recordedStatements.findIndex((text) => text.includes('"insurance_estimates"'))
  const firstLineStatement = recordedStatements.findIndex((text) =>
    text.includes('insurance_estimate_items'),
  )

  expect(firstEstimateStatement).toBeGreaterThanOrEqual(0)
  expect(firstLineStatement).toBeGreaterThanOrEqual(0)
  // The first statement that touches the estimate takes the final lock.
  expect(estimateIndex).toBe(firstEstimateStatement)
  // The lines are read after that lock.
  expect(firstLineStatement).toBeGreaterThan(firstEstimateStatement)
}

/** A work order of tenant A with one authorized part and one authorized service. */
async function prepareInvoiceableWorkOrder(): Promise<void> {
  const part = await addPart(
    jsonRequest('http://localhost/api/work-orders/' + IDS.workOrderA1 + '/parts', 'POST', {
      itemId: IDS.itemA,
      quantity: 2,
    }),
    idParams(IDS.workOrderA1),
  )
  expect(part?.status).toBe(200)
  const service = await addService(
    jsonRequest('http://localhost/api/work-orders/' + IDS.workOrderA1 + '/services', 'POST', {
      serviceTypeId: IDS.serviceTypeA,
      hours: 1,
      rate: 10,
    }),
    idParams(IDS.workOrderA1),
  )
  expect(service?.status).toBe(200)
}

/** The state of an invoice and of the work order it belongs to. */
async function invoiceState(): Promise<{
  saleStatus: string | null
  paymentVoidedAt: (string | null)[]
  workOrderStatus: string | null
}> {
  return withoutTenant(async (tx) => {
    const [sale, salePayments, order] = await Promise.all([
      tx.query.sales.findFirst({ columns: { status: true } }),
      tx.query.payments.findMany({
        columns: { voidedAt: true },
        orderBy: (table, { asc }) => [asc(table.id)],
      }),
      tx.query.workOrders.findFirst({
        where: (table, { eq: equals }) => equals(table.id, IDS.workOrderA1),
        columns: { status: true },
      }),
    ])
    return {
      saleStatus: sale?.status ?? null,
      paymentVoidedAt: salePayments.map((payment) => payment.voidedAt?.toISOString() ?? null),
      workOrderStatus: order?.status ?? null,
    }
  })
}

describe('spec 007 slice 1, review round 1', () => {
  beforeAll(async () => {
    fixture = await createTenantReferenceFixture()
    testPool = fixture.pool
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()
    recordStatements()
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (fixture) await fixture.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    recordedStatements = []
    process.env.DATABASE_APP_ROLE = 'app_user'
    await fixture.reseed()
    actAs(companyActorA())
  })

  describe('R1-01: a dependent row of another tenant is never removed by a cascade', () => {
    it('keeps the missing inspection-parent response even when the inspection has foreign children', async () => {
      await seedForeignInspectionChildren()
      const response = await deleteInspection(
        new NextRequest('http://localhost/api/work-orders/mismatched/inspections/mismatched', { method: 'DELETE' }),
        inspectionParams(IDS.workOrderA2, IDS.inspectionA),
      )
      expect(response?.status).toBe(404)
      expect(await inspectionChildren()).toContain(LOCAL.foreignResponse)
    })
    it('refuses to delete an inspection that carries a dependent row of another tenant', async () => {
      await seedForeignInspectionChildren()
      const before = await inspectionChildren()

      const response = await deleteInspection(
        jsonRequest(
          'http://localhost/api/work-orders/' + IDS.workOrderA1 + '/inspections/' + IDS.inspectionA,
          'DELETE',
          {},
        ),
        inspectionParams(IDS.workOrderA1, IDS.inspectionA),
      )

      expect(response?.status).toBe(409)
      // Nothing of the inspection or of its dependent rows is gone.
      expect(await inspectionChildren()).toBe(before)
      expect(await inspectionRows()).toContain(IDS.inspectionA)
    })

    it('refuses a work order deletion that would cascade to foreign inspection children', async () => {
      await seedForeignInspectionChildren()

      // Exercise the cascade configuration named in R1-01. The migrated
      // fixture's work-order FK uses NO ACTION.
      const foreignKey = 'vehicle_inspections_work_order_id_work_orders_id_fk'
      const replaceForeignKey = (action: 'CASCADE' | 'NO ACTION') => fixture.pglite.exec(`
        ALTER TABLE vehicle_inspections DROP CONSTRAINT ${foreignKey};
        ALTER TABLE vehicle_inspections ADD CONSTRAINT ${foreignKey}
          FOREIGN KEY (work_order_id) REFERENCES work_orders(id) ON DELETE ${action};
      `)
      await replaceForeignKey('CASCADE')
      try {
        const before = await inspectionChildren()
        const response = await deleteWorkOrder(
          jsonRequest('http://localhost/api/work-orders/' + IDS.workOrderA1, 'DELETE', {}),
          idParams(IDS.workOrderA1),
        )
        expect(response?.status).toBe(409)
        expect(await inspectionChildren()).toBe(before)
        expect(await inspectionRows()).toContain(IDS.inspectionA)
      } finally {
        await replaceForeignKey('NO ACTION')
      }
    })

    it('deletes an inspection whose dependent rows all belong to the caller', async () => {
      const response = await deleteInspection(
        jsonRequest(
          'http://localhost/api/work-orders/' + IDS.workOrderA1 + '/inspections/' + IDS.inspectionA,
          'DELETE',
          {},
        ),
        inspectionParams(IDS.workOrderA1, IDS.inspectionA),
      )

      expect(response?.status).toBe(200)
      expect(await inspectionRows()).not.toContain(IDS.inspectionA)
    })
  })

  describe('R1-04: the claim number stays unique in the tenant and names no other branch', () => {
    it('refuses a draft claim number change that conflicts with a hidden estimate', async () => {
      await seedEstimateOfBranchA2()
      await seedEstimate({ id: LOCAL.draftEstimate, status: 'draft' })
      actAs(branchActorA())

      const response = await updateEstimate(
        jsonRequest('http://localhost/api/insurance-estimates/' + LOCAL.draftEstimate, 'PUT', {
          claimNumber: LOCAL.sharedClaimNumber,
        }),
        idParams(LOCAL.draftEstimate),
      )

      expect(response?.status).toBe(409)
      expect(await response?.json()).toEqual({ error: 'An estimate with this claim number already exists' })
    })
    it.each([
      ['branch scope', branchActorA],
      ['company scope', companyActorA],
    ])('refuses a claim number of another branch under %s without naming its estimate', async (_scope, actor) => {
      await seedEstimateOfBranchA2()
      await seedSecondCompany()
      actAs(actor())
      const before = await estimateCount()

      const raw = await readRaw(
        await createEstimate(
          jsonRequest('http://localhost/api/insurance-estimates', 'POST', {
            estimateType: 'insurance',
            customerId: IDS.customerA,
            vehicleId: IDS.vehicleA,
            warehouseId: IDS.warehouseA1,
            insuranceCompanyId: IDS.insuranceCompanyA,
            assessorId: IDS.assessorA,
            claimNumber: LOCAL.sharedClaimNumber,
            incidentDate: '2020-06-01',
            incidentDescription: 'Rear-end collision at a traffic light.',
            odometerIn: 12000,
            items: [
              { itemType: 'part', itemId: IDS.itemA, partName: 'Alpha Shock Absorber', quantity: 2, unitPrice: 45 },
            ],
          }),
        ),
      )

      expect(raw.status).toBe(409)
      expect(JSON.parse(raw.body)).toEqual({ error: 'An estimate with this claim number already exists' })
      // The estimate of the other branch is never named.
      expect(raw.body).not.toContain('EST-SHARED-A2')
      expect(raw.body).not.toContain(IDS.branchA2)
      // The uniqueness of the claim number in the tenant is kept.
      expect(await estimateCount()).toBe(before)
    })

    it('refuses a claim number of the same branch and names the estimate of that branch', async () => {
      await seedEstimateOfBranchA2()
      await seedSecondCompany()
      const before = await estimateCount()

      const raw = await readRaw(
        await createEstimate(
          jsonRequest('http://localhost/api/insurance-estimates', 'POST', {
            estimateType: 'insurance',
            customerId: IDS.customerA,
            vehicleId: IDS.vehicleA,
            warehouseId: IDS.warehouseA2,
            insuranceCompanyId: IDS.insuranceCompanyA,
            assessorId: IDS.assessorA,
            claimNumber: LOCAL.sharedClaimNumber,
            incidentDate: '2020-06-01',
            incidentDescription: 'Rear-end collision at a traffic light.',
            odometerIn: 12000,
            items: [
              { itemType: 'part', itemId: IDS.itemA, partName: 'Alpha Shock Absorber', quantity: 2, unitPrice: 45 },
            ],
          }),
        ),
      )

      expect(raw.status).toBe(409)
      expect(raw.body).toContain('EST-SHARED-A2')
      expect(await estimateCount()).toBe(before)
    })
  })

  describe('R1-05: every estimate writer locks the estimate before it reads its lines', () => {
    it('locks the estimate before reading lines for a conversion check', async () => {
      await withoutTenant(async (tx) => {
        await tx.update(schema.insuranceEstimates).set({ status: 'approved' })
          .where(eq(schema.insuranceEstimates.id, IDS.estimateA))
        await tx.update(schema.insuranceEstimateItems).set({ status: 'approved', approvedAmount: '90.000' })
          .where(eq(schema.insuranceEstimateItems.estimateId, IDS.estimateA))
      })
      const response = await recordOnly(() => convertEstimate(
        jsonRequest('http://localhost/api/insurance-estimates/' + IDS.estimateA + '/convert', 'POST', { checkOnly: true }),
        idParams(IDS.estimateA),
      ))
      expect(response?.status).toBe(200)
      expectEstimateLockedBeforeItsLines()
    })
    it('locks the estimate before the lines of a submission', async () => {
      await seedEstimate({ id: LOCAL.draftEstimate, status: 'draft', lineId: LOCAL.draftEstimateLine })

      const response = await recordOnly(() =>
        submitEstimate(
          jsonRequest('http://localhost/api/insurance-estimates/' + LOCAL.draftEstimate + '/submit', 'POST', {}),
          idParams(LOCAL.draftEstimate),
        ),
      )

      expect(response?.status).toBe(200)
      expectEstimateLockedBeforeItsLines()
    })

    it('locks the estimate before the lines of a revision', async () => {
      await seedEstimate({ id: LOCAL.rejectedEstimate, status: 'rejected', lineId: LOCAL.rejectedEstimateLine })

      const response = await recordOnly(() =>
        reviseEstimate(
          jsonRequest('http://localhost/api/insurance-estimates/' + LOCAL.rejectedEstimate + '/revise', 'POST', {
            changeReason: 'New damage',
          }),
          idParams(LOCAL.rejectedEstimate),
        ),
      )

      expect(response?.status).toBe(200)
      expectEstimateLockedBeforeItsLines()
    })

    it('locks the estimate before the lines of a template', async () => {
      await seedEstimate({ id: LOCAL.draftEstimate, status: 'draft', lineId: LOCAL.draftEstimateLine })
      await seedEstimateTemplate()

      const response = await recordOnly(() =>
        applyTemplate(
          jsonRequest('http://localhost/api/insurance-estimates/' + LOCAL.draftEstimate + '/apply-template', 'POST', {
            templateId: LOCAL.estimateTemplate,
          }),
          idParams(LOCAL.draftEstimate),
        ),
      )

      expect(response?.status).toBe(200)
      expectEstimateLockedBeforeItsLines()
    })

    it('locks the estimate before the lines of a new line', async () => {
      await seedEstimate({ id: LOCAL.draftEstimate, status: 'draft', lineId: LOCAL.draftEstimateLine })

      const response = await recordOnly(() =>
        addEstimateItem(
          jsonRequest('http://localhost/api/insurance-estimates/' + LOCAL.draftEstimate + '/items', 'POST', {
            itemType: 'part',
            itemId: IDS.itemA,
            partName: 'Alpha Shock Absorber',
            quantity: '1',
            unitPrice: '45',
          }),
          idParams(LOCAL.draftEstimate),
        ),
      )

      expect(response?.status).toBe(200)
      expectEstimateLockedBeforeItsLines()
    })

    it('locks the estimate before the lines of an edited line', async () => {
      await seedEstimate({ id: LOCAL.draftEstimate, status: 'draft', lineId: LOCAL.draftEstimateLine })

      const response = await recordOnly(() =>
        updateEstimateItem(
          jsonRequest('http://localhost/api/insurance-estimates/' + LOCAL.draftEstimate + '/items', 'PUT', {
            itemId: LOCAL.draftEstimateLine,
            quantity: '3',
          }),
          idParams(LOCAL.draftEstimate),
        ),
      )

      expect(response?.status).toBe(200)
      expectEstimateLockedBeforeItsLines()
    })

    it('locks the estimate before the lines of a removed line', async () => {
      await seedEstimate({ id: LOCAL.draftEstimate, status: 'draft', lineId: LOCAL.draftEstimateLine })
      await withoutTenant(async (tx) => {
        await tx.insert(schema.insuranceEstimateItems).values({
          id: LOCAL.secondLine,
          tenantId: IDS.tenantA,
          estimateId: LOCAL.draftEstimate,
          itemType: 'service',
          serviceTypeId: IDS.serviceTypeA,
          description: 'Alignment',
          hours: '1.000',
          rate: '20.000',
          originalAmount: '20.000',
          status: 'pending',
          sortOrder: 1,
        })
      })

      const response = await recordOnly(() =>
        deleteEstimateItem(
          new NextRequest(
            'http://localhost/api/insurance-estimates/' + LOCAL.draftEstimate + '/items?itemId=' + LOCAL.draftEstimateLine,
            { method: 'DELETE', headers: contractHeaders('absent') },
          ),
          idParams(LOCAL.draftEstimate),
        ),
      )

      expect(response?.status).toBe(200)
      expectEstimateLockedBeforeItsLines()
    })

    it('locks the estimate before the lines of a review', async () => {
      await seedEstimate({ id: LOCAL.reviewEstimate, status: 'submitted', lineId: LOCAL.reviewEstimateLine })

      const response = await recordOnly(() =>
        reviewEstimate(
          jsonRequest('http://localhost/api/insurance-estimates/' + LOCAL.reviewEstimate + '/review', 'PUT', {
            status: 'approved',
            items: [{ id: LOCAL.reviewEstimateLine, status: 'approved' }],
          }),
          idParams(LOCAL.reviewEstimate),
        ),
      )

      expect(response?.status).toBe(200)
      expectEstimateLockedBeforeItsLines()
    })
  })

  describe('R1-09: the payment set of the invoice is verified before the first financial effect', () => {
    it('refuses to cancel an invoiced work order whose invoice carries a payment of another branch', async () => {
      await prepareInvoiceableWorkOrder()
      const invoiced = await createInvoice(
        jsonRequest('http://localhost/api/work-orders/' + IDS.workOrderA1 + '/invoice', 'POST', {
          paymentMethod: 'card',
          paidAmount: 10,
          reference: 'REF-1',
        }),
        idParams(IDS.workOrderA1),
      )
      expect(invoiced?.status).toBe(200)

      // A payment of the invoice that was recorded on another branch: the
      // branch policy hides it from the scoped person, so the cancellation
      // would void the invoice around it.
      await seedLegacyPaymentOnAnotherBranch()
      actAs(branchActorA())
      const before = await invoiceState()

      const response = await updateWorkOrder(
        jsonRequest('http://localhost/api/work-orders/' + IDS.workOrderA1, 'PUT', {
          status: 'cancelled',
          cancellationReason: 'Customer left',
        }),
        idParams(IDS.workOrderA1),
      )

      expect(response?.status).toBe(409)
      // Nothing of the invoice is voided and the work order keeps its state.
      expect(await invoiceState()).toEqual(before)
    })

    it('cancels an invoiced work order whose invoice carries only payments of the scope', async () => {
      await prepareInvoiceableWorkOrder()
      const invoiced = await createInvoice(
        jsonRequest('http://localhost/api/work-orders/' + IDS.workOrderA1 + '/invoice', 'POST', {
          paymentMethod: 'card',
          paidAmount: 10,
          reference: 'REF-1',
        }),
        idParams(IDS.workOrderA1),
      )
      expect(invoiced?.status).toBe(200)
      actAs(branchActorA())

      const response = await updateWorkOrder(
        jsonRequest('http://localhost/api/work-orders/' + IDS.workOrderA1, 'PUT', {
          status: 'cancelled',
          cancellationReason: 'Customer left',
        }),
        idParams(IDS.workOrderA1),
      )

      expect(response?.status).toBe(200)
      const state = await invoiceState()
      expect(state.saleStatus).toBe('void')
      expect(state.paymentVoidedAt).toHaveLength(1)
      expect(state.paymentVoidedAt[0]).not.toBeNull()
      expect(state.workOrderStatus).toBe('cancelled')
    })
  })

  describe('R1-11: the assessor and the insurance company are stored as one pair', () => {
    it('refuses a change of the insurance company that leaves the assessor of another company', async () => {
      await seedSecondCompany()
      await seedEstimate({ id: LOCAL.draftEstimate, status: 'draft', lineId: LOCAL.draftEstimateLine })

      const response = await updateEstimate(
        jsonRequest('http://localhost/api/insurance-estimates/' + LOCAL.draftEstimate, 'PUT', {
          insuranceCompanyId: LOCAL.insuranceCompanyA2,
        }),
        idParams(LOCAL.draftEstimate),
      )

      expect(response?.status).toBe(400)
    })

    it('refuses a change of the assessor that belongs to another company', async () => {
      await seedSecondCompany()
      await seedEstimate({ id: LOCAL.draftEstimate, status: 'draft', lineId: LOCAL.draftEstimateLine })

      const response = await updateEstimate(
        jsonRequest('http://localhost/api/insurance-estimates/' + LOCAL.draftEstimate, 'PUT', {
          assessorId: LOCAL.assessorA2,
        }),
        idParams(LOCAL.draftEstimate),
      )

      expect(response?.status).toBe(400)
    })

    it('accepts a change of the assessor together with the company it belongs to', async () => {
      await seedSecondCompany()
      await seedEstimate({ id: LOCAL.draftEstimate, status: 'draft', lineId: LOCAL.draftEstimateLine })

      const response = await updateEstimate(
        jsonRequest('http://localhost/api/insurance-estimates/' + LOCAL.draftEstimate, 'PUT', {
          assessorId: LOCAL.assessorA2,
          insuranceCompanyId: LOCAL.insuranceCompanyA2,
        }),
        idParams(LOCAL.draftEstimate),
      )

      expect(response?.status).toBe(200)
    })

    it('leaves an unrelated edit of an estimate with an inconsistent pair alone', async () => {
      await seedSecondCompany()
      await seedEstimate({
        id: LOCAL.inconsistentEstimate,
        status: 'draft',
        lineId: LOCAL.inconsistentEstimateLine,
        assessorId: LOCAL.assessorA2,
      })

      const response = await updateEstimate(
        jsonRequest('http://localhost/api/insurance-estimates/' + LOCAL.inconsistentEstimate, 'PUT', {
          insuranceRemarks: 'Inspected on site',
        }),
        idParams(LOCAL.inconsistentEstimate),
      )

      expect(response?.status).toBe(200)
    })
  })

  describe('R1-12: only the value the operation consumes is validated', () => {
    it('accepts an unrelated edit of an estimate whose stored customer is unavailable', async () => {
      await seedEstimate({
        id: LOCAL.submittedEstimate,
        status: 'submitted',
        lineId: LOCAL.submittedEstimateLine,
        customerId: IDS.customerB,
      })

      const response = await updateEstimate(
        jsonRequest('http://localhost/api/insurance-estimates/' + LOCAL.submittedEstimate, 'PUT', {
          insuranceRemarks: 'Inspected on site',
        }),
        idParams(LOCAL.submittedEstimate),
      )

      expect(response?.status).toBe(200)
    })

    it('accepts the replacement of an unavailable stored customer by a valid one', async () => {
      await seedEstimate({
        id: LOCAL.submittedEstimate,
        status: 'submitted',
        lineId: LOCAL.submittedEstimateLine,
        customerId: IDS.customerB,
      })

      const response = await updateEstimate(
        jsonRequest('http://localhost/api/insurance-estimates/' + LOCAL.submittedEstimate, 'PUT', {
          customerId: IDS.customerA,
        }),
        idParams(LOCAL.submittedEstimate),
      )

      expect(response?.status).toBe(200)
    })

    it('refuses the approval of an estimate whose stored customer is unavailable', async () => {
      await seedEstimate({
        id: LOCAL.submittedEstimate,
        status: 'submitted',
        lineId: LOCAL.submittedEstimateLine,
        customerId: IDS.customerB,
      })

      const response = await updateEstimate(
        jsonRequest('http://localhost/api/insurance-estimates/' + LOCAL.submittedEstimate, 'PUT', {
          status: 'approved',
        }),
        idParams(LOCAL.submittedEstimate),
      )

      expect(response?.status).toBe(400)
      expect(mockTriggerNotification).not.toHaveBeenCalled()
    })

    it('refuses the confirmation of an appointment whose stored customer is unavailable', async () => {
      await withoutTenant(async (tx) => {
        await tx.insert(schema.appointments).values({
          id: LOCAL.appointmentWithForeignCustomer,
          tenantId: IDS.tenantA,
          customerId: IDS.customerB,
          vehicleId: IDS.vehicleA,
          serviceTypeId: IDS.serviceTypeA,
          scheduledDate: '2026-12-20',
          scheduledTime: '09:00',
          status: 'scheduled',
          branchId: IDS.branchA1,
        })
      })
      actAs(branchActorA())

      const response = await updateAppointment(
        jsonRequest(
          'http://localhost/api/appointments/' + LOCAL.appointmentWithForeignCustomer,
          'PUT',
          { status: 'confirmed' },
        ),
        idParams(LOCAL.appointmentWithForeignCustomer),
      )

      expect(response?.status).toBe(400)
      expect(mockTriggerNotification).not.toHaveBeenCalled()
    })

    it('confirms an appointment whose stored customer is available', async () => {
      const response = await updateAppointment(
        jsonRequest('http://localhost/api/appointments/' + IDS.appointmentA, 'PUT', { status: 'confirmed' }),
        idParams(IDS.appointmentA),
      )

      expect(response?.status).toBe(200)
      expect(mockTriggerNotification).toHaveBeenCalled()
      const payloads = JSON.stringify(mockTriggerNotification.mock.calls)
      expect(payloads).toContain(IDS.customerA)
      expect(payloads).not.toContain(IDS.customerB)
    })
  })

  describe('R1-13: the target of the operation is resolved before any refusal', () => {
    it('resolves the missing work order before validating an inspection response', async () => {
      const response = await saveResponses(
        jsonRequest('http://localhost/api/work-orders/missing/inspections/missing/responses', 'POST', {}),
        inspectionParams(IDS.missing, IDS.inspectionA),
      )
      expect(response?.status).toBe(404)
    })

    it('resolves a missing estimate before validating a malformed update', async () => {
      const response = await updateEstimate(
        jsonRequest('http://localhost/api/insurance-estimates/missing', 'PUT', { customerId: 'bad-id' }),
        idParams(IDS.missing),
      )
      expect(response?.status).toBe(404)
    })
    it('answers a missing estimate with its own 404, not with the refusal of a reference', async () => {
      const response = await updateEstimate(
        jsonRequest('http://localhost/api/insurance-estimates/' + IDS.missing, 'PUT', {
          customerId: IDS.customerB,
        }),
        idParams(IDS.missing),
      )

      expect(response?.status).toBe(404)
    })

    it('answers a missing estimate with its own 404 for an available reference as well', async () => {
      const response = await updateEstimate(
        jsonRequest('http://localhost/api/insurance-estimates/' + IDS.missing, 'PUT', {
          customerId: IDS.customerA,
        }),
        idParams(IDS.missing),
      )

      expect(response?.status).toBe(404)
    })
  })
})
