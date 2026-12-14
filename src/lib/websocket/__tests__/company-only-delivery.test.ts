/** @jest-environment node */

/**
 * Station 1.9c.i (QA-041, R-D1):
 * - A connection whose scope was never loaded receives neither an `account` event
 *   nor an `item` event (fail closed), on WS and SSE.
 * - A non-branch entity type (`customer`) still reaches it, so the refusal is the
 *   filter of the two types and not a dead connection.
 */

import { EventEmitter } from 'node:events'
import type { IncomingMessage } from 'node:http'
import jwt from 'jsonwebtoken'
import { WebSocket } from 'ws'

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/utils/activity-log', () => ({
  logActivity: jest.fn(async () => undefined),
}))

import { WS_AUDIENCE } from '@/lib/auth/token-audience'
import { notifyDataChange, wsManager } from '@/lib/websocket/server'

const TEST_SECRET = 'test-company-only-delivery-secret'
const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_A = 'aaaa1111-1111-4111-8111-111111111111'
const BRANCH_B = 'bbbb2222-2222-4222-8222-222222222222'

class FakeWebSocket extends EventEmitter {
  readyState: number = WebSocket.OPEN
  sent: Array<Record<string, unknown>> = []
  closedWith: { code?: number; reason?: string } | null = null

  send(payload: string) {
    this.sent.push(JSON.parse(payload) as Record<string, unknown>)
  }

  close(code?: number, reason?: string) {
    this.closedWith = { code, reason }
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
      tenantSlug: 'company-only-delivery-test',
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

  // authenticateClient is async inside handleConnection; wait a microtask turn.
  await new Promise((resolve) => setTimeout(resolve, 15))
  return ws
}

describe('Station 1.9c.i (R-D1): a connection with no loaded scope', () => {
  const originalSecret = process.env.NEXTAUTH_SECRET

  beforeAll(() => {
    process.env.NEXTAUTH_SECRET = TEST_SECRET
    wsManager.init()
    // No scope loader: the connection never loads a scope, exactly as when the
    // loader is not configured or the scope could not be read.
    wsManager.setScopeLoader(null)
  })

  afterAll(() => {
    wsManager.shutdown()
    if (originalSecret === undefined) {
      delete process.env.NEXTAUTH_SECRET
    } else {
      process.env.NEXTAUTH_SECRET = originalSecret
    }
  })

  it('receives neither an account event nor an item event, on WS and SSE (fail closed)', async () => {
    const uid = 'user-without-scope'
    const token = signWsToken(uid, uid)

    const ws = await connectFakeWs(token)
    const sseEvents: Array<Record<string, unknown>> = []
    const sseId = await wsManager.addSSEClient(token, (chunk) => {
      if (chunk.startsWith('data: ')) sseEvents.push(JSON.parse(chunk.slice(6)))
      return true
    })

    expect(sseId).toBeTruthy()
    expect(ws.closedWith).toBeNull()
    ws.sent = []

    notifyDataChange(TENANT_ID, 'account', 'updated', 'acc-1', { name: 'Cash' })
    notifyDataChange(TENANT_ID, 'account', 'updated', 'acc-2', { name: 'Bank' }, [BRANCH_A])
    notifyDataChange(TENANT_ID, 'item', 'updated', 'item-a', { name: 'Widget' }, [BRANCH_A])
    notifyDataChange(TENANT_ID, 'item', 'updated', 'item-b', { name: 'Gadget' }, [BRANCH_B])
    notifyDataChange(TENANT_ID, 'item', 'updated', 'item-master', { name: 'Thing' })
    notifyDataChange(TENANT_ID, 'table', 'updated', 'table')
    notifyDataChange(TENANT_ID, 'restaurant-order', 'updated', 'bill', {}, [BRANCH_A])
    notifyDataChange(TENANT_ID, 'kitchen-order', 'created', 'batch', {}, [BRANCH_A])
    // The control: a type that is neither company-only nor branch-bound.
    notifyDataChange(TENANT_ID, 'customer', 'created', 'cust-1', { name: 'Alice' })

    expect(ws.sent.map((e) => e.id)).toEqual(['cust-1'])
    expect(sseEvents.map((e) => e.id)).toEqual(['cust-1'])

    ws.close()
    if (sseId) wsManager.removeSSEClient(sseId)
  })
})
