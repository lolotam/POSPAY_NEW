/** @jest-environment node */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { DEFAULT_PRINT_SETTINGS } from '@/lib/print/types'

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

const fakePool = {
  connect: async () => fakeClient,
  query: (queryOrText: string | PgQueryConfig, values?: unknown[]) =>
    fakeClient.query(queryOrText, values),
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => fakePool,
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { GET as getPrintSettings, PUT as putPrintSettings } from '@/app/api/print-settings/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_A_ID = '11111111-1111-4111-8111-11111111111a'
const ACCOUNT_ID = '33333333-3333-4333-8333-333333333333'
const ADMIN_A_ID = '66666666-6666-4666-8666-66666666666a'
const ADMIN_B_ID = '77777777-7777-4777-8777-77777777777b'

const PRINT_SETTINGS_URL = 'http://localhost/api/print-settings'
const CONFLICT_ERROR = 'Print settings were changed by someone else. Reload to see the latest settings.'

function buildAdminSession(userId: string, email: string, name: string) {
  return {
    user: {
      id: userId,
      email,
      name,
      role: 'owner',
      tenantId: TENANT_A_ID,
      tenantSlug: 'tenant-a',
      tenantName: 'Tenant A',
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      accountId: ACCOUNT_ID,
      mode: 'company' as const,
    },
  }
}

function makePutRequest(body: Record<string, unknown>) {
  return new NextRequest(PRINT_SETTINGS_URL, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function readOwnSettingRow() {
  const res = await pglite.query<{ id: string; value: string; updated_at: Date }>(
    `SELECT id, value, updated_at FROM settings WHERE key = 'print_settings' AND tenant_id = $1`,
    [TENANT_A_ID]
  )
  return res.rows[0] ?? null
}

describe('Print settings optimistic concurrency (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = new PGlite()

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

    await pglite.query(
      `INSERT INTO accounts (id, email, password_hash, full_name, phone)
       VALUES ($1, 'owner@example.com', '$2b$10$placeholderhashforseedonly0000000000000000000000', 'Primary Owner', '+15550000001')`,
      [ACCOUNT_ID]
    )

    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, primary_owner_id)
       VALUES ($1, 'Tenant A Store', 'tenant-a-store', 'a@example.com', $2)`,
      [TENANT_A_ID, ACCOUNT_ID]
    )

    await pglite.query(
      `INSERT INTO users (id, tenant_id, account_id, email, password_hash, full_name, role) VALUES
        ($1, $3, $4, 'admin-a@example.com', '$2b$10$placeholderhashforseedonly0000000000000000000000', 'Admin A', 'owner'),
        ($2, $3, $4, 'admin-b@example.com', '$2b$10$placeholderhashforseedonly0000000000000000000000', 'Admin B', 'owner')`,
      [ADMIN_A_ID, ADMIN_B_ID, TENANT_A_ID, ACCOUNT_ID]
    )
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    process.env.DATABASE_APP_ROLE = 'app_user'
    mockAuthWithCompany.mockResolvedValue(
      buildAdminSession(ADMIN_A_ID, 'admin-a@example.com', 'Admin A')
    )
    await pglite.query('DELETE FROM settings')
  })

  afterEach(() => {
    if (originalAppRole === undefined) {
      delete process.env.DATABASE_APP_ROLE
    } else {
      process.env.DATABASE_APP_ROLE = originalAppRole
    }
  })

  it('returns defaults without updatedAt when no own row exists, and returns updatedAt after PUT creates the row', async () => {
    const initialGet = await getPrintSettings()
    expect(initialGet.status).toBe(200)
    expect(await initialGet.json()).toEqual(DEFAULT_PRINT_SETTINGS)
    expect(initialGet.headers.get('X-Settings-Updated-At')).toBeNull()

    const putRes = await putPrintSettings(
      makePutRequest({
        receipt: {
          copies: 2,
          margins: { top: 6, right: 6, bottom: 6, left: 6 },
        },
      })
    )
    expect(putRes.status).toBe(200)
    const putUpdatedAt = putRes.headers.get('X-Settings-Updated-At')
    expect(putUpdatedAt).toBeTruthy()
    expect(Number.isNaN(new Date(putUpdatedAt!).getTime())).toBe(false)

    const getAfter = await getPrintSettings()
    expect(getAfter.status).toBe(200)
    expect(getAfter.headers.get('X-Settings-Updated-At')).toBe(putUpdatedAt)
  })

  it('rejects stale concurrent edit with 409 and preserves the newer saved changes', async () => {
    // Seed initial row via Admin A
    const seedRes = await putPrintSettings(makePutRequest({}))
    expect(seedRes.status).toBe(200)

    // Both admins load the same version U0
    mockAuthWithCompany.mockResolvedValue(
      buildAdminSession(ADMIN_A_ID, 'admin-a@example.com', 'Admin A')
    )
    const getA = await getPrintSettings()
    const u0 = getA.headers.get('X-Settings-Updated-At')
    expect(u0).toBeTruthy()

    mockAuthWithCompany.mockResolvedValue(
      buildAdminSession(ADMIN_B_ID, 'admin-b@example.com', 'Admin B')
    )
    const getB = await getPrintSettings()
    expect(getB.headers.get('X-Settings-Updated-At')).toBe(u0)

    // Admin A saves a receipt change with U0 -> 200, U1
    mockAuthWithCompany.mockResolvedValue(
      buildAdminSession(ADMIN_A_ID, 'admin-a@example.com', 'Admin A')
    )
    const putARes = await putPrintSettings(
      makePutRequest({
        receipt: {
          copies: 3,
          margins: { top: 7, right: 7, bottom: 7, left: 7 },
        },
        expectedUpdatedAt: u0,
      })
    )
    expect(putARes.status).toBe(200)
    const u1 = putARes.headers.get('X-Settings-Updated-At')
    expect(u1).toBeTruthy()
    expect(new Date(u1!).getTime()).toBeGreaterThan(new Date(u0!).getTime())

    // Admin B saves an invoice change with stale U0 -> 409
    mockAuthWithCompany.mockResolvedValue(
      buildAdminSession(ADMIN_B_ID, 'admin-b@example.com', 'Admin B')
    )
    const putBRes = await putPrintSettings(
      makePutRequest({
        invoice: {
          copies: 4,
          margins: { top: 12, right: 12, bottom: 12, left: 12 },
        },
        expectedUpdatedAt: u0,
      })
    )
    expect(putBRes.status).toBe(409)
    expect(await putBRes.json()).toEqual({
      error: CONFLICT_ERROR,
      updatedAt: u1,
    })

    // Stored row still holds Admin A's receipt change
    const row = await readOwnSettingRow()
    expect(row).not.toBeNull()
    const stored = JSON.parse(row!.value)
    expect(stored.receipt).toEqual({
      copies: 3,
      margins: { top: 7, right: 7, bottom: 7, left: 7 },
    })
    expect(stored.invoice).toEqual(DEFAULT_PRINT_SETTINGS.invoice)
  })

  it('succeeds and keeps both edits after Admin B reloads and retries with U1', async () => {
    const seedRes = await putPrintSettings(makePutRequest({}))
    const u0 = seedRes.headers.get('X-Settings-Updated-At')!

    // Admin A updates receipt
    mockAuthWithCompany.mockResolvedValue(
      buildAdminSession(ADMIN_A_ID, 'admin-a@example.com', 'Admin A')
    )
    const putARes = await putPrintSettings(
      makePutRequest({
        receipt: {
          copies: 3,
          margins: { top: 7, right: 7, bottom: 7, left: 7 },
        },
        expectedUpdatedAt: u0,
      })
    )
    expect(putARes.status).toBe(200)

    // Admin B reloads to get U1 and A's settings, then submits invoice change with U1
    mockAuthWithCompany.mockResolvedValue(
      buildAdminSession(ADMIN_B_ID, 'admin-b@example.com', 'Admin B')
    )
    const reloadB = await getPrintSettings()
    const u1 = reloadB.headers.get('X-Settings-Updated-At')!
    const reloadedSettings = await reloadB.json()

    const putBRes = await putPrintSettings(
      makePutRequest({
        ...reloadedSettings,
        invoice: {
          copies: 4,
          margins: { top: 12, right: 12, bottom: 12, left: 12 },
        },
        expectedUpdatedAt: u1,
      })
    )
    expect(putBRes.status).toBe(200)
    const saved = await putBRes.json()
    expect(saved.receipt).toEqual({
      copies: 3,
      margins: { top: 7, right: 7, bottom: 7, left: 7 },
    })
    expect(saved.invoice).toEqual({
      copies: 4,
      margins: { top: 12, right: 12, bottom: 12, left: 12 },
    })

    const row = await readOwnSettingRow()
    const stored = JSON.parse(row!.value)
    expect(stored.receipt).toEqual({
      copies: 3,
      margins: { top: 7, right: 7, bottom: 7, left: 7 },
    })
    expect(stored.invoice).toEqual({
      copies: 4,
      margins: { top: 12, right: 12, bottom: 12, left: 12 },
    })
  })

  it('persists sales_order settings across PUT and subsequent GET', async () => {
    const salesOrderUpdate = {
      copies: 3,
      margins: { top: 14, right: 15, bottom: 16, left: 17 },
    }

    const putRes = await putPrintSettings(
      makePutRequest({
        sales_order: salesOrderUpdate,
      })
    )
    expect(putRes.status).toBe(200)
    const putJson = await putRes.json()
    expect(putJson.sales_order).toEqual(salesOrderUpdate)

    const row = await readOwnSettingRow()
    expect(JSON.parse(row!.value).sales_order).toEqual(salesOrderUpdate)

    const getRes = await getPrintSettings()
    expect(getRes.status).toBe(200)
    const getJson = await getRes.json()
    expect(getJson.sales_order).toEqual(salesOrderUpdate)
  })

  it('writes nothing to value or updatedAt when returning 409', async () => {
    const seedRes = await putPrintSettings(makePutRequest({}))
    const u0 = seedRes.headers.get('X-Settings-Updated-At')!

    const putARes = await putPrintSettings(
      makePutRequest({
        receipt: {
          copies: 5,
          margins: { top: 9, right: 9, bottom: 9, left: 9 },
        },
        expectedUpdatedAt: u0,
      })
    )
    expect(putARes.status).toBe(200)

    const rowBefore = await readOwnSettingRow()
    expect(rowBefore).not.toBeNull()

    mockAuthWithCompany.mockResolvedValue(
      buildAdminSession(ADMIN_B_ID, 'admin-b@example.com', 'Admin B')
    )
    const conflictRes = await putPrintSettings(
      makePutRequest({
        invoice: {
          copies: 4,
          margins: { top: 20, right: 20, bottom: 20, left: 20 },
        },
        expectedUpdatedAt: u0,
      })
    )
    expect(conflictRes.status).toBe(409)

    const rowAfter = await readOwnSettingRow()
    expect(rowAfter).not.toBeNull()
    expect(rowAfter!.value).toBe(rowBefore!.value)
    expect(new Date(rowAfter!.updated_at).toISOString()).toBe(
      new Date(rowBefore!.updated_at).toISOString()
    )
  })
})
