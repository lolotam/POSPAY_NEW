/** @jest-environment node */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'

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
  auth: jest.fn(),
  authWithCompany: jest.fn(),
}))

import { auth, authWithCompany } from '@/lib/auth'
import { POST as postClientErrors } from '@/app/api/client-errors/route'
import { GET as getErrorLogs, PUT as putErrorLogs } from '@/app/api/ai/error-logs/route'

const mockAuth = auth as jest.Mock
const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_A_ID = '11111111-1111-4111-8111-11111111111a'
const TENANT_B_ID = '22222222-2222-4222-8222-22222222222b'
const ACCOUNT_ID = '33333333-3333-4333-8333-333333333333'
const USER_A_ID = '66666666-6666-4666-8666-66666666666a'

const SEEDED_IDS = {
  system: '00000000-0000-4000-8000-000000000010',
  tenantA: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000010',
  tenantB: 'bbbbbbbb-bbbb-4bbb-8bbb-000000000010',
} as const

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

async function readErrorLogsAsSuperuser(tenantId: string | null) {
  const res = await pglite.query<{
    id: string
    tenant_id: string | null
    error_fingerprint: string | null
    occurrence_count: number | null
    last_occurred_at_text: string | null
    resolution_status: string | null
    resolution_notes: string | null
  }>(
    tenantId === null
      ? `SELECT id, tenant_id, error_fingerprint, occurrence_count,
                last_occurred_at::text AS last_occurred_at_text,
                resolution_status, resolution_notes
         FROM ai_error_logs
         WHERE tenant_id IS NULL
         ORDER BY created_at ASC`
      : `SELECT id, tenant_id, error_fingerprint, occurrence_count,
                last_occurred_at::text AS last_occurred_at_text,
                resolution_status, resolution_notes
         FROM ai_error_logs
         WHERE tenant_id = $1
         ORDER BY created_at ASC`,
    tenantId === null ? [] : [tenantId]
  )
  return res.rows
}

async function seedErrorLogAsSuperuser(id: string, tenantId: string | null, message: string) {
  await pglite.query(
    `INSERT INTO ai_error_logs (id, tenant_id, level, source, message, error_source, resolution_status)
     VALUES ($1, $2, 'error', 'api', $3, 'system', 'open')`,
    [id, tenantId, message]
  )
}

function buildClientErrorRequest(message: string, stack: string) {
  return new NextRequest('http://localhost/api/client-errors', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': '127.0.0.1',
    },
    body: JSON.stringify({
      errors: [
        {
          message,
          stack,
          url: 'http://localhost/dashboard',
          timestamp: Date.now(),
        },
      ],
    }),
  })
}

describe('AI error logs and client-errors routes with real RLS (migration 0125, PGlite)', () => {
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
    await pglite.query('DELETE FROM ai_error_logs')
  })

  afterEach(() => {
    if (originalAppRole === undefined) {
      delete process.env.DATABASE_APP_ROLE
    } else {
      process.env.DATABASE_APP_ROLE = originalAppRole
    }
  })

  describe('POST /api/client-errors', () => {
    it('tenant B reporting same error fingerprint as tenant A creates a separate row and leaves tenant A unchanged', async () => {
      const message = 'TypeError: Cannot read properties of undefined (reading total)'
      const stack = 'TypeError: Cannot read properties\n    at CheckoutForm (checkout.tsx:42:11)'

      mockAuth.mockResolvedValue(buildOwnerSession(TENANT_A_ID))
      const resA = await postClientErrors(buildClientErrorRequest(message, stack))
      expect(resA.status).toBe(200)
      expect(await resA.json()).toEqual({ logged: 1 })

      const tenantARowsBefore = await readErrorLogsAsSuperuser(TENANT_A_ID)
      expect(tenantARowsBefore).toHaveLength(1)
      expect(tenantARowsBefore[0].occurrence_count).toBe(1)

      mockAuth.mockResolvedValue(buildOwnerSession(TENANT_B_ID))
      const resB = await postClientErrors(buildClientErrorRequest(message, stack))
      expect(resB.status).toBe(200)
      expect(await resB.json()).toEqual({ logged: 1 })

      const tenantARowsAfter = await readErrorLogsAsSuperuser(TENANT_A_ID)
      expect(tenantARowsAfter).toHaveLength(1)
      expect(tenantARowsAfter[0].occurrence_count).toBe(1)
      expect(tenantARowsAfter[0].last_occurred_at_text).toBe(
        tenantARowsBefore[0].last_occurred_at_text
      )

      const tenantBRows = await readErrorLogsAsSuperuser(TENANT_B_ID)
      expect(tenantBRows).toHaveLength(1)
      expect(tenantBRows[0].occurrence_count).toBe(1)
      expect(tenantBRows[0].error_fingerprint).toBe(tenantARowsBefore[0].error_fingerprint)
    })

    it('anonymous reports with same fingerprint as tenant A create and dedup a NULL-tenant row without touching tenant A', async () => {
      const message = 'ReferenceError: window is not defined'
      const stack = 'ReferenceError: window is not defined\n    at AppShell (shell.tsx:10:5)'

      mockAuth.mockResolvedValue(buildOwnerSession(TENANT_A_ID))
      const resA = await postClientErrors(buildClientErrorRequest(message, stack))
      expect(resA.status).toBe(200)

      const tenantARowsBefore = await readErrorLogsAsSuperuser(TENANT_A_ID)
      expect(tenantARowsBefore).toHaveLength(1)

      mockAuth.mockResolvedValue(null)
      const anonRes1 = await postClientErrors(buildClientErrorRequest(message, stack))
      expect(anonRes1.status).toBe(200)
      expect(await anonRes1.json()).toEqual({ logged: 1 })

      const nullRowsAfterFirst = await readErrorLogsAsSuperuser(null)
      expect(nullRowsAfterFirst).toHaveLength(1)
      expect(nullRowsAfterFirst[0].occurrence_count).toBe(1)
      expect(nullRowsAfterFirst[0].error_fingerprint).toBe(tenantARowsBefore[0].error_fingerprint)

      const anonRes2 = await postClientErrors(buildClientErrorRequest(message, stack))
      expect(anonRes2.status).toBe(200)
      expect(await anonRes2.json()).toEqual({ logged: 1 })

      const nullRowsAfterSecond = await readErrorLogsAsSuperuser(null)
      expect(nullRowsAfterSecond).toHaveLength(1)
      expect(nullRowsAfterSecond[0].occurrence_count).toBe(2)

      const tenantARowsAfter = await readErrorLogsAsSuperuser(TENANT_A_ID)
      expect(tenantARowsAfter).toHaveLength(1)
      expect(tenantARowsAfter[0].occurrence_count).toBe(1)
      expect(tenantARowsAfter[0].last_occurred_at_text).toBe(
        tenantARowsBefore[0].last_occurred_at_text
      )
    })
  })

  describe('GET /api/ai/error-logs', () => {
    it('tenant session returns only own rows and excludes NULL-tenant and other tenant rows', async () => {
      await seedErrorLogAsSuperuser(SEEDED_IDS.system, null, 'System error')
      await seedErrorLogAsSuperuser(SEEDED_IDS.tenantA, TENANT_A_ID, 'Tenant A error')
      await seedErrorLogAsSuperuser(SEEDED_IDS.tenantB, TENANT_B_ID, 'Tenant B error')

      const req = new NextRequest('http://localhost/api/ai/error-logs')
      const res = await getErrorLogs(req)
      expect(res.status).toBe(200)

      const body = (await res.json()) as {
        data: Array<{ id: string; tenantId: string | null }>
        pagination: { total: number }
      }
      expect(body.pagination.total).toBe(1)
      expect(body.data.map((row) => row.id)).toEqual([SEEDED_IDS.tenantA])
    })
  })

  describe('PUT /api/ai/error-logs', () => {
    test.each([
      {
        label: 'NULL-tenant system row',
        targetId: SEEDED_IDS.system,
        targetTenantId: null,
      },
      {
        label: 'tenant B row',
        targetId: SEEDED_IDS.tenantB,
        targetTenantId: TENANT_B_ID,
      },
    ])(
      'tenant A attempting to update $label returns 404 and leaves row unchanged',
      async ({ targetId, targetTenantId }) => {
        await seedErrorLogAsSuperuser(targetId, targetTenantId, 'Protected error')

        const req = new NextRequest('http://localhost/api/ai/error-logs', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            id: targetId,
            resolutionStatus: 'resolved',
            resolutionNotes: 'Tampered by tenant A',
          }),
        })

        const res = await putErrorLogs(req)
        expect(res.status).toBe(404)

        const rows = await readErrorLogsAsSuperuser(targetTenantId)
        expect(rows).toHaveLength(1)
        expect(rows[0].resolution_status).toBe('open')
        expect(rows[0].resolution_notes).toBeNull()
      }
    )

    it('tenant A updating own row returns success and persists resolution status', async () => {
      await seedErrorLogAsSuperuser(SEEDED_IDS.tenantA, TENANT_A_ID, 'Tenant A error')

      const req = new NextRequest('http://localhost/api/ai/error-logs', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: SEEDED_IDS.tenantA,
          resolutionStatus: 'resolved',
          resolutionNotes: 'Fixed in release',
        }),
      })

      const res = await putErrorLogs(req)
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ success: true })

      const rows = await readErrorLogsAsSuperuser(TENANT_A_ID)
      expect(rows).toHaveLength(1)
      expect(rows[0].resolution_status).toBe('resolved')
      expect(rows[0].resolution_notes).toBe('Fixed in release')
    })
  })
})
