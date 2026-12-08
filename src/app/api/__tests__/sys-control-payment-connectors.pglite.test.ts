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
    rowMode === 'array' ? { rowMode: 'array' } : undefined,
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
    },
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

// Both the admin rate limiter and the audit trail read the client ip and the
// user agent from the headers of the request.
jest.mock('next/headers', () => ({
  headers: async () =>
    new Headers({
      'x-forwarded-for': '203.0.113.10',
      'user-agent': 'jest-payment-connectors',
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
import * as connectorSettings from '@/lib/payments/gateways/settings'
import * as connectedCount from '@/lib/payments/tenant-connectors/connected-count'
import { logError } from '@/lib/ai/error-logger'
import {
  GET as getPaymentConnectors,
  PUT as putPaymentConnectors,
} from '@/app/api/sys-control/payment-connectors/route'
import { PUT as putPrimaryConnector } from '@/app/api/sys-control/payment-connectors/primary/route'
import { PUT as putConnectorMode } from '@/app/api/sys-control/payment-connectors/mode/route'
import { PUT as putSetting } from '@/app/api/sys-control/settings/route'

const mockValidateAdminSession = validateAdminSession as jest.Mock

const SUPER_ADMIN_ID = '55555555-5555-4555-8555-555555555555'
const VISIBILITY_KEY = 'payment_connector_visibility'
const PRIMARY_KEY = 'payment_primary_connector'
const MODE_KEY = 'payment_connector_mode'

function buildPutRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/sys-control/payment-connectors', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function buildPrimaryRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/sys-control/payment-connectors/primary', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function buildSettingRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/sys-control/settings', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function buildModeRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/sys-control/payment-connectors/mode', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('the payment connectors of the super admin (PGlite)', () => {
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

    testDb = drizzle(drizzleClient as never, { schema })

    await testDb.insert(schema.superAdmins).values({
      id: SUPER_ADMIN_ID,
      email: 'super@example.com',
      passwordHash: 'hash',
      fullName: 'Super Admin',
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
    })

    await testDb.delete(schema.adminAuditLogs)
    await testDb.delete(schema.systemSettings)
  })

  it('still answers the state of the connectors when the count of the companies fails', async () => {
    const spy = jest
      .spyOn(connectedCount, 'countConnectedTenantsByProvider')
      .mockRejectedValue(new Error('the count failed'))
    try {
      const res = await getPaymentConnectors(
        new NextRequest('http://localhost/api/sys-control/payment-connectors'),
      )
      expect(res.status).toBe(200)
      const body = (await res.json()) as {
        providers: Array<{ provider: string; connectedTenants: number | null }>
      }
      expect(body.providers.map((entry) => entry.connectedTenants)).toEqual([null, null, null])
      expect(logError).toHaveBeenCalledWith(
        'api/sys-control/payment-connectors:connected-count',
        expect.any(Error),
      )
    } finally {
      spy.mockRestore()
    }
  })

  describe('the primary connector of the platform', () => {
    const envKeys = [
      'TAP_SANDBOX_SECRET_KEY',
      'TAP_LIVE_SECRET_KEY',
      'TAP_MODE',
      'TAP_BASE_CURRENCY',
      'MYFATOORAH_SANDBOX_API_KEY',
      'MYFATOORAH_SANDBOX_WEBHOOK_SECRET',
      'MYFATOORAH_LIVE_API_KEY',
      'MYFATOORAH_LIVE_WEBHOOK_SECRET',
      'MYFATOORAH_MODE',
      'MYFATOORAH_BASE_CURRENCY',
      'UPAYMENTS_SANDBOX_API_KEY',
      'UPAYMENTS_SANDBOX_SECRET_KEY',
      'UPAYMENTS_LIVE_API_KEY',
      'UPAYMENTS_LIVE_SECRET_KEY',
      'UPAYMENTS_MODE',
      'UPAYMENTS_BASE_CURRENCY',
    ] as const

    const savedEnv: Record<string, string | undefined> = {}

    beforeEach(() => {
      for (const key of envKeys) {
        savedEnv[key] = process.env[key]
        delete process.env[key]
      }
      process.env.TAP_SANDBOX_SECRET_KEY = 'sk_test_fake_key_for_the_tests_only'
      // The account of the platform is in the Kuwaiti dinar: a connector
      // whose account is in another currency may not take a payment.
      process.env.TAP_BASE_CURRENCY = 'KWD'
    })

    afterEach(() => {
      for (const key of envKeys) {
        if (savedEnv[key] === undefined) delete process.env[key]
        else process.env[key] = savedEnv[key]
      }
    })

    it('refuses an admin that has no session', async () => {
      mockValidateAdminSession.mockResolvedValue(null)

      const res = await putPrimaryConnector(buildPrimaryRequest({ provider: 'tap' }))
      expect(res.status).toBe(401)

      const rows = await testDb.select().from(schema.systemSettings)
      expect(rows).toHaveLength(0)
    })

    it('refuses a provider the platform does not know', async () => {
      const res = await putPrimaryConnector(buildPrimaryRequest({ provider: 'stripe' }))
      expect(res.status).toBe(400)

      const rows = await testDb.select().from(schema.systemSettings)
      expect(rows).toHaveLength(0)
    })

    it('refuses a connector that is hidden from the customers', async () => {
      await testDb.insert(schema.systemSettings).values({
        key: VISIBILITY_KEY,
        value: { tap: false },
      })

      const res = await putPrimaryConnector(buildPrimaryRequest({ provider: 'tap' }))
      expect(res.status).toBe(409)
      expect(((await res.json()) as { reason?: string }).reason).toBe('hidden')

      const rows = await testDb.select().from(schema.systemSettings)
      expect(rows).toHaveLength(1)
      expect(rows[0].key).toBe(VISIBILITY_KEY)
    })

    it('refuses a connector that is not configured for its environment', async () => {
      delete process.env.TAP_SANDBOX_SECRET_KEY

      const res = await putPrimaryConnector(buildPrimaryRequest({ provider: 'tap' }))
      expect(res.status).toBe(409)
      expect(((await res.json()) as { reason?: string }).reason).toBe('no_key')

      const rows = await testDb.select().from(schema.systemSettings)
      expect(rows).toHaveLength(0)
    })

    it('refuses a connector whose account is not in the currency of the plan', async () => {
      // The keys of the connector are there, so the card of the admin says
      // it is set up. The account of the merchant is in another currency
      // though: the money of the customer would not be the money of the
      // plan, so the connector may not be the primary one.
      process.env.TAP_BASE_CURRENCY = 'BHD'

      const res = await putPrimaryConnector(buildPrimaryRequest({ provider: 'tap' }))
      expect(res.status).toBe(409)
      expect(((await res.json()) as { reason?: string }).reason).toBe('currency')

      const rows = await testDb.select().from(schema.systemSettings)
      expect(rows).toHaveLength(0)
    })

    it('says the key belongs to the other environment', async () => {
      process.env.TAP_SANDBOX_SECRET_KEY = 'sk_live_fake_key_for_the_tests_only'

      const res = await putPrimaryConnector(buildPrimaryRequest({ provider: 'tap' }))
      expect(res.status).toBe(409)
      const body = (await res.json()) as Record<string, unknown>
      expect(body).toMatchObject({
        code: 'CONNECTOR_NOT_AVAILABLE',
        reason: 'key_prefix',
        provider: 'tap',
        mode: 'sandbox',
      })
      // The answer names the check, never the key.
      expect(JSON.stringify(body)).not.toContain('fake_key')
    })

    it('says the address of the application is not a usable return url', async () => {
      const savedUrl = process.env.NEXT_PUBLIC_APP_URL
      process.env.NEXT_PUBLIC_APP_URL = 'http://example.com'
      try {
        const res = await putPrimaryConnector(buildPrimaryRequest({ provider: 'tap' }))
        expect(res.status).toBe(409)
      expect(((await res.json()) as { reason?: string }).reason).toBe('app_url')
      } finally {
        if (savedUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL
        else process.env.NEXT_PUBLIC_APP_URL = savedUrl
      }
    })

    it('says the environment of the connector could not be read', async () => {
      const spy = jest.spyOn(connectorSettings, 'readConnectorMode').mockResolvedValue(null)
      try {
        const res = await putPrimaryConnector(buildPrimaryRequest({ provider: 'tap' }))
        expect(res.status).toBe(409)
      expect(((await res.json()) as { reason?: string }).reason).toBe('no_mode')
      } finally {
        spy.mockRestore()
      }
    })

    it('chooses the connector and writes what it did to the trail of the admin', async () => {
      const res = await putPrimaryConnector(buildPrimaryRequest({ provider: 'tap' }))
      expect(res.status).toBe(200)

      const body = (await res.json()) as { key?: string; value?: Record<string, unknown> }
      expect(body.key).toBe(PRIMARY_KEY)
      expect(body.value).toEqual({ provider: 'tap' })

      const [setting] = await testDb.select().from(schema.systemSettings)
      expect(setting.key).toBe(PRIMARY_KEY)
      expect(setting.value).toEqual({ provider: 'tap' })

      const audit = await testDb.select().from(schema.adminAuditLogs)
      expect(audit).toHaveLength(1)
      expect(audit[0].superAdminId).toBe(SUPER_ADMIN_ID)
      expect(audit[0].action).toBe('update')
      expect(audit[0].resource).toBe('setting')
      expect(audit[0].resourceId).toBe(setting.id)
      expect(audit[0].details).toEqual({
        key: PRIMARY_KEY,
        provider: 'tap',
        from: null,
        to: 'tap',
      })
    })

    it('says which connector was the primary one before', async () => {
      await testDb.insert(schema.systemSettings).values({
        key: PRIMARY_KEY,
        value: { provider: 'myfatoorah' },
      })

      const res = await putPrimaryConnector(buildPrimaryRequest({ provider: 'tap' }))
      expect(res.status).toBe(200)

      const audit = await testDb.select().from(schema.adminAuditLogs)
      expect(audit[0].details).toEqual({
        key: PRIMARY_KEY,
        provider: 'tap',
        from: 'myfatoorah',
        to: 'tap',
      })
    })

    it('keeps the other connectors when one of them is hidden', async () => {
      await testDb.insert(schema.systemSettings).values({
        key: VISIBILITY_KEY,
        value: { myfatoorah: true, tap: false },
      })

      const res = await putPrimaryConnector(buildPrimaryRequest({ provider: 'myfatoorah' }))
      expect(res.status).toBe(409)
    })

    it('chooses UPayments as the connector of the platform', async () => {
      process.env.UPAYMENTS_SANDBOX_API_KEY = 'upayments_api_key'
      process.env.UPAYMENTS_SANDBOX_SECRET_KEY = 'upayments_secret_key'
      process.env.UPAYMENTS_BASE_CURRENCY = 'KWD'

      const res = await putPrimaryConnector(buildPrimaryRequest({ provider: 'upayments' }))
      expect(res.status).toBe(200)

      const body = (await res.json()) as { key?: string; value?: Record<string, unknown> }
      expect(body.key).toBe(PRIMARY_KEY)
      expect(body.value).toEqual({ provider: 'upayments' })

      const [setting] = await testDb.select().from(schema.systemSettings)
      expect(setting.key).toBe(PRIMARY_KEY)
      expect(setting.value).toEqual({ provider: 'upayments' })

      const audit = await testDb.select().from(schema.adminAuditLogs)
      expect(audit).toHaveLength(1)
      expect(audit[0].details).toEqual({
        key: PRIMARY_KEY,
        provider: 'upayments',
        from: null,
        to: 'upayments',
      })
    })

    it('refuses UPayments while it is not set up for its environment', async () => {
      const res = await putPrimaryConnector(buildPrimaryRequest({ provider: 'upayments' }))
      expect(res.status).toBe(409)

      const rows = await testDb.select().from(schema.systemSettings)
      expect(rows).toHaveLength(0)
    })
  })

  describe('the environment of a connector', () => {
    const envKeys = [
      'TAP_SANDBOX_SECRET_KEY',
      'TAP_LIVE_SECRET_KEY',
      'TAP_MODE',
      'MYFATOORAH_SANDBOX_API_KEY',
      'MYFATOORAH_SANDBOX_WEBHOOK_SECRET',
      'MYFATOORAH_LIVE_API_KEY',
      'MYFATOORAH_LIVE_WEBHOOK_SECRET',
      'MYFATOORAH_MODE',
      'UPAYMENTS_SANDBOX_API_KEY',
      'UPAYMENTS_SANDBOX_SECRET_KEY',
      'UPAYMENTS_LIVE_API_KEY',
      'UPAYMENTS_LIVE_SECRET_KEY',
      'UPAYMENTS_MODE',
      'UPAYMENTS_BASE_CURRENCY',
    ] as const

    const savedEnv: Record<string, string | undefined> = {}

    beforeEach(() => {
      for (const key of envKeys) {
        savedEnv[key] = process.env[key]
        delete process.env[key]
      }
      process.env.TAP_SANDBOX_SECRET_KEY = 'sk_test_fake_key_for_the_tests_only'
    })

    afterEach(() => {
      for (const key of envKeys) {
        if (savedEnv[key] === undefined) delete process.env[key]
        else process.env[key] = savedEnv[key]
      }
    })

    it('refuses an admin that has no session', async () => {
      mockValidateAdminSession.mockResolvedValue(null)

      const res = await putConnectorMode(buildModeRequest({ provider: 'tap', mode: 'live' }))
      expect(res.status).toBe(401)

      const rows = await testDb.select().from(schema.systemSettings)
      expect(rows).toHaveLength(0)
    })

    it('refuses a provider the platform does not know', async () => {
      const res = await putConnectorMode(buildModeRequest({ provider: 'stripe', mode: 'live' }))
      expect(res.status).toBe(400)
    })

    it('refuses the live environment of a provider that is not set up for it', async () => {
      const res = await putConnectorMode(buildModeRequest({ provider: 'tap', mode: 'live' }))
      expect(res.status).toBe(409)

      const rows = await testDb.select().from(schema.systemSettings)
      expect(rows).toHaveLength(0)
    })

    it('switches a connector to the live environment when it is set up for it', async () => {
      process.env.TAP_LIVE_SECRET_KEY = 'sk_live_fake_key_for_the_tests_only'

      const res = await putConnectorMode(buildModeRequest({ provider: 'tap', mode: 'live' }))
      expect(res.status).toBe(200)

      const body = (await res.json()) as { key?: string; mode?: string }
      expect(body.key).toBe(MODE_KEY)
      expect(body.mode).toBe('live')

      const [setting] = await testDb.select().from(schema.systemSettings)
      expect(setting.key).toBe(MODE_KEY)
      expect(setting.value).toEqual({ tap: 'live' })

      const audit = await testDb.select().from(schema.adminAuditLogs)
      expect(audit).toHaveLength(1)
      expect(audit[0].superAdminId).toBe(SUPER_ADMIN_ID)
      expect(audit[0].resourceId).toBe(setting.id)
      expect(audit[0].details).toEqual({
        key: MODE_KEY,
        provider: 'tap',
        from: 'sandbox',
        to: 'live',
      })
    })

    it('switches a connector back to the sandbox without any live secret', async () => {
      await testDb.insert(schema.systemSettings).values({
        key: MODE_KEY,
        value: { tap: 'live' },
      })

      const res = await putConnectorMode(buildModeRequest({ provider: 'tap', mode: 'sandbox' }))
      expect(res.status).toBe(200)

      const [setting] = await testDb.select().from(schema.systemSettings)
      expect(setting.value).toEqual({ tap: 'sandbox' })

      const audit = await testDb.select().from(schema.adminAuditLogs)
      expect(audit[0].details).toEqual({
        key: MODE_KEY,
        provider: 'tap',
        from: 'live',
        to: 'sandbox',
      })
    })

    it('refuses the live environment of UPayments when it is not set up for it', async () => {
      const res = await putConnectorMode(buildModeRequest({ provider: 'upayments', mode: 'live' }))
      expect(res.status).toBe(409)

      const rows = await testDb.select().from(schema.systemSettings)
      expect(rows).toHaveLength(0)
    })

    it('switches UPayments to the live environment and writes what it did to the trail', async () => {
      process.env.UPAYMENTS_LIVE_API_KEY = 'upayments_live_api_key'
      process.env.UPAYMENTS_LIVE_SECRET_KEY = 'upayments_live_secret_key'

      const res = await putConnectorMode(buildModeRequest({ provider: 'upayments', mode: 'live' }))
      expect(res.status).toBe(200)

      const body = (await res.json()) as { key?: string; mode?: string }
      expect(body.key).toBe(MODE_KEY)
      expect(body.mode).toBe('live')

      const [setting] = await testDb.select().from(schema.systemSettings)
      expect(setting.key).toBe(MODE_KEY)
      expect(setting.value).toEqual({ upayments: 'live' })

      const audit = await testDb.select().from(schema.adminAuditLogs)
      expect(audit).toHaveLength(1)
      expect(audit[0].superAdminId).toBe(SUPER_ADMIN_ID)
      expect(audit[0].details).toEqual({
        key: MODE_KEY,
        provider: 'upayments',
        from: 'sandbox',
        to: 'live',
      })
    })

    it('keeps the environment of the other connectors', async () => {
      await testDb.insert(schema.systemSettings).values({
        key: MODE_KEY,
        value: { myfatoorah: 'live' },
      })

      const res = await putConnectorMode(buildModeRequest({ provider: 'tap', mode: 'sandbox' }))
      expect(res.status).toBe(200)

      const [setting] = await testDb.select().from(schema.systemSettings)
      expect(setting.value).toEqual({ myfatoorah: 'live', tap: 'sandbox' })
    })
  })

  it('refuses an admin that has no session', async () => {
    mockValidateAdminSession.mockResolvedValue(null)

    const res = await putPaymentConnectors(buildPutRequest({ provider: 'tap', visible: false }))
    expect(res.status).toBe(401)

    const rows = await testDb.select().from(schema.systemSettings)
    expect(rows).toHaveLength(0)
  })

  it('refuses a provider the platform does not know', async () => {
    const res = await putPaymentConnectors(buildPutRequest({ provider: 'stripe', visible: false }))
    expect(res.status).toBe(400)

    const rows = await testDb.select().from(schema.systemSettings)
    expect(rows).toHaveLength(0)
  })

  it('hides a connector and writes what it did to the trail of the admin', async () => {
    const res = await putPaymentConnectors(buildPutRequest({ provider: 'tap', visible: false }))
    expect(res.status).toBe(200)

    const body = (await res.json()) as { key?: string; value?: Record<string, unknown> }
    expect(body.key).toBe(VISIBILITY_KEY)
    expect(body.value).toEqual({ tap: false })

    const [setting] = await testDb.select().from(schema.systemSettings)
    expect(setting.key).toBe(VISIBILITY_KEY)
    expect(setting.value).toEqual({ tap: false })

    const audit = await testDb.select().from(schema.adminAuditLogs)
    expect(audit).toHaveLength(1)
    expect(audit[0].superAdminId).toBe(SUPER_ADMIN_ID)
    expect(audit[0].action).toBe('update')
    expect(audit[0].resource).toBe('setting')
    expect(audit[0].resourceId).toBe(setting.id)
    expect(audit[0].details).toEqual({
      key: VISIBILITY_KEY,
      provider: 'tap',
      from: true,
      to: false,
    })
  })

  it('keeps the other connectors when one of them is hidden', async () => {
    await testDb.insert(schema.systemSettings).values({
      key: VISIBILITY_KEY,
      value: { myfatoorah: true, tap: true },
    })

    const res = await putPaymentConnectors(buildPutRequest({ provider: 'tap', visible: false }))
    expect(res.status).toBe(200)

    const [setting] = await testDb.select().from(schema.systemSettings)
    expect(setting.value).toEqual({ myfatoorah: true, tap: false })

    const audit = await testDb.select().from(schema.adminAuditLogs)
    expect(audit[0].details).toEqual({
      key: VISIBILITY_KEY,
      provider: 'tap',
      from: true,
      to: false,
    })
  })

  it('shows every connector and says how many companies have one of their own', async () => {
    const res = await getPaymentConnectors(
      new NextRequest('http://localhost/api/sys-control/payment-connectors'),
    )
    expect(res.status).toBe(200)

    const body = (await res.json()) as {
      providers: Array<{
        provider: string
        visible: boolean
        configured: boolean
        mode: string | null
        connectedTenants: number
      }>
    }

    expect(body.providers.map((entry) => entry.provider)).toEqual([
      'myfatoorah',
      'tap',
      'upayments',
    ])
    // A connector that was never switched off is visible.
    expect(body.providers.every((entry) => entry.visible)).toBe(true)
    // No company has a connector of its own until PR 3c.
    expect(body.providers.every((entry) => entry.connectedTenants === 0)).toBe(true)
  })

  it('counts the companies that have a connection of their own', async () => {
    const tenantId = '66666666-6666-4666-8666-666666666666'
    const connectionId = '77777777-7777-4777-8777-777777777777'

    await testDb.insert(schema.tenants).values({
      id: tenantId,
      name: 'Connected Store',
      slug: 'connected-store',
      email: 'connected@example.com',
      currency: 'KWD',
    })
    await testDb.insert(schema.paymentConnections).values({
      id: connectionId,
      tenantId,
      provider: 'myfatoorah',
      mode: 'sandbox',
      baseCurrency: 'KWD',
      sandboxSecretEnc: 'v1.ZmFrZQ.ZmFrZQ==.ZmFrZQ==',
      sandboxSecretLast4: '1234',
    })

    const res = await getPaymentConnectors(
      new NextRequest('http://localhost/api/sys-control/payment-connectors'),
    )
    const body = (await res.json()) as {
      providers: Array<{ provider: string; connectedTenants: number }>
    }
    expect(body.providers.find((entry) => entry.provider === 'myfatoorah')?.connectedTenants).toBe(1)
    expect(body.providers.find((entry) => entry.provider === 'tap')?.connectedTenants).toBe(0)

    // A connection without a secret is not a connection yet.
    await testDb
      .update(schema.paymentConnections)
      .set({ sandboxSecretEnc: null })
      .where(eq(schema.paymentConnections.id, connectionId))

    const after = await getPaymentConnectors(
      new NextRequest('http://localhost/api/sys-control/payment-connectors'),
    )
    const afterBody = (await after.json()) as {
      providers: Array<{ provider: string; connectedTenants: number }>
    }
    expect(
      afterBody.providers.find((entry) => entry.provider === 'myfatoorah')?.connectedTenants,
    ).toBe(0)

    await testDb.delete(schema.paymentConnections)
  })

  it('keeps both changes when two admins change two connectors at the same moment', async () => {
    // The read of the setting and the write of the setting are one
    // transaction, and the map of the setting is merged and never replaced:
    // a change of one connector never erases the state of another one.
    const [tap, myfatoorah] = await Promise.all([
      putPaymentConnectors(buildPutRequest({ provider: 'tap', visible: false })),
      putPaymentConnectors(buildPutRequest({ provider: 'myfatoorah', visible: false })),
    ])

    expect(tap.status).toBe(200)
    expect(myfatoorah.status).toBe(200)

    const [setting] = await testDb.select().from(schema.systemSettings)
    expect(setting.value).toEqual({ tap: false, myfatoorah: false })

    // Both changes are in the trail of the admin.
    const audit = await testDb.select().from(schema.adminAuditLogs)
    expect(audit).toHaveLength(2)
    expect(audit.map((row) => (row.details as { provider?: string }).provider).sort()).toEqual([
      'myfatoorah',
      'tap',
    ])
  })

  it('refuses to write the settings of the payment connectors through the general route', async () => {
    // The connectors of the platform have their own routes: those routes
    // check the rules of the platform and write the trail of the admin.
    const keys = [
      'payment_connector_visibility',
      'payment_primary_connector',
      'payment_connector_mode',
      'payment_gateways_status',
    ]

    for (const key of keys) {
      const res = await putSetting(buildSettingRequest({ key, value: { provider: 'tap' } }))
      expect(res.status).toBe(400)

      const body = (await res.json()) as { code?: string }
      expect(body.code).toBe('USE_PAYMENT_CONNECTORS_ROUTE')
    }

    const rows = await testDb.select().from(schema.systemSettings)
    expect(rows).toHaveLength(0)
  })

  it('takes no connector as the primary one when the admin says so', async () => {
    const res = await putPrimaryConnector(buildPrimaryRequest({ provider: null }))
    expect(res.status).toBe(200)

    const [setting] = await testDb.select().from(schema.systemSettings)
    expect(setting.key).toBe(PRIMARY_KEY)
    expect(setting.value).toEqual({ provider: null })

    const audit = await testDb.select().from(schema.adminAuditLogs)
    expect(audit[0].details).toEqual({
      key: PRIMARY_KEY,
      provider: null,
      from: null,
      to: null,
    })
  })

  it('says that a connector is hidden when the setting says so', async () => {
    await testDb.insert(schema.systemSettings).values({
      key: VISIBILITY_KEY,
      value: { tap: false },
    })

    const res = await getPaymentConnectors(
      new NextRequest('http://localhost/api/sys-control/payment-connectors'),
    )

    const body = (await res.json()) as { providers: Array<{ provider: string; visible: boolean }> }
    const tap = body.providers.find((entry) => entry.provider === 'tap')
    const myfatoorah = body.providers.find((entry) => entry.provider === 'myfatoorah')
    expect(tap?.visible).toBe(false)
    expect(myfatoorah?.visible).toBe(true)
  })
})
