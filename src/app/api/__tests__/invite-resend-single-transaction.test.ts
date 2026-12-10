/** @jest-environment node */

/**
 * QA-021 (fix round 3): the read of the actor, the grant check and the write of
 * the expiry of an invitation run in ONE transaction.
 *
 * The route used to read the actor row in a tenant transaction of its own and to
 * check the grant and extend the invitation afterwards, on another connection:
 * the role the check read could be older than the role of the person by the time
 * the invitation was extended. The transaction of this suite is the only place
 * the route may work in: every read or write that happens outside of it is
 * recorded and fails the test.
 */

import { NextRequest } from 'next/server'

jest.mock('@/lib/db', () => {
  const state = {
    outside: [] as string[],
    writes: [] as Array<{ table: unknown; values: Record<string, unknown> }>,
    transactions: 0,
    tenantId: '11111111-1111-4111-8111-111111114001',
    actorId: '22222222-2222-4222-8222-222222224001',
    inviteId: '33333333-3333-4333-8333-333333334001',
  }

  const invite = {
    id: state.inviteId,
    email: 'invitee@example.com',
    token: 'token-single-transaction',
    tenantAssignments: [{ tenantId: state.tenantId, role: 'cashier' }],
    acceptedAt: null,
    expiresAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
  }

  const transactionDb = {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => [{ id: state.actorId, role: 'owner', customRoleId: null }],
        }),
      }),
    }),
    execute: async () => ({
      rows: [{ role: 'owner', access_mode: 'company', is_active: true, branch_id: null }],
    }),
    query: {
      staffInvites: { findFirst: async () => invite },
      tenants: { findFirst: async () => ({ id: state.tenantId, name: 'Acme Store' }) },
    },
    update: (table: unknown) => ({
      set: (values: Record<string, unknown>) => ({
        where: async () => {
          state.writes.push({ table, values })
        },
      }),
    }),
  }

  return {
    __state: state,
    withoutTenant: async (callback: (tx: unknown) => Promise<unknown>) => {
      state.transactions += 1
      return callback(transactionDb)
    },
    withTenant: async (_ctx: unknown, callback: (tx: unknown) => Promise<unknown>) => {
      state.outside.push('withTenant')
      return callback(transactionDb)
    },
    db: {
      query: {
        staffInvites: {
          findFirst: async () => {
            state.outside.push('db.query.staffInvites')
            return invite
          },
        },
        tenants: {
          findFirst: async () => {
            state.outside.push('db.query.tenants')
            return { id: state.tenantId, name: 'Acme Store' }
          },
        },
      },
      update: () => {
        state.outside.push('db.update')
        return { set: () => ({ where: async () => undefined }) }
      },
    },
  }
})

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
}))

jest.mock('@/lib/email/system-email', () => ({
  sendStaffInviteEmail: jest.fn(async () => ({ success: true })),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import * as dbModule from '@/lib/db'
import { authWithCompany } from '@/lib/auth'
import { POST as resendInvite } from '@/app/api/users/invites/[id]/resend/route'

interface ResendState {
  outside: string[]
  writes: Array<{ table: unknown; values: Record<string, unknown> }>
  transactions: number
  tenantId: string
  actorId: string
  inviteId: string
}

const state = (dbModule as unknown as { __state: ResendState }).__state
const mockAuthWithCompany = authWithCompany as jest.Mock

function buildSession() {
  return {
    user: {
      id: state.actorId,
      accountId: null,
      email: 'owner@example.com',
      name: 'Owner User',
      role: 'owner',
      tenantId: state.tenantId,
      tenantSlug: 'acme-store',
      tenantName: 'Acme Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

describe('the resend of an invitation runs in one transaction', () => {
  beforeEach(() => {
    state.outside.length = 0
    state.writes.length = 0
    state.transactions = 0
    mockAuthWithCompany.mockResolvedValue(buildSession())
  })

  it('reads the actor, checks the grant and extends the invite inside a single transaction', async () => {
    const request = new NextRequest(
      `http://localhost/api/users/invites/${state.inviteId}/resend`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }
    )

    const res = await resendInvite(request, { params: Promise.resolve({ id: state.inviteId }) })

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)

    // One transaction, and nothing read or written outside of it.
    expect(state.transactions).toBe(1)
    expect(state.outside).toEqual([])

    // The expiry is the one write, and it happened on the transaction.
    expect(state.writes).toHaveLength(1)
    expect(state.writes[0].values).toHaveProperty('expiresAt')
  })
})
