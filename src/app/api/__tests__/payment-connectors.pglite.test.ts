/** @jest-environment node */
import crypto from 'node:crypto'
import Module from 'node:module'
import path from 'node:path'
import fs from 'node:fs'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = { text: string; values?: unknown[]; rowMode?: 'array' }

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) throw new Error('PGlite testDb is not initialized yet')
  return testDb
}

jest.mock('@/lib/db', () => {
  // The routes of the family refuse a branch-limited person with the scope of
  // the request (station 1.9b, disposition C). The real withTenant loads that
  // scope; this stand-in loads the company scope, which is the actor of every
  // case of this file.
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
    },
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (ctx: object, cb: (tx: unknown) => Promise<unknown>) => {
      setRequestScope(ctx, COMPANY_SCOPE)
      return cb(getTestDb())
    }),
    withTenantTransaction: jest.fn(
      async (ctx: object, cb: (tx: unknown) => Promise<unknown>) => {
        setRequestScope(ctx, COMPANY_SCOPE)
        return getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0])
      },
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { logError } from '@/lib/ai/error-logger'
import { registerPermissionOverrides, resetPermissionOverrides } from '@/lib/auth/roles'
import { setGatewayFetchImpl, resetGatewayFetchImpl } from '@/lib/payments/gateways/config'
import type { GatewayFetch, GatewayHttpResponse } from '@/lib/payments/gateways/types'
import { GET as connectorsGet, POST as connectorsPost } from '@/app/api/settings/payment-connectors/route'
import { PUT as labelPut } from '@/app/api/settings/payment-connectors/[id]/route'
import {
  PUT as credentialsPut,
  DELETE as credentialsDelete,
} from '@/app/api/settings/payment-connectors/[id]/credentials/route'
import { PUT as modePut } from '@/app/api/settings/payment-connectors/[id]/mode/route'
import { POST as testPost } from '@/app/api/settings/payment-connectors/[id]/test/route'
import { resetConnectionTestLimiter } from '@/lib/payments/tenant-connectors/rate-limit'
import { withTenantTransaction } from '@/lib/db'
import { systemTenant } from '@/lib/db/system-tenant'
import {
  blobOf,
  createConnector,
  recordConnectorTest,
} from '@/lib/payments/tenant-connectors/service'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const OTHER_TENANT_ID = '33333333-3333-4333-8333-333333333333'

const API_KEY = 'sk_test_fake_key_1234567890'
const WEBHOOK_SECRET = 'fake_webhook_secret_value'
const TAP_LIVE_KEY = 'sk_live_fake_key_1234567890'

/** A key of the tests. It is made here and never leaves the process. */
const FAKE_SECRETS_KEY = crypto.randomBytes(32).toString('base64')

interface SessionUser {
  id: string
  role: string
  customRoleId?: string | null
  tenantId: string
}

function ownerSession(): { user: SessionUser } {
  return {
    user: {
      id: USER_ID,
      role: 'owner',
      customRoleId: null,
      tenantId: TENANT_ID,
    },
  }
}

function sessionWith(user: SessionUser): { user: SessionUser } {
  return { user }
}

function jsonRequest(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

async function replayMigrations(): Promise<void> {
  const drizzleDir = path.join(process.cwd(), 'drizzle')
  const journal = JSON.parse(fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')) as {
    entries: Array<{ tag: string }>
  }
  for (const entry of journal.entries) {
    const rawSql = fs.readFileSync(path.join(drizzleDir, entry.tag + '.sql'), 'utf8')
    const statements = rawSql
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
    for (const piece of statements) {
      await pglite.exec(piece)
    }
  }
}

beforeAll(async () => {
  process.env.PAYMENT_SECRETS_KEY = FAKE_SECRETS_KEY
  process.env.PAYMENT_SECRETS_KEY_VERSION = '1'

  pglite = new PGlite()
  const fakeClient = {
    async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
      const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
      const params =
        values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
      // The driver of drizzle asks for the rows in the array mode: the columns
      // are mapped by their position, and the fields of the answer name them.
      const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined
      const res = await pglite.query(
        text,
        params,
        rowMode === 'array' ? { rowMode: 'array' } : undefined,
      )
      return {
        rows: res.rows,
        rowCount: res.affectedRows ?? res.rows.length,
        fields: res.fields,
        command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
      }
    },
    release() {},
  }
  await replayMigrations()
  testDb = drizzle(fakeClient as never, { schema })

  await testDb.insert(schema.tenants).values({
    id: TENANT_ID,
    name: 'Connector Store',
    slug: 'connector-store',
    email: 'store@example.com',
    currency: 'KWD',
  })
  await testDb.insert(schema.tenants).values({
    id: OTHER_TENANT_ID,
    name: 'Other Store',
    slug: 'other-store',
    email: 'other@example.com',
    currency: 'KWD',
  })
  await testDb.insert(schema.users).values({
    id: USER_ID,
    tenantId: TENANT_ID,
    email: 'owner@example.com',
    passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
    fullName: 'Store Owner',
    role: 'owner',
  })
}, 180000)

afterAll(async () => {
  resetGatewayFetchImpl()
  await pglite.close()
})

beforeEach(async () => {
  ;(authWithCompany as jest.Mock).mockResolvedValue(ownerSession())
  ;(logError as jest.Mock).mockClear()
  resetConnectionTestLimiter()

  // Every test starts with a company that has no connection yet.
  await testDb.delete(schema.activityLogs)
  await testDb.delete(schema.paymentConnections)
})

afterEach(() => {
  // The permission overrides live in the module of the permissions: the
  // override of one test must never answer the permission of the next one.
  resetPermissionOverrides()
})

async function createConnection(provider: string, label?: string): Promise<string> {
  const res = await connectorsPost(
    jsonRequest('http://localhost/api/settings/payment-connectors', 'POST', {
      provider,
      label,
    }),
  )
  expect(res.status).toBe(201)
  const body = await res.json()
  return body.id as string
}

async function setCredentials(
  id: string,
  body: Record<string, unknown>,
): Promise<{ status: number; text: string }> {
  const res = await credentialsPut(
    jsonRequest('http://localhost/api/settings/payment-connectors/' + id + '/credentials', 'PUT', body),
    { params: Promise.resolve({ id }) },
  )
  return { status: res.status, text: await res.text() }
}

describe('the payment connectors of a company', () => {
  it('refuses a session that is not the owner of the company', async () => {
    for (const role of ['manager', 'cashier']) {
      ;(authWithCompany as jest.Mock).mockResolvedValue(
        sessionWith({ id: USER_ID, role, tenantId: TENANT_ID }),
      )
      const res = await connectorsGet()
      expect(res.status).toBe(403)
    }
  })

  it('refuses a custom role that carries the permission', async () => {
    // The permission is granted to the custom role of the manager, so only
    // the owner check of the route can refuse the request.
    registerPermissionOverrides({
      getPermissionOverride: () => undefined,
      getCustomRolePermission: () => true,
      getCustomRoleBaseRole: () => 'manager',
    })
    ;(authWithCompany as jest.Mock).mockResolvedValue(
      sessionWith({
        id: USER_ID,
        role: 'manager',
        customRoleId: '44444444-4444-4444-8444-444444444444',
        tenantId: TENANT_ID,
      }),
    )

    const res = await connectorsGet()
    expect(res.status).toBe(403)
  })

  it('refuses a request without a session', async () => {
    ;(authWithCompany as jest.Mock).mockResolvedValue(null)
    const res = await connectorsGet()
    expect(res.status).toBe(401)
  })

  it('creates the connection of a provider in the sandbox, with no secret', async () => {
    const id = await createConnection('myfatoorah', 'Our account')

    const row = await testDb
      .select()
      .from(schema.paymentConnections)
      .where(eq(schema.paymentConnections.id, id))
    expect(row[0].provider).toBe('myfatoorah')
    expect(row[0].mode).toBe('sandbox')
    expect(row[0].sandboxSecretEnc).toBeNull()
    expect(row[0].liveSecretEnc).toBeNull()
    expect(row[0].baseCurrency).toBe('KWD')
    expect(row[0].label).toBe('Our account')
  })

  it('writes the trail of the creation, without a secret', async () => {
    const id = await createConnection('myfatoorah')

    const logs = await testDb
      .select()
      .from(schema.activityLogs)
      .where(eq(schema.activityLogs.entityId, id))
    expect(logs).toHaveLength(1)
    expect(logs[0].action).toBe('create')
    expect(logs[0].entityType).toBe('payment_connection')
    expect(logs[0].metadata).toMatchObject({
      provider: 'myfatoorah',
      connectionId: id,
      field: 'connection',
      from: null,
      to: 'created',
    })
  })

  it('refuses a second connection of the same provider', async () => {
    await createConnection('myfatoorah')
    const res = await connectorsPost(
      jsonRequest('http://localhost/api/settings/payment-connectors', 'POST', {
        provider: 'myfatoorah',
      }),
    )
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('CONNECTION_EXISTS')
  })

  it('refuses a new connection of a provider the administrator hid', async () => {
    await testDb
      .insert(schema.systemSettings)
      .values({ key: 'payment_connector_visibility', value: { myfatoorah: false } })

    const res = await connectorsPost(
      jsonRequest('http://localhost/api/settings/payment-connectors', 'POST', {
        provider: 'myfatoorah',
      }),
    )
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('PROVIDER_HIDDEN')

    await testDb
      .delete(schema.systemSettings)
      .where(eq(schema.systemSettings.key, 'payment_connector_visibility'))
  })

  it('saves the credentials of a mode, and never shows them again', async () => {
    const id = await createConnection('myfatoorah')

    const saved = await setCredentials(id, {
      mode: 'sandbox',
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
    })
    expect(saved.status).toBe(200)
    expect(saved.text).not.toContain(API_KEY)
    expect(saved.text).not.toContain(WEBHOOK_SECRET)
    expect(saved.text).toContain('7890')

    const row = await testDb
      .select()
      .from(schema.paymentConnections)
      .where(eq(schema.paymentConnections.id, id))
    expect(row[0].sandboxSecretEnc).not.toContain(API_KEY)
    expect(row[0].sandboxSecretLast4).toBe('7890')
  })

  it('keeps the secret of the webhook when only the key is sent again', async () => {
    const id = await createConnection('myfatoorah')
    await setCredentials(id, {
      mode: 'sandbox',
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
    })

    const saved = await setCredentials(id, { mode: 'sandbox', apiKey: API_KEY + 'X' })
    expect(saved.status).toBe(200)

    const { readCredentials } = await import('@/lib/payments/tenant-connectors/service')
    const row = await testDb
      .select()
      .from(schema.paymentConnections)
      .where(eq(schema.paymentConnections.id, id))
    const credentials = readCredentials(row[0], 'sandbox')
    expect(credentials?.apiKey).toBe(API_KEY + 'X')
    expect(credentials?.webhookSecret).toBe(WEBHOOK_SECRET)
  })

  it('refuses the key of the wrong environment of Tap', async () => {
    const id = await createConnection('tap')
    const saved = await setCredentials(id, { mode: 'sandbox', apiKey: TAP_LIVE_KEY })
    expect(saved.status).toBe(400)
    expect(JSON.parse(saved.text).code).toBe('INVALID_CREDENTIALS')
  })

  it('refuses the live mode while the live credentials are not set', async () => {
    const id = await createConnection('myfatoorah')
    await setCredentials(id, {
      mode: 'sandbox',
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
    })

    const res = await modePut(
      jsonRequest('http://localhost/api/settings/payment-connectors/' + id + '/mode', 'PUT', {
        mode: 'live',
      }),
      { params: Promise.resolve({ id }) },
    )
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('LIVE_NOT_CONFIGURED')
  })

  it('switches to the live mode once the live credentials are set', async () => {
    const id = await createConnection('myfatoorah')
    await setCredentials(id, {
      mode: 'sandbox',
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
    })
    await setCredentials(id, {
      mode: 'live',
      apiKey: 'live_fake_api_key_1234567890',
      webhookSecret: 'live_fake_webhook_secret',
    })

    const res = await modePut(
      jsonRequest('http://localhost/api/settings/payment-connectors/' + id + '/mode', 'PUT', {
        mode: 'live',
      }),
      { params: Promise.resolve({ id }) },
    )
    expect(res.status).toBe(200)
    expect((await res.json()).mode).toBe('live')

    const logs = await testDb
      .select()
      .from(schema.activityLogs)
      .where(eq(schema.activityLogs.entityId, id))
    const modeLog = logs.find((log) => (log.metadata as { field?: string })?.field === 'mode')
    expect(modeLog?.action).toBe('update')
    expect(modeLog?.metadata).toMatchObject({
      provider: 'myfatoorah',
      connectionId: id,
      field: 'mode',
      from: 'sandbox',
      to: 'live',
    })
  })

  it('clears the credentials of a mode, and goes back to the sandbox', async () => {
    const id = await createConnection('myfatoorah')
    await setCredentials(id, {
      mode: 'sandbox',
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
    })
    await setCredentials(id, {
      mode: 'live',
      apiKey: 'live_fake_api_key_1234567890',
      webhookSecret: 'live_fake_webhook_secret',
    })
    await modePut(
      jsonRequest('http://localhost/api/settings/payment-connectors/' + id + '/mode', 'PUT', {
        mode: 'live',
      }),
      { params: Promise.resolve({ id }) },
    )

    const res = await credentialsDelete(
      new NextRequest(
        'http://localhost/api/settings/payment-connectors/' + id + '/credentials?mode=live',
        { method: 'DELETE' },
      ),
      { params: Promise.resolve({ id }) },
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.mode).toBe('sandbox')
    expect(body.live.configured).toBe(false)

    const row = await testDb
      .select()
      .from(schema.paymentConnections)
      .where(eq(schema.paymentConnections.id, id))
    expect(row[0].liveSecretEnc).toBeNull()
    expect(row[0].sandboxSecretEnc).not.toBeNull()
  })

  it('lists the connections without a secret', async () => {
    const id = await createConnection('myfatoorah')
    await setCredentials(id, {
      mode: 'sandbox',
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
    })

    const res = await connectorsGet()
    const text = await res.text()
    expect(text).not.toContain(API_KEY)
    expect(text).not.toContain(WEBHOOK_SECRET)
    expect(text).not.toContain('sk_test_fake_key_1234567890')

    const body = JSON.parse(text)
    const provider = body.providers.find((p: { provider: string }) => p.provider === 'myfatoorah')
    expect(provider.visible).toBe(true)
    expect(provider.visibilityUnknown).toBe(false)
    expect(provider.connection.id).toBe(id)
    expect(provider.connection.sandbox).toEqual({ configured: true, last4: '7890' })
    expect(provider.connection.live).toEqual({ configured: false, last4: null })
  })

  it('says that the visibility cannot be verified when the setting cannot be read', async () => {
    const visibility = await import('@/lib/payments/gateways/visibility')
    const spy = jest
      .spyOn(visibility, 'readConnectorVisibility')
      .mockResolvedValue({ visible: false, unknown: true })

    const res = await connectorsGet()
    const body = await res.json()
    expect(body.visibilityUnknown).toBe(true)
    expect(body.providers.every((p: { visibilityUnknown: boolean }) => p.visibilityUnknown)).toBe(
      true,
    )

    spy.mockRestore()
  })

  it('tests the connection, and keeps nothing of the answer of the provider', async () => {
    const id = await createConnection('myfatoorah')
    await setCredentials(id, {
      mode: 'sandbox',
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
    })

    // MyFatoorah answers 200 for a refused key too: only the body tells the
    // two apart, and the body is never kept.
    const providerBody = { IsSuccess: true, secret_echo: WEBHOOK_SECRET }
    setGatewayFetchImpl(
      (async () =>
        ({
          ok: true,
          status: 200,
          json: async () => providerBody,
          text: async () => JSON.stringify(providerBody),
        }) as GatewayHttpResponse) as GatewayFetch,
    )

    const res = await testPost(
      jsonRequest('http://localhost/api/settings/payment-connectors/' + id + '/test', 'POST', {
        mode: 'sandbox',
      }),
      { params: Promise.resolve({ id }) },
    )
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(text).not.toContain(WEBHOOK_SECRET)
    expect(text).not.toContain(API_KEY)
    expect(JSON.parse(text).outcome).toBe('accepted')

    const row = await testDb
      .select()
      .from(schema.paymentConnections)
      .where(eq(schema.paymentConnections.id, id))
    expect(row[0].lastTestOk).toBe(true)
    expect(row[0].lastTestMode).toBe('sandbox')
    expect(row[0].lastTestedAt).not.toBeNull()
  })

  it('says that the provider refused the credentials', async () => {
    const id = await createConnection('myfatoorah')
    await setCredentials(id, {
      mode: 'sandbox',
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
    })

    setGatewayFetchImpl(
      (async () =>
        ({
          ok: false,
          status: 401,
          json: async () => ({ message: 'unauthorized' }),
          text: async () => 'unauthorized',
        }) as GatewayHttpResponse) as GatewayFetch,
    )

    const res = await testPost(
      jsonRequest('http://localhost/api/settings/payment-connectors/' + id + '/test', 'POST', {
        mode: 'sandbox',
      }),
      { params: Promise.resolve({ id }) },
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.outcome).toBe('rejected')
    expect(body.ok).toBe(false)

    const row = await testDb
      .select()
      .from(schema.paymentConnections)
      .where(eq(schema.paymentConnections.id, id))
    expect(row[0].lastTestOk).toBe(false)
  })

  it('says that the credentials were not verified when the provider fails', async () => {
    const id = await createConnection('myfatoorah')
    await setCredentials(id, {
      mode: 'sandbox',
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
    })

    setGatewayFetchImpl(
      (async () => {
        throw new Error('the provider could not be reached')
      }) as unknown as GatewayFetch,
    )

    const res = await testPost(
      jsonRequest('http://localhost/api/settings/payment-connectors/' + id + '/test', 'POST', {
        mode: 'sandbox',
      }),
      { params: Promise.resolve({ id }) },
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.outcome).toBe('not_verified')
    expect(body.ok).toBeNull()

    const row = await testDb
      .select()
      .from(schema.paymentConnections)
      .where(eq(schema.paymentConnections.id, id))
    expect(row[0].lastTestOk).toBeNull()
  })

  it('writes no secret into the log of the server', async () => {
    const id = await createConnection('myfatoorah')
    await setCredentials(id, {
      mode: 'sandbox',
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
    })

    setGatewayFetchImpl(
      (async () => {
        throw new Error('the provider could not be reached')
      }) as unknown as GatewayFetch,
    )

    await testPost(
      jsonRequest('http://localhost/api/settings/payment-connectors/' + id + '/test', 'POST', {
        mode: 'sandbox',
      }),
      { params: Promise.resolve({ id }) },
    )

    const messages = (logError as jest.Mock).mock.calls.map((call) =>
      JSON.stringify(call.map((part: unknown) => (part instanceof Error ? part.message : part))),
    )
    expect(messages.join(' ')).not.toContain(API_KEY)
    expect(messages.join(' ')).not.toContain(WEBHOOK_SECRET)
  })

  it('keeps the connections of a company out of the reach of another company', async () => {
    const id = await createConnection('myfatoorah')

    const row = await testDb
      .select()
      .from(schema.paymentConnections)
      .where(
        and(
          eq(schema.paymentConnections.id, id),
          eq(schema.paymentConnections.tenantId, OTHER_TENANT_ID),
        ),
      )
    expect(row).toEqual([])
  })
})

describe('the payment connectors of a company, at the edges', () => {
  /** The owner of the other company. */
  const otherOwnerSession = sessionWith({
    id: USER_ID,
    role: 'owner',
    tenantId: OTHER_TENANT_ID,
  })

  /** A provider that accepts the credentials. */
  function acceptingProvider(): GatewayFetch {
    return (async () =>
      ({
        ok: true,
        status: 200,
        json: async () => ({ IsSuccess: true }),
        text: async () => JSON.stringify({ IsSuccess: true }),
      }) as GatewayHttpResponse) as GatewayFetch
  }

  /** The row of a connection of a company. */
  async function rowOf(id: string) {
    const rows = await testDb
      .select()
      .from(schema.paymentConnections)
      .where(eq(schema.paymentConnections.id, id))
    return rows[0]
  }

  it('refuses every route with the connection of another company', async () => {
    const id = await createConnection('myfatoorah')
    await setCredentials(id, {
      mode: 'sandbox',
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
    })

    ;(authWithCompany as jest.Mock).mockResolvedValue(otherOwnerSession)
    setGatewayFetchImpl(acceptingProvider())

    const label = await labelPut(
      jsonRequest('http://localhost/api/settings/payment-connectors/' + id, 'PUT', {
        label: 'stolen',
      }),
      { params: Promise.resolve({ id }) },
    )
    expect(label.status).toBe(404)

    const credentials = await credentialsPut(
      jsonRequest(
        'http://localhost/api/settings/payment-connectors/' + id + '/credentials',
        'PUT',
        { mode: 'sandbox', apiKey: 'another_fake_key_1234567890' },
      ),
      { params: Promise.resolve({ id }) },
    )
    expect(credentials.status).toBe(404)

    const cleared = await credentialsDelete(
      new NextRequest(
        'http://localhost/api/settings/payment-connectors/' + id + '/credentials?mode=sandbox',
        { method: 'DELETE' },
      ),
      { params: Promise.resolve({ id }) },
    )
    expect(cleared.status).toBe(404)

    const mode = await modePut(
      jsonRequest('http://localhost/api/settings/payment-connectors/' + id + '/mode', 'PUT', {
        mode: 'live',
      }),
      { params: Promise.resolve({ id }) },
    )
    expect(mode.status).toBe(404)

    const test = await testPost(
      jsonRequest('http://localhost/api/settings/payment-connectors/' + id + '/test', 'POST', {
        mode: 'sandbox',
      }),
      { params: Promise.resolve({ id }) },
    )
    expect(test.status).toBe(404)

    // Nothing of the connection of the other company changed.
    const row = await rowOf(id)
    expect(row.label).toBeNull()
    expect(row.sandboxSecretEnc).not.toBeNull()
    expect(row.mode).toBe('sandbox')
    expect(row.lastTestedAt).toBeNull()
  })

  it('refuses the sixth test of a minute and says how long to wait', async () => {
    const id = await createConnection('myfatoorah')
    await setCredentials(id, {
      mode: 'sandbox',
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
    })
    setGatewayFetchImpl(acceptingProvider())

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const res = await testPost(
        jsonRequest('http://localhost/api/settings/payment-connectors/' + id + '/test', 'POST', {
          mode: 'sandbox',
        }),
        { params: Promise.resolve({ id }) },
      )
      expect(res.status).toBe(200)
    }

    const limited = await testPost(
      jsonRequest('http://localhost/api/settings/payment-connectors/' + id + '/test', 'POST', {
        mode: 'sandbox',
      }),
      { params: Promise.resolve({ id }) },
    )
    expect(limited.status).toBe(429)
    expect(limited.headers.get('Retry-After')).toBeTruthy()
    expect((await limited.json()).code).toBe('RATE_LIMITED')
  })

  it('gives every company its own quota of tests', async () => {
    const id = await createConnection('myfatoorah')
    await setCredentials(id, {
      mode: 'sandbox',
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
    })
    setGatewayFetchImpl(acceptingProvider())

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const res = await testPost(
        jsonRequest('http://localhost/api/settings/payment-connectors/' + id + '/test', 'POST', {
          mode: 'sandbox',
        }),
        { params: Promise.resolve({ id }) },
      )
      expect(res.status).toBe(200)
    }

    // The other company has a quota of its own.
    ;(authWithCompany as jest.Mock).mockResolvedValue(otherOwnerSession)
    const otherId = await createConnection('myfatoorah')
    await setCredentials(otherId, {
      mode: 'sandbox',
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
    })
    const other = await testPost(
      jsonRequest(
        'http://localhost/api/settings/payment-connectors/' + otherId + '/test',
        'POST',
        { mode: 'sandbox' },
      ),
      { params: Promise.resolve({ id: otherId }) },
    )
    expect(other.status).toBe(200)

    // The first company has none left.
    ;(authWithCompany as jest.Mock).mockResolvedValue(ownerSession())
    const limited = await testPost(
      jsonRequest('http://localhost/api/settings/payment-connectors/' + id + '/test', 'POST', {
        mode: 'sandbox',
      }),
      { params: Promise.resolve({ id }) },
    )
    expect(limited.status).toBe(429)
  })

  it('keeps the connection working when the administrator hides the provider', async () => {
    const id = await createConnection('myfatoorah')
    await setCredentials(id, {
      mode: 'sandbox',
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
    })

    await testDb
      .insert(schema.systemSettings)
      .values({ key: 'payment_connector_visibility', value: { myfatoorah: false } })

    try {
      const saved = await setCredentials(id, { mode: 'sandbox', apiKey: API_KEY + 'X' })
      expect(saved.status).toBe(200)

      const mode = await modePut(
        jsonRequest('http://localhost/api/settings/payment-connectors/' + id + '/mode', 'PUT', {
          mode: 'sandbox',
        }),
        { params: Promise.resolve({ id }) },
      )
      expect(mode.status).toBe(200)

      setGatewayFetchImpl(acceptingProvider())
      const test = await testPost(
        jsonRequest('http://localhost/api/settings/payment-connectors/' + id + '/test', 'POST', {
          mode: 'sandbox',
        }),
        { params: Promise.resolve({ id }) },
      )
      expect(test.status).toBe(200)
    } finally {
      await testDb
        .delete(schema.systemSettings)
        .where(eq(schema.systemSettings.key, 'payment_connector_visibility'))
    }
  })

  it('shows no last four characters of a key that is too short', async () => {
    const id = await createConnection('myfatoorah')
    const saved = await setCredentials(id, {
      mode: 'sandbox',
      apiKey: 'short',
      webhookSecret: WEBHOOK_SECRET,
    })
    expect(saved.status).toBe(200)
    expect(JSON.parse(saved.text).sandbox.last4).toBeNull()
  })
})


describe('the result of the last test', () => {
  /** A provider that accepts the credentials. */
  function acceptingProvider(): GatewayFetch {
    return (async () =>
      ({
        ok: true,
        status: 200,
        json: async () => ({ IsSuccess: true }),
        text: async () => JSON.stringify({ IsSuccess: true }),
      }) as GatewayHttpResponse) as GatewayFetch
  }

  /** The row of a connection of a company. */
  async function rowOf(id: string) {
    const rows = await testDb
      .select()
      .from(schema.paymentConnections)
      .where(eq(schema.paymentConnections.id, id))
    return rows[0]
  }

  /** The trail of a connection. */
  async function logsOf(id: string) {
    return testDb
      .select()
      .from(schema.activityLogs)
      .where(eq(schema.activityLogs.entityId, id))
  }

  it('writes the result of the test to the trail', async () => {
    const id = await createConnection('myfatoorah')
    await setCredentials(id, {
      mode: 'sandbox',
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
    })
    setGatewayFetchImpl(acceptingProvider())

    await testPost(
      jsonRequest('http://localhost/api/settings/payment-connectors/' + id + '/test', 'POST', {
        mode: 'sandbox',
      }),
      { params: Promise.resolve({ id }) },
    )

    const logs = await logsOf(id)
    const testLog = logs.find((log) => (log.metadata as { field?: string })?.field === 'test')
    expect(testLog).toBeDefined()
    expect(testLog?.action).toBe('update')
    expect(testLog?.entityType).toBe('payment_connection')
    expect(testLog?.metadata).toMatchObject({
      provider: 'myfatoorah',
      connectionId: id,
      field: 'test',
      mode: 'sandbox',
      result: 'accepted',
    })
  })

  it('forgets the result of the last test when the credentials change', async () => {
    const id = await createConnection('myfatoorah')
    await setCredentials(id, {
      mode: 'sandbox',
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
    })
    setGatewayFetchImpl(acceptingProvider())

    await testPost(
      jsonRequest('http://localhost/api/settings/payment-connectors/' + id + '/test', 'POST', {
        mode: 'sandbox',
      }),
      { params: Promise.resolve({ id }) },
    )
    expect((await rowOf(id)).lastTestOk).toBe(true)

    await setCredentials(id, { mode: 'sandbox', apiKey: API_KEY + 'X' })

    const row = await rowOf(id)
    expect(row.lastTestedAt).toBeNull()
    expect(row.lastTestOk).toBeNull()
    expect(row.lastTestMode).toBeNull()
  })

  it('forgets the result of the last test when the credentials are cleared', async () => {
    const id = await createConnection('myfatoorah')
    await setCredentials(id, {
      mode: 'sandbox',
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
    })
    setGatewayFetchImpl(acceptingProvider())

    await testPost(
      jsonRequest('http://localhost/api/settings/payment-connectors/' + id + '/test', 'POST', {
        mode: 'sandbox',
      }),
      { params: Promise.resolve({ id }) },
    )
    expect((await rowOf(id)).lastTestOk).toBe(true)

    const cleared = await credentialsDelete(
      new NextRequest(
        'http://localhost/api/settings/payment-connectors/' + id + '/credentials?mode=sandbox',
        { method: 'DELETE' },
      ),
      { params: Promise.resolve({ id }) },
    )
    expect(cleared.status).toBe(200)

    const row = await rowOf(id)
    expect(row.lastTestedAt).toBeNull()
    expect(row.lastTestOk).toBeNull()
    expect(row.lastTestMode).toBeNull()
  })

  it('does not write the result of a test whose credentials changed in the meantime', async () => {
    const id = await createConnection('myfatoorah')
    await setCredentials(id, {
      mode: 'sandbox',
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
    })

    const before = await rowOf(id)
    const testedBlob = blobOf(before, 'sandbox') ?? ''

    // The credentials are written again while the provider is answering.
    await setCredentials(id, { mode: 'sandbox', apiKey: API_KEY + 'X' })

    await withTenantTransaction(systemTenant(TENANT_ID, 'the test fixture'), (tx) =>
      recordConnectorTest(tx, {
        tenantId: TENANT_ID,
        connectionId: id,
        mode: 'sandbox',
        ok: true,
        result: 'accepted',
        testedBlob,
      }),
    )

    const row = await rowOf(id)
    expect(row.lastTestedAt).toBeNull()
    expect(row.lastTestOk).toBeNull()
  })
})

describe('the credentials that cannot be read', () => {
  /** The row of a connection of a company. */
  async function rowOf(id: string) {
    const rows = await testDb
      .select()
      .from(schema.paymentConnections)
      .where(eq(schema.paymentConnections.id, id))
    return rows[0]
  }

  /** A blob that no deployment can read. */
  const UNREADABLE_BLOB = 'v1.ZmFrZQ.ZmFrZQ==.ZmFrZQ=='

  it('writes the credentials again when the stored ones cannot be read', async () => {
    const id = await createConnection('myfatoorah')
    await setCredentials(id, {
      mode: 'sandbox',
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
    })

    await testDb
      .update(schema.paymentConnections)
      .set({ sandboxSecretEnc: UNREADABLE_BLOB })
      .where(eq(schema.paymentConnections.id, id))

    const saved = await setCredentials(id, {
      mode: 'sandbox',
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
    })
    expect(saved.status).toBe(200)

    // The credentials are readable again, and they are the ones of the company.
    const { readCredentials } = await import('@/lib/payments/tenant-connectors/service')
    const row = await rowOf(id)
    const credentials = readCredentials(row, 'sandbox')
    expect(credentials?.apiKey).toBe(API_KEY)
    expect(credentials?.webhookSecret).toBe(WEBHOOK_SECRET)
  })

  it('asks for the whole set of the credentials when the stored ones cannot be read', async () => {
    const id = await createConnection('myfatoorah')
    await setCredentials(id, {
      mode: 'sandbox',
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
    })

    await testDb
      .update(schema.paymentConnections)
      .set({ sandboxSecretEnc: UNREADABLE_BLOB })
      .where(eq(schema.paymentConnections.id, id))

    const saved = await setCredentials(id, { mode: 'sandbox', apiKey: API_KEY })
    expect(saved.status).toBe(409)
    expect(JSON.parse(saved.text).code).toBe('SECRETS_UNREADABLE')
  })

  it('says that the server cannot encrypt the credentials when the key is missing', async () => {
    const id = await createConnection('myfatoorah')
    await setCredentials(id, {
      mode: 'sandbox',
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
    })

    const previous = process.env.PAYMENT_SECRETS_KEY
    delete process.env.PAYMENT_SECRETS_KEY
    try {
      const saved = await setCredentials(id, { mode: 'sandbox', apiKey: API_KEY + 'X' })
      expect(saved.status).toBe(503)
      expect(JSON.parse(saved.text).code).toBe('SECRETS_KEY_MISSING')
    } finally {
      if (previous !== undefined) process.env.PAYMENT_SECRETS_KEY = previous
    }
  })
})

describe('the creation of a connection', () => {
  it('refuses a second connection of the same provider when the two are created at the same moment', async () => {
    await withTenantTransaction(systemTenant(TENANT_ID, 'the test fixture'), (tx) =>
      createConnector(tx, {
        tenantId: TENANT_ID,
        provider: 'tap',
        baseCurrency: 'KWD',
      }),
    )

    await expect(
      withTenantTransaction(systemTenant(TENANT_ID, 'the test fixture'), (tx) =>
        createConnector(tx, {
          tenantId: TENANT_ID,
          provider: 'tap',
          baseCurrency: 'KWD',
        }),
      ),
    ).rejects.toMatchObject({ code: 'CONNECTION_EXISTS' })

    const rows = await testDb
      .select()
      .from(schema.paymentConnections)
      .where(eq(schema.paymentConnections.tenantId, TENANT_ID))
    expect(rows).toHaveLength(1)
  })

  it('writes the fall back to the sandbox in the trail', async () => {
    const id = await createConnection('myfatoorah')
    await setCredentials(id, {
      mode: 'sandbox',
      apiKey: API_KEY,
      webhookSecret: WEBHOOK_SECRET,
    })
    await setCredentials(id, {
      mode: 'live',
      apiKey: 'live_fake_api_key_1234567890',
      webhookSecret: 'live_fake_webhook_secret',
    })
    await modePut(
      jsonRequest('http://localhost/api/settings/payment-connectors/' + id + '/mode', 'PUT', {
        mode: 'live',
      }),
      { params: Promise.resolve({ id }) },
    )

    await credentialsDelete(
      new NextRequest(
        'http://localhost/api/settings/payment-connectors/' + id + '/credentials?mode=live',
        { method: 'DELETE' },
      ),
      { params: Promise.resolve({ id }) },
    )

    const logs = await testDb
      .select()
      .from(schema.activityLogs)
      .where(eq(schema.activityLogs.entityId, id))

    const cleared = logs.find(
      (log) =>
        (log.metadata as { field?: string })?.field === 'credentials' &&
        (log.metadata as { to?: string })?.to === 'not set',
    )
    expect(cleared?.metadata).toMatchObject({ field: 'credentials', from: 'set', to: 'not set' })

    const fellBack = logs.find(
      (log) =>
        (log.metadata as { field?: string })?.field === 'mode' &&
        (log.metadata as { to?: string })?.to === 'sandbox',
    )
    expect(fellBack?.metadata).toMatchObject({ field: 'mode', from: 'live', to: 'sandbox' })
  })
})