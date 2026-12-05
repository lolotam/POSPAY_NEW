/** @jest-environment node */
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'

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

async function runPgliteQuery(queryOrText: string | PgQueryConfig, values?: unknown[]) {
  if (!pglite) {
    throw new Error('PGlite instance is not initialized yet')
  }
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
    rowCount: res.rows.length > 0 ? res.rows.length : (res.affectedRows ?? 0),
    fields: res.fields,
    command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
  }
}

jest.mock('@/lib/db', () => {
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
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb())
    ),
    withTenantTransaction: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0])
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

jest.mock('next/headers', () => ({
  headers: async () =>
    new Headers({
      'x-forwarded-for': '203.0.113.10',
      'user-agent': 'jest-sys-control-plan',
    }),
  cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }),
}))

jest.mock('@/lib/admin/session', () => ({
  ...jest.requireActual('@/lib/admin/session'),
  validateAdminSession: jest.fn(),
}))

jest.mock('@/lib/admin/rate-limit', () => ({
  ...jest.requireActual('@/lib/admin/rate-limit'),
  withRateLimit: jest.fn().mockResolvedValue(null),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { validateAdminSession } from '@/lib/admin/session'
import { GET as getSysPlan, PUT as putSysPlan } from '@/app/api/sys-control/plan/route'
import { PUT as putCompanyStorageCap } from '@/app/api/sys-control/companies/[id]/storage-cap/route'
import { GET as getPublicPlan } from '@/app/api/plan/route'

const mockValidateAdminSession = validateAdminSession as jest.Mock

const SUPER_ADMIN_ID = '55555555-5555-4555-8555-555555555555'
const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_ID = '22222222-2222-4222-8222-222222222222'
const DEFAULT_CAP_BYTES = 5368709120
const BYTES_PER_GB = 1024 ** 3

function buildPlanPutRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/sys-control/plan', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function buildStorageCapPutRequest(tenantId: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/sys-control/companies/${tenantId}/storage-cap`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('Admin & public plan APIs (PGlite)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const drizzleClient = {
      query: (queryOrText: string | PgQueryConfig, values?: unknown[]) =>
        runPgliteQuery(queryOrText, values),
      release: () => {},
    }

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journalPath = path.join(drizzleDir, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      entries: Array<{ tag: string }>
    }

    await pglite.exec('BEGIN')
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
    await pglite.exec('COMMIT')

    testDb = drizzle(drizzleClient as never, { schema })

    await testDb.insert(schema.superAdmins).values({
      id: SUPER_ADMIN_ID,
      email: 'super@example.com',
      passwordHash: 'hash',
      fullName: 'Super Admin',
    })

    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID,
      email: 'owner@example.com',
      passwordHash: 'hash',
      fullName: 'Company Owner',
      phone: '+96550000001',
    })

    await testDb.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Plan API Test Co',
      slug: 'plan-api-test-co',
      email: 'co@example.com',
      primaryOwnerId: ACCOUNT_ID,
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockValidateAdminSession.mockResolvedValue({
      superAdminId: SUPER_ADMIN_ID,
      email: 'super@example.com',
      fullName: 'Super Admin',
    })

    await testDb.delete(schema.adminAuditLogs)
    await testDb.delete(schema.planPriceHistory)
    await testDb
      .update(schema.subscriptionPlans)
      .set({
        priceYearly: '50.000',
        currency: 'KWD',
        fileStorageCapBytes: DEFAULT_CAP_BYTES,
        updatedBy: null,
      })
      .where(eq(schema.subscriptionPlans.code, 'standard'))
    await testDb
      .update(schema.tenants)
      .set({ fileStorageCapOverrideBytes: null })
      .where(eq(schema.tenants.id, TENANT_ID))
  })

  describe('GET /api/sys-control/plan', () => {
    it('returns 401 without an admin session', async () => {
      mockValidateAdminSession.mockResolvedValueOnce(null)

      const res = await getSysPlan()
      expect(res.status).toBe(401)
    })

    it('returns the current plan and change history with an admin session', async () => {
      const [planRow] = await testDb.select().from(schema.subscriptionPlans)
      await testDb.insert(schema.planPriceHistory).values({
        planId: planRow.id,
        field: 'price_yearly',
        oldValue: '45.000',
        newValue: '50.000',
        changedBy: SUPER_ADMIN_ID,
      })

      const res = await getSysPlan()
      expect(res.status).toBe(200)

      const body = (await res.json()) as {
        plan: { id: string; priceYearly: string; currency: string; fileStorageCapBytes: number }
        history: Array<{ field: string; oldValue: string; newValue: string }>
      }
      expect(body.plan).toMatchObject({
        id: planRow.id,
        priceYearly: '50.000',
        currency: 'KWD',
        fileStorageCapBytes: DEFAULT_CAP_BYTES,
      })
      expect(body.history).toHaveLength(1)
      expect(body.history[0]).toMatchObject({
        field: 'price_yearly',
        oldValue: '45.000',
        newValue: '50.000',
      })
    })
  })

  describe('PUT /api/sys-control/plan', () => {
    it('updates price and storage cap, writes two history rows, and logs an admin audit entry', async () => {
      const res = await putSysPlan(
        buildPlanPutRequest({ priceYearly: '52.250', fileStorageCapGb: 10 })
      )
      expect(res.status).toBe(200)

      const updated = (await res.json()) as {
        id: string
        priceYearly: string
        currency: string
        fileStorageCapBytes: number
      }
      expect(updated.priceYearly).toBe('52.250')
      expect(updated.fileStorageCapBytes).toBe(10 * BYTES_PER_GB)

      const [dbPlan] = await testDb.select().from(schema.subscriptionPlans)
      expect(dbPlan.priceYearly).toBe('52.250')
      expect(dbPlan.fileStorageCapBytes).toBe(10 * BYTES_PER_GB)

      const history = await testDb.select().from(schema.planPriceHistory)
      expect(history).toHaveLength(2)
      expect(history.map((h) => h.field).sort()).toEqual([
        'file_storage_cap_bytes',
        'price_yearly',
      ])

      const audits = await testDb.select().from(schema.adminAuditLogs)
      expect(audits).toHaveLength(1)
      expect(audits[0]).toMatchObject({
        superAdminId: SUPER_ADMIN_ID,
        action: 'update',
        resource: 'subscription_plan',
        resourceId: updated.id,
      })
    })

    it.each([
      { label: 'price 0', body: { priceYearly: 0 } },
      { label: 'price -1', body: { priceYearly: -1 } },
      { label: 'price 4 decimals', body: { priceYearly: '1.2345' } },
      { label: 'price string', body: { priceYearly: 'invalid' } },
      { label: 'cap negative', body: { fileStorageCapGb: -1 } },
      { label: 'cap string', body: { fileStorageCapGb: 'ten' } },
      { label: 'empty body', body: {} },
    ])('returns 400 for invalid body ($label) and leaves plan unchanged', async ({ body }) => {
      const res = await putSysPlan(buildPlanPutRequest(body))
      expect(res.status).toBe(400)

      const [dbPlan] = await testDb.select().from(schema.subscriptionPlans)
      expect(dbPlan.priceYearly).toBe('50.000')
      expect(dbPlan.fileStorageCapBytes).toBe(DEFAULT_CAP_BYTES)
      expect(await testDb.select().from(schema.planPriceHistory)).toHaveLength(0)
    })

    it('returns 409 PLAN_CHANGED for a stale expectedUpdatedAt and leaves plan and history unchanged', async () => {
      const getRes = await getSysPlan()
      expect(getRes.status).toBe(200)
      const { plan } = (await getRes.json()) as { plan: { updatedAt: string } }
      expect(typeof plan.updatedAt).toBe('string')

      const staleUpdatedAt = new Date(new Date(plan.updatedAt).getTime() - 60_000).toISOString()

      const res = await putSysPlan(
        buildPlanPutRequest({ priceYearly: '75.000', expectedUpdatedAt: staleUpdatedAt })
      )
      expect(res.status).toBe(409)
      const body = (await res.json()) as { code?: string }
      expect(body.code).toBe('PLAN_CHANGED')

      const [dbPlan] = await testDb.select().from(schema.subscriptionPlans)
      expect(dbPlan.priceYearly).toBe('50.000')
      expect(dbPlan.fileStorageCapBytes).toBe(DEFAULT_CAP_BYTES)
      expect(await testDb.select().from(schema.planPriceHistory)).toHaveLength(0)
      expect(await testDb.select().from(schema.adminAuditLogs)).toHaveLength(0)
    })

    it('returns 400 (not 500) for 12-integer-digit priceYearly and leaves stored values unchanged', async () => {
      const res = await putSysPlan(
        buildPlanPutRequest({ priceYearly: '100000000000.000' })
      )
      expect(res.status).toBe(400)

      const [dbPlan] = await testDb.select().from(schema.subscriptionPlans)
      expect(dbPlan.priceYearly).toBe('50.000')
      expect(dbPlan.fileStorageCapBytes).toBe(DEFAULT_CAP_BYTES)
      expect(await testDb.select().from(schema.planPriceHistory)).toHaveLength(0)
    })

    it('returns 400 (not 500) for 10^9 GB fileStorageCapGb and leaves stored values unchanged', async () => {
      const res = await putSysPlan(
        buildPlanPutRequest({ fileStorageCapGb: 1e9 })
      )
      expect(res.status).toBe(400)

      const [dbPlan] = await testDb.select().from(schema.subscriptionPlans)
      expect(dbPlan.priceYearly).toBe('50.000')
      expect(dbPlan.fileStorageCapBytes).toBe(DEFAULT_CAP_BYTES)
      expect(await testDb.select().from(schema.planPriceHistory)).toHaveLength(0)
    })
  })

  describe('PUT /api/sys-control/companies/[id]/storage-cap', () => {
    it('returns 401 without an admin session', async () => {
      mockValidateAdminSession.mockResolvedValueOnce(null)

      const res = await putCompanyStorageCap(
        buildStorageCapPutRequest(TENANT_ID, { fileStorageCapGb: 15 }),
        { params: Promise.resolve({ id: TENANT_ID }) }
      )
      expect(res.status).toBe(401)
    })

    it('sets and clears (null) tenants.file_storage_cap_override_bytes', async () => {
      const setRes = await putCompanyStorageCap(
        buildStorageCapPutRequest(TENANT_ID, { fileStorageCapGb: 15 }),
        { params: Promise.resolve({ id: TENANT_ID }) }
      )
      expect(setRes.status).toBe(200)

      let tenant = await testDb.query.tenants.findFirst({
        where: eq(schema.tenants.id, TENANT_ID),
      })
      expect(tenant?.fileStorageCapOverrideBytes).toBe(15 * BYTES_PER_GB)

      const clearRes = await putCompanyStorageCap(
        buildStorageCapPutRequest(TENANT_ID, { fileStorageCapGb: null }),
        { params: Promise.resolve({ id: TENANT_ID }) }
      )
      expect(clearRes.status).toBe(200)

      tenant = await testDb.query.tenants.findFirst({
        where: eq(schema.tenants.id, TENANT_ID),
      })
      expect(tenant?.fileStorageCapOverrideBytes).toBeNull()
    })

    it('returns 400 (not 500) for 10^9 GB storage cap override and leaves override unchanged', async () => {
      const res = await putCompanyStorageCap(
        buildStorageCapPutRequest(TENANT_ID, { fileStorageCapGb: 1e9 }),
        { params: Promise.resolve({ id: TENANT_ID }) }
      )
      expect(res.status).toBe(400)

      const tenant = await testDb.query.tenants.findFirst({
        where: eq(schema.tenants.id, TENANT_ID),
      })
      expect(tenant?.fileStorageCapOverrideBytes).toBeNull()
    })

    it('returns 400 for negative storage cap and leaves override unchanged', async () => {
      const res = await putCompanyStorageCap(
        buildStorageCapPutRequest(TENANT_ID, { fileStorageCapGb: -2 }),
        { params: Promise.resolve({ id: TENANT_ID }) }
      )
      expect(res.status).toBe(400)

      const tenant = await testDb.query.tenants.findFirst({
        where: eq(schema.tenants.id, TENANT_ID),
      })
      expect(tenant?.fileStorageCapOverrideBytes).toBeNull()
    })
  })

  describe('GET /api/plan (public)', () => {
    it('returns priceYearly, currency, and fileStorageCapBytes without requiring auth', async () => {
      mockValidateAdminSession.mockResolvedValue(null)

      const res = await getPublicPlan()
      expect(res.status).toBe(200)

      const body = (await res.json()) as {
        priceYearly: string
        currency: string
        fileStorageCapBytes: number
      }
      expect(body).toEqual({
        priceYearly: '50.000',
        currency: 'KWD',
        fileStorageCapBytes: DEFAULT_CAP_BYTES,
      })
    })
  })
})
