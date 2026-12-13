/** @jest-environment node */

// Station 1.9b: the routes of this suite refuse a scoped person before any read
// (OD-3). This suite replaces withTenant with a plain callback, so the request
// scope is never loaded; every actor here is company-wide.
jest.mock('@/lib/branches/scope', () => {
  const actual = jest.requireActual('@/lib/branches/scope')
  return { ...actual, scopeOf: jest.fn(() => actual.COMPANY_SCOPE) }
})
import crypto from 'crypto'
import bcrypt from 'bcryptjs'
import { NextRequest } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { accountAuth } from '@/lib/auth/account-auth'
import { db, withTenant } from '@/lib/db'
import { staffInvites, users } from '@/lib/db/schema'
import { sendStaffInviteEmail } from '@/lib/email/system-email'
import { requireQuota } from '@/lib/db/storage-quota'
import { POST as createTenantUser } from '@/app/api/users/route'
import { POST as createAccountInvite } from '@/app/api/account/invites/route'
import { POST as acceptInvite } from '@/app/api/invites/[token]/accept/route'
import { GET as getInvite } from '@/app/api/invites/[token]/route'

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
}))

jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: jest.fn(),
}))

jest.mock('@/lib/db', () => ({
  withTenant: jest.fn(),
  db: {
    query: {
      staffInvites: { findFirst: jest.fn() },
      tenants: { findFirst: jest.fn() },
      accounts: { findFirst: jest.fn() },
    },
    insert: jest.fn(),
    select: jest.fn(),
    transaction: jest.fn(),
  },
}))

jest.mock('@/lib/email/system-email', () => ({
  sendStaffInviteEmail: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(),
}))

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockAccountAuth = accountAuth as jest.Mock
const mockWithTenant = withTenant as jest.Mock
const mockSendStaffInviteEmail = sendStaffInviteEmail as jest.Mock
const mockRequireQuota = requireQuota as jest.Mock

const mockStaffInvitesFindFirst = db.query.staffInvites.findFirst as jest.Mock
const mockTenantsFindFirst = db.query.tenants.findFirst as jest.Mock
const mockAccountsFindFirst = db.query.accounts.findFirst as jest.Mock
const mockDbInsert = db.insert as jest.Mock
const mockDbSelect = db.select as jest.Mock
const mockDbTransaction = db.transaction as jest.Mock

function buildCompanySession(overrides?: { role?: string; tenantId?: string; accountId?: string }) {
  const tenantId = overrides?.tenantId ?? crypto.randomUUID()
  const accountId = overrides?.accountId ?? crypto.randomUUID()
  return {
    user: {
      id: crypto.randomUUID(),
      email: 'owner@example.com',
      name: 'Owner User',
      role: overrides?.role ?? 'owner',
      tenantId,
      tenantSlug: 'test-tenant',
      tenantName: 'Test Tenant',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      accountId,
      mode: 'company' as const,
    },
  }
}

/**
 * The row of the caller the route reads with `db.select().from(users).where().limit(1)`.
 */
function actorRowOf(id: string, role: string) {
  return {
    from: () => ({
      where: () => ({
        limit: async () => [{ id, role, customRoleId: null }],
      }),
    }),
  }
}

// Mirrors GENERIC_ACCEPT_ERROR in the accept route (route files may not export it).
const genericAcceptError =
  "We couldn't accept this invite with those details. If you already have an account, choose 'I already have an account' and enter its password. Otherwise choose 'I'm new here'."

describe('Invite security regressions', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockRequireQuota.mockResolvedValue(null)
    mockSendStaffInviteEmail.mockResolvedValue({ success: true })
  })

  // Regression: I-1 invite token and URL must not be leaked in API responses
  describe('I-1: Invite token redaction in creation responses', () => {
    it('POST /api/users returns 200 with mode invited, omits token and inviteUrl, and emails inviteUrl with inserted token', async () => {
      const session = buildCompanySession({ role: 'manager' })
      mockAuthWithCompany.mockResolvedValue(session)

      mockWithTenant.mockImplementation(
        async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
          cb({
            query: {
              users: { findFirst: jest.fn().mockResolvedValue(null) },
            },
            // The route reads the row of the caller inside the transaction
            // (QA-021, fix round 2): the guard and the grant check use it.
            select: () => actorRowOf(session.user.id, session.user.role),
          })
      )

      mockStaffInvitesFindFirst.mockResolvedValue(null)
      mockTenantsFindFirst.mockResolvedValue({ id: session.user.tenantId, name: 'Acme Store' })

      let insertedToken = ''
      const createdInviteId = crypto.randomUUID()
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)

      mockDbInsert.mockImplementation((table: unknown) => ({
        values: jest.fn((vals: { token?: string }) => {
          if (table === staffInvites && vals.token) {
            insertedToken = vals.token
          }
          return {
            returning: jest.fn().mockResolvedValue([
              {
                id: createdInviteId,
                email: 'newstaff@example.com',
                token: vals.token,
                expiresAt,
              },
            ]),
          }
        }),
      }))

      const request = new NextRequest('http://localhost/api/users', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'newstaff@example.com', role: 'cashier' }),
      })

      const response = await createTenantUser(request)
      expect(response.status).toBe(200)

      const body = await response.json()
      expect(body.mode).toBe('invited')
      expect(body.token).toBeUndefined()
      expect(body.inviteUrl).toBeUndefined()
      expect(body.invite?.token).toBeUndefined()
      expect(body.invite?.inviteUrl).toBeUndefined()

      expect(insertedToken.length).toBeGreaterThan(0)
      expect(JSON.stringify(body)).not.toContain(insertedToken)

      expect(mockSendStaffInviteEmail).toHaveBeenCalledTimes(1)
      const emailPayload = mockSendStaffInviteEmail.mock.calls[0][0]
      expect(emailPayload.inviteUrl).toContain(insertedToken)
    })

    it('POST /api/account/invites returns 201 and omits token and inviteUrl', async () => {
      const accountId = crypto.randomUUID()
      const tenantId = crypto.randomUUID()
      mockAccountAuth.mockResolvedValue({ user: { accountId } })

      mockTenantsFindFirst.mockResolvedValue({
        id: tenantId,
        name: 'Acme Store',
        primaryOwnerId: accountId,
      })
      mockStaffInvitesFindFirst.mockResolvedValue(null)

      let insertedToken = ''
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
      mockDbInsert.mockImplementation(() => ({
        values: jest.fn((vals: { token: string }) => {
          insertedToken = vals.token
          return {
            returning: jest.fn().mockResolvedValue([
              {
                id: crypto.randomUUID(),
                email: 'invitee@example.com',
                token: vals.token,
                expiresAt,
              },
            ]),
          }
        }),
      }))

      mockDbSelect.mockImplementation(() => ({
        from: jest.fn(() => ({
          where: jest.fn().mockResolvedValue([{ id: tenantId, name: 'Acme Store' }]),
        })),
      }))

      const request = new NextRequest('http://localhost/api/account/invites', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'invitee@example.com',
          tenantAssignments: [{ tenantId, role: 'cashier' }],
        }),
      })

      const response = await createAccountInvite(request)
      expect(response.status).toBe(201)

      const body = await response.json()
      expect(body.token).toBeUndefined()
      expect(body.inviteUrl).toBeUndefined()
      expect(insertedToken.length).toBeGreaterThan(0)
      expect(JSON.stringify(body)).not.toContain(insertedToken)
    })
  })

  // Regression: C-1(a) inviting an email with an existing global account must not create a users row directly
  describe('C-1(a): Existing global account still goes through invite flow', () => {
    it('POST /api/users for an email with an existing global account returns mode invited and inserts no users row', async () => {
      const session = buildCompanySession({ role: 'owner' })
      mockAuthWithCompany.mockResolvedValue(session)

      const tenantInsertSpy = jest.fn()
      mockWithTenant.mockImplementation(
        async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
          cb({
            query: {
              users: { findFirst: jest.fn().mockResolvedValue(null) },
            },
            insert: tenantInsertSpy,
            // The row of the caller, read inside the transaction.
            select: () => actorRowOf(session.user.id, session.user.role),
          })
      )

      mockStaffInvitesFindFirst.mockResolvedValue(null)
      mockTenantsFindFirst.mockResolvedValue({ id: session.user.tenantId, name: 'Acme Store' })

      const insertedTables: unknown[] = []
      mockDbInsert.mockImplementation((table: unknown) => {
        insertedTables.push(table)
        return {
          values: jest.fn(() => ({
            returning: jest.fn().mockResolvedValue([
              {
                id: crypto.randomUUID(),
                email: 'existing-global@example.com',
                expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
              },
            ]),
          })),
        }
      })

      const request = new NextRequest('http://localhost/api/users', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'existing-global@example.com', role: 'cashier' }),
      })

      const response = await createTenantUser(request)
      expect(response.status).toBe(200)

      const body = await response.json()
      expect(body.mode).toBe('invited')
      expect(tenantInsertSpy).not.toHaveBeenCalled()
      expect(insertedTables).not.toContain(users)
      expect(insertedTables).toEqual([staffInvites])
    })
  })

  // Regression: C-1(b) invite takeover — accepting an invite for an existing account requires its password
  describe('C-1(b): Existing account invite acceptance requires valid account password', () => {
    const existingPassword = 'CorrectPassword123'
    let existingPasswordHash: string

    beforeAll(async () => {
      existingPasswordHash = await bcrypt.hash(existingPassword, 10)
    })

    function setupExistingAccountInvite(token: string) {
      const tenantId = crypto.randomUUID()
      const inviteId = crypto.randomUUID()
      const accountId = crypto.randomUUID()

      mockStaffInvitesFindFirst.mockResolvedValue({
        id: inviteId,
        email: 'existing@example.com',
        token,
        tenantAssignments: [{ tenantId, role: 'cashier' }],
        invitedBy: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        acceptedAt: null,
      })

      mockAccountsFindFirst.mockResolvedValue({
        id: accountId,
        email: 'existing@example.com',
        passwordHash: existingPasswordHash,
        fullName: 'Existing User',
      })

      mockTenantsFindFirst.mockResolvedValue({
        id: tenantId,
        name: 'Acme Store',
        slug: 'acme-store',
      })

      mockDbTransaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
        const tx = {
          execute: jest.fn().mockResolvedValue(undefined),
          // The route re-reads the account under a row lock inside the
          // transaction and copies THAT hash into the users row.
          select: jest.fn(() => ({
            from: jest.fn(() => ({
              where: jest.fn(() => ({
                for: jest.fn().mockResolvedValue([
                  {
                    id: accountId,
                    email: 'existing@example.com',
                    fullName: 'Existing User',
                    passwordHash: existingPasswordHash,
                  },
                ]),
              })),
            })),
          })),
          query: {
            users: { findFirst: jest.fn().mockResolvedValue(null) },
            accountTenants: { findFirst: jest.fn().mockResolvedValue(null) },
          },
          insert: jest.fn(() => ({ values: jest.fn().mockResolvedValue(undefined) })),
          update: jest.fn(() => ({
            set: jest.fn(() => ({ where: jest.fn().mockResolvedValue(undefined) })),
          })),
        }
        return cb(tx)
      })
    }

    const failureBodies: Array<{ label: string; payload: Record<string, unknown>; error: string }> = [
      // Missing password is an input error that is the same whether or not an account exists.
      { label: 'missing password', payload: {}, error: 'Password is required' },
      { label: 'wrong password', payload: { password: 'WrongPassword999' }, error: genericAcceptError },
    ]

    it.each(failureBodies)(
      'existing account invite with $label is rejected with 400 and identical error',
      async ({ label, payload, error }) => {
        const token = `${label.replace(/\s+/g, '-')}-${crypto.randomBytes(8).toString('hex')}`
        setupExistingAccountInvite(token)

        const request = new NextRequest(`http://localhost/api/invites/${token}/accept`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        })

        const response = await acceptInvite(request, {
          params: Promise.resolve({ token }),
        })

        expect(response.status).toBe(400)
        const body = await response.json()
        expect(body).toEqual({ error })
        expect(mockDbTransaction).not.toHaveBeenCalled()
      }
    )

    it('existing account invite with correct password succeeds', async () => {
      const token = `valid-${crypto.randomBytes(8).toString('hex')}`
      setupExistingAccountInvite(token)

      const request = new NextRequest(`http://localhost/api/invites/${token}/accept`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: existingPassword }),
      })

      const response = await acceptInvite(request, {
        params: Promise.resolve({ token }),
      })

      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body.success).toBe(true)
      expect(mockDbTransaction).toHaveBeenCalledTimes(1)
    })
  })

  describe('POST /api/invites/[token]/accept does not reveal account existence', () => {
    const existingPassword = 'CorrectPassword123'
    let existingPasswordHash: string

    beforeAll(async () => {
      existingPasswordHash = await bcrypt.hash(existingPassword, 10)
    })

    function setupAcceptInvite(token: string, options: { hasAccount: boolean }) {
      const tenantId = crypto.randomUUID()
      const inviteId = crypto.randomUUID()

      mockStaffInvitesFindFirst.mockResolvedValue({
        id: inviteId,
        email: 'invitee@example.com',
        token,
        tenantAssignments: [{ tenantId, role: 'cashier' }],
        invitedBy: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        acceptedAt: null,
      })

      mockAccountsFindFirst.mockResolvedValue(
        options.hasAccount
          ? {
              id: crypto.randomUUID(),
              email: 'invitee@example.com',
              passwordHash: existingPasswordHash,
              fullName: 'Existing User',
            }
          : null
      )

      mockTenantsFindFirst.mockResolvedValue({
        id: tenantId,
        name: 'Acme Store',
        slug: 'acme-store',
      })

      mockDbTransaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
        const tx = {
          execute: jest.fn().mockResolvedValue(undefined),
          query: {
            users: { findFirst: jest.fn().mockResolvedValue(null) },
            accountTenants: { findFirst: jest.fn().mockResolvedValue(null) },
          },
          insert: jest.fn(() => ({ values: jest.fn().mockResolvedValue(undefined) })),
          update: jest.fn(() => ({
            set: jest.fn(() => ({ where: jest.fn().mockResolvedValue(undefined) })),
          })),
        }
        return cb(tx)
      })
    }

    async function postAccept(token: string, payload: Record<string, unknown>) {
      const request = new NextRequest(`http://localhost/api/invites/${token}/accept`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })

      return acceptInvite(request, {
        params: Promise.resolve({ token }),
      })
    }

    it('wrong-mode or wrong-password submits get the same generic 400 whether or not the account exists', async () => {
      const cases: Array<{ hasAccount: boolean; payload: Record<string, unknown> }> = [
        { hasAccount: true, payload: { password: 'WrongPassword999' } },
        { hasAccount: false, payload: { password: 'AnyPassword123' } },
        { hasAccount: true, payload: { fullName: 'New User', password: 'StrongPassword123' } },
      ]

      const bodies: unknown[] = []
      for (const testCase of cases) {
        mockDbTransaction.mockClear()
        const token = crypto.randomBytes(8).toString('hex')
        setupAcceptInvite(token, { hasAccount: testCase.hasAccount })

        const response = await postAccept(token, testCase.payload)
        expect(response.status).toBe(400)
        const body = await response.json()
        expect(body).toEqual({ error: genericAcceptError })
        expect(mockDbTransaction).not.toHaveBeenCalled()
        bodies.push(body)
      }

      expect(bodies[1]).toStrictEqual(bodies[0])
      expect(bodies[2]).toStrictEqual(bodies[0])
    })

    it('weak password in new mode returns the same error whether or not the account exists', async () => {
      const payload = { fullName: 'New User', password: 'weak' }

      const tokenExisting = crypto.randomBytes(8).toString('hex')
      setupAcceptInvite(tokenExisting, { hasAccount: true })
      const resExisting = await postAccept(tokenExisting, payload)
      const bodyExisting = await resExisting.json()
      expect(mockDbTransaction).not.toHaveBeenCalled()

      mockDbTransaction.mockClear()

      const tokenMissing = crypto.randomBytes(8).toString('hex')
      setupAcceptInvite(tokenMissing, { hasAccount: false })
      const resMissing = await postAccept(tokenMissing, payload)
      const bodyMissing = await resMissing.json()
      expect(mockDbTransaction).not.toHaveBeenCalled()

      expect(resExisting.status).toBe(400)
      expect(resMissing.status).toBe(resExisting.status)
      expect(bodyMissing).toStrictEqual(bodyExisting)
    })

    it('new mode with no existing account and strong password succeeds and calls transaction', async () => {
      const token = crypto.randomBytes(8).toString('hex')
      setupAcceptInvite(token, { hasAccount: false })

      const response = await postAccept(token, {
        fullName: 'New Staff User',
        password: 'StrongPassword123',
      })

      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body.success).toBe(true)
      expect(mockDbTransaction).toHaveBeenCalledTimes(1)
    })
  })

  describe('GET /api/invites/[token] does not reveal account existence', () => {
    it('returns identical 200 responses without hasExistingAccount regardless of whether an account exists', async () => {
      const tenantId = crypto.randomUUID()
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)

      const baseInvite = {
        id: crypto.randomUUID(),
        email: 'invitee@example.com',
        tenantAssignments: [{ tenantId, role: 'cashier' }],
        invitedBy: null,
        expiresAt,
        acceptedAt: null,
      }

      mockTenantsFindFirst.mockResolvedValue({
        id: tenantId,
        name: 'Acme Store',
        slug: 'acme-store',
        businessType: 'retail',
      })

      const tokenExisting = `exist-${crypto.randomBytes(8).toString('hex')}`
      mockStaffInvitesFindFirst.mockResolvedValueOnce({
        ...baseInvite,
        token: tokenExisting,
      })
      mockAccountsFindFirst.mockResolvedValue({
        id: crypto.randomUUID(),
        email: 'invitee@example.com',
        fullName: 'Existing User',
      })

      const resExisting = await getInvite(
        new Request(`http://localhost/api/invites/${tokenExisting}`),
        { params: Promise.resolve({ token: tokenExisting }) }
      )
      expect(resExisting.status).toBe(200)
      const bodyExisting = await resExisting.json()

      const tokenNew = `newacct-${crypto.randomBytes(8).toString('hex')}`
      mockStaffInvitesFindFirst.mockResolvedValueOnce({
        ...baseInvite,
        token: tokenNew,
      })
      mockAccountsFindFirst.mockResolvedValue(undefined)

      const resNew = await getInvite(
        new Request(`http://localhost/api/invites/${tokenNew}`),
        { params: Promise.resolve({ token: tokenNew }) }
      )
      expect(resNew.status).toBe(200)
      const bodyNew = await resNew.json()

      expect(bodyExisting).not.toHaveProperty('hasExistingAccount')
      expect(bodyNew).not.toHaveProperty('hasExistingAccount')
      expect(bodyExisting).toEqual(bodyNew)
    })
  })
})
