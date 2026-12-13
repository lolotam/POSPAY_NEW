/** @jest-environment node */

/**
 * Spec 007, slice 1, review round 3: the four lock-order findings, as real
 * races on PostgreSQL.
 *
 *   CX-R3-02  the upload of an attachment of an estimate against the removal
 *             of an attachment of the same estimate       estimate -> file
 *   CX-R3-03  the removal of an inspection against the upload of a photo of
 *             that inspection                             work order -> inspection
 *   CX-R3-04  the conversion of an estimate against the removal and against
 *             the cancellation of a work order it names   estimate -> work order
 *   CB-R3-03  the invoice of a work order against an update of that work
 *             order                                       work order -> customer
 *   CB-R5-02  the upload of an attachment of an estimate against the upload
 *             of an attachment of the estimate that owns the source of the
 *             bytes                          the source of a reuse never waits
 *   CB-R6-01  the invoice of a work order against a sale of the register
 *             that sells the same item                       counter -> item
 *
 * Why this file is a `*.pg.test.ts` (constitution III, rule K2):
 *
 * PGlite hands the same session to every checkout, so two transactions of a
 * suite run one after the other on one connection. A lock order is only
 * visible when two transactions really interleave: each of the two requests
 * of a case has to hold its first lock while the other one asks for it. The
 * suite runs against a local throwaway PostgreSQL (the connection string is
 * read from the environment variable `TICKETA_PG_URL`, and the suite is
 * skipped when it is not set). It creates its own database, applies the
 * journaled migrations into it and drops it again.
 *
 * The two requests of every case are independent: each one runs on its own
 * connection of the pool, and a barrier tells them when to meet:
 *
 *   - the first request stops right after the statement that took its first
 *     row lock returned (the hook of the pool below), and waits there;
 *   - the second request starts and has to wait for that lock;
 *   - the suite proves that the second request really waits (its backend is
 *     blocked by the first one in `pg_stat_activity`), and only then releases
 *     the first one.
 *
 * With the lock orders of round 3 the second request waits for the FIRST lock
 * of the first request, and both requests end with an answer. With the lock
 * orders of `cea66218` the second request took the other row first, and the
 * release of the first one closed a cycle: PostgreSQL answered one of the
 * two requests with `40P01`, and its route answered `500`.
 *
 * Every case asserts the same three things:
 *
 *   1. the second request really waited for the lock of the first one;
 *   2. no deadlock: the counter of `pg_stat_database` did not move, and no
 *      error the routes logged carries the SQLSTATE `40P01`;
 *   3. both requests ended with a defined answer.
 */

import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { NextRequest } from 'next/server'
import { Pool, type QueryConfig } from 'pg'
import { eq } from 'drizzle-orm'
import { IDS, companyActorA } from '@/lib/db/test-support/tenant-reference-fixtures'
import { readRaw, type RawResponse } from '@/lib/db/test-support/tenant-reference-equivalence'
import { pngBytes } from '@/test-utils/file-fixtures'

let mockPool: Pool

/**
 * The barriers of the suite.
 *
 * The first request of a case stops right after the first statement that
 * matches one of the patterns returned: that statement is the one that took
 * the first row lock of the request. The pid of that backend is the blocker
 * of the second request.
 *
 * A case that runs two requests against two documents of the same branch
 * needs two barriers: each request stops after it locked its own document,
 * and both are released together.
 */
let lockBarriers: Array<{ patterns: RegExp[]; reached: (pid: number) => Promise<void> }> = []

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => mockPool,
  getTenantPool: () => ({
    async connect() {
      const client = await mockPool.connect()
      return {
        release: () => client.release(),
        async query(query: string | QueryConfig, values?: unknown[]) {
          const result = await client.query(query, values)
          const text = typeof query === 'string' ? query : (query.text ?? '')
          const index = lockBarriers.findIndex((barrier) =>
            barrier.patterns.some((pattern) => pattern.test(text)),
          )
          if (index >= 0) {
            const [waiting] = lockBarriers.splice(index, 1)
            const { rows } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
            await waiting.reached(rows[0].pid)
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

jest.mock('@/lib/notifications/auto-trigger', () => ({
  triggerNotification: jest.fn(async () => undefined),
}))

jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditWorkOrderInvoiceIntegrity: jest.fn(),
  auditSaleIntegrity: jest.fn(),
}))

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))

jest.mock('@/lib/ai/calculation-auditor', () => ({
  auditSaleCalculation: jest.fn(),
}))

// The objects of the bucket of the test.
const mockObjectStore = new Map<string, Buffer>()

jest.mock('@/lib/files/r2', () => ({
  uploadToR2: jest.fn(async (key: string, buffer: Buffer) => {
    mockObjectStore.set(key, buffer)
    return 'https://r2.test/' + key
  }),
  deleteFromR2: jest.fn(async (key: string) => {
    mockObjectStore.delete(key)
    return true
  }),
  getFromR2: jest.fn(async () => null),
  existsInR2: jest.fn(async (key: string) => mockObjectStore.has(key)),
  listByPrefix: jest.fn(async () => []),
  deleteManyFromR2: jest.fn(async () => 0),
  cdnUrl: jest.fn((key: string) => 'https://r2.test/' + key),
  keyFromUrl: jest.fn((url: string) =>
    url.startsWith('https://r2.test/') ? url.slice('https://r2.test/'.length) : null,
  ),
  isR2PublicUrlConfigured: jest.fn(() => true),
}))

// The thumbnail is optional for the cases, and its native module (`sharp`) is
// not built for the container that runs the suite: the module is stubbed so
// the import of the barrel of the files does not need the binary.
jest.mock('@/lib/files/thumbnail', () => ({
  generateThumbnail: jest.fn(async () => null),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { logError } from '@/lib/ai/error-logger'
import { withoutTenant } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { computeFileHash } from '@/lib/files'
import {
  POST as uploadAttachment,
  DELETE as deleteAttachment,
} from '@/app/api/insurance-estimates/[id]/attachments/route'
import { POST as convertEstimate } from '@/app/api/insurance-estimates/[id]/convert/route'
import { DELETE as deleteEstimate } from '@/app/api/insurance-estimates/[id]/route'
import { POST as linkAttachments } from '@/app/api/insurance-estimates/[id]/attachments/link/route'
import { DELETE as deleteInspection } from '@/app/api/work-orders/[id]/inspections/[inspectionId]/route'
import { POST as uploadPhoto } from '@/app/api/work-orders/[id]/inspections/[inspectionId]/photos/route'
import { PUT as updateWorkOrder, DELETE as deleteWorkOrder } from '@/app/api/work-orders/[id]/route'
import { POST as createInvoice } from '@/app/api/work-orders/[id]/invoice/route'
import { POST as createSale } from '@/app/api/sales/route'
import { PUT as updateAppointment } from '@/app/api/appointments/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const mockLogError = logError as jest.Mock

const testPgUrl = process.env.TICKETA_PG_URL
const describeIf = testPgUrl ? describe : describe.skip

/** The bytes every upload of the suite carries, and their hash. */
const UPLOAD_BYTES = Buffer.from(pngBytes())
const UPLOAD_HASH = computeFileHash(UPLOAD_BYTES)

/**
 * The bytes of the second upload of the suite: the same picture with one
 * byte more, so the two uploads carry different hashes and neither of them
 * is a duplicate of the other.
 */
const UPLOAD_BYTES_SECOND = Buffer.from(new Uint8Array([...UPLOAD_BYTES, 0x00]))
const UPLOAD_HASH_SECOND = computeFileHash(UPLOAD_BYTES_SECOND)

/** The estimate and the attachment of the case of the attachments. */
const ESTIMATE_ATTACHMENT = '0c000000-0000-4000-8000-0000000000a1'
const ATTACHMENT = '0c000000-0000-4000-8000-0000000000a2'
const ATTACHMENT_KEY = 'alpha-garage/lock-order/attachment.png'
const ATTACHMENT_URL = 'https://r2.test/' + ATTACHMENT_KEY

/** The work order and the inspection of the case of the inspection. */
const WORK_ORDER_INSPECTION = '0c000000-0000-4000-8000-0000000000b1'
const INSPECTION = '0c000000-0000-4000-8000-0000000000b2'

/** The estimate, its lines and the work order of the case of the conversion. */
const ESTIMATE_CONVERT = '0c000000-0000-4000-8000-0000000000c1'
const WORK_ORDER_LINKED = '0c000000-0000-4000-8000-0000000000c2'
const LINE_CONVERTED = '0c000000-0000-4000-8000-0000000000c3'
const LINE_ELIGIBLE = '0c000000-0000-4000-8000-0000000000c4'
const LINE_REJECTED = '0c000000-0000-4000-8000-0000000000c5'

/** The work order and its lines of the case of the invoice. */
const WORK_ORDER_INVOICE = '0c000000-0000-4000-8000-0000000000d1'
const SERVICE_LINE = '0c000000-0000-4000-8000-0000000000d2'
const PART_LINE = '0c000000-0000-4000-8000-0000000000d3'

/**
 * The work order, its service line and the appointment that is linked to
 * it: the pair the invoice of a work order and the update of an
 * appointment both take a lock on.
 */
const WORK_ORDER_APPOINTMENT = '0c000000-0000-4000-8000-0000000000f1'
const SERVICE_LINE_APPOINTMENT = '0c000000-0000-4000-8000-0000000000f2'
const APPOINTMENT_INVOICE = '0c000000-0000-4000-8000-0000000000f3'

/**
 * The two estimates of the case of the de-duplication: the one that receives
 * the upload, and the one that owns the source of the bytes.
 */
const ESTIMATE_DEDUP_TARGET = '0c000000-0000-4000-8000-0000000000e1'
const ESTIMATE_DEDUP_SOURCE = '0c000000-0000-4000-8000-0000000000e2'
const FILE_DEDUP_SOURCE = '0c000000-0000-4000-8000-0000000000e3'

/**
 * The two estimates of the case of the cross-estimate upload, and the file
 * row of each one: the bytes of the upload of the first estimate are only
 * on the second one, and the bytes of the upload of the second estimate are
 * only on the first one.
 */
const ESTIMATE_CROSS_FIRST = '0c000000-0000-4000-8000-000000000101'
const ESTIMATE_CROSS_SECOND = '0c000000-0000-4000-8000-000000000102'
const FILE_CROSS_FIRST = '0c000000-0000-4000-8000-000000000103'
const FILE_CROSS_SECOND = '0c000000-0000-4000-8000-000000000104'

/**
 * The estimate that receives the link, the work order, the inspection and the
 * file row of the case of the link.
 */
const ESTIMATE_LINK = '0c000000-0000-4000-8000-0000000000e4'
const WORK_ORDER_LINK_SOURCE = '0c000000-0000-4000-8000-0000000000e5'
const INSPECTION_LINK_SOURCE = '0c000000-0000-4000-8000-0000000000e6'
const FILE_INSPECTION_SOURCE = '0c000000-0000-4000-8000-0000000000e7'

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
 * The company of the suite: one tenant with two branches, the master data
 * every case consumes, and the stock of the item of branch A1.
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
      ('0c000000-0000-4000-8000-0000000002a1', '${IDS.tenantA}', '${IDS.branchUserA}', NULL, '${IDS.branchA1}')`,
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
      ('0c000000-0000-4000-8000-0000000003a1', '${IDS.tenantA}', '${IDS.warehouseA1}', '${IDS.itemA}', '100.000', '0.000')`,
  )
  await pool.query(
    `INSERT INTO insurance_companies (id, tenant_id, name, is_active) VALUES
      ('${IDS.insuranceCompanyA}', '${IDS.tenantA}', 'Alpha Insurance', true)`,
  )
}

describeIf('the lock order of two requests that share a row (PostgreSQL)', () => {
  let adminPool: Pool
  let databaseName: string | undefined

  beforeAll(async () => {
    const url = new URL(testPgUrl!)
    adminPool = new Pool({ connectionString: url.toString() })
    const name = 'qa_ticket_a_lock_order_' + randomUUID().replaceAll('-', '')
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
    mockObjectStore.clear()
    mockAuthWithCompany.mockResolvedValue(companyActorA())
    mockResolveUserIdRequired.mockResolvedValue(IDS.ownerA)
    lockBarriers = []
    await resetDocuments()
  })

  /**
   * Empties every document of the company and restores the values the cases
   * consume, so every case starts from the same rows.
   */
  async function resetDocuments(): Promise<void> {
    await withoutTenant(async (tx) => {
      await tx.update(schema.workOrders).set({ saleId: null })
      await tx.delete(schema.saleItems)
      await tx.delete(schema.payments)
      await tx.delete(schema.customerCreditTransactions)
      await tx.delete(schema.sales)
      await tx.delete(schema.stockMovements)
      await tx.delete(schema.workOrderAssignmentHistory)
      await tx.delete(schema.workOrderServices)
      await tx.delete(schema.workOrderParts)
      await tx.delete(schema.inspectionPhotos)
      await tx.delete(schema.inspectionDamageMarks)
      await tx.delete(schema.inspectionResponses)
      await tx.delete(schema.vehicleInspections)
      await tx.delete(schema.files)
      await tx.delete(schema.insuranceEstimateItems)
      await tx.delete(schema.insuranceEstimates)
      await tx.delete(schema.appointments)
      await tx.delete(schema.workOrders)
      await tx.delete(schema.documentCounters)
      await tx
        .update(schema.warehouseStock)
        .set({ currentStock: '100.000' })
        .where(eq(schema.warehouseStock.warehouseId, IDS.warehouseA1))
      await tx
        .update(schema.customers)
        .set({ balance: '100.000' })
        .where(eq(schema.customers.id, IDS.customerA))
    })
  }

  /** The estimate of the attachment case, with one attachment of the bytes of the upload. */
  async function seedAttachmentCase(): Promise<void> {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.insuranceEstimates).values({
        id: ESTIMATE_ATTACHMENT,
        tenantId: IDS.tenantA,
        estimateNo: 'EST-LOCK-ATTACH',
        estimateType: 'insurance',
        customerId: IDS.customerA,
        vehicleId: IDS.vehicleA,
        warehouseId: IDS.warehouseA1,
        insuranceCompanyId: IDS.insuranceCompanyA,
        policyNumber: 'POL-LOCK-ATTACH',
        claimNumber: 'CLM-LOCK-ATTACH',
        status: 'draft',
        createdBy: IDS.ownerA,
        workOrderId: null,
        workOrderIds: [],
        holdStock: false,
      })
      await tx.insert(schema.files).values({
        id: ATTACHMENT,
        tenantId: IDS.tenantA,
        fileName: 'photo.png',
        fileUrl: ATTACHMENT_URL,
        fileSize: UPLOAD_BYTES.length,
        fileType: 'image/png',
        contentHash: UPLOAD_HASH,
        isPrivate: false,
        isFolder: false,
        attachedToType: 'estimate',
        attachedToId: ESTIMATE_ATTACHMENT,
        branchId: IDS.branchA1,
        uploadedBy: IDS.ownerA,
      })
    })
    mockObjectStore.set(ATTACHMENT_KEY, UPLOAD_BYTES)
  }

  /** A draft work order with a draft inspection. */
  async function seedInspectionCase(): Promise<void> {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.workOrders).values({
        id: WORK_ORDER_INSPECTION,
        tenantId: IDS.tenantA,
        orderNo: 'WO-LOCK-INSPECTION',
        customerId: IDS.customerA,
        vehicleId: IDS.vehicleA,
        warehouseId: IDS.warehouseA1,
        branchId: IDS.branchA1,
        status: 'draft',
        createdBy: IDS.ownerA,
      })
      await tx.insert(schema.vehicleInspections).values({
        id: INSPECTION,
        tenantId: IDS.tenantA,
        workOrderId: WORK_ORDER_INSPECTION,
        vehicleId: IDS.vehicleA,
        inspectionType: 'check_in',
        status: 'draft',
      })
    })
  }

  /**
   * An estimate that was converted once: one line is converted to the linked
   * work order, one approved line is still to convert, and one line was
   * rejected.
   */
  async function seedConversionCase(): Promise<void> {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.workOrders).values({
        id: WORK_ORDER_LINKED,
        tenantId: IDS.tenantA,
        orderNo: 'WO-LOCK-LINKED',
        customerId: IDS.customerA,
        vehicleId: IDS.vehicleA,
        warehouseId: IDS.warehouseA1,
        branchId: IDS.branchA1,
        status: 'draft',
        createdBy: IDS.ownerA,
      })
      await tx.insert(schema.insuranceEstimates).values({
        id: ESTIMATE_CONVERT,
        tenantId: IDS.tenantA,
        estimateNo: 'EST-LOCK-CONVERT',
        estimateType: 'insurance',
        customerId: IDS.customerA,
        vehicleId: IDS.vehicleA,
        warehouseId: IDS.warehouseA1,
        insuranceCompanyId: IDS.insuranceCompanyA,
        policyNumber: 'POL-LOCK-CONVERT',
        claimNumber: 'CLM-LOCK-CONVERT',
        status: 'work_order_created',
        revisionNumber: 1,
        originalSubtotal: '180.000',
        originalTaxAmount: '0.000',
        originalTotal: '180.000',
        approvedSubtotal: '135.000',
        approvedTaxAmount: '0.000',
        approvedTotal: '135.000',
        createdBy: IDS.ownerA,
        workOrderId: WORK_ORDER_LINKED,
        workOrderIds: [WORK_ORDER_LINKED],
        holdStock: false,
      })
      await tx.insert(schema.insuranceEstimateItems).values([
        {
          id: LINE_CONVERTED,
          tenantId: IDS.tenantA,
          estimateId: ESTIMATE_CONVERT,
          itemType: 'part',
          itemId: IDS.itemA,
          partName: 'Alpha Shock Absorber',
          quantity: '1.000',
          unitPrice: '45.000',
          originalAmount: '45.000',
          approvedAmount: '45.000',
          status: 'approved',
          convertedToWorkOrderId: WORK_ORDER_LINKED,
          sortOrder: 0,
        },
        {
          id: LINE_ELIGIBLE,
          tenantId: IDS.tenantA,
          estimateId: ESTIMATE_CONVERT,
          itemType: 'part',
          itemId: IDS.itemA,
          partName: 'Alpha Shock Absorber',
          quantity: '2.000',
          unitPrice: '45.000',
          originalAmount: '90.000',
          approvedAmount: '90.000',
          status: 'approved',
          convertedToWorkOrderId: null,
          sortOrder: 1,
        },
        {
          id: LINE_REJECTED,
          tenantId: IDS.tenantA,
          estimateId: ESTIMATE_CONVERT,
          itemType: 'part',
          itemId: IDS.itemA,
          partName: 'Alpha Shock Absorber',
          quantity: '1.000',
          unitPrice: '45.000',
          originalAmount: '45.000',
          approvedAmount: null,
          status: 'rejected',
          convertedToWorkOrderId: null,
          sortOrder: 2,
        },
      ])
    })
  }

  /** A draft work order with one service and one part, and a customer with credit. */
  async function seedInvoiceCase(): Promise<void> {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.workOrders).values({
        id: WORK_ORDER_INVOICE,
        tenantId: IDS.tenantA,
        orderNo: 'WO-LOCK-INVOICE',
        customerId: IDS.customerA,
        vehicleId: IDS.vehicleA,
        warehouseId: IDS.warehouseA1,
        branchId: IDS.branchA1,
        status: 'draft',
        createdBy: IDS.ownerA,
        subtotal: '100.000',
        taxAmount: '0.000',
        total: '100.000',
      })
      await tx.insert(schema.workOrderServices).values({
        id: SERVICE_LINE,
        tenantId: IDS.tenantA,
        workOrderId: WORK_ORDER_INVOICE,
        serviceTypeId: IDS.serviceTypeA,
        description: 'Alpha Alignment',
        hours: '1.00',
        rate: '10.000',
        amount: '10.000',
      })
      await tx.insert(schema.workOrderParts).values({
        id: PART_LINE,
        tenantId: IDS.tenantA,
        workOrderId: WORK_ORDER_INVOICE,
        itemId: IDS.itemA,
        quantity: '2.000',
        unitPrice: '45.000',
        total: '90.000',
      })
    })
  }

  /**
   * A draft work order with one service and the appointment that is
   * linked to it.
   *
   * The invoice of the work order completes the linked appointment, and
   * the update of the appointment consults the status of the linked work
   * order: the two requests take a lock on both rows of the pair.
   */
  async function seedAppointmentInvoiceCase(): Promise<void> {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.workOrders).values({
        id: WORK_ORDER_APPOINTMENT,
        tenantId: IDS.tenantA,
        orderNo: 'WO-LOCK-APPOINTMENT',
        customerId: IDS.customerA,
        vehicleId: IDS.vehicleA,
        warehouseId: IDS.warehouseA1,
        branchId: IDS.branchA1,
        status: 'draft',
        createdBy: IDS.ownerA,
        subtotal: '100.000',
        taxAmount: '0.000',
        total: '100.000',
      })
      await tx.insert(schema.workOrderServices).values({
        id: SERVICE_LINE_APPOINTMENT,
        tenantId: IDS.tenantA,
        workOrderId: WORK_ORDER_APPOINTMENT,
        serviceTypeId: IDS.serviceTypeA,
        description: 'Alpha Alignment',
        hours: '1.00',
        rate: '100.000',
        amount: '100.000',
      })
      await tx.insert(schema.appointments).values({
        id: APPOINTMENT_INVOICE,
        tenantId: IDS.tenantA,
        customerId: IDS.customerA,
        vehicleId: IDS.vehicleA,
        serviceTypeId: IDS.serviceTypeA,
        scheduledDate: '2026-12-20',
        scheduledTime: '09:00',
        durationMinutes: 60,
        status: 'arrived',
        workOrderId: WORK_ORDER_APPOINTMENT,
        branchId: IDS.branchA1,
      })
    })
  }

  /**
   * Two draft estimates and the file row that holds the bytes of the upload
   * on the second one: the source of a de-duplication.
   *
   * The row carries the stamp of its branch, but an estimate reaches its
   * branch through its stock location, so the stamp of an estimate that is
   * not a link is never authoritative: the source of the bytes is decided by
   * the estimate that owns it.
   */
  async function seedDedupSourceCase(): Promise<void> {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.insuranceEstimates).values([
        {
          id: ESTIMATE_DEDUP_TARGET,
          tenantId: IDS.tenantA,
          estimateNo: 'EST-LOCK-DEDUP-TARGET',
          estimateType: 'insurance',
          customerId: IDS.customerA,
          vehicleId: IDS.vehicleA,
          warehouseId: IDS.warehouseA1,
          insuranceCompanyId: IDS.insuranceCompanyA,
          status: 'draft',
          createdBy: IDS.ownerA,
          workOrderId: null,
          workOrderIds: [],
          holdStock: false,
        },
        {
          id: ESTIMATE_DEDUP_SOURCE,
          tenantId: IDS.tenantA,
          estimateNo: 'EST-LOCK-DEDUP-SOURCE',
          estimateType: 'insurance',
          customerId: IDS.customerA,
          vehicleId: IDS.vehicleA,
          warehouseId: IDS.warehouseA1,
          insuranceCompanyId: IDS.insuranceCompanyA,
          status: 'draft',
          createdBy: IDS.ownerA,
          workOrderId: null,
          workOrderIds: [],
          holdStock: false,
        },
      ])
      await tx.insert(schema.files).values({
        id: FILE_DEDUP_SOURCE,
        tenantId: IDS.tenantA,
        fileName: 'photo.png',
        fileUrl: ATTACHMENT_URL,
        fileSize: UPLOAD_BYTES.length,
        fileType: 'image/png',
        contentHash: UPLOAD_HASH,
        isPrivate: false,
        isFolder: false,
        attachedToType: 'estimate',
        attachedToId: ESTIMATE_DEDUP_SOURCE,
        branchId: IDS.branchA1,
        uploadedBy: IDS.ownerA,
      })
    })
    mockObjectStore.set(ATTACHMENT_KEY, UPLOAD_BYTES)
  }

  /**
   * The two estimates of the case of the cross-estimate upload, and the file
   * row of each one.
   *
   * The bytes of the upload of the first estimate are only on the second
   * estimate, and the bytes of the upload of the second estimate are only on
   * the first one: every upload looks for the bytes it carries on the
   * estimate of the OTHER request, and the lock of that estimate is the lock
   * the two requests meet on.
   */
  async function seedCrossEstimateCase(): Promise<void> {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.insuranceEstimates).values([
        {
          id: ESTIMATE_CROSS_FIRST,
          tenantId: IDS.tenantA,
          estimateNo: 'EST-LOCK-CROSS-FIRST',
          estimateType: 'insurance',
          customerId: IDS.customerA,
          vehicleId: IDS.vehicleA,
          warehouseId: IDS.warehouseA1,
          insuranceCompanyId: IDS.insuranceCompanyA,
          status: 'draft',
          createdBy: IDS.ownerA,
          workOrderId: null,
          workOrderIds: [],
          holdStock: false,
        },
        {
          id: ESTIMATE_CROSS_SECOND,
          tenantId: IDS.tenantA,
          estimateNo: 'EST-LOCK-CROSS-SECOND',
          estimateType: 'insurance',
          customerId: IDS.customerA,
          vehicleId: IDS.vehicleA,
          warehouseId: IDS.warehouseA1,
          insuranceCompanyId: IDS.insuranceCompanyA,
          status: 'draft',
          createdBy: IDS.ownerA,
          workOrderId: null,
          workOrderIds: [],
          holdStock: false,
        },
      ])
      await tx.insert(schema.files).values([
        {
          id: FILE_CROSS_FIRST,
          tenantId: IDS.tenantA,
          fileName: 'photo.png',
          fileUrl: ATTACHMENT_URL,
          fileSize: UPLOAD_BYTES_SECOND.length,
          fileType: 'image/png',
          // The bytes of the SECOND upload: the first estimate holds the
          // source of the second request, and not its own bytes.
          contentHash: UPLOAD_HASH_SECOND,
          isPrivate: false,
          isFolder: false,
          attachedToType: 'estimate',
          attachedToId: ESTIMATE_CROSS_FIRST,
          branchId: IDS.branchA1,
          uploadedBy: IDS.ownerA,
        },
        {
          id: FILE_CROSS_SECOND,
          tenantId: IDS.tenantA,
          fileName: 'photo.png',
          fileUrl: ATTACHMENT_URL,
          fileSize: UPLOAD_BYTES.length,
          fileType: 'image/png',
          // The bytes of the FIRST upload.
          contentHash: UPLOAD_HASH,
          isPrivate: false,
          isFolder: false,
          attachedToType: 'estimate',
          attachedToId: ESTIMATE_CROSS_SECOND,
          branchId: IDS.branchA1,
          uploadedBy: IDS.ownerA,
        },
      ])
    })
    mockObjectStore.set(ATTACHMENT_KEY, UPLOAD_BYTES)
  }

  /**
   * A draft estimate that receives the link, a draft work order with a draft
   * inspection, and the file row of that inspection.
   *
   * The row carries no stamp of a branch: it was written before the stamp was
   * introduced, so the branch of the row is the branch of its parent
   * document, and the parent of the row is the inspection.
   */
  async function seedLinkSourceCase(): Promise<void> {
    await withoutTenant(async (tx) => {
      await tx.insert(schema.insuranceEstimates).values({
        id: ESTIMATE_LINK,
        tenantId: IDS.tenantA,
        estimateNo: 'EST-LOCK-LINK',
        estimateType: 'insurance',
        customerId: IDS.customerA,
        vehicleId: IDS.vehicleA,
        warehouseId: IDS.warehouseA1,
        insuranceCompanyId: IDS.insuranceCompanyA,
        status: 'draft',
        createdBy: IDS.ownerA,
        workOrderId: null,
        workOrderIds: [],
        holdStock: false,
      })
      await tx.insert(schema.workOrders).values({
        id: WORK_ORDER_LINK_SOURCE,
        tenantId: IDS.tenantA,
        orderNo: 'WO-LOCK-LINK-SOURCE',
        customerId: IDS.customerA,
        vehicleId: IDS.vehicleA,
        warehouseId: IDS.warehouseA1,
        branchId: IDS.branchA1,
        status: 'draft',
        createdBy: IDS.ownerA,
      })
      await tx.insert(schema.vehicleInspections).values({
        id: INSPECTION_LINK_SOURCE,
        tenantId: IDS.tenantA,
        workOrderId: WORK_ORDER_LINK_SOURCE,
        vehicleId: IDS.vehicleA,
        inspectionType: 'check_in',
        status: 'draft',
      })
      await tx.insert(schema.files).values({
        id: FILE_INSPECTION_SOURCE,
        tenantId: IDS.tenantA,
        fileName: 'photo.png',
        fileUrl: ATTACHMENT_URL,
        fileSize: UPLOAD_BYTES.length,
        fileType: 'image/png',
        contentHash: UPLOAD_HASH,
        isPrivate: false,
        isFolder: false,
        attachedToType: 'inspection',
        attachedToId: INSPECTION_LINK_SOURCE,
        branchId: null,
        uploadedBy: IDS.ownerA,
      })
    })
    mockObjectStore.set(ATTACHMENT_KEY, UPLOAD_BYTES)
  }

  function idParams(id: string): { params: Promise<{ id: string }> } {
    return { params: Promise.resolve({ id }) }
  }

  function pairParams(workOrderId: string, inspectionId: string): { params: Promise<{ id: string; inspectionId: string }> } {
    return { params: Promise.resolve({ id: workOrderId, inspectionId }) }
  }

  function jsonRequest(url: string, method: string, body: Record<string, unknown>): NextRequest {
    return new NextRequest(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  }

  function uploadRequest(url: string, bytes: Buffer<ArrayBuffer> = UPLOAD_BYTES): NextRequest {
    const form = new FormData()
    form.append('file', new File([bytes], 'photo.png', { type: 'image/png' }))
    return new NextRequest(url, { method: 'POST', body: form })
  }

  function estimateUrl(id: string): string {
    return 'http://localhost/api/insurance-estimates/' + id
  }

  function workOrderUrl(id: string): string {
    return 'http://localhost/api/work-orders/' + id
  }

  function appointmentUrl(id: string): string {
    return 'http://localhost/api/appointments/' + id
  }

  function salesUrl(): string {
    return 'http://localhost/api/sales'
  }

  /** The number of deadlocks PostgreSQL detected in the database of the suite. */
  async function deadlockCount(): Promise<number> {
    const { rows } = await adminPool.query<{ deadlocks: string }>(
      'SELECT deadlocks FROM pg_stat_database WHERE datname = $1',
      [databaseName],
    )
    return Number(rows[0]?.deadlocks ?? 0)
  }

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
    throw new Error('The second request never waited for the lock of the first one')
  }

  /**
   * Runs two requests against each other.
   *
   * The first request stops right after the first statement that matches one
   * of `afterLock` returned, and waits there. The second request starts, has
   * to wait for the lock of the first one, and the first one is released as
   * soon as that wait is proved.
   */
  async function runRace(options: {
    afterLock: RegExp[]
    first: () => Promise<Response | undefined>
    second: () => Promise<Response | undefined>
  }): Promise<{ first: RawResponse; second: RawResponse }> {
    const locked = Promise.withResolvers<number>()
    const resume = Promise.withResolvers<void>()
    lockBarriers = [
      {
        patterns: options.afterLock,
        reached: async (pid) => {
          locked.resolve(pid)
          await resume.promise
        },
      },
    ]

    const first = options.first()
    let second: Promise<Response | undefined> | undefined
    try {
      const blocker = await Promise.race([
        locked.promise,
        first.then((response) => {
          throw new Error('The first request answered before it took the lock of the barrier: ' + response?.status)
        }),
      ])
      second = options.second()
      await waitForBlockedBackend(blocker)
    } finally {
      lockBarriers = []
      resume.resolve()
      await Promise.allSettled(second ? [first, second] : [first])
    }

    return { first: await readRaw(await first), second: await readRaw(await second!) }
  }

  /**
   * Runs two requests that write on two documents of the same branch.
   *
   * Each request stops right after it locked its own document (the hook of
   * the pool above), and both are released together: the two requests then
   * meet on the locks of the REUSE SOURCE, because each one looks for the
   * bytes it uploads on the document of the other one.
   *
   * The lock of a reuse source never waits: a source another transaction
   * holds is not a source, and the bytes are stored again. With the locks
   * of the reuse source waiting, the two requests close a cycle, and
   * PostgreSQL answers one of them with `40P01` and its route with `500`.
   */
  async function runCrossDocumentRace(options: {
    afterLock: RegExp[]
    first: () => Promise<Response | undefined>
    second: () => Promise<Response | undefined>
  }): Promise<{ first: RawResponse; second: RawResponse }> {
    const firstLocked = Promise.withResolvers<void>()
    const secondLocked = Promise.withResolvers<void>()
    const releaseFirst = Promise.withResolvers<void>()
    const releaseSecond = Promise.withResolvers<void>()

    lockBarriers = [
      {
        patterns: options.afterLock,
        reached: async () => {
          firstLocked.resolve()
          await releaseFirst.promise
        },
      },
    ]
    const first = options.first()

    let second: Promise<Response | undefined> | undefined
    try {
      await Promise.race([
        firstLocked.promise,
        first.then((response) => {
          throw new Error('The first request answered before it took the lock of the barrier: ' + response?.status)
        }),
      ])

      // The second request stops after it locked its own document too: the two
      // requests hold two different documents at the same time.
      lockBarriers = [
        {
          patterns: options.afterLock,
          reached: async () => {
            secondLocked.resolve()
            await releaseSecond.promise
          },
        },
      ]
      second = options.second()
      await Promise.race([
        secondLocked.promise,
        second.then((response) => {
          throw new Error('The second request answered before it took the lock of the barrier: ' + response?.status)
        }),
      ])
    } finally {
      lockBarriers = []
      // Both requests go on together: each one asks for the document of the
      // other one, and the two asks are the cycle when the locks wait.
      releaseFirst.resolve()
      releaseSecond.resolve()
      await Promise.allSettled(second ? [first, second] : [first])
    }

    return { first: await readRaw(await first), second: await readRaw(await second!) }
  }

  /** The SQLSTATEs of an error and of the errors that caused it. */
  function sqlStatesOf(error: unknown): string[] {
    const states: string[] = []
    let current: unknown = error
    for (let depth = 0; depth < 5 && current !== null && typeof current === 'object'; depth++) {
      const record = current as { code?: unknown; cause?: unknown }
      if (typeof record.code === 'string') states.push(record.code)
      current = record.cause
    }
    return states
  }

  /**
   * The proof that PostgreSQL detected no deadlock: the counter of the
   * database did not move, and no error a route logged carries 40P01.
   */
  async function expectNoDeadlock(before: number): Promise<void> {
    const states = mockLogError.mock.calls.flatMap((call: unknown[]) => sqlStatesOf(call[1]))
    expect(states).not.toContain('40P01')
    expect(await deadlockCount()).toBe(before)
  }

  /** The work orders, the estimate and its lines after a conversion. */
  async function conversionState(): Promise<{
    orders: Array<{ id: string; status: string | null }>
    estimate: { status: string | null; workOrderId: string | null; workOrderIds: string[] | null } | undefined
    lines: Array<{ id: string; convertedToWorkOrderId: string | null }>
  }> {
    return withoutTenant(async (tx) => {
      const orders = await tx
        .select({ id: schema.workOrders.id, status: schema.workOrders.status })
        .from(schema.workOrders)
      const estimate = await tx.query.insuranceEstimates.findFirst({
        where: (table, { eq: equals }) => equals(table.id, ESTIMATE_CONVERT),
        columns: { status: true, workOrderId: true, workOrderIds: true },
      })
      const lines = await tx
        .select({
          id: schema.insuranceEstimateItems.id,
          convertedToWorkOrderId: schema.insuranceEstimateItems.convertedToWorkOrderId,
        })
        .from(schema.insuranceEstimateItems)
        .where(eq(schema.insuranceEstimateItems.estimateId, ESTIMATE_CONVERT))
      return { orders, estimate, lines: [...lines].sort((a, b) => a.id.localeCompare(b.id)) }
    })
  }

  function convertedTo(state: Awaited<ReturnType<typeof conversionState>>, lineId: string): string | null {
    return state.lines.find((line) => line.id === lineId)?.convertedToWorkOrderId ?? null
  }

  describe('CX-R3-02: the estimate is locked before the row of the file', () => {
    it('an attachment upload against the removal of an attachment of the same estimate', async () => {
      await seedAttachmentCase()
      const deadlocksBefore = await deadlockCount()

      const { first: uploaded, second: removed } = await runRace({
        // The upload locks the estimate at its first read.
        afterLock: [/from "insurance_estimates"[\s\S]*for update/i],
        first: () =>
          uploadAttachment(
            uploadRequest(estimateUrl(ESTIMATE_ATTACHMENT) + '/attachments'),
            idParams(ESTIMATE_ATTACHMENT),
          ),
        second: () =>
          deleteAttachment(
            new NextRequest(estimateUrl(ESTIMATE_ATTACHMENT) + '/attachments?attachmentId=' + ATTACHMENT, {
              method: 'DELETE',
            }),
            idParams(ESTIMATE_ATTACHMENT),
          ),
      })

      await expectNoDeadlock(deadlocksBefore)

      // The upload held the estimate, found the attachment that is already
      // there, and refused the duplicate.
      expect(uploaded.status).toBe(409)
      expect(JSON.parse(uploaded.body)).toMatchObject({ duplicate: true })

      // The removal waited for the estimate the upload held, and removed the
      // row and its object after the upload committed.
      expect(removed.status).toBe(200)
      expect(JSON.parse(removed.body)).toEqual({ success: true })

      const rows = await withoutTenant((tx) => tx.select({ id: schema.files.id }).from(schema.files))
      expect(rows).toHaveLength(0)
      expect(mockObjectStore.has(ATTACHMENT_KEY)).toBe(false)
    }, 60_000)
  })

  describe('CX-R3-03: the work order is locked before the inspection', () => {
    it('the removal of an inspection against the upload of a photo of that inspection', async () => {
      await seedInspectionCase()
      const deadlocksBefore = await deadlockCount()

      const { first: removed, second: uploaded } = await runRace({
        // The removal of an inspection locks the work order at its first read.
        afterLock: [/from "work_orders"[\s\S]*for update/i],
        first: () =>
          deleteInspection(
            new NextRequest(workOrderUrl(WORK_ORDER_INSPECTION) + '/inspections/' + INSPECTION, { method: 'DELETE' }),
            pairParams(WORK_ORDER_INSPECTION, INSPECTION),
          ),
        second: () =>
          uploadPhoto(
            uploadRequest(workOrderUrl(WORK_ORDER_INSPECTION) + '/inspections/' + INSPECTION + '/photos'),
            pairParams(WORK_ORDER_INSPECTION, INSPECTION),
          ),
      })

      await expectNoDeadlock(deadlocksBefore)

      // The removal held the work order and removed the inspection.
      expect(removed.status).toBe(200)
      expect(JSON.parse(removed.body)).toEqual({ success: true })

      // The upload waited for the work order, and found the inspection gone:
      // the reference is refused, and nothing is stored.
      expect(uploaded.status).toBe(400)
      expect(JSON.parse(uploaded.body)).toEqual({ error: 'Validation failed' })

      const inspections = await withoutTenant((tx) =>
        tx.select({ id: schema.vehicleInspections.id }).from(schema.vehicleInspections),
      )
      expect(inspections).toHaveLength(0)
      const photos = await withoutTenant((tx) =>
        tx.select({ id: schema.inspectionPhotos.id }).from(schema.inspectionPhotos),
      )
      expect(photos).toHaveLength(0)
      expect(mockObjectStore.size).toBe(0)
    }, 60_000)
  })

  describe('CX-R3-04: the estimate is locked before the work order', () => {
    it('the conversion of an estimate against the removal of a work order it names', async () => {
      await seedConversionCase()
      const deadlocksBefore = await deadlockCount()

      const { first: converted, second: removed } = await runRace({
        // The conversion locks the estimate at its first read.
        afterLock: [/from "insurance_estimates"[\s\S]*for update/i],
        first: () =>
          convertEstimate(jsonRequest(estimateUrl(ESTIMATE_CONVERT) + '/convert', 'POST', {}), idParams(ESTIMATE_CONVERT)),
        second: () =>
          deleteWorkOrder(new NextRequest(workOrderUrl(WORK_ORDER_LINKED), { method: 'DELETE' }), idParams(WORK_ORDER_LINKED)),
      })

      await expectNoDeadlock(deadlocksBefore)

      // The conversion held the estimate and converted the line that was left.
      expect(converted.status).toBe(200)
      const created = JSON.parse(converted.body) as { success: boolean; workOrder: { id: string } }
      expect(created.success).toBe(true)

      // The removal waited for the estimate the conversion held.
      expect(removed.status).toBe(200)
      expect(JSON.parse(removed.body)).toEqual({ success: true })

      const state = await conversionState()
      expect(state.orders.map((order) => order.id)).toEqual([created.workOrder.id])
      expect(state.estimate?.status).toBe('work_order_created')
      expect(state.estimate?.workOrderId).toBeNull()
      expect(state.estimate?.workOrderIds).toEqual([created.workOrder.id])
      expect(convertedTo(state, LINE_CONVERTED)).toBeNull()
      expect(convertedTo(state, LINE_ELIGIBLE)).toBe(created.workOrder.id)
      expect(convertedTo(state, LINE_REJECTED)).toBeNull()
    }, 60_000)

    it('the conversion of an estimate against the cancellation of a work order it names', async () => {
      await seedConversionCase()
      const deadlocksBefore = await deadlockCount()

      const { first: converted, second: cancelled } = await runRace({
        // The conversion locks the estimate at its first read.
        afterLock: [/from "insurance_estimates"[\s\S]*for update/i],
        first: () =>
          convertEstimate(jsonRequest(estimateUrl(ESTIMATE_CONVERT) + '/convert', 'POST', {}), idParams(ESTIMATE_CONVERT)),
        second: () =>
          updateWorkOrder(
            jsonRequest(workOrderUrl(WORK_ORDER_LINKED), 'PUT', {
              status: 'cancelled',
              cancellationReason: 'The customer left',
            }),
            idParams(WORK_ORDER_LINKED),
          ),
      })

      await expectNoDeadlock(deadlocksBefore)

      // The conversion held the estimate and converted the line that was left.
      expect(converted.status).toBe(200)
      const created = JSON.parse(converted.body) as { success: boolean; workOrder: { id: string } }
      expect(created.success).toBe(true)

      // The cancellation waited for the estimate the conversion held.
      expect(cancelled.status).toBe(200)
      expect(JSON.parse(cancelled.body)).toMatchObject({ id: WORK_ORDER_LINKED, status: 'cancelled' })

      const state = await conversionState()
      const linked = state.orders.find((order) => order.id === WORK_ORDER_LINKED)
      expect(linked?.status).toBe('cancelled')
      expect(state.orders.map((order) => order.id).sort()).toEqual([WORK_ORDER_LINKED, created.workOrder.id].sort())
      expect(convertedTo(state, LINE_CONVERTED)).toBeNull()
      expect(convertedTo(state, LINE_ELIGIBLE)).toBe(created.workOrder.id)
    }, 60_000)
  })

  describe('CB-R3-03: the work order is locked before the customer', () => {
    it('the invoice of a work order against an update of that work order', async () => {
      await seedInvoiceCase()
      const deadlocksBefore = await deadlockCount()

      const { first: invoiced, second: updated } = await runRace({
        // The first lock of the invoice: the work order since round 3, the
        // customer before it (the invoice uses the credit of the customer).
        afterLock: [
          /from "work_orders"[\s\S]*for update/i,
          /from "customers"[\s\S]*for (?:update|share)/i,
        ],
        first: () =>
          createInvoice(
            jsonRequest(workOrderUrl(WORK_ORDER_INVOICE) + '/invoice', 'POST', {
              paymentMethod: 'card',
              paidAmount: 0,
              creditAmount: 5,
            }),
            idParams(WORK_ORDER_INVOICE),
          ),
        second: () =>
          updateWorkOrder(
            jsonRequest(workOrderUrl(WORK_ORDER_INVOICE), 'PUT', {
              customerId: IDS.customerA,
              customerComplaint: 'Updated while the invoice waited',
            }),
            idParams(WORK_ORDER_INVOICE),
          ),
      })

      await expectNoDeadlock(deadlocksBefore)

      // The invoice held the work order and was created.
      expect(invoiced.status).toBe(200)

      // The update waited for the work order the invoice held.
      expect(updated.status).toBe(200)

      const state = await withoutTenant(async (tx) => {
        const sales = await tx.select({ id: schema.sales.id }).from(schema.sales)
        const [order] = await tx
          .select({ status: schema.workOrders.status, saleId: schema.workOrders.saleId })
          .from(schema.workOrders)
          .where(eq(schema.workOrders.id, WORK_ORDER_INVOICE))
        const [customer] = await tx
          .select({ balance: schema.customers.balance })
          .from(schema.customers)
          .where(eq(schema.customers.id, IDS.customerA))
        const [stock] = await tx
          .select({ currentStock: schema.warehouseStock.currentStock })
          .from(schema.warehouseStock)
          .where(eq(schema.warehouseStock.warehouseId, IDS.warehouseA1))
        return { sales: sales.length, order, balance: customer?.balance, stock: stock?.currentStock }
      })
      expect(state.sales).toBe(1)
      expect(state.order?.status).toBe('invoiced')
      expect(state.order?.saleId).toBeTruthy()
      expect(Number(state.balance)).toBe(95)
      expect(Number(state.stock)).toBe(98)
    }, 60_000)
  })

  describe('CX-R4-01: the document of the source is locked before the row of the source', () => {
    it('the upload of an attachment against the removal of the estimate that owns the source of the bytes', async () => {
      await seedDedupSourceCase()
      const deadlocksBefore = await deadlockCount()

      const { first: uploaded, second: removed } = await runRace({
        // The first lock of the upload: the document of the source after the
        // fix, the row of the source before it. The barrier accepts both, so
        // the same case proves the deadlock of the old order and the quiet
        // of the new one.
        afterLock: [
          /from "files" where \("files"\."id" =[\s\S]*for share/i,
          /from "insurance_estimates"[\s\S]*for share/i,
        ],
        first: () =>
          uploadAttachment(
            uploadRequest(estimateUrl(ESTIMATE_DEDUP_TARGET) + '/attachments'),
            idParams(ESTIMATE_DEDUP_TARGET),
          ),
        second: () =>
          deleteEstimate(
            new NextRequest(estimateUrl(ESTIMATE_DEDUP_SOURCE), { method: 'DELETE' }),
            idParams(ESTIMATE_DEDUP_SOURCE),
          ),
      })

      await expectNoDeadlock(deadlocksBefore)

      // The upload held the estimate that owns the source, and reused the
      // object of the source.
      expect(uploaded.status).toBe(200)

      // The removal waited for the estimate the upload held, and removed the
      // estimate and the row of the file after the upload committed.
      expect(removed.status).toBe(200)
      expect(JSON.parse(removed.body)).toEqual({ success: true })

      const estimates = await withoutTenant((tx) =>
        tx.select({ id: schema.insuranceEstimates.id }).from(schema.insuranceEstimates),
      )
      expect(estimates.map((row) => row.id)).toEqual([ESTIMATE_DEDUP_TARGET])

      const rows = await withoutTenant((tx) =>
        tx
          .select({
            attachedToId: schema.files.attachedToId,
            linkedFromFileId: schema.files.linkedFromFileId,
            fileUrl: schema.files.fileUrl,
          })
          .from(schema.files),
      )
      // The row of the source went with the estimate, and the upload wrote
      // the row that reuses its object on the estimate it writes on.
      expect(rows).toHaveLength(1)
      expect(rows[0].attachedToId).toBe(ESTIMATE_DEDUP_TARGET)
      expect(rows[0].linkedFromFileId).toBe(FILE_DEDUP_SOURCE)
      expect(rows[0].fileUrl).toBe(ATTACHMENT_URL)
    }, 60_000)
  })

  describe('CX-R4-02: the work order is locked before the inspection of a source', () => {
    it('the link of an attachment of an inspection against the removal of that inspection', async () => {
      await seedLinkSourceCase()
      const deadlocksBefore = await deadlockCount()

      const { first: linked, second: removed } = await runRace({
        // The first lock of the link: the work order of the inspection after
        // the fix, the inspection before it.
        afterLock: [
          /from "vehicle_inspections"[\s\S]*for share/i,
          /from "work_orders"[\s\S]*for share/i,
        ],
        first: () =>
          linkAttachments(
            jsonRequest(estimateUrl(ESTIMATE_LINK) + '/attachments/link', 'POST', {
              attachmentIds: [FILE_INSPECTION_SOURCE],
            }),
            idParams(ESTIMATE_LINK),
          ),
        second: () =>
          deleteInspection(
            new NextRequest(
              workOrderUrl(WORK_ORDER_LINK_SOURCE) + '/inspections/' + INSPECTION_LINK_SOURCE,
              { method: 'DELETE' },
            ),
            pairParams(WORK_ORDER_LINK_SOURCE, INSPECTION_LINK_SOURCE),
          ),
      })

      await expectNoDeadlock(deadlocksBefore)

      // The link held the work order of the inspection, and copied the row of
      // the file onto the estimate.
      expect(linked.status).toBe(200)
      expect(JSON.parse(linked.body)).toMatchObject({ linked: 1 })

      // The removal waited for the work order the link held, and removed the
      // inspection after the link committed.
      expect(removed.status).toBe(200)
      expect(JSON.parse(removed.body)).toEqual({ success: true })

      const inspections = await withoutTenant((tx) =>
        tx.select({ id: schema.vehicleInspections.id }).from(schema.vehicleInspections),
      )
      expect(inspections).toHaveLength(0)

      const rows = await withoutTenant((tx) =>
        tx
          .select({
            attachedToType: schema.files.attachedToType,
            attachedToId: schema.files.attachedToId,
          })
          .from(schema.files),
      )
      // The copy of the link hangs on the estimate. The row of the source
      // stays: the removal of an inspection removes the rows of the photos it
      // owns, not a file row it never owned.
      expect(rows).toHaveLength(2)
      expect(rows.filter((row) => row.attachedToId === ESTIMATE_LINK)).toHaveLength(1)
    }, 60_000)
  })

  describe('CB-R5-01: the work order is locked before the appointment', () => {
    it('the update of an appointment against the invoice of its work order', async () => {
      await seedAppointmentInvoiceCase()
      const deadlocksBefore = await deadlockCount()

      const { first: updated, second: invoiced } = await runRace({
        // The first lock of the update: the linked work order after the fix,
        // the appointment before it. The barrier accepts both, so the same
        // case proves the deadlock of the old order and the quiet of the new
        // one.
        afterLock: [
          /from "work_orders"[\s\S]*for share/i,
          /from "appointments"[\s\S]*for update/i,
        ],
        first: () =>
          updateAppointment(
            jsonRequest(appointmentUrl(APPOINTMENT_INVOICE), 'PUT', {
              notes: 'Updated while the invoice waited',
            }),
            idParams(APPOINTMENT_INVOICE),
          ),
        second: () =>
          createInvoice(
            jsonRequest(workOrderUrl(WORK_ORDER_APPOINTMENT) + '/invoice', 'POST', {
              paymentMethod: 'card',
              paidAmount: 0,
              creditAmount: 5,
            }),
            idParams(WORK_ORDER_APPOINTMENT),
          ),
      })

      await expectNoDeadlock(deadlocksBefore)

      // The update held the work order of its appointment, and wrote its
      // notes.
      expect(updated.status).toBe(200)

      // The invoice waited for the work order the update held, and completed
      // the linked appointment.
      expect(invoiced.status).toBe(200)

      const state = await withoutTenant(async (tx) => {
        const [order] = await tx
          .select({ status: schema.workOrders.status, saleId: schema.workOrders.saleId })
          .from(schema.workOrders)
          .where(eq(schema.workOrders.id, WORK_ORDER_APPOINTMENT))
        const [appointment] = await tx
          .select({ status: schema.appointments.status, notes: schema.appointments.notes })
          .from(schema.appointments)
          .where(eq(schema.appointments.id, APPOINTMENT_INVOICE))
        return { order, appointment }
      })
      expect(state.order?.status).toBe('invoiced')
      expect(state.order?.saleId).toBeTruthy()
      expect(state.appointment?.status).toBe('completed')
      expect(state.appointment?.notes).toBe('Updated while the invoice waited')
    }, 60_000)
  })
  describe('CB-R5-02: the locks of the reuse source never wait', () => {
    it('the upload of an attachment of an estimate against the upload of an attachment of the estimate that owns the source of the bytes', async () => {
      await seedCrossEstimateCase()
      const deadlocksBefore = await deadlockCount()

      const { first: uploadedFirst, second: uploadedSecond } = await runCrossDocumentRace({
        // The first lock of each request: the estimate it writes on. The two
        // requests hold two different estimates at the same time, and each
        // one then looks for the bytes it uploads on the estimate of the
        // other one.
        afterLock: [/from "insurance_estimates"[\s\S]*for update/i],
        first: () =>
          uploadAttachment(
            uploadRequest(estimateUrl(ESTIMATE_CROSS_FIRST) + '/attachments', UPLOAD_BYTES),
            idParams(ESTIMATE_CROSS_FIRST),
          ),
        second: () =>
          uploadAttachment(
            uploadRequest(estimateUrl(ESTIMATE_CROSS_SECOND) + '/attachments', UPLOAD_BYTES_SECOND),
            idParams(ESTIMATE_CROSS_SECOND),
          ),
      })

      // The reuse of an object is an optimisation: a source that cannot be
      // locked at once is not a source, and the bytes are stored again. Both
      // uploads are answered, no request waited for the lock of the other
      // one, and PostgreSQL counted no deadlock.
      const deadlocks = (await deadlockCount()) - deadlocksBefore
      const sqlStates = mockLogError.mock.calls.flatMap((call: unknown[]) => sqlStatesOf(call[1]))
      expect({
        first: uploadedFirst.status,
        second: uploadedSecond.status,
        deadlocks,
        deadlockErrors: sqlStates.filter((state) => state === '40P01'),
      }).toEqual({
        first: 200,
        second: 200,
        deadlocks: 0,
        deadlockErrors: [],
      })
      await expectNoDeadlock(deadlocksBefore)

      // Every estimate keeps the row it had and the row of its upload.
      const rows = await withoutTenant((tx) =>
        tx
          .select({
            attachedToId: schema.files.attachedToId,
            contentHash: schema.files.contentHash,
          })
          .from(schema.files),
      )
      const firstRows = rows.filter((row) => row.attachedToId === ESTIMATE_CROSS_FIRST)
      const secondRows = rows.filter((row) => row.attachedToId === ESTIMATE_CROSS_SECOND)
      expect(firstRows).toHaveLength(2)
      expect(secondRows).toHaveLength(2)
      expect(firstRows.some((row) => row.contentHash === UPLOAD_HASH)).toBe(true)
      expect(secondRows.some((row) => row.contentHash === UPLOAD_HASH_SECOND)).toBe(true)
    }, 60_000)
  })

  describe('CB-R6-01: the counter of the invoice comes before the lock of the items', () => {
    it('the invoice of a work order against a sale of the same item', async () => {
      await seedInvoiceCase()
      const deadlocksBefore = await deadlockCount()

      const { first: invoiced, second: sold } = await runRace({
        // The first lock of the invoice: the INV counter after the fix, the
        // item row before it. The barrier accepts both, so the same case
        // proves the deadlock of the old order and the quiet of the new one.
        //
        // With the old order the invoice held the item row and asked for the
        // counter, and the sale held the counter and asked for the item row:
        // the two asks closed a cycle, and PostgreSQL answered one of the
        // two requests with 40P01.
        afterLock: [
          /pg_advisory_xact_lock/i,
          /from "items"[\s\S]*for share/i,
        ],
        first: () =>
          createInvoice(
            jsonRequest(workOrderUrl(WORK_ORDER_INVOICE) + '/invoice', 'POST', {
              paymentMethod: 'card',
              paidAmount: 0,
              creditAmount: 5,
            }),
            idParams(WORK_ORDER_INVOICE),
          ),
        second: () =>
          createSale(
            jsonRequest(salesUrl(), 'POST', {
              warehouseId: IDS.warehouseA1,
              cartItems: [
                { itemId: IDS.itemA, name: 'Alpha Shock Absorber', quantity: 1, unitPrice: 45 },
              ],
              paymentMethod: 'card',
              subtotal: 45,
              discount: 0,
              tax: 0,
              total: 45,
              amountPaid: 45,
              creditAmount: 0,
            }),
          ),
      })

      await expectNoDeadlock(deadlocksBefore)

      // The invoice held the counter, and the sale waited for it: the two
      // requests are answered, and neither of them met a deadlock.
      expect(invoiced.status).toBe(200)
      expect(sold.status).toBe(200)

      const state = await withoutTenant(async (tx) => {
        const writtenSales = await tx.select({ id: schema.sales.id }).from(schema.sales)
        const [order] = await tx
          .select({ status: schema.workOrders.status, saleId: schema.workOrders.saleId })
          .from(schema.workOrders)
          .where(eq(schema.workOrders.id, WORK_ORDER_INVOICE))
        const [stock] = await tx
          .select({ currentStock: schema.warehouseStock.currentStock })
          .from(schema.warehouseStock)
          .where(eq(schema.warehouseStock.warehouseId, IDS.warehouseA1))
        return { sales: writtenSales.length, order, stock: stock?.currentStock }
      })

      // The invoice of the work order and the sale of the register both
      // wrote their sale, and both took their part of the stock of the item.
      expect(state.sales).toBe(2)
      expect(state.order?.status).toBe('invoiced')
      expect(state.order?.saleId).toBeTruthy()
      expect(Number(state.stock)).toBe(97)
    }, 60_000)
  })
})

