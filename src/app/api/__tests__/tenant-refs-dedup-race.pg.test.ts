/** @jest-environment node */

/**
 * Spec 007, review round 2 (CX-R2-02): the real race between the upload
 * that reuses an object and the removal of the last reference of that
 * object.
 *
 * Why this file is a `*.pg.test.ts` (constitution III, rule K2):
 *
 * PGlite hands the same session to every checkout, so two transactions of a
 * suite run one after the other on one connection. This suite needs the two
 * transactions to really interleave: the upload has to read the candidate of
 * the de-duplication, the removal has to delete that row and commit, and
 * only then may the upload go on. The suite runs against a local throwaway
 * PostgreSQL (the connection string is read from the environment variable
 * `TICKETA_PG_URL`, and the suite is skipped when it is not set). It
 * creates its own database, applies the journaled migrations into it and
 * drops it again.
 *
 * The two transactions are independent: each one runs on its own connection
 * of the pool, and a barrier tells them when to meet:
 *
 *   - the upload stops right after it read the rows of the candidates (the
 *     hook of the pool below), and waits there;
 *   - the removal deletes the row of the source and commits;
 *   - the upload goes on, locks the row of the source, and finds it gone.
 *
 * The upload then has to store its own copy of the bytes: a row that points
 * at an object the removal has already taken away is a broken row, because
 * `linked_from_file_id` carries no foreign key.
 */

import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { NextRequest } from 'next/server'
import { Pool, type QueryConfig } from 'pg'
import { eq } from 'drizzle-orm'
import { IDS, companyActorA } from '@/lib/db/test-support/tenant-reference-fixtures'
import { pngBytes } from '@/test-utils/file-fixtures'

let mockPool: Pool

/**
 * The hook that stops the upload right after it read the rows of the
 * candidates of the de-duplication. The pid of that backend is the backend
 * that waits.
 */
let afterCandidatesRead: ((pid: number) => Promise<void>) | undefined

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
          if (afterCandidatesRead && /from "files"[\s\S]*content_hash/i.test(text)) {
            const afterRead = afterCandidatesRead
            afterCandidatesRead = undefined
            const { rows } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
            await afterRead(rows[0].pid)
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

// The thumbnail is optional for the case, and its native module (`sharp`)
// is not built for the container that runs the suite: the module is stubbed
// so the import of the barrel of the files does not need the binary.
jest.mock('@/lib/files/thumbnail', () => ({
  generateThumbnail: jest.fn(async () => null),
}))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { computeFileHash } from '@/lib/files'
import { POST as uploadPhoto } from '@/app/api/work-orders/[id]/inspections/[inspectionId]/photos/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const testPgUrl = process.env.TICKETA_PG_URL
const describeIf = testPgUrl ? describe : describe.skip

/** The inspections of the case: the target of the upload and the source. */
const INSPECTION_TARGET = '0e100000-0000-4000-8000-0000000005a1'
const INSPECTION_SOURCE = '0e100000-0000-4000-8000-0000000005a2'
const WORK_ORDER_TARGET = '0e100000-0000-4000-8000-0000000005a3'
const WORK_ORDER_SOURCE = '0e100000-0000-4000-8000-0000000005a4'
/** The row of the files table that stores the bytes the upload reuses. */
const SOURCE_FILE = '0e100000-0000-4000-8000-0000000005a5'
const SOURCE_KEY = 'alpha-garage/aa/source-race.png'
const SOURCE_URL = 'https://r2.test/' + SOURCE_KEY

/** The bytes of the upload and of the source: they are the same bytes. */
const UPLOAD_HASH = computeFileHash(Buffer.from(pngBytes()))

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
 * The company of the suite: one tenant with one branch, two work orders and
 * two inspections, so the source of the bytes is in the branch of the target.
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
      ('${IDS.branchA1}', '${IDS.tenantA}', '${IDS.activityA}', 'Alpha One', 'A1', true, true)`,
  )
  await pool.query(
    `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role, is_active, access_mode) VALUES
      ('${IDS.ownerA}', '${IDS.tenantA}', 'owner@alpha.test', 'hash', 'Alpha Owner', 'owner', true, 'company')`,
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
      ('${IDS.vehicleA}', '${IDS.tenantA}', '${IDS.customerA}', '${IDS.vehicleTypeA}', 'Toyota', 'Land Cruiser', 2022, 'ALPHA-1', 'VIN-ALPHA-RACE')`,
  )
  await pool.query(
    `INSERT INTO work_orders (id, tenant_id, order_no, customer_id, vehicle_id, branch_id, status, created_by) VALUES
      ('${WORK_ORDER_TARGET}', '${IDS.tenantA}', 'WO-RACE-TARGET', '${IDS.customerA}', '${IDS.vehicleA}', '${IDS.branchA1}', 'draft', '${IDS.ownerA}'),
      ('${WORK_ORDER_SOURCE}', '${IDS.tenantA}', 'WO-RACE-SOURCE', '${IDS.customerA}', '${IDS.vehicleA}', '${IDS.branchA1}', 'draft', '${IDS.ownerA}')`,
  )
  await pool.query(
    `INSERT INTO vehicle_inspections (id, tenant_id, work_order_id, vehicle_id, inspection_type, status) VALUES
      ('${INSPECTION_TARGET}', '${IDS.tenantA}', '${WORK_ORDER_TARGET}', '${IDS.vehicleA}', 'check_in', 'draft'),
      ('${INSPECTION_SOURCE}', '${IDS.tenantA}', '${WORK_ORDER_SOURCE}', '${IDS.vehicleA}', 'check_in', 'draft')`,
  )
  await pool.query(
    `INSERT INTO files (id, tenant_id, file_name, file_url, file_size, file_type, content_hash, is_private, is_folder, attached_to_type, attached_to_id, branch_id, uploaded_by) VALUES
      ('${SOURCE_FILE}', '${IDS.tenantA}', 'source.png', '${SOURCE_URL}', 68, 'image/png', '${UPLOAD_HASH}', false, false, 'inspection', '${INSPECTION_SOURCE}', '${IDS.branchA1}', '${IDS.ownerA}')`,
  )
}

function pairParams(workOrderId: string, inspectionId: string): {
  params: Promise<{ id: string; inspectionId: string }>
} {
  return { params: Promise.resolve({ id: workOrderId, inspectionId }) }
}

function photoRequest(url: string): NextRequest {
  const form = new FormData()
  form.append('file', new File([pngBytes()], 'photo.png', { type: 'image/png' }))
  return new NextRequest(url, { method: 'POST', body: form })
}

describeIf('the de-duplication of an upload against the removal of the last reference (PostgreSQL)', () => {
  let adminPool: Pool
  let databaseName: string | undefined

  beforeAll(async () => {
    const url = new URL(testPgUrl!)
    adminPool = new Pool({ connectionString: url.toString() })
    const name = 'qa_ticket_a_dedup_' + randomUUID().replaceAll('-', '')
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
    afterCandidatesRead = undefined
    mockObjectStore.set(SOURCE_KEY, Buffer.from(pngBytes()))
  })

  it('stores its own copy when the removal of the last reference wins', async () => {
    const reached = Promise.withResolvers<number>()
    const resume = Promise.withResolvers<void>()
    afterCandidatesRead = async (pid) => {
      reached.resolve(pid)
      await resume.promise
    }

    const upload = uploadPhoto(
      photoRequest(
        'http://localhost/api/work-orders/' + WORK_ORDER_TARGET + '/inspections/' + INSPECTION_TARGET + '/photos',
      ),
      pairParams(WORK_ORDER_TARGET, INSPECTION_TARGET),
    )

    try {
      await Promise.race([
        reached.promise,
        upload.then((response) => {
          throw new Error('The upload returned before it locked the source: ' + response?.status)
        }),
      ])

      // The last reference of the source is removed while the upload waits
      // between the read of the candidates and the lock of the source.
      await withoutTenant(async (tx) => {
        await tx.delete(schema.files).where(eq(schema.files.id, SOURCE_FILE))
      })
    } finally {
      afterCandidatesRead = undefined
      resume.resolve()
    }

    const response = await upload
    expect(response.status).toBe(200)

    const rows = await withoutTenant(async (tx) =>
      tx
        .select({
          id: schema.files.id,
          fileUrl: schema.files.fileUrl,
          linkedFromFileId: schema.files.linkedFromFileId,
        })
        .from(schema.files),
    )

    const uploaded = rows.find((row) => row.id !== SOURCE_FILE)
    expect(uploaded).toBeDefined()
    // The upload did not point at the object of a row that is gone.
    expect(uploaded?.fileUrl).not.toBe(SOURCE_URL)
    expect(uploaded?.linkedFromFileId).toBeNull()
    // The bytes are stored again, in an object of its own.
    expect(mockObjectStore.has(SOURCE_KEY)).toBe(true)
    expect([...mockObjectStore.keys()].filter((key) => key !== SOURCE_KEY).length).toBe(1)
  })
})
