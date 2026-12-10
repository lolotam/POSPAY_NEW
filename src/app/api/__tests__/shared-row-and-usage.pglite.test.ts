/** @jest-environment node */
import crypto from 'crypto'
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { pngBytes } from '@/test-utils/file-fixtures'

// Load PGlite via Node's native Module._load outside Jest's VM sandbox,
// because PGlite's CJS bundle uses dynamic import() which Jest's VM rejects
// without --experimental-vm-modules.
const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
}

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

jest.mock('@/lib/db', () => {
  // The vehicle types and their diagrams are company screens (station 1.9b,
  // disposition C): the route refuses a branch-limited person with the scope of
  // the request. The real withTenant loads that scope; this stand-in loads the
  // company scope, which is the actor of every case of this file.
  const { setRequestScope, COMPANY_SCOPE } =
    jest.requireActual<typeof import('@/lib/branches/scope')>('@/lib/branches/scope')

  const dbProxy = new Proxy(
    {},
    {
      get(_target, prop) {
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      },
    }
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (ctx: object, cb: (tx: unknown) => Promise<unknown>) => {
      setRequestScope(ctx, COMPANY_SCOPE)
      return cb(getTestDb())
    }),
    withTenantTransaction: jest.fn(async (ctx: object, cb: (tx: unknown) => Promise<unknown>) => {
      setRequestScope(ctx, COMPANY_SCOPE)
      return getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0])
    }),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
}))

jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(),
  invalidateStorageCache: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/files', () => ({
  validateFile: jest.fn(),
  storeFile: jest.fn(),
  computeFileHash: jest.fn(),
  deleteStoredFile: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { accountAuth } from '@/lib/auth/account-auth'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateFile, storeFile, computeFileHash, deleteStoredFile } from '@/lib/files'
import { PUT as updateVehicleType } from '@/app/api/vehicle-types/[id]/route'
import {
  POST as uploadVehicleTypeDiagram,
  DELETE as deleteVehicleTypeDiagram,
} from '@/app/api/vehicle-types/[id]/diagram/route'
import { GET as getAccountUsageBreakdown } from '@/app/api/account/usage/[tenantId]/breakdown/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockAccountAuth = accountAuth as jest.Mock
const mockRequireQuota = requireQuota as jest.Mock
const mockValidateFile = validateFile as jest.Mock
const mockStoreFile = storeFile as jest.Mock
const mockComputeFileHash = computeFileHash as jest.Mock
const mockDeleteStoredFile = deleteStoredFile as jest.Mock

const TENANT_A_ID = '11111111-1111-4111-8111-11111111111a'
const TENANT_B_ID = '22222222-2222-4222-8222-22222222222b'
const ACCOUNT_ID = '33333333-3333-4333-8333-333333333333'
const USER_A_ID = '66666666-6666-4666-8666-66666666666a'
const PLAN_ID = '44444444-4444-4444-8444-44444444444a'

function buildManagerSession(tenantId: string, role: string = 'manager') {
  return {
    user: {
      id: tenantId === TENANT_A_ID ? USER_A_ID : crypto.randomUUID(),
      email: 'manager@example.com',
      name: 'Manager User',
      role,
      tenantId,
      tenantSlug: tenantId === TENANT_A_ID ? 'tenant-a' : 'tenant-b',
      tenantName: tenantId === TENANT_A_ID ? 'Tenant A' : 'Tenant B',
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      accountId: ACCOUNT_ID,
      mode: 'company' as const,
    },
  }
}

describe('Shared-row protection and usage breakdown scoping (PGlite)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const fakeClient = {
      async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

        const res = await pglite.query(
          text,
          params,
          rowMode === 'array' ? { rowMode: 'array' } : undefined
        )

        return {
          rows: res.rows,
          rowCount: res.affectedRows ?? res.rows.length,
          fields: res.fields,
          command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
        }
      },
      release: () => {},
    }

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journalPath = path.join(drizzleDir, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      entries: Array<{ tag: string }>
    }

    for (const entry of journal.entries) {
      const sqlPath = path.join(drizzleDir, `${entry.tag}.sql`)
      const rawSql = fs.readFileSync(sqlPath, 'utf8')
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      for (const piece of statements) {
        await pglite.exec(piece)
      }
    }

    testDb = drizzle(fakeClient as never, { schema })

    // Seed global account, pricing tiers, and two tenants A & B
    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID,
      email: 'owner@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Primary Owner',
      phone: '+15550000001',
    })

    await testDb.delete(schema.subscriptionPlans)
    await testDb.insert(schema.subscriptionPlans).values({
      id: PLAN_ID,
      code: 'standard',
      priceYearly: '50.000',
    })

    await testDb.insert(schema.tenants).values([
      {
        id: TENANT_A_ID,
        name: 'Tenant A Store',
        slug: 'tenant-a-store',
        email: 'a@example.com',
        primaryOwnerId: ACCOUNT_ID,
      },
      {
        id: TENANT_B_ID,
        name: 'Tenant B Store',
        slug: 'tenant-b-store',
        email: 'b@example.com',
        primaryOwnerId: ACCOUNT_ID,
      },
    ])

    await testDb.insert(schema.users).values({
      id: USER_A_ID,
      tenantId: TENANT_A_ID,
      accountId: ACCOUNT_ID,
      email: 'manager@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Manager User',
      role: 'manager',
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockRequireQuota.mockResolvedValue(null)
    mockValidateFile.mockReturnValue({ valid: true })
    mockComputeFileHash.mockReturnValue('mock-hash-123')
    mockStoreFile.mockResolvedValue({ fileUrl: '/uploads/mock-diagram.png' })
    mockDeleteStoredFile.mockResolvedValue(undefined)

    await testDb.delete(schema.files)
    await testDb.delete(schema.vehicleTypeDiagramViews)
    await testDb.delete(schema.vehicleTypes)
    await testDb.delete(schema.subscriptions)
  })

  // Regression: A3 PUT /api/vehicle-types/[id] must not mutate shared system-default rows
  describe('A3: PUT /api/vehicle-types/[id] shared-row protection', () => {
    it('returns 403 and leaves system-default row active when tenant A sends { isActive: false }', async () => {
      const [systemType] = await testDb
        .insert(schema.vehicleTypes)
        .values({
          tenantId: null,
          name: 'System Sedan',
          bodyType: 'sedan',
          isSystemDefault: true,
          isActive: true,
        })
        .returning()

      mockAuthWithCompany.mockResolvedValue(buildManagerSession(TENANT_A_ID, 'manager'))

      const request = new NextRequest(`http://localhost/api/vehicle-types/${systemType.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ isActive: false }),
      })

      const response = await updateVehicleType(request, {
        params: Promise.resolve({ id: systemType.id }),
      })

      expect(response.status).toBe(403)

      const [rowAfter] = await testDb
        .select()
        .from(schema.vehicleTypes)
        .where(eq(schema.vehicleTypes.id, systemType.id))

      expect(rowAfter?.isActive).toBe(true)
    })

    it("allows tenant A to toggle isActive on tenant A's own vehicle type", async () => {
      const [ownType] = await testDb
        .insert(schema.vehicleTypes)
        .values({
          tenantId: TENANT_A_ID,
          name: 'Tenant A Custom Van',
          bodyType: 'van',
          isSystemDefault: false,
          isActive: true,
        })
        .returning()

      mockAuthWithCompany.mockResolvedValue(buildManagerSession(TENANT_A_ID, 'manager'))

      const request = new NextRequest(`http://localhost/api/vehicle-types/${ownType.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ isActive: false }),
      })

      const response = await updateVehicleType(request, {
        params: Promise.resolve({ id: ownType.id }),
      })

      expect(response.status).toBe(200)

      const [rowAfter] = await testDb
        .select()
        .from(schema.vehicleTypes)
        .where(eq(schema.vehicleTypes.id, ownType.id))

      expect(rowAfter?.isActive).toBe(false)
    })

    it("forbids tenant A from modifying tenant B's vehicle type", async () => {
      const [tenantBType] = await testDb
        .insert(schema.vehicleTypes)
        .values({
          tenantId: TENANT_B_ID,
          name: 'Tenant B Custom Truck',
          bodyType: 'pickup',
          isSystemDefault: false,
          isActive: true,
        })
        .returning()

      mockAuthWithCompany.mockResolvedValue(buildManagerSession(TENANT_A_ID, 'manager'))

      const request = new NextRequest(`http://localhost/api/vehicle-types/${tenantBType.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ isActive: false }),
      })

      const response = await updateVehicleType(request, {
        params: Promise.resolve({ id: tenantBType.id }),
      })

      expect([403, 404]).toContain(response.status)

      const [rowAfter] = await testDb
        .select()
        .from(schema.vehicleTypes)
        .where(eq(schema.vehicleTypes.id, tenantBType.id))

      expect(rowAfter?.isActive).toBe(true)
    })
  })

  // Regression: A3 /api/vehicle-types/[id]/diagram must not delete or overwrite shared diagram views
  describe('A3: /api/vehicle-types/[id]/diagram shared view protection', () => {
    it('keeps shared system-default diagram view row intact when tenant A calls DELETE', async () => {
      const [systemType] = await testDb
        .insert(schema.vehicleTypes)
        .values({
          tenantId: null,
          name: 'System SUV',
          bodyType: 'suv',
          isSystemDefault: true,
          isActive: true,
        })
        .returning()

      const [sharedView] = await testDb
        .insert(schema.vehicleTypeDiagramViews)
        .values({
          tenantId: null,
          vehicleTypeId: systemType.id,
          viewName: 'top',
          imageUrl: '/system/suv-top.png',
          imageWidth: 800,
          imageHeight: 600,
          sortOrder: 0,
        })
        .returning()

      mockAuthWithCompany.mockResolvedValue(buildManagerSession(TENANT_A_ID, 'manager'))

      const request = new NextRequest(
        `http://localhost/api/vehicle-types/${systemType.id}/diagram`,
        { method: 'DELETE' }
      )

      const response = await deleteVehicleTypeDiagram(request, {
        params: Promise.resolve({ id: systemType.id }),
      })

      // The route removes only the tenant's own diagram; the shared row is out of its reach
      expect(response.status).toBe(200)

      const [viewAfter] = await testDb
        .select()
        .from(schema.vehicleTypeDiagramViews)
        .where(eq(schema.vehicleTypeDiagramViews.id, sharedView.id))

      expect(viewAfter).toBeDefined()
      expect(viewAfter?.imageUrl).toBe('/system/suv-top.png')
    })

    it('leaves shared diagram view image fields unchanged when tenant A calls POST', async () => {
      const [systemType] = await testDb
        .insert(schema.vehicleTypes)
        .values({
          tenantId: null,
          name: 'System Coupe',
          bodyType: 'coupe',
          isSystemDefault: true,
          isActive: true,
        })
        .returning()

      const [sharedView] = await testDb
        .insert(schema.vehicleTypeDiagramViews)
        .values({
          tenantId: null,
          vehicleTypeId: systemType.id,
          viewName: 'top',
          imageUrl: '/system/coupe-top.png',
          imageWidth: 800,
          imageHeight: 600,
          sortOrder: 0,
        })
        .returning()

      mockAuthWithCompany.mockResolvedValue(buildManagerSession(TENANT_A_ID, 'manager'))

      const formData = new FormData()
      formData.append(
        'file',
        new File([pngBytes()], 'diagram.png', { type: 'image/png' })
      )
      formData.append('width', '1024')
      formData.append('height', '768')

      const request = new NextRequest(
        `http://localhost/api/vehicle-types/${systemType.id}/diagram`,
        {
          method: 'POST',
          body: formData,
        }
      )

      const response = await uploadVehicleTypeDiagram(request, {
        params: Promise.resolve({ id: systemType.id }),
      })

      // The upload lands in a view row owned by tenant A; the shared row is not edited
      expect(response.status).toBe(200)

      const [viewAfter] = await testDb
        .select()
        .from(schema.vehicleTypeDiagramViews)
        .where(eq(schema.vehicleTypeDiagramViews.id, sharedView.id))

      expect(viewAfter?.imageUrl).toBe('/system/coupe-top.png')
      expect(viewAfter?.imageWidth).toBe(800)
      expect(viewAfter?.imageHeight).toBe(600)

      const tenantViews = await testDb
        .select()
        .from(schema.vehicleTypeDiagramViews)
        .where(eq(schema.vehicleTypeDiagramViews.tenantId, TENANT_A_ID))

      expect(tenantViews).toHaveLength(1)
      expect(tenantViews[0].vehicleTypeId).toBe(systemType.id)
      expect(tenantViews[0].imageWidth).toBe(1024)
    })
  })

  // Regression: A1 GET /api/account/usage/[tenantId]/breakdown must scope subscriptions count to tenantId
  describe('A1: GET /api/account/usage/[tenantId]/breakdown subscriptions scoping', () => {
    it("counts only tenant A's subscriptions (1) and not tenant B's (2 total)", async () => {
      await testDb.insert(schema.subscriptions).values([
        {
          tenantId: TENANT_A_ID,
          billingAccountId: ACCOUNT_ID,
          planId: PLAN_ID,
          status: 'active',
        },
        {
          tenantId: TENANT_B_ID,
          billingAccountId: ACCOUNT_ID,
          planId: PLAN_ID,
          status: 'active',
        },
      ])

      mockAccountAuth.mockResolvedValue({
        user: {
          accountId: ACCOUNT_ID,
          email: 'owner@example.com',
          name: 'Primary Owner',
        },
      })

      const request = new Request(`http://localhost/api/account/usage/${TENANT_A_ID}/breakdown`)
      const response = await getAccountUsageBreakdown(request, {
        params: Promise.resolve({ tenantId: TENANT_A_ID }),
      })

      expect(response.status).toBe(200)

      const body = (await response.json()) as {
        database: {
          modules: Array<{
            key: string
            tables: Array<{ name: string; rows: number }>
          }>
        }
      }

      const subscriptionsTable = body.database.modules
        .flatMap((mod) => mod.tables)
        .find((table) => table.name === 'subscriptions')

      expect(subscriptionsTable?.rows).toBe(1)
    })
  })
})
