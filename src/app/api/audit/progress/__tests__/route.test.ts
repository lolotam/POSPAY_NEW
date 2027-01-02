/** @jest-environment node */

import { GET } from '../route'
import { COMPANY_SCOPE, setRequestScope, type BranchScope } from '@/lib/branches/scope'

const mockAuthWithCompany = jest.fn()
const mockWithTenant = jest.fn()
const mockGetAuditProgress = jest.fn()

jest.mock('@/lib/auth', () => ({ authWithCompany: () => mockAuthWithCompany() }))
jest.mock('@/lib/db', () => ({ withTenant: (...args: unknown[]) => mockWithTenant(...args) }))
jest.mock('@/lib/audit/runner', () => ({ getAuditProgress: (...args: unknown[]) => mockGetAuditProgress(...args) }))

const progress = { status: 'running', completedCategories: 2, totalCategories: 10 }

function authenticate(role: string, scope: BranchScope, tenantId = 'test-salon-a') {
  const session = { user: { id: 'test-actor', tenantId, role } }
  mockAuthWithCompany.mockResolvedValue(session)
  mockWithTenant.mockImplementation(async (ctx: object, read: () => Promise<unknown>) => {
    expect(ctx).toBe(session)
    setRequestScope(ctx, scope)
    return read()
  })
}

beforeEach(() => {
  jest.resetAllMocks()
  mockGetAuditProgress.mockReturnValue(progress)
})

it.each(['test-salon-a', 'test-salon-b'])('returns progress for the authorized company of the session (%s)', async (tenantId) => {
  authenticate('manager', COMPANY_SCOPE, tenantId)
  const response = await GET()
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual(progress)
  expect(mockGetAuditProgress).toHaveBeenCalledTimes(1)
  expect(mockGetAuditProgress).toHaveBeenCalledWith(tenantId)
})

it.each([{ branchIds: ['branch-a'] }, { branchIds: [] }])('refuses scoped audit progress without reading it ($branchIds)', async ({ branchIds }) => {
  authenticate('manager', { mode: 'scoped', branchIds })
  const response = await GET()
  expect({ status: response.status, reason: (await response.json()).reason, reads: mockGetAuditProgress.mock.calls.length })
    .toEqual({ status: 403, reason: 'COMPANY_SCOPE_REQUIRED', reads: 0 })
})

it('keeps the existing permission requirement for company users', async () => {
  authenticate('cashier', COMPANY_SCOPE)
  const response = await GET()
  expect(response.status).toBe(403)
  expect(mockGetAuditProgress).not.toHaveBeenCalled()
})

it('refuses an unauthenticated caller before reading progress', async () => {
  mockAuthWithCompany.mockResolvedValue(null)
  const response = await GET()
  expect(response.status).toBe(401)
  expect(mockGetAuditProgress).not.toHaveBeenCalled()
})
