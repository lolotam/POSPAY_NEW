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

// logAdminAction awaits headers() inside the same try block that swallows errors, so a
// test that only awaits it passes even when nothing is written. The audit rows are read
// back from admin_audit_logs below instead.
jest.mock('next/headers', () => ({
  headers: async () =>
    new Headers({
      // Leftmost entry is client-supplied (forged); the trusted proxy appended the real
      // client IP on the right (TRUSTED_PROXY_HOPS defaults to 1).
      'x-forwarded-for': '198.51.100.66, 203.0.113.9',
      'user-agent': 'jest-admin-audit',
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

import { validateAdminSession } from '@/lib/admin/session'
import { logAdminAction } from '@/lib/admin'
import { POST as postPricingTier } from '@/app/api/sys-control/pricing-tiers/route'
import {
  POST as postNotification,
  DELETE as deleteNotifications,
} from '@/app/api/sys-control/notifications/route'
import { GET as getAuditLogs } from '@/app/api/sys-control/audit-logs/route'

const mockValidateAdminSession = validateAdminSession as jest.Mock

const SUPER_ADMIN_ID = '44444444-4444-4444-8444-444444444444'
const ACCOUNT_ID = '33333333-3333-4333-8333-333333333333'
const MISSING_NOTIFICATION_ID = '55555555-5555-4555-8555-555555555555'

type AuditRow = {
  id: string
  super_admin_id: string
  action: string
  resource: string
  resource_id: string | null
  details: Record<string, unknown>
  ip_address: string | null
  user_agent: string | null
}

async function readAuditRows(): Promise<AuditRow[]> {
  const res = await pglite.query<AuditRow>(
    `SELECT id, super_admin_id, action, resource, resource_id, details, ip_address, user_agent
     FROM admin_audit_logs
     ORDER BY created_at ASC, id ASC`
  )
  return res.rows
}

function jsonRequest(url: string, method: string, body: unknown) {
  return new NextRequest(`http://localhost${url}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('admin audit log is written against super_admins (migration 0126, PGlite)', () => {
  let consoleErrorSpy: jest.SpyInstance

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
      `INSERT INTO super_admins (id, email, password_hash, full_name)
       VALUES ($1, 'root@platform.test', '$2b$10$placeholderhashforseedonly0000000000000000000000', 'Platform Root')`,
      [SUPER_ADMIN_ID]
    )
    await pglite.query(
      `INSERT INTO accounts (id, email, password_hash, full_name, phone)
       VALUES ($1, 'owner@example.com', '$2b$10$placeholderhashforseedonly0000000000000000000000', 'Primary Owner', '+15550000001')`,
      [ACCOUNT_ID]
    )
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockValidateAdminSession.mockResolvedValue({
      id: 'session-1',
      superAdminId: SUPER_ADMIN_ID,
      sessionToken: 'token',
      lastActivityAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    })
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    await pglite.query('DELETE FROM admin_audit_logs')
  })

  afterEach(() => {
    consoleErrorSpy.mockRestore()
  })

  it('logAdminAction with a real super_admins id writes a row keyed by super_admin_id', async () => {
    await logAdminAction({
      superAdminId: SUPER_ADMIN_ID,
      action: 'update',
      resource: 'setting',
      resourceId: '77777777-7777-4777-8777-777777777777',
      details: { key: 'maintenance_mode' },
    })

    const rows = await readAuditRows()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      super_admin_id: SUPER_ADMIN_ID,
      action: 'update',
      resource: 'setting',
      resource_id: '77777777-7777-4777-8777-777777777777',
      details: { key: 'maintenance_mode' },
      ip_address: '203.0.113.9',
      user_agent: 'jest-admin-audit',
    })
    expect(consoleErrorSpy).not.toHaveBeenCalled()
  })

  it('does not write a row for an id that is not a super admin (the FK now targets super_admins)', async () => {
    await logAdminAction({ superAdminId: ACCOUNT_ID, action: 'view', resource: 'session' })

    expect(await readAuditRows()).toHaveLength(0)
    expect(consoleErrorSpy).toHaveBeenCalledWith('Failed to log admin action:', expect.anything())
  })

  it('POST /api/sys-control/pricing-tiers produces an audit row for the acting super admin', async () => {
    const res = await postPricingTier(
      jsonRequest('/api/sys-control/pricing-tiers', 'POST', {
        name: 'audit_tier',
        displayName: 'Audit Tier',
        priceMonthly: 10,
        currency: 'KWD',
      })
    )
    expect(res.status).toBe(201)
    const tier = (await res.json()) as { id: string }

    const rows = await readAuditRows()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      super_admin_id: SUPER_ADMIN_ID,
      action: 'create',
      resource: 'pricing_tier',
      resource_id: tier.id,
      details: { name: 'audit_tier', displayName: 'Audit Tier', priceMonthly: 10 },
    })
    expect(consoleErrorSpy).not.toHaveBeenCalled()
  })

  it('bulk notification routes write a row with resource_id NULL and the marker in details', async () => {
    const sendRes = await postNotification(
      jsonRequest('/api/sys-control/notifications', 'POST', {
        type: 'info',
        title: 'Maintenance',
        message: 'Planned downtime',
        accountIds: [ACCOUNT_ID],
      })
    )
    expect(sendRes.status).toBe(200)

    const deleteRes = await deleteNotifications(
      jsonRequest('/api/sys-control/notifications', 'DELETE', { ids: [MISSING_NOTIFICATION_ID] })
    )
    expect(deleteRes.status).toBe(200)

    const rows = await readAuditRows()
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({
      super_admin_id: SUPER_ADMIN_ID,
      action: 'create',
      resource: 'notification',
      resource_id: null,
      details: { scope: 'bulk', count: 1, type: 'info', title: 'Maintenance' },
    })
    expect(rows[1]).toMatchObject({
      super_admin_id: SUPER_ADMIN_ID,
      action: 'delete',
      resource: 'notification',
      resource_id: null,
      details: { scope: 'bulk', count: 1 },
    })
    expect(consoleErrorSpy).not.toHaveBeenCalled()
  })

  it('GET /api/sys-control/audit-logs returns the row with the super admin name and email', async () => {
    await logAdminAction({ superAdminId: SUPER_ADMIN_ID, action: 'login', resource: 'session' })

    const res = await getAuditLogs(new NextRequest('http://localhost/api/sys-control/audit-logs'))
    expect(res.status).toBe(200)
    const body = (await res.json()) as Array<Record<string, unknown>>

    expect(body).toHaveLength(1)
    expect(body[0]).toMatchObject({
      action: 'login',
      resource: 'session',
      superAdmin: {
        id: SUPER_ADMIN_ID,
        email: 'root@platform.test',
        fullName: 'Platform Root',
      },
    })
    expect(body[0]).not.toHaveProperty('account')
  })
})
