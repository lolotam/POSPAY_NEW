/** @jest-environment node */

/**
 * Station 1.9b.ii (B24):
 * - Scoped connection subscribing to `work-order:<id>` or `estimate:<id>` succeeds only
 *   when the row belongs to a branch inside the connection's scope.
 * - Out-of-scope and unknown resource ids produce the exact same FORBIDDEN error message.
 * - `staff-chat:<id>` remains subscribable for scoped connections (no branch dimension).
 * - Company-wide connections can subscribe to any tenant resource channel.
 */

import { EventEmitter } from 'node:events'
import type { IncomingMessage } from 'node:http'
import jwt from 'jsonwebtoken'
import { WebSocket } from 'ws'

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { WS_AUDIENCE } from '@/lib/auth/token-audience'
import { COMPANY_SCOPE, emptyScope, type BranchScope } from '@/lib/branches/scope'
import { wsManager } from '@/lib/websocket/server'

const TEST_SECRET = 'test-channels-scope-secret'
const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_A = 'aaaa1111-1111-4111-8111-111111111111'
const BRANCH_B = 'bbbb2222-2222-4222-8222-222222222222'

class FakeWebSocket extends EventEmitter {
  readyState: number = WebSocket.OPEN
  sent: Array<Record<string, unknown>> = []

  send(payload: string) {
    this.sent.push(JSON.parse(payload) as Record<string, unknown>)
  }

  close() {
    this.readyState = WebSocket.CLOSED
    this.emit('close')
  }

  ping() {}
  terminate() {
    this.readyState = WebSocket.CLOSED
  }
}

function signWsToken(id: string, uid: string): string {
  return jwt.sign(
    {
      id,
      uid,
      name: `User ${id}`,
      tenantId: TENANT_ID,
      tenantSlug: 'channels-test',
      role: 'manager',
      mode: 'tenant',
    },
    TEST_SECRET,
    { expiresIn: '1h', audience: WS_AUDIENCE }
  )
}

async function connectFakeWs(token: string): Promise<FakeWebSocket> {
  const ws = new FakeWebSocket()
  const req = {
    url: `/?token=${encodeURIComponent(token)}`,
    headers: { host: 'localhost:3000' },
    socket: { remoteAddress: '127.0.0.1' },
  } as unknown as IncomingMessage

  const wss = (wsManager as unknown as { wss: EventEmitter }).wss
  wss.emit('connection', ws, req)
  await new Promise((resolve) => setTimeout(resolve, 15))
  return ws
}

async function subscribe(ws: FakeWebSocket, channels: string[]) {
  ws.sent = []
  ws.emit('message', Buffer.from(JSON.stringify({ type: 'subscribe', channels })))
  await new Promise((resolve) => setTimeout(resolve, 15))
}

/** The event of the presence of a person on a resource channel. */
function presenceEvent(uid: string) {
  return {
    type: 'presence' as const,
    action: 'joined' as const,
    userId: uid,
    userName: `User ${uid}`,
    resource: 'work-order:wo-b',
    timestamp: Date.now(),
  }
}

describe('Station 1.9b.ii (B24): resource channel branch scope enforcement', () => {
  const originalSecret = process.env.NEXTAUTH_SECRET
  const scopesByUser = new Map<string, BranchScope>()
  const resourceBranches = new Map<string, string | null>()

  beforeAll(() => {
    process.env.NEXTAUTH_SECRET = TEST_SECRET
    wsManager.init()
    wsManager.setScopeLoader(async (_tenantId, userId) => ({
      active: true,
      scope: scopesByUser.get(userId) ?? emptyScope(),
    }))
    wsManager.setResourceBranchLoader(async (_tenantId, type, id) => {
      return resourceBranches.get(`${type}:${id}`) ?? null
    })
  })

  afterAll(() => {
    wsManager.setScopeLoader(null)
    wsManager.setResourceBranchLoader(null)
    wsManager.shutdown()
    if (originalSecret === undefined) delete process.env.NEXTAUTH_SECRET
    else process.env.NEXTAUTH_SECRET = originalSecret
  })

  beforeEach(() => {
    scopesByUser.clear()
    resourceBranches.clear()
    resourceBranches.set('work-order:wo-a', BRANCH_A)
    resourceBranches.set('work-order:wo-b', BRANCH_B)
    resourceBranches.set('estimate:est-a', BRANCH_A)
    resourceBranches.set('estimate:est-b', BRANCH_B)
    // Every test starts with the loader of the resource rows; a test that
    // needs another loader sets it, and the next test gets this one back.
    wsManager.setResourceBranchLoader(async (_tenantId, type, id) => {
      return resourceBranches.get(`${type}:${id}`) ?? null
    })
  })

  it('allows in-scope work-order, estimate, and staff-chat channels for scoped client, refuses out-of-scope with FORBIDDEN', async () => {
    const uid = 'scoped-a-user'
    scopesByUser.set(uid, { mode: 'scoped', branchIds: [BRANCH_A] })

    const ws = await connectFakeWs(signWsToken(uid, uid))

    await subscribe(ws, [
      'work-order:wo-a',
      'estimate:est-a',
      'staff-chat:conv-1',
    ])
    expect(ws.sent).toEqual([])

    const clients = wsManager.getTenantClients(TENANT_ID)
    const client = clients.find((c) => c.uid === uid)
    expect(client?.subscriptions.has('work-order:wo-a')).toBe(true)
    expect(client?.subscriptions.has('estimate:est-a')).toBe(true)
    expect(client?.subscriptions.has('staff-chat:conv-1')).toBe(true)

    await subscribe(ws, ['work-order:wo-b', 'estimate:est-b'])
    expect(ws.sent).toEqual([
      {
        type: 'error',
        code: 'FORBIDDEN',
        message: 'Cannot subscribe to channel: work-order:wo-b',
      },
      {
        type: 'error',
        code: 'FORBIDDEN',
        message: 'Cannot subscribe to channel: estimate:est-b',
      },
    ])

    expect(client?.subscriptions.has('work-order:wo-b')).toBe(false)
    expect(client?.subscriptions.has('estimate:est-b')).toBe(false)

    ws.close()
  })

  it('refuses unknown work-order and estimate channels identically to out-of-scope (B24)', async () => {
    const uid = 'scoped-a-missing'
    scopesByUser.set(uid, { mode: 'scoped', branchIds: [BRANCH_A] })

    const ws = await connectFakeWs(signWsToken(uid, uid))

    await subscribe(ws, ['work-order:wo-missing', 'estimate:est-missing'])
    expect(ws.sent).toEqual([
      {
        type: 'error',
        code: 'FORBIDDEN',
        message: 'Cannot subscribe to channel: work-order:wo-missing',
      },
      {
        type: 'error',
        code: 'FORBIDDEN',
        message: 'Cannot subscribe to channel: estimate:est-missing',
      },
    ])

    ws.close()
  })

  it('allows company-wide connection to subscribe to any work-order or estimate channel', async () => {
    const uid = 'company-user'
    scopesByUser.set(uid, COMPANY_SCOPE)

    const ws = await connectFakeWs(signWsToken(uid, uid))
    await subscribe(ws, ['work-order:wo-b', 'estimate:est-b'])
    expect(ws.sent).toEqual([])

    const client = wsManager.getTenantClients(TENANT_ID).find((c) => c.uid === uid)
    expect(client?.subscriptions.has('work-order:wo-b')).toBe(true)
    expect(client?.subscriptions.has('estimate:est-b')).toBe(true)

    ws.close()
  })

  it('drops the resource subscriptions a narrowed scope no longer allows (B25)', async () => {
    const uid = 'narrowed-user'
    scopesByUser.set(uid, { mode: 'scoped', branchIds: [BRANCH_A, BRANCH_B] })

    const ws = await connectFakeWs(signWsToken(uid, uid))
    await subscribe(ws, ['work-order:wo-b', 'estimate:est-b'])
    expect(ws.sent).toEqual([])

    const client = wsManager.getTenantClients(TENANT_ID).find((c) => c.uid === uid)
    expect(client?.subscriptions.has('work-order:wo-b')).toBe(true)
    expect(client?.subscriptions.has('estimate:est-b')).toBe(true)

    // The scope of the person narrows to branch A.
    scopesByUser.set(uid, { mode: 'scoped', branchIds: [BRANCH_A] })
    await wsManager.refreshUserScope(TENANT_ID, uid)

    expect(client?.subscriptions.has('work-order:wo-b')).toBe(false)
    expect(client?.subscriptions.has('estimate:est-b')).toBe(false)

    // The broadcast of a dropped channel does not reach the connection.
    ws.sent = []
    wsManager.broadcast('work-order:wo-b', presenceEvent(uid))
    expect(ws.sent).toEqual([])

    ws.close()
  })

  it('keeps the resource subscriptions of a company-wide scope (B25)', async () => {
    const uid = 'company-wide-user'
    scopesByUser.set(uid, { mode: 'scoped', branchIds: [BRANCH_A, BRANCH_B] })

    const ws = await connectFakeWs(signWsToken(uid, uid))
    await subscribe(ws, ['work-order:wo-b', 'estimate:est-b'])

    const client = wsManager.getTenantClients(TENANT_ID).find((c) => c.uid === uid)
    expect(client?.subscriptions.has('work-order:wo-b')).toBe(true)

    // The person becomes company-wide: it may follow every resource.
    scopesByUser.set(uid, COMPANY_SCOPE)
    await wsManager.refreshUserScope(TENANT_ID, uid)

    expect(client?.scope).toEqual(COMPANY_SCOPE)
    expect(client?.subscriptions.has('work-order:wo-b')).toBe(true)
    expect(client?.subscriptions.has('estimate:est-b')).toBe(true)

    ws.sent = []
    wsManager.broadcast('work-order:wo-b', presenceEvent(uid))
    expect(ws.sent).toHaveLength(1)

    ws.close()
  })

  it('refuses a resource channel when the resource branch loader is not configured (B24)', async () => {
    const uid = 'no-loader-user'
    scopesByUser.set(uid, { mode: 'scoped', branchIds: [BRANCH_A] })
    wsManager.setResourceBranchLoader(null)

    const ws = await connectFakeWs(signWsToken(uid, uid))
    await subscribe(ws, ['work-order:wo-a'])

    expect(ws.sent).toEqual([
      {
        type: 'error',
        code: 'FORBIDDEN',
        message: 'Cannot subscribe to channel: work-order:wo-a',
      },
    ])

    ws.close()
  })

  it('refuses a resource channel when the resource branch loader throws, and keeps the rest of the message (B24)', async () => {
    const uid = 'throwing-loader-user'
    scopesByUser.set(uid, { mode: 'scoped', branchIds: [BRANCH_A] })
    wsManager.setResourceBranchLoader(async () => {
      throw new Error('the loader failed')
    })

    const ws = await connectFakeWs(signWsToken(uid, uid))
    await subscribe(ws, ['work-order:wo-a', 'staff-chat:conv-1'])

    // The refusal of the resource channel and not the refusal of a bad
    // message: the rest of the message is still processed.
    expect(ws.sent).toEqual([
      {
        type: 'error',
        code: 'FORBIDDEN',
        message: 'Cannot subscribe to channel: work-order:wo-a',
      },
    ])

    const client = wsManager.getTenantClients(TENANT_ID).find((c) => c.uid === uid)
    expect(client?.subscriptions.has('work-order:wo-a')).toBe(false)
    expect(client?.subscriptions.has('staff-chat:conv-1')).toBe(true)

    ws.close()
  })
})
