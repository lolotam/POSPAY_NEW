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
  getTenantPool: () => fakePool,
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
import { GET as getLabelSettings, PUT as putLabelSettings } from '@/app/api/label-settings/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_A_ID = '11111111-1111-4111-8111-11111111111a'
const TENANT_B_ID = '22222222-2222-4222-8222-22222222222b'
const ACCOUNT_ID = '33333333-3333-4333-8333-333333333333'
const USER_A_ID = '66666666-6666-4666-8666-66666666666a'

function buildOwnerSession(tenantId: string) {
  return {
    user: {
      id: USER_A_ID,
      email: 'owner@example.com',
      name: 'Owner User',
      role: 'owner',
      tenantId,
      tenantSlug: tenantId === TENANT_A_ID ? 'tenant-a' : 'tenant-b',
      tenantName: tenantId === TENANT_A_ID ? 'Tenant A' : 'Tenant B',
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      accountId: ACCOUNT_ID,
      mode: 'company' as const,
    },
  }
}

type SettingsRouteCase = {
  name: string
  key: 'print_settings' | 'label_settings'
  url: string
  getHandler: () => Promise<Response>
  putHandler: (req: NextRequest) => Promise<Response>
  sharedSeedValue: Record<string, unknown>
  expectedSharedGetResponse: Record<string, unknown>
  tenantASeedValue: Record<string, unknown>
  tenantBSeedValue: Record<string, unknown>
  putBody: Record<string, unknown>
  expectedPutStoredValue: Record<string, unknown>
  defaultResponse: Record<string, unknown>
}

const ROUTE_CASES: SettingsRouteCase[] = [
  {
    name: 'print_settings (/api/print-settings)',
    key: 'print_settings',
    url: 'http://localhost/api/print-settings',
    getHandler: getPrintSettings,
    putHandler: putPrintSettings,
    sharedSeedValue: {
      receipt: {
        ...DEFAULT_PRINT_SETTINGS.receipt,
        copies: 3,
        margins: { top: 8, right: 8, bottom: 8, left: 8 },
      },
    },
    expectedSharedGetResponse: {
      ...DEFAULT_PRINT_SETTINGS,
      receipt: {
        ...DEFAULT_PRINT_SETTINGS.receipt,
        copies: 3,
        margins: { top: 8, right: 8, bottom: 8, left: 8 },
      },
    },
    tenantASeedValue: {
      ...DEFAULT_PRINT_SETTINGS,
      receipt: {
        ...DEFAULT_PRINT_SETTINGS.receipt,
        copies: 4,
        margins: { top: 12, right: 12, bottom: 12, left: 12 },
      },
    },
    tenantBSeedValue: {
      ...DEFAULT_PRINT_SETTINGS,
      receipt: {
        ...DEFAULT_PRINT_SETTINGS.receipt,
        copies: 5,
        margins: { top: 15, right: 15, bottom: 15, left: 15 },
      },
    },
    putBody: {
      receipt: {
        copies: 2,
        margins: { top: 6, right: 6, bottom: 6, left: 6 },
      },
    },
    expectedPutStoredValue: {
      ...DEFAULT_PRINT_SETTINGS,
      receipt: {
        // A save keeps the display fields it does not change (paper size, orientation, ...).
        ...DEFAULT_PRINT_SETTINGS.receipt,
        copies: 2,
        margins: { top: 6, right: 6, bottom: 6, left: 6 },
      },
    },
    defaultResponse: DEFAULT_PRINT_SETTINGS as unknown as Record<string, unknown>,
  },
  {
    name: 'label_settings (/api/label-settings)',
    key: 'label_settings',
    url: 'http://localhost/api/label-settings',
    getHandler: getLabelSettings,
    putHandler: putLabelSettings,
    sharedSeedValue: { codeWord: 'SHARED' },
    expectedSharedGetResponse: { codeWord: 'SHARED' },
    tenantASeedValue: { codeWord: 'ALPHACODE' },
    tenantBSeedValue: { codeWord: 'BETACODE' },
    putBody: { codeWord: 'abc' },
    expectedPutStoredValue: { codeWord: 'ABC' },
    defaultResponse: { codeWord: '' },
  },
]

async function seedSettingAsSuperuser(
  tenantId: string | null,
  key: string,
  value: Record<string, unknown>
): Promise<{ id: string; value: string; updatedAtText: string }> {
  const res = await pglite.query<{ id: string; value: string; updated_at_text: string }>(
    `INSERT INTO settings (tenant_id, key, value, type)
     VALUES ($1, $2, $3, 'json')
     RETURNING id, value, updated_at::text AS updated_at_text`,
    [tenantId, key, JSON.stringify(value)]
  )
  const row = res.rows[0]
  return {
    id: row.id,
    value: row.value,
    updatedAtText: row.updated_at_text,
  }
}

async function readSettingRowsAsSuperuser(key: string, tenantId: string | null) {
  const res = await pglite.query<{ id: string; value: string; updated_at_text: string }>(
    tenantId === null
      ? `SELECT id, value, updated_at::text AS updated_at_text FROM settings WHERE key = $1 AND tenant_id IS NULL`
      : `SELECT id, value, updated_at::text AS updated_at_text FROM settings WHERE key = $1 AND tenant_id = $2`,
    tenantId === null ? [key] : [key, tenantId]
  )
  return res.rows
}

describe('Settings routes with real withTenant RLS (migration 0124, PGlite)', () => {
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
      `INSERT INTO tenants (id, name, slug, email, primary_owner_id) VALUES
        ($1, 'Tenant A Store', 'tenant-a-store', 'a@example.com', $3),
        ($2, 'Tenant B Store', 'tenant-b-store', 'b@example.com', $3)`,
      [TENANT_A_ID, TENANT_B_ID, ACCOUNT_ID]
    )

    await pglite.query(
      `INSERT INTO users (id, tenant_id, account_id, email, password_hash, full_name, role)
       VALUES ($1, $2, $3, 'owner@example.com', '$2b$10$placeholderhashforseedonly0000000000000000000000', 'Owner User', 'owner')`,
      [USER_A_ID, TENANT_A_ID, ACCOUNT_ID]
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
    mockAuthWithCompany.mockResolvedValue(buildOwnerSession(TENANT_A_ID))
    await pglite.query('DELETE FROM settings')
  })

  afterEach(() => {
    if (originalAppRole === undefined) {
      delete process.env.DATABASE_APP_ROLE
    } else {
      process.env.DATABASE_APP_ROLE = originalAppRole
    }
  })

  describe.each(ROUTE_CASES)('$name', (spec) => {
    it('Shared row only, then PUT: inserts tenant-A row, leaves shared row byte-identical, and subsequent GET returns new values', async () => {
      const sharedBefore = await seedSettingAsSuperuser(null, spec.key, spec.sharedSeedValue)

      const request = new NextRequest(spec.url, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(spec.putBody),
      })

      const putResponse = await spec.putHandler(request)
      expect(putResponse.status).toBe(200)
      const putJson = await putResponse.json()
      expect(putJson).toEqual(spec.expectedPutStoredValue)

      // Superuser read-back: exactly one row for (key, TENANT_A_ID) holding new value
      const tenantARows = await readSettingRowsAsSuperuser(spec.key, TENANT_A_ID)
      expect(tenantARows).toHaveLength(1)
      expect(JSON.parse(tenantARows[0].value)).toEqual(spec.expectedPutStoredValue)

      // Shared row value and updated_at are byte-identical to before
      const sharedRowsAfter = await readSettingRowsAsSuperuser(spec.key, null)
      expect(sharedRowsAfter).toHaveLength(1)
      expect(sharedRowsAfter[0].value).toBe(sharedBefore.value)
      expect(sharedRowsAfter[0].updated_at_text).toBe(sharedBefore.updatedAtText)

      // Following GET as A returns the new values
      const getResponse = await spec.getHandler()
      expect(getResponse.status).toBe(200)
      expect(await getResponse.json()).toEqual(spec.expectedPutStoredValue)
    })

    it.each(['tenant-first', 'shared-first'] as const)(
      'Both rows present, GET (%s): tenant-A row wins over shared row',
      async (order) => {
        if (order === 'tenant-first') {
          await seedSettingAsSuperuser(TENANT_A_ID, spec.key, spec.tenantASeedValue)
          await seedSettingAsSuperuser(null, spec.key, spec.sharedSeedValue)
        } else {
          await seedSettingAsSuperuser(null, spec.key, spec.sharedSeedValue)
          await seedSettingAsSuperuser(TENANT_A_ID, spec.key, spec.tenantASeedValue)
        }

        const getResponse = await spec.getHandler()
        expect(getResponse.status).toBe(200)
        expect(await getResponse.json()).toEqual(spec.tenantASeedValue)
      }
    )

    it('Shared row only, GET: returns shared row values merged with defaults', async () => {
      await seedSettingAsSuperuser(null, spec.key, spec.sharedSeedValue)

      const getResponse = await spec.getHandler()
      expect(getResponse.status).toBe(200)
      expect(await getResponse.json()).toEqual(spec.expectedSharedGetResponse)
    })

    it("Tenant B isolation: GET and PUT as A never return or modify tenant B's row", async () => {
      const tenantBBefore = await seedSettingAsSuperuser(TENANT_B_ID, spec.key, spec.tenantBSeedValue)

      // GET as A must not see B's row (falls back to defaults)
      const getResponse = await spec.getHandler()
      expect(getResponse.status).toBe(200)
      expect(await getResponse.json()).toEqual(spec.defaultResponse)

      // PUT as A creates A's row and leaves B's row untouched
      const putRequest = new NextRequest(spec.url, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(spec.putBody),
      })
      const putResponse = await spec.putHandler(putRequest)
      expect(putResponse.status).toBe(200)

      const tenantARows = await readSettingRowsAsSuperuser(spec.key, TENANT_A_ID)
      expect(tenantARows).toHaveLength(1)
      expect(JSON.parse(tenantARows[0].value)).toEqual(spec.expectedPutStoredValue)

      const tenantBRowsAfter = await readSettingRowsAsSuperuser(spec.key, TENANT_B_ID)
      expect(tenantBRowsAfter).toHaveLength(1)
      expect(tenantBRowsAfter[0].value).toBe(tenantBBefore.value)
      expect(tenantBRowsAfter[0].updated_at_text).toBe(tenantBBefore.updatedAtText)
    })
  })
})
