/** @jest-environment node */

/**
 * The lock order of the writers that take a URL from a request body, as real
 * races on PostgreSQL (round-2 review of fix/body-url-lock).
 *
 *   G1  the setup that stores a logo against a view created from the same key
 *       (the view takes the lock of the key and then the row of the company
 *       through its foreign key)
 *   G2  two updates of two vehicle documents that swap their files
 *   G3  the release of the image of an item against an update that names the
 *       key the release is about to scan
 *   F   the release of a key against a writer that reuses it: the release
 *       waits for the commit of the writer and its scan then keeps the object
 *
 * Why this file is a `*.pg.test.ts` (constitution III, rule K2): PGlite hands
 * the same session to every checkout, so two transactions of a suite run one
 * after the other on one connection. A lock order is only visible when two
 * transactions really interleave. The suite runs against a local throwaway
 * PostgreSQL (the connection string is read from the environment variable
 * `TICKETA_PG_URL`, and the suite is skipped when it is not set). It creates
 * its own database, applies the journaled migrations into it and drops it
 * again.
 *
 * Every request runs on its own connection of the pool, tagged by an
 * AsyncLocalStorage role, and a hook of the pool pauses it at a chosen
 * statement. With the lock order of round 2 the two requests of a case close a
 * cycle and PostgreSQL answers one of them with `40P01`; with the order of
 * this branch the second request waits for the FIRST lock of the first one and
 * both end with an answer.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { NextRequest } from 'next/server'
import { Pool } from 'pg'
import { eq } from 'drizzle-orm'

type Hook = (text: string) => Promise<void>

/** The role of the request a statement belongs to. */
const roleStorage = new AsyncLocalStorage<string>()
/** The hook that pauses one request at a chosen statement. */
const hooks = new Map<string, Hook>()
/** The backend of the connection of one request. */
const pids = new Map<string, number>()

let mockPool: Pool

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => mockPool,
  getTenantPool: () => mockPool,
  closeSharedPool: jest.fn(),
}))
jest.mock('@/lib/auth', () => ({
  auth: jest.fn(),
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))
jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  adjustFileStorage: jest.fn(async () => {}),
  invalidateStorageCache: jest.fn(),
}))
jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
  broadcastChange: jest.fn(),
}))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/ai/anomaly-detector', () => ({ checkPriceChangeAnomalies: jest.fn() }))
jest.mock('@/lib/email/system-email', () => ({
  sendStaffInviteEmail: jest.fn(async () => undefined),
}))
jest.mock('@/lib/files/r2', () => {
  process.env.R2_PUBLIC_URL = 'https://cdn.example.com'
  const actual = jest.requireActual('@/lib/files/r2')
  return {
    ...actual,
    uploadToR2: jest.fn(async (key: string) => actual.cdnUrl(key)),
    deleteFromR2: jest.fn(async () => true),
  }
})

import { auth, authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { logError } from '@/lib/ai/error-logger'
import { withoutTenant } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { deleteFromR2 } from '@/lib/files/r2'
import { deleteObjectIfUnreferenced } from '@/lib/files/storage-lifecycle'
import { POST as createItem } from '@/app/api/items/route'
import { PUT as updateItem } from '@/app/api/items/[id]/route'
import { POST as createView } from '@/app/api/vehicle-types/[id]/diagram-views/route'
import { PUT as updateDocument } from '@/app/api/vehicle-documents/[id]/route'
import { POST as completeSetup } from '@/app/api/c/[slug]/setup/complete/route'

const mockAuth = auth as jest.Mock
const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const mockLogError = logError as jest.Mock
const mockDeleteFromR2 = deleteFromR2 as jest.Mock

const testPgUrl = process.env.TICKETA_PG_URL
const describeIf = testPgUrl ? describe : describe.skip

const originalAppRole = process.env.DATABASE_APP_ROLE

/**
 * A real pool whose statements pass through the hook of the role of the
 * request they belong to, before they are sent.
 *
 * The client is wrapped when the pool hands it out and the role is read on
 * every statement, so a connection a later request reuses still answers to its
 * own role. `pool.connect` is left alone: the pool itself checks a client out
 * with the callback form of `connect`, and a wrapper that only answered the
 * promise form would leave `pool.query` waiting for ever.
 */
function makePool(connectionString: string): Pool {
  const pool = new Pool({ connectionString, max: 8, statement_timeout: 60_000 })
  const wrapped = new WeakSet<object>()
  pool.on('acquire', (client) => {
    if (wrapped.has(client)) return
    wrapped.add(client)
    const query = client.query.bind(client) as unknown as (...args: unknown[]) => Promise<unknown>
    ;(client as unknown as { query: (...args: unknown[]) => Promise<unknown> }).query = async (...args: unknown[]) => {
      const role = roleStorage.getStore()
      if (role) {
        const [first] = args as [string | { text: string }]
        const text = typeof first === 'string' ? first : first?.text ?? ''
        const pid = (client as unknown as { processID?: number }).processID
        if (pid) pids.set(role, pid)
        const hook = hooks.get(role)
        if (hook) await hook(text)
      }
      return query(...args)
    }
  })
  return pool
}

async function applyMigrations(pool: Pool): Promise<void> {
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

function jsonRequest(url: string, method: string, body: Record<string, unknown>): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describeIf('the lock order of the writers of a body url (PostgreSQL)', () => {
  let adminPool: Pool
  let databaseName: string | undefined
  let seededAccounts = 0

  beforeAll(async () => {
    const url = new URL(testPgUrl!)
    adminPool = new Pool({ connectionString: url.toString() })
    const name = 'qa_body_url_lock_order_' + randomUUID().replaceAll('-', '')
    await adminPool.query('CREATE DATABASE "' + name + '" TEMPLATE template0')
    databaseName = name

    url.pathname = '/' + name
    mockPool = makePool(url.toString())
    await applyMigrations(mockPool)

    // The tenant login of the suite is the owner of the database: the RLS
    // policies are not the subject of this suite, the locks are.
    delete process.env.DATABASE_APP_ROLE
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

  beforeEach(() => {
    jest.clearAllMocks()
    hooks.clear()
    pids.clear()
    mockDeleteFromR2.mockClear()
  })

  /** The number of deadlocks PostgreSQL detected in the database of the suite. */
  async function deadlockCount(): Promise<number> {
    const { rows } = await adminPool.query<{ deadlocks: string }>(
      'SELECT deadlocks FROM pg_stat_database WHERE datname = $1',
      [databaseName],
    )
    return Number(rows[0]?.deadlocks ?? 0)
  }

  /** True when a backend of this database waits for the lock of the given backend. */
  async function waitForBlockedBackend(blocker: number): Promise<void> {
    const deadline = Date.now() + 20_000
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

  /** The proof that PostgreSQL detected no deadlock in this case. */
  async function expectNoDeadlock(before: number): Promise<void> {
    const states = mockLogError.mock.calls.flatMap((call: unknown[]) => sqlStatesOf(call[1]))
    expect(states).not.toContain('40P01')
    expect(await deadlockCount()).toBe(before)
  }

  /** A company that is ready for its setup, with the upload record of its logo. */
  async function seedSetupCompany(): Promise<{
    tenantId: string
    userId: string
    slug: string
    vehicleTypeId: string
    logoUrl: string
  }> {
    const tenantId = randomUUID()
    const userId = randomUUID()
    const accountId = randomUUID()
    const vehicleTypeId = randomUUID()
    const slug = 'setup-lock-' + tenantId.slice(0, 8)
    const logoUrl = `https://cdn.example.com/${slug}/ab/logo.png`
    // The phone of an account is unique, and every iteration seeds its own.
    seededAccounts += 1
    const phone = '+9655000' + String(seededAccounts).padStart(4, '0')

    await withoutTenant(async (tx) => {
      await tx.insert(schema.accounts).values({
        id: accountId, email: slug + '@example.com', passwordHash: 'hash', fullName: 'Setup Owner',
        phone,
      })
      await tx.insert(schema.tenants).values({
        id: tenantId, name: 'Setup Lock', slug, email: slug + '@example.com', primaryOwnerId: accountId,
        businessType: 'retail', currency: 'KWD',
      })
      const [activity] = await tx.insert(schema.activities).values({
        tenantId, name: 'retail', businessType: 'retail', isDefault: true, isActive: true,
      }).returning()
      await tx.insert(schema.branches).values({
        tenantId, activityId: activity.id, name: 'Main', code: 'MAIN', isDefault: true, isActive: true,
      })
      await tx.insert(schema.users).values({
        id: userId, tenantId, accountId, email: slug + '@example.com', passwordHash: 'hash',
        fullName: 'Setup Owner', role: 'owner', isActive: true, accessMode: 'company',
      })
      await tx.insert(schema.vehicleTypes).values({ id: vehicleTypeId, tenantId, name: 'Sedan', bodyType: 'sedan' })
      await tx.insert(schema.files).values({
        tenantId, fileName: 'logo.png', fileType: 'image/png', fileSize: 10, isPrivate: false,
        isFolder: false, fileUrl: logoUrl, contentHash: 'logo-hash', uploadedBy: userId,
      })
    })

    return { tenantId, userId, slug, vehicleTypeId, logoUrl }
  }

  /** A company with two documents that carry two files of the company. */
  async function seedSwapCompany(): Promise<{
    tenantId: string
    userId: string
    slug: string
    firstDocumentId: string
    secondDocumentId: string
    firstUrl: string
    secondUrl: string
  }> {
    const tenantId = randomUUID()
    const userId = randomUUID()
    const slug = 'swap-lock-' + tenantId.slice(0, 8)
    const firstDocumentId = randomUUID()
    const secondDocumentId = randomUUID()
    const firstUrl = `https://cdn.example.com/${slug}/ab/first.pdf`
    const secondUrl = `https://cdn.example.com/${slug}/cd/second.pdf`

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: tenantId, name: 'Swap Lock', slug, email: slug + '@example.com', businessType: 'retail', currency: 'KWD',
      })
      await tx.insert(schema.users).values({
        id: userId, tenantId, email: slug + '@example.com', passwordHash: 'hash', fullName: 'Owner',
        role: 'owner', isActive: true, accessMode: 'company',
      })
      await tx.insert(schema.files).values([
        {
          tenantId, fileName: 'first.pdf', fileType: 'application/pdf', fileSize: 10, isPrivate: false,
          isFolder: false, fileUrl: firstUrl, contentHash: 'first-hash', uploadedBy: userId,
        },
        {
          tenantId, fileName: 'second.pdf', fileType: 'application/pdf', fileSize: 10, isPrivate: false,
          isFolder: false, fileUrl: secondUrl, contentHash: 'second-hash', uploadedBy: userId,
        },
      ])
      await tx.insert(schema.vehicleDocuments).values([
        {
          id: firstDocumentId, tenantId, documentType: 'other', name: 'First document',
          fileUrl: firstUrl, uploadedBy: userId,
        },
        {
          id: secondDocumentId, tenantId, documentType: 'other', name: 'Second document',
          fileUrl: secondUrl, uploadedBy: userId,
        },
      ])
    })

    return { tenantId, userId, slug, firstDocumentId, secondDocumentId, firstUrl, secondUrl }
  }

  /** A company with one item whose image is the first of two files of the company. */
  async function seedItemCompany(): Promise<{
    tenantId: string
    userId: string
    slug: string
    itemId: string
    firstUrl: string
    secondUrl: string
  }> {
    const tenantId = randomUUID()
    const userId = randomUUID()
    const itemId = randomUUID()
    const slug = 'item-release-' + tenantId.slice(0, 8)
    const firstUrl = `https://cdn.example.com/${slug}/ab/first.png`
    const secondUrl = `https://cdn.example.com/${slug}/cd/second.png`

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: tenantId, name: 'Item Release', slug, email: slug + '@example.com', businessType: 'retail', currency: 'KWD',
      })
      await tx.insert(schema.users).values({
        id: userId, tenantId, email: slug + '@example.com', passwordHash: 'hash', fullName: 'Owner',
        role: 'owner', isActive: true, accessMode: 'company',
      })
      await tx.insert(schema.files).values([
        {
          tenantId, fileName: 'first.png', fileType: 'image/png', fileSize: 10, isPrivate: false,
          isFolder: false, fileUrl: firstUrl, contentHash: 'first-hash', uploadedBy: userId,
        },
        {
          tenantId, fileName: 'second.png', fileType: 'image/png', fileSize: 10, isPrivate: false,
          isFolder: false, fileUrl: secondUrl, contentHash: 'second-hash', uploadedBy: userId,
        },
      ])
      await tx.insert(schema.items).values({
        id: itemId, tenantId, name: 'Released item', sellingPrice: '1.000', imageUrl: firstUrl, imageSize: 2048,
      })
    })

    return { tenantId, userId, slug, itemId, firstUrl, secondUrl }
  }

  function companySession(tenantId: string, userId: string, slug: string) {
    return {
      user: {
        id: userId, accountId: null, email: slug + '@example.com', name: 'Owner', role: 'owner',
        tenantId, tenantSlug: slug, tenantName: 'Lock', businessType: 'retail', aiEnabled: false,
        isSuperAdmin: false, isOwner: true, mode: 'company' as const,
      },
    }
  }

  describe('G1: the key of the logo is locked before the row of the company', () => {
    it('the setup that stores a logo against a view created from the same key', async () => {
      for (let iteration = 1; iteration <= 10; iteration++) {
        hooks.clear()
        pids.clear()
        mockLogError.mockClear()
        const company = await seedSetupCompany()
        mockAuthWithCompany.mockResolvedValue(companySession(company.tenantId, company.userId, company.slug))
        mockAuth.mockResolvedValue({ user: { id: company.userId, accountId: null, name: 'Owner' } })
        mockResolveUserIdRequired.mockResolvedValue(company.userId)
        const deadlocksBefore = await deadlockCount()

        // The view stops right after it took the lock of the key: the scan of
        // the references is the next statement.
        const viewLocked = Promise.withResolvers<void>()
        const releaseView = Promise.withResolvers<void>()
        hooks.set('view', async (text) => {
          if (!/from "files"/i.test(text)) return
          hooks.delete('view')
          viewLocked.resolve()
          await releaseView.promise
        })

        const view = roleStorage.run('view', () => createView(
          jsonRequest(
            `http://localhost/api/vehicle-types/${company.vehicleTypeId}/diagram-views`,
            'POST',
            { viewName: 'side', imageUrl: company.logoUrl },
          ),
          { params: Promise.resolve({ id: company.vehicleTypeId }) },
        ))

        await Promise.race([
          viewLocked.promise,
          view.then((response) => {
            throw new Error('The view answered before it locked the key: ' + response.status)
          }),
        ])

        // The setup starts while the view holds the key: it waits for that key
        // (the order of this branch) or for the row of the company it locked
        // first (the order of round 2).
        const setup = roleStorage.run('setup', () => completeSetup(
          jsonRequest(
            `http://localhost/api/c/${company.slug}/setup/complete`,
            'POST',
            { logoUrl: company.logoUrl, locale: 'en' },
          ),
          { params: Promise.resolve({ slug: company.slug }) },
        ))

        try {
          await waitForBlockedBackend(pids.get('view')!)
        } finally {
          hooks.clear()
          releaseView.resolve()
        }

        const [viewResponse, setupResponse] = await Promise.all([view, setup])

        await expectNoDeadlock(deadlocksBefore)
        expect(viewResponse.status).toBe(200)
        expect(setupResponse.status).toBe(200)
      }
    }, 300_000)
  })

  describe('G2: the keys of a document are locked before its rows', () => {
    it('two updates of two documents that swap their files', async () => {
      for (let iteration = 1; iteration <= 10; iteration++) {
        hooks.clear()
        pids.clear()
        mockLogError.mockClear()
        const company = await seedSwapCompany()
        mockAuthWithCompany.mockResolvedValue(companySession(company.tenantId, company.userId, company.slug))
        mockResolveUserIdRequired.mockResolvedValue(company.userId)
        const deadlocksBefore = await deadlockCount()

        // Each request stops right before it writes its own document: it holds
        // the keys it touched and the rows that name the file it takes.
        const firstReady = Promise.withResolvers<void>()
        const secondReady = Promise.withResolvers<void>()
        const releaseFirst = Promise.withResolvers<void>()
        const releaseSecond = Promise.withResolvers<void>()
        hooks.set('first', async (text) => {
          if (!/update "vehicle_documents"/i.test(text)) return
          hooks.delete('first')
          firstReady.resolve()
          await releaseFirst.promise
        })
        hooks.set('second', async (text) => {
          if (!/update "vehicle_documents"/i.test(text)) return
          hooks.delete('second')
          secondReady.resolve()
          await releaseSecond.promise
        })

        const first = roleStorage.run('first', () => updateDocument(
          jsonRequest(
            `http://localhost/api/vehicle-documents/${company.firstDocumentId}`,
            'PUT',
            { fileUrl: company.secondUrl },
          ),
          { params: Promise.resolve({ id: company.firstDocumentId }) },
        ))

        await Promise.race([
          firstReady.promise,
          first.then((response) => {
            throw new Error('The first update answered before it locked its rows: ' + response.status)
          }),
        ])

        const second = roleStorage.run('second', () => updateDocument(
          jsonRequest(
            `http://localhost/api/vehicle-documents/${company.secondDocumentId}`,
            'PUT',
            { fileUrl: company.firstUrl },
          ),
          { params: Promise.resolve({ id: company.secondDocumentId }) },
        ))

        // The second request either reaches its own update (round 2: it held
        // the key of its own file and the row of the first document) or waits
        // for the key the first request holds (this branch).
        try {
          await Promise.race([
            secondReady.promise,
            waitForBlockedBackend(pids.get('first')!),
          ])
        } finally {
          hooks.clear()
          releaseFirst.resolve()
          releaseSecond.resolve()
        }

        const [firstResponse, secondResponse] = await Promise.all([first, second])

        await expectNoDeadlock(deadlocksBefore)
        expect(firstResponse.status).toBe(200)
        expect(secondResponse.status).toBe(200)

        const rows = await withoutTenant((tx) => tx
          .select({ id: schema.vehicleDocuments.id, fileUrl: schema.vehicleDocuments.fileUrl })
          .from(schema.vehicleDocuments)
          .where(eq(schema.vehicleDocuments.tenantId, company.tenantId)))
        expect(rows).toEqual(expect.arrayContaining([
          { id: company.firstDocumentId, fileUrl: company.secondUrl },
          { id: company.secondDocumentId, fileUrl: company.firstUrl },
        ]))
      }
    }, 300_000)
  })

  describe('G3: the release of the image of an item locks the key before the row', () => {
    it('an update that releases an image against an update that reuses it', async () => {
      for (let iteration = 1; iteration <= 10; iteration++) {
        hooks.clear()
        pids.clear()
        mockLogError.mockClear()
        mockDeleteFromR2.mockClear()
        const company = await seedItemCompany()
        mockAuthWithCompany.mockResolvedValue(companySession(company.tenantId, company.userId, company.slug))
        mockAuth.mockResolvedValue({ user: { id: company.userId, accountId: null, name: 'Owner' } })
        mockResolveUserIdRequired.mockResolvedValue(company.userId)
        const deadlocksBefore = await deadlockCount()

        // The request that releases an image stops right before the lock of the
        // key it releases, in the transaction that runs after its own commit.
        // With the order of round 2 it holds the row of the item by then and
        // waits for the key; with the order of this branch it holds nothing and
        // takes the key first.
        const releasePaused = Promise.withResolvers<void>()
        const resumeRelease = Promise.withResolvers<void>()
        let committed = false
        hooks.set('releaser', async (text) => {
          if (/^\s*commit\s*$/i.test(text)) {
            committed = true
            return
          }
          if (!committed || !/pg_advisory_xact_lock/i.test(text)) return
          hooks.delete('releaser')
          releasePaused.resolve()
          await resumeRelease.promise
        })

        const releaser = roleStorage.run('releaser', () => updateItem(
          jsonRequest(`http://localhost/api/items/${company.itemId}`, 'PUT', {
            name: 'Released item', sellingPrice: '1.000', imageUrl: company.secondUrl,
          }),
          { params: Promise.resolve({ id: company.itemId }) },
        ))

        await Promise.race([
          releasePaused.promise,
          releaser.then((response) => {
            throw new Error('The release answered before it reached the lock of the key: ' + response.status)
          }),
        ])

        // The request that names the released key starts while the release
        // waits: it takes the key first and then the row of the item (the
        // order of every writer), so with the order of round 2 the two close a
        // cycle and with the order of this branch the release simply waits for
        // the key.
        const writer = roleStorage.run('writer', () => updateItem(
          jsonRequest(`http://localhost/api/items/${company.itemId}`, 'PUT', {
            name: 'Released item', sellingPrice: '1.000', imageUrl: company.firstUrl,
          }),
          { params: Promise.resolve({ id: company.itemId }) },
        ))

        try {
          await Promise.race([
            writer.then(() => undefined),
            waitForBlockedBackend(pids.get('releaser')!).catch(() => undefined),
          ])
        } finally {
          hooks.clear()
          resumeRelease.resolve()
        }

        const [releaserResponse, writerResponse] = await Promise.all([releaser, writer])

        await expectNoDeadlock(deadlocksBefore)
        expect(releaserResponse.status).toBe(200)
        expect(writerResponse.status).toBe(200)

        const [item] = await withoutTenant((tx) => tx.select({ imageUrl: schema.items.imageUrl })
          .from(schema.items).where(eq(schema.items.id, company.itemId)))
        expect(item).toEqual({ imageUrl: company.firstUrl })
        expect(mockDeleteFromR2).not.toHaveBeenCalled()
      }
    }, 300_000)
  })

  describe('F: the release of a key waits for the writer that reuses it', () => {
    it('keeps the object the writer named while the release scans', async () => {
      const company = await seedSwapCompany()
      mockAuthWithCompany.mockResolvedValue(companySession(company.tenantId, company.userId, company.slug))
      mockResolveUserIdRequired.mockResolvedValue(company.userId)
      // The two documents are dropped: the file of the first one is named by
      // its upload record alone.
      await withoutTenant((tx) => tx.delete(schema.vehicleDocuments)
        .where(eq(schema.vehicleDocuments.tenantId, company.tenantId)))

      // The writer stops right before its commit: it holds the lock of the key
      // and the row it read.
      const writerReady = Promise.withResolvers<void>()
      const releaseWriter = Promise.withResolvers<void>()
      hooks.set('writer', async (text) => {
        if (!/^\s*commit\s*$/i.test(text)) return
        hooks.delete('writer')
        writerReady.resolve()
        await releaseWriter.promise
      })

      const writer = roleStorage.run('writer', () => createItem(
        jsonRequest('http://localhost/api/items', 'POST', {
          name: 'Reusing item', sellingPrice: '1.000', imageUrl: company.firstUrl,
        }),
      ))

      await Promise.race([
        writerReady.promise,
        writer.then((response) => {
          throw new Error('The writer answered before it committed: ' + response.status)
        }),
      ])

      const release = roleStorage.run('release', () => deleteObjectIfUnreferenced(
        company.tenantId, company.firstUrl, company.slug, 'test.release',
      ))

      try {
        await waitForBlockedBackend(pids.get('writer')!)
      } finally {
        hooks.clear()
        releaseWriter.resolve()
      }

      const [writerResponse, outcome] = await Promise.all([writer, release])

      expect(writerResponse.status).toBe(200)
      // The release waited for the commit of the writer, and its scan then
      // saw the row the writer added: the object stays.
      expect(outcome.failed).toBe(false)
      expect(outcome.kept).toBe(true)
      // Round-3 review of fix/body-url-lock: the scan sees BOTH rows that name
      // the key after the commit of the writer, the upload record and the item
      // it created. A count of one would be a scan that missed the new row.
      expect(outcome.referenceCount).toBe(2)
      expect(mockDeleteFromR2).not.toHaveBeenCalled()
    }, 120_000)
  })
})
