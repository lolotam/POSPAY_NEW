/** @jest-environment node */

/**
 * The image URL of a view on POST /api/vehicle-types/[id]/diagram-views: the
 * URL comes from the request body, so it has to name an object a row of THIS
 * company stores, and the row that names it has to be locked before the view
 * is written (the lock of lockRowForReuse, on the source of the url).
 *
 * PGlite has one connection, so two transactions never interleave here: the
 * tests check the outcome of each url and the ORDER of the statements (the
 * locked read of the source comes before the insert that names its object).
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

type Recorded = { text: string; values: unknown[] }
const recorded: Recorded[] = []

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool>

function getTestPool() {
  if (!testPool) throw new Error('PGlite testPool is not initialized yet')
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  invalidateStorageCache: jest.fn(),
}))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/files/r2', () => {
  process.env.R2_PUBLIC_URL = 'https://cdn.example.com'
  const actual = jest.requireActual('@/lib/files/r2')
  return {
    ...actual,
    uploadToR2: jest.fn(async (key: string) => actual.cdnUrl(key)),
    deleteFromR2: jest.fn(async () => true),
  }
})

import { authWithCompany } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { POST as createView } from '@/app/api/vehicle-types/[id]/diagram-views/route'

const TENANT_ID = '11111111-1111-4111-8111-0000000d0001'
const OTHER_TENANT_ID = '11111111-1111-4111-8111-0000000d0002'
const OWNER_ID = '22222222-2222-4222-8222-0000000d0001'
const VEHICLE_TYPE_ID = '66666666-6666-4666-8666-0000000d0001'
const OWN_FILE_ID = 'd2600000-0000-4000-8000-0000000000a1'
const SLUG = 'views-lock'

const OWN_URL = 'https://cdn.example.com/views-lock/ab/diagram.png'
const FOREIGN_URL = 'https://cdn.example.com/other-co/ab/diagram.png'
const UNNAMED_URL = 'https://cdn.example.com/views-lock/zz/nobody.png'

function post(body: Record<string, unknown>) {
  return createView(
    new NextRequest('http://localhost/api/vehicle-types/' + VEHICLE_TYPE_ID + '/diagram-views', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ viewName: 'side', ...body }),
    }),
    { params: Promise.resolve({ id: VEHICLE_TYPE_ID }) },
  )
}

async function views() {
  return withoutTenant((tx) => tx.select({ imageUrl: schema.vehicleTypeDiagramViews.imageUrl })
    .from(schema.vehicleTypeDiagramViews)
    .where(eq(schema.vehicleTypeDiagramViews.vehicleTypeId, VEHICLE_TYPE_ID)))
}

function ownFileRow() {
  return {
    id: OWN_FILE_ID, tenantId: TENANT_ID, fileName: 'diagram.png', fileType: 'image/png', fileSize: 10,
    isPrivate: false, isFolder: false, fileUrl: OWN_URL, contentHash: 'own-hash',
    attachedToType: 'vehicle-type', attachedToId: VEHICLE_TYPE_ID, attachedToField: 'diagram',
    uploadedBy: OWNER_ID,
  }
}

/** The index of the first statement matching the pattern, from a start. */
function indexOf(pattern: RegExp, from = 0): number {
  return recorded.findIndex((statement, index) => index >= from && pattern.test(statement.text))
}

describe('the image url of a diagram view on create (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const base = pgliteAsPool(pglite)
    testPool = {
      ...base,
      connect: async () => {
        const client = (await base.connect()) as { query: (...args: unknown[]) => Promise<unknown> }
        const query = client.query.bind(client)
        client.query = async (...args: unknown[]) => {
          const [first, second] = args as [string | { text: string; values?: unknown[] }, unknown[] | undefined]
          recorded.push({
            text: typeof first === 'string' ? first : first.text,
            values: second ?? (typeof first === 'object' ? first.values : undefined) ?? [],
          })
          return query(...args)
        }
        return client as never
      },
    } as ReturnType<typeof pgliteAsPool>
    ;(authWithCompany as jest.Mock).mockResolvedValue({
      user: {
        id: OWNER_ID, email: 'owner@views-lock.test', name: 'Owner', role: 'owner', tenantId: TENANT_ID,
        tenantSlug: SLUG, isOwner: true, mode: 'company',
      },
    })
    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values([
        { id: TENANT_ID, name: 'Views Lock', slug: SLUG, email: 'owner@views-lock.test' },
        { id: OTHER_TENANT_ID, name: 'Other Co', slug: 'other-co', email: 'owner@other.test' },
      ])
      await tx.insert(schema.users).values({
        id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@views-lock.test', passwordHash: 'h',
        fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true,
      })
      await tx.insert(schema.vehicleTypes).values({ id: VEHICLE_TYPE_ID, tenantId: TENANT_ID, name: 'Sedan', bodyType: 'sedan' })
      // The diagram this company uploaded, and the diagram of another company.
      await tx.insert(schema.files).values([
        ownFileRow(),
        {
          tenantId: OTHER_TENANT_ID, fileName: 'diagram.png', fileType: 'image/png', fileSize: 10,
          isPrivate: false, isFolder: false, fileUrl: FOREIGN_URL, contentHash: 'foreign-hash',
        },
      ])
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    await withoutTenant((tx) => tx.delete(schema.vehicleTypeDiagramViews)
      .where(eq(schema.vehicleTypeDiagramViews.vehicleTypeId, VEHICLE_TYPE_ID)))
    // Cleared after the reset, so only the statements of the request are read.
    recorded.length = 0
  })

  it('refuses an image url that names the object of another company', async () => {
    const response = await post({ imageUrl: FOREIGN_URL })

    expect(response.status).toBe(400)
    expect(await views()).toEqual([])
  })

  it('refuses an image url that no row of the company names', async () => {
    const response = await post({ imageUrl: UNNAMED_URL })

    expect(response.status).toBe(400)
    expect(await views()).toEqual([])
  })

  it('refuses an image url whose row was released before the request', async () => {
    // The removal of the last row that named the object committed first: the
    // url names nothing any more, so the view must not name it either.
    await withoutTenant((tx) => tx.delete(schema.files).where(eq(schema.files.id, OWN_FILE_ID)))
    try {
      recorded.length = 0
      const response = await post({ imageUrl: OWN_URL })

      expect(response.status).toBe(400)
      expect(await views()).toEqual([])
    } finally {
      await withoutTenant((tx) => tx.insert(schema.files).values(ownFileRow()))
    }
  })

  it('accepts an image url a row of the company names', async () => {
    const response = await post({ imageUrl: OWN_URL })

    expect(response.status).toBe(200)
    expect(await views()).toEqual([{ imageUrl: OWN_URL }])
  })

  it('locks the row that names the image before it writes the view', async () => {
    const response = await post({ imageUrl: OWN_URL })

    expect(response.status).toBe(200)
    const lock = indexOf(/from "files"[\s\S]*for share skip locked/i)
    const insert = indexOf(/insert into "vehicle_type_diagram_views"/i)
    expect(lock).toBeGreaterThanOrEqual(0)
    expect(insert).toBeGreaterThan(lock)
  })

  it('reads the views with the tenant in the predicate', async () => {
    const response = await post({ imageUrl: OWN_URL })

    expect(response.status).toBe(200)
    const read = recorded.find((statement) => /from "vehicle_type_diagram_views"/i.test(statement.text))
    expect(read).toBeDefined()
    expect(read?.values).toContain(TENANT_ID)
  })

  it('stores the canonical form of a proven image url', async () => {
    const response = await post({ imageUrl: OWN_URL + '?v=2#top' })

    expect(response.status).toBe(200)
    expect(await views()).toEqual([{ imageUrl: OWN_URL }])
  })

  it('creates a view without an image when the body names none', async () => {
    const response = await post({ imageUrl: null })

    expect(response.status).toBe(200)
    expect(await views()).toEqual([{ imageUrl: null }])
  })

  it('creates a view without an image when the body names an empty url', async () => {
    const response = await post({ imageUrl: '' })

    expect(response.status).toBe(200)
    expect(await views()).toEqual([{ imageUrl: null }])
  })

  it('reads the rows of the company with the tenant in the predicate', async () => {
    // The scan is tenant wide by an explicit predicate, never by RLS alone.
    const response = await post({ imageUrl: OWN_URL })

    expect(response.status).toBe(200)
    const scans = recorded.filter((statement) => /from "files"/i.test(statement.text))
    expect(scans.length).toBeGreaterThan(0)
    for (const scan of scans) expect(scan.values).toContain(TENANT_ID)
    const foreign = recorded.find((statement) => statement.values.includes(OTHER_TENANT_ID))
    expect(foreign).toBeUndefined()
  })
})
