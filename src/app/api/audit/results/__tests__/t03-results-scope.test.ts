/** @jest-environment node */

import { NextRequest } from 'next/server'
import { GET, POST } from '@/app/api/audit/route'
import { registerPermissionOverrides, resetPermissionOverrides } from '@/lib/auth/roles'
import { COMPANY_SCOPE, setRequestScope } from '@/lib/branches/scope'

const mockAuthWithCompany = jest.fn()
const mockWithTenant = jest.fn()
const mockSelect = jest.fn()
const mockExecute = jest.fn()
const mockIsAuditRunning = jest.fn()
const mockStartFullAudit = jest.fn()

jest.mock('@/lib/auth', () => ({ authWithCompany: () => mockAuthWithCompany() }))
jest.mock('@/lib/db', () => ({ withTenant: (...args: unknown[]) => mockWithTenant(...args) }))
jest.mock('@/lib/audit/runner', () => ({
  isAuditRunning: (...args: unknown[]) => mockIsAuditRunning(...args),
  startFullAudit: (...args: unknown[]) => mockStartFullAudit(...args),
}))

const tenantId = 't03-synthetic-tenant'
const role = 'system_manager'
const session = { user: { id: 't03-synthetic-actor', tenantId, role } }

function revokeResultsGrant() {
  registerPermissionOverrides({
    getPermissionOverride: (companyId, companyRole, permission) =>
      companyId === tenantId && companyRole === role && permission === 'viewActivityLogs' ? false : undefined,
    getCustomRolePermission: null,
    getCustomRoleBaseRole: null,
  })
}

function readAuditResults() {
  return GET(new NextRequest('http://localhost:43107/api/audit'))
}

beforeEach(() => {
  jest.resetAllMocks()
  mockAuthWithCompany.mockResolvedValue(session)
  mockWithTenant.mockImplementation(async (context: object, work: (db: object) => Promise<unknown>) => {
    expect(context).toBe(session)
    setRequestScope(context, COMPANY_SCOPE)
    return work({ select: mockSelect, execute: mockExecute })
  })
  mockSelect.mockReturnValueOnce({ from: () => ({ where: async () => [{ count: 1 }] }) })
  mockSelect.mockReturnValueOnce({
    from: () => ({ where: () => ({ orderBy: () => ({ limit: () => ({
      offset: async () => [{ id: 't03-synthetic-result' }],
    }) }) }) }),
  })
  mockExecute.mockResolvedValue({ rows: [{ category: 'stock', count: 1 }] })
  mockIsAuditRunning.mockReturnValue(false)
})

afterEach(resetPermissionOverrides)

it('refuses revoked results access even when the company actor can start an audit', async () => {
  revokeResultsGrant()

  const result = await readAuditResults()

  expect({
    status: result.status,
    contexts: mockWithTenant.mock.calls.length,
    selects: mockSelect.mock.calls.length,
    aggregates: mockExecute.mock.calls.length,
  }).toEqual({ status: 403, contexts: 0, selects: 0, aggregates: 0 })
})

it('retains company-level audit start access after the separate results grant is revoked', async () => {
  revokeResultsGrant()

  const result = await POST()

  expect(result.status).toBe(200)
  expect(mockStartFullAudit).toHaveBeenCalledTimes(1)
  expect(mockStartFullAudit).toHaveBeenCalledWith(tenantId)
  expect(mockSelect).not.toHaveBeenCalled()
  expect(mockExecute).not.toHaveBeenCalled()
})

it('fails closed before reading results when effective company grants are unavailable', async () => {
  registerPermissionOverrides({
    getPermissionOverride: null,
    getCustomRolePermission: null,
    getCustomRoleBaseRole: null,
    arePermissionOverridesUnknown: (companyId) => companyId === tenantId,
  })

  const result = await readAuditResults()

  expect({
    status: result.status,
    contexts: mockWithTenant.mock.calls.length,
    selects: mockSelect.mock.calls.length,
    aggregates: mockExecute.mock.calls.length,
  }).toEqual({ status: 503, contexts: 0, selects: 0, aggregates: 0 })
})
