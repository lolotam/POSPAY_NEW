/** @jest-environment node */

import type { SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { NextRequest } from 'next/server'
import { registerPermissionOverrides, resetPermissionOverrides } from '@/lib/auth/roles'
import { COMPANY_SCOPE, setRequestScope, type BranchScope } from '@/lib/branches/scope'
import { aiAlerts } from '@/lib/db/schema'
import { GET, PUT } from '../route'

const mockAuthWithCompany = jest.fn()
const mockWithTenant = jest.fn()
jest.mock('@/lib/auth', () => ({ authWithCompany: () => mockAuthWithCompany() }))
jest.mock('@/lib/db', () => ({ withTenant: (...args: unknown[]) => mockWithTenant(...args) }))

const tenantId = 'test-t03-company'
const otherTenantId = 'test-t03-other-company'
const role = 'system_manager'
const session = { user: { id: 'test-t03-user', role, tenantId } }
const ordinaryId = 'b0000000-0000-4000-8000-000000000001'
const auditId = 'b0000000-0000-4000-8000-000000000002'
const otherAlertId = 'b0000000-0000-4000-8000-000000000003'
const url = 'http://localhost/api/ai/alerts'
const dialect = new PgDialect()

function alert(id: string, companyId: string, metadata: { auditId: string } | null) {
  return { id, tenantId: companyId, metadata, readAt: null as Date | null, dismissedAt: null as Date | null }
}

function setup(canReadAudit: boolean | undefined, scope: BranchScope = COMPANY_SCOPE) {
  const ordinary = alert(ordinaryId, tenantId, null)
  const audit = alert(auditId, tenantId, { auditId: 'synthetic-audit' })
  const other = alert(otherAlertId, otherTenantId, null)
  const fixtures = [audit, ordinary, other]

  registerPermissionOverrides({
    getPermissionOverride: (companyId, companyRole, permission) =>
      companyId === tenantId && companyRole === role && permission === 'viewActivityLogs' ? canReadAudit : undefined,
    getCustomRolePermission: null,
    getCustomRoleBaseRole: null,
    arePermissionOverridesUnknown: companyId => companyId === tenantId && canReadAudit === undefined,
  })
  const actor = { user: { ...session.user } }
  mockAuthWithCompany.mockResolvedValue(actor)

  // The double checks the persistence boundary before reading or updating a
  // fixture. The actual route builds every query, including the count queries.
  function scopedRows(predicate: SQL) {
    const query = dialect.sqlToQuery(predicate)
    const excludesAudit = /->>\s*(?:'auditId'|\$\d+)\s*\)?\s+is\s+null/i.test(query.sql)
      && (query.sql.includes("'auditId'") || query.params.includes('auditId'))

    if (!canReadAudit) {
      expect(excludesAudit).toBe(true)
    }

    return fixtures.filter(row => row.tenantId === actor.user.tenantId
      && (!excludesAudit || row.metadata?.auditId == null)
      && (!query.sql.includes('"dismissed_at" is null') || row.dismissedAt === null)
      && (!query.sql.includes('"read_at" is null') || row.readAt === null))
  }

  const select = jest.fn((fields?: { count?: SQL }) => ({
    from: (table: typeof aiAlerts) => ({
      where: (predicate: SQL) => {
        expect(table).toBe(aiAlerts)
        const rows = scopedRows(predicate)
        if (fields?.count) return Promise.resolve([{ count: rows.length }])
        return {
          orderBy: () => ({
            limit: (size: number) => Object.assign(Promise.resolve(rows.slice(0, size)), {
              offset: async (offset: number) => rows.slice(offset, offset + size),
            }),
          }),
        }
      },
    }),
  }))
  const update = jest.fn((table: typeof aiAlerts) => ({
    set: (changes: Partial<Pick<ReturnType<typeof alert>, 'readAt' | 'dismissedAt'>>) => ({
      where: async (predicate: SQL) => {
        expect(table).toBe(aiAlerts)
        const { params } = dialect.sqlToQuery(predicate)
        for (const row of scopedRows(predicate)) {
          if (params.includes(row.id)) Object.assign(row, changes)
        }
      },
    }),
  }))
  mockWithTenant.mockImplementation(async (context: typeof actor, work: (db: object) => Promise<unknown>) => {
    expect(context).toBe(actor)
    setRequestScope(context, scope)
    return work({ select, update })
  })

  return { ordinary, audit, other, select, update }
}

function updateAlerts(body: { id: string; action: 'read' | 'dismiss' } | { ids: string[]; action: 'read' | 'dismiss' }) {
  return PUT(new NextRequest(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }))
}

beforeEach(() => jest.resetAllMocks())
afterEach(resetPermissionOverrides)

it('excludes audit alerts from list, all, pagination and unread counts without the grant', async () => {
  setup(false)

  const first = await GET(new NextRequest(url + '?pageSize=1'))
  expect(first.status).toBe(200)
  expect(await first.json()).toEqual({
    data: [expect.objectContaining({ id: ordinaryId })],
    unreadCount: 1,
    pagination: { page: 1, pageSize: 1, total: 1, totalPages: 1 },
  })

  const second = await GET(new NextRequest(url + '?page=2&pageSize=1&unread=true'))
  expect(second.status).toBe(200)
  expect(await second.json()).toEqual({
    data: [],
    unreadCount: 1,
    pagination: { page: 2, pageSize: 1, total: 1, totalPages: 1 },
  })

  const all = await GET(new NextRequest(url + '?all=true'))
  expect(all.status).toBe(200)
  expect(await all.json()).toEqual([expect.objectContaining({ id: ordinaryId })])
})

it.each(['read', 'dismiss'] as const)(
  'limits %s operations to ordinary alerts without the grant',
  async action => {
    const { ordinary, audit, other } = setup(false)
    const field = action === 'read' ? 'readAt' : 'dismissedAt'

    await updateAlerts({ id: auditId, action })
    expect(audit[field]).toBeNull()
    expect(ordinary[field]).toBeNull()

    const response = await updateAlerts({ ids: [ordinaryId, auditId, otherAlertId], action })
    expect(response.status).toBe(200)
    expect(ordinary[field]).toBeInstanceOf(Date)
    expect(audit[field]).toBeNull()
    expect(other[field]).toBeNull()
  },
)

it('retains company audit access with the grant and keeps the tenant context', async () => {
  const { audit, ordinary, other } = setup(true)
  const list = await GET(new NextRequest(url))
  expect(list.status).toBe(200)
  expect(await list.json()).toEqual({
    data: [expect.objectContaining({ id: auditId }), expect.objectContaining({ id: ordinaryId })],
    unreadCount: 2,
    pagination: { page: 1, pageSize: 20, total: 2, totalPages: 1 },
  })

  const update = await updateAlerts({ id: auditId, action: 'dismiss' })
  expect(update.status).toBe(200)
  expect(audit.dismissedAt).toBeInstanceOf(Date)
  expect(ordinary.dismissedAt).toBeNull()
  expect(other.dismissedAt).toBeNull()
})

it('keeps the company-scope requirement for both entry points even with the grant', async () => {
  const { select, update } = setup(true, { mode: 'scoped', branchIds: ['test-branch'] })

  const read = await GET(new NextRequest(url))
  const write = await updateAlerts({ id: ordinaryId, action: 'read' })
  expect(read.status).toBe(403)
  expect(write.status).toBe(403)
  expect(await read.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
  expect(await write.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
  expect(select).not.toHaveBeenCalled()
  expect(update).not.toHaveBeenCalled()
})


it('keeps ordinary alerts available while the audit grant is unavailable', async () => {
  const { ordinary, audit, other } = setup(undefined)

  const paged = await GET(new NextRequest(url + '?pageSize=1'))
  const all = await GET(new NextRequest(url + '?all=true'))
  const single = await updateAlerts({ id: ordinaryId, action: 'read' })
  const mixed = await updateAlerts({ ids: [ordinaryId, auditId, otherAlertId], action: 'dismiss' })
  expect([paged.status, all.status, single.status, mixed.status]).toEqual([200, 200, 200, 200])

  expect(await paged.json()).toEqual({
    data: [expect.objectContaining({ id: ordinaryId })],
    unreadCount: 1,
    pagination: { page: 1, pageSize: 1, total: 1, totalPages: 1 },
  })
  expect(await all.json()).toEqual([expect.objectContaining({ id: ordinaryId })])
  expect(ordinary.readAt).toBeInstanceOf(Date)
  expect(ordinary.dismissedAt).toBeInstanceOf(Date)
  expect(audit.readAt).toBeNull()
  expect(audit.dismissedAt).toBeNull()
  expect(other.dismissedAt).toBeNull()
})
