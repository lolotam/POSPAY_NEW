/** @jest-environment node */

/**
 * Station 1.9b.ii (B16, B17, B19, B25):
 * - Scoped connection (WS + SSE) receives only in-scope branch events, with `data` stripped.
 * - Out-of-scope branch events and branch-entity events missing `branchIds` are dropped.
 * - Connection with no loaded scope receives no branch-entity events (fail closed).
 * - Two-ended events (stock-transfer) are delivered if either branch is in scope.
 * - Non-branch entity types (e.g. category, customer) are delivered regardless of scope.
 * - Station 1.9c.i (QA-041): `account` reaches a company connection only and `item`
 *   is filtered by branch, on WS and SSE. Codex review P2: the `account` event is
 *   published with the branch inside the scope of the scoped connection too, and the
 *   full `item` payload of the company connection is compared on both transports.
 * - Company-wide connection keeps full payload including `data`.
 * - `notifyDataChange`, `broadcastChange`, and `logAndBroadcast` forward `branchIds`.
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
import { COMPANY_SCOPE, emptyScope, type BranchScope } from '@/lib/branches/scope'
import { broadcastChange, logAndBroadcast } from '@/lib/websocket/broadcast'
import { notifyDataChange, wsManager } from '@/lib/websocket/server'

const TEST_SECRET = 'test-branch-delivery-secret'
const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_A = 'aaaa1111-1111-4111-8111-111111111111'
const BRANCH_B = 'bbbb2222-2222-4222-8222-222222222222'
const BRANCH_C = 'cccc3333-3333-4333-8333-333333333333'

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

function signWsToken(id: string, uid?: string): string {
  return jwt.sign(
    {
      id,
      ...(uid ? { uid } : {}),
      name: `User ${id}`,
      tenantId: TENANT_ID,
      tenantSlug: 'delivery-test',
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

describe('Station 1.9b.ii (B16, B17, B19, B25): branch-filtered realtime delivery', () => {
  const originalSecret = process.env.NEXTAUTH_SECRET
  const revoked = new Set<string>()
  const scopesByUser = new Map<string, BranchScope>()

  beforeAll(() => {
    process.env.NEXTAUTH_SECRET = TEST_SECRET
    wsManager.init()
    wsManager.setScopeLoader(async (_tenantId, userId) => ({
      active: true,
      restaurantAccess: userId !== 'sales-only' && !revoked.has(userId),
      tableAccess: userId !== 'sales-only',
      scope: scopesByUser.get(userId) ?? emptyScope(),
    }))
  })

  afterAll(() => {
    wsManager.setScopeLoader(null)
    wsManager.shutdown()
    if (originalSecret === undefined) {
      delete process.env.NEXTAUTH_SECRET
    } else {
      process.env.NEXTAUTH_SECRET = originalSecret
    }
  })

  beforeEach(() => {
    scopesByUser.clear()
  })

  it('projects only batch and parent identity for restaurant WS and SSE', async () => {
    const uid = 'cook'
    scopesByUser.set(uid, { mode: 'scoped', branchIds: [BRANCH_A] })
    scopesByUser.set('sales-only', COMPANY_SCOPE)
    const token = signWsToken(uid, uid)
    const ws = await connectFakeWs(token)
    const denied = await connectFakeWs(signWsToken('sales-only', 'sales-only'))
    const events: Record<string, unknown>[] = []
    const id = await wsManager.addSSEClient(token, chunk => {
      if (chunk.startsWith('data: ')) events.push(JSON.parse(chunk.slice(6)))
      return true
    })
    ws.sent = []
    denied.sent = []
    try {
      for (const userId of ['actor', undefined]) {
        const message = { type: 'kitchen-order' as const, action: 'created' as const, tenantId: TENANT_ID,
          userId, id: 'batch', timestamp: 10, data: { restaurantOrderId: 'bill', notes: 'private' } }
        wsManager.broadcastToTenant(TENANT_ID, 'kitchen-order', message, [BRANCH_B])
        wsManager.broadcastToTenant(TENANT_ID, 'kitchen-order', message, [BRANCH_A])
      }
      notifyDataChange(TENANT_ID, 'table', 'updated', 'table')
      const identity = { type: 'kitchen-order', action: 'created', tenantId: TENANT_ID,
        id: 'batch', timestamp: 10, restaurantOrderId: 'bill' }
      expect(ws.sent).toStrictEqual([{ ...identity, userId: 'actor' }, identity])
      expect(events).toStrictEqual(ws.sent)
      expect(denied.sent).toEqual([])
      revoked.add(uid)
      await wsManager.refreshUserScope(TENANT_ID, uid)
      ws.sent = []
      events.length = 0
      notifyDataChange(TENANT_ID, 'kitchen-order', 'updated', 'hidden', { restaurantOrderId:'bill' }, [BRANCH_A])
      notifyDataChange(TENANT_ID, 'restaurant-order', 'updated', 'hidden', {}, [BRANCH_A])
      expect(events).toEqual([])
      expect(ws.sent).toEqual([])
      revoked.delete(uid)
    } finally {
      ws.close()
      denied.close()
      if (id) wsManager.removeSSEClient(id)
    }
  })

  it('delivers only in-scope branch events to scoped WS + SSE without data, and keeps company payload unchanged', async () => {
    const companyUid = 'user-company'
    const scopedAUid = 'user-scoped-a'
    const emptyUid = 'user-empty-scope'

    scopesByUser.set(companyUid, COMPANY_SCOPE)
    scopesByUser.set(scopedAUid, { mode: 'scoped', branchIds: [BRANCH_A] })
    scopesByUser.set(emptyUid, emptyScope())

    const wsCompany = await connectFakeWs(signWsToken(companyUid, companyUid))
    const wsScopedA = await connectFakeWs(signWsToken(scopedAUid, scopedAUid))
    const wsEmpty = await connectFakeWs(signWsToken(emptyUid, emptyUid))

    const sseCompanyEvents: Array<Record<string, unknown>> = []
    const sseScopedAEvents: Array<Record<string, unknown>> = []
    const sseEmptyEvents: Array<Record<string, unknown>> = []

    const sseCompanyId = await wsManager.addSSEClient(signWsToken(companyUid, companyUid), (chunk) => {
      if (chunk.startsWith('data: ')) sseCompanyEvents.push(JSON.parse(chunk.slice(6)))
      return true
    })
    const sseScopedAId = await wsManager.addSSEClient(signWsToken(scopedAUid, scopedAUid), (chunk) => {
      if (chunk.startsWith('data: ')) sseScopedAEvents.push(JSON.parse(chunk.slice(6)))
      return true
    })
    const sseEmptyId = await wsManager.addSSEClient(signWsToken(emptyUid, emptyUid), (chunk) => {
      if (chunk.startsWith('data: ')) sseEmptyEvents.push(JSON.parse(chunk.slice(6)))
      return true
    })

    expect(sseCompanyId).toBeTruthy()
    expect(sseScopedAId).toBeTruthy()
    expect(sseEmptyId).toBeTruthy()

    // Clear initial 'authenticated' messages
    wsCompany.sent = []
    wsScopedA.sent = []
    wsEmpty.sent = []

    // 1. Event in Branch A (in scope for A)
    notifyDataChange(TENANT_ID, 'sale', 'created', 'sale-a-1', { total: '15.00', secretNote: 'A' }, [BRANCH_A])
    // 2. Event in Branch B (out of scope for A)
    notifyDataChange(TENANT_ID, 'sale', 'created', 'sale-b-1', { total: '99.00', secretNote: 'B' }, [BRANCH_B])
    // 3. Branch-entity event missing branchIds (must be dropped for scoped & empty, delivered to company)
    notifyDataChange(TENANT_ID, 'work-order', 'updated', 'wo-no-branch', { orderNo: 'WO-0001' })
    // 4. Two-ended transfer A -> B (visible to A because fromBranchId is A)
    notifyDataChange(TENANT_ID, 'stock-transfer', 'updated', 'st-ab', { transferNo: 'ST-1' }, [BRANCH_A, BRANCH_B])
    // 5. Two-ended transfer B -> C (hidden from A)
    notifyDataChange(TENANT_ID, 'stock-transfer', 'updated', 'st-bc', { transferNo: 'ST-2' }, [BRANCH_B, BRANCH_C])
    // 6. Non-branch master entity (category) delivered to everyone including empty scope
    notifyDataChange(TENANT_ID, 'category', 'updated', 'cat-1', { name: 'Widgets' })
    // 7. Item event of Branch A (in scope for A): station 1.9c.i filters `item` by branch
    notifyDataChange(TENANT_ID, 'item', 'updated', 'item-a', { name: 'Widget', costPrice: '5.000' }, [BRANCH_A])
    // 8. Item event of Branch B (out of scope for A)
    notifyDataChange(TENANT_ID, 'item', 'updated', 'item-b', { name: 'Gadget', costPrice: '9.000' }, [BRANCH_B])
    // 9. Item event without branchIds (a master-data edit of a company-only handler)
    notifyDataChange(TENANT_ID, 'item', 'updated', 'item-no-branch', { name: 'Thing' })

    // Scoped A WS assertions (B17, B19)
    expect(wsScopedA.sent.map((e) => e.id)).toEqual(['sale-a-1', 'st-ab', 'cat-1', 'item-a'])
    expect(wsScopedA.sent[0]).toEqual({
      type: 'sale',
      action: 'created',
      tenantId: TENANT_ID,
      id: 'sale-a-1',
      timestamp: expect.any(Number),
    })
    expect(wsScopedA.sent[0]).not.toHaveProperty('data')
    expect(wsScopedA.sent[1]).not.toHaveProperty('data')
    // The in-scope item event carries the identity only (station 1.9c.i, OD-D3 option 1)
    expect(wsScopedA.sent[3]).toEqual({
      type: 'item',
      action: 'updated',
      tenantId: TENANT_ID,
      id: 'item-a',
      timestamp: expect.any(Number),
    })

    // Scoped A SSE assertions
    expect(sseScopedAEvents.map((e) => e.id)).toEqual(['sale-a-1', 'st-ab', 'cat-1', 'item-a'])
    expect(sseScopedAEvents[0]).not.toHaveProperty('data')
    expect(sseScopedAEvents[3]).not.toHaveProperty('data')

    // Empty scope receives only the non-branch entity
    expect(wsEmpty.sent.map((e) => e.id)).toEqual(['cat-1'])
    expect(sseEmptyEvents.map((e) => e.id)).toEqual(['cat-1'])

    // Company receives all 9 with full data payload intact (B25)
    expect(wsCompany.sent.map((e) => e.id)).toEqual([
      'sale-a-1',
      'sale-b-1',
      'wo-no-branch',
      'st-ab',
      'st-bc',
      'cat-1',
      'item-a',
      'item-b',
      'item-no-branch',
    ])
    expect(wsCompany.sent[0].data).toEqual({ total: '15.00', secretNote: 'A' })
    expect(wsCompany.sent[1].data).toEqual({ total: '99.00', secretNote: 'B' })
    expect(sseCompanyEvents.map((e) => e.id)).toEqual([
      'sale-a-1',
      'sale-b-1',
      'wo-no-branch',
      'st-ab',
      'st-bc',
      'cat-1',
      'item-a',
      'item-b',
      'item-no-branch',
    ])
    expect(sseCompanyEvents[0].data).toEqual({ total: '15.00', secretNote: 'A' })

    wsCompany.close()
    wsScopedA.close()
    wsEmpty.close()
    if (sseCompanyId) wsManager.removeSSEClient(sseCompanyId)
    if (sseScopedAId) wsManager.removeSSEClient(sseScopedAId)
    if (sseEmptyId) wsManager.removeSSEClient(sseEmptyId)
  })

  it('drops all branch events when connection has no loaded scope (fail closed)', async () => {
    // Temporarily clear scopeLoader so connection authenticates without a loaded scope
    wsManager.setScopeLoader(null)
    try {
      const tokenNoLoader = signWsToken('user-no-loader', 'user-no-loader')
      const ws = await connectFakeWs(tokenNoLoader)
      const sseEvents: Array<Record<string, unknown>> = []
      const sseId = await wsManager.addSSEClient(tokenNoLoader, (chunk) => {
        if (chunk.startsWith('data: ')) sseEvents.push(JSON.parse(chunk.slice(6)))
        return true
      })
      expect(sseId).toBeTruthy()
      ws.sent = []

      notifyDataChange(TENANT_ID, 'sale', 'created', 'sale-should-drop', { total: '10' }, [BRANCH_A])
      notifyDataChange(TENANT_ID, 'kitchen-order', 'updated', 'ko-should-drop', { status: 'ready' }, [BRANCH_A])
      notifyDataChange(TENANT_ID, 'customer', 'created', 'cust-allowed', { name: 'Alice' })

      expect(ws.sent.map((e) => e.id)).toEqual(['cust-allowed'])
      expect(sseEvents.map((e) => e.id)).toEqual(['cust-allowed'])

      ws.close()
      if (sseId) wsManager.removeSSEClient(sseId)
    } finally {
      wsManager.setScopeLoader(async (_tenantId, userId) => ({
        active: true,
        scope: scopesByUser.get(userId) ?? emptyScope(),
      }))
    }
  })

  it('routes service catalogue invalidation and booking moves to the expected scopes', async () => {
    scopesByUser.set('booking-east', { mode: 'scoped', branchIds: [BRANCH_A] })
    scopesByUser.set('booking-west', { mode: 'scoped', branchIds: [BRANCH_B] })
    const east = await connectFakeWs(signWsToken('booking-east', 'booking-east'))
    const west = await connectFakeWs(signWsToken('booking-west', 'booking-west'))
    east.sent = []
    west.sent = []
    try {
      notifyDataChange(TENANT_ID, 'item', 'updated', 'item-invalidation')
      notifyDataChange(TENANT_ID, 'service', 'updated', 'catalogue-invalidation')
      notifyDataChange(TENANT_ID, 'service-appointment', 'created', 'missing-branch')
      notifyDataChange(TENANT_ID, 'service-appointment', 'created', 'east-only', { customerId: 'private' }, [BRANCH_A])
      notifyDataChange(TENANT_ID, 'service-appointment', 'updated', 'move', undefined, [BRANCH_A, BRANCH_B])
      expect(east.sent.map(event => event.id)).toEqual(['catalogue-invalidation', 'east-only', 'move'])
      expect(west.sent.map(event => event.id)).toEqual(['catalogue-invalidation', 'move'])
      for (const event of [...east.sent, ...west.sent]) expect(event).not.toHaveProperty('data')
    } finally {
      east.close()
      west.close()
    }
  })

  it('broadcastChange and logAndBroadcast forward branchIds through the broadcast processor (B16)', async () => {
    const scopedUid = 'user-b16'
    scopesByUser.set(scopedUid, { mode: 'scoped', branchIds: [BRANCH_A] })
    const wsA = await connectFakeWs(signWsToken(scopedUid, scopedUid))
    wsA.sent = []

    broadcastChange(TENANT_ID, 'purchase', 'created', 'po-a', { total: '50' }, { branchIds: [BRANCH_A] })
    broadcastChange(TENANT_ID, 'purchase', 'created', 'po-b', { total: '50' }, { branchIds: [BRANCH_B] })
    logAndBroadcast(TENANT_ID, 'warehouse-stock', 'updated', 'ws-a', { branchIds: [BRANCH_A] }, { qty: 5 })
    logAndBroadcast(TENANT_ID, 'warehouse-stock', 'updated', 'ws-b', { branchIds: [BRANCH_B] }, { qty: 5 })

    expect(wsA.sent.map((e) => e.id)).toEqual(['po-a', 'ws-a'])
    expect(wsA.sent[0]).not.toHaveProperty('data')
    expect(wsA.sent[1]).not.toHaveProperty('data')

    wsA.close()
  })

  it('delivers gl-entry events only to company-scope connections, on WS and SSE (Codex final review P1 #1)', async () => {
    const companyUid = 'user-gl-company'
    const scopedAUid = 'user-gl-scoped-a'
    const emptyUid = 'user-gl-empty'

    scopesByUser.set(companyUid, COMPANY_SCOPE)
    scopesByUser.set(scopedAUid, { mode: 'scoped', branchIds: [BRANCH_A] })
    scopesByUser.set(emptyUid, emptyScope())

    const wsCompany = await connectFakeWs(signWsToken(companyUid, companyUid))
    const wsScopedA = await connectFakeWs(signWsToken(scopedAUid, scopedAUid))
    const wsEmpty = await connectFakeWs(signWsToken(emptyUid, emptyUid))

    const sseCompanyEvents: Array<Record<string, unknown>> = []
    const sseScopedAEvents: Array<Record<string, unknown>> = []
    const sseEmptyEvents: Array<Record<string, unknown>> = []

    const sseCompanyId = await wsManager.addSSEClient(signWsToken(companyUid, companyUid), (chunk) => {
      if (chunk.startsWith('data: ')) sseCompanyEvents.push(JSON.parse(chunk.slice(6)))
      return true
    })
    const sseScopedAId = await wsManager.addSSEClient(signWsToken(scopedAUid, scopedAUid), (chunk) => {
      if (chunk.startsWith('data: ')) sseScopedAEvents.push(JSON.parse(chunk.slice(6)))
      return true
    })
    const sseEmptyId = await wsManager.addSSEClient(signWsToken(emptyUid, emptyUid), (chunk) => {
      if (chunk.startsWith('data: ')) sseEmptyEvents.push(JSON.parse(chunk.slice(6)))
      return true
    })

    expect(sseCompanyId).toBeTruthy()
    expect(sseScopedAId).toBeTruthy()
    expect(sseEmptyId).toBeTruthy()

    wsCompany.sent = []
    wsScopedA.sent = []
    wsEmpty.sent = []

    // A sale of Branch B posts a ledger entry: the id of the event is the id of
    // the voucher, which is the sale of the other branch. Carrying branch ids
    // does not open the event to a scoped listener either.
    notifyDataChange(TENANT_ID, 'gl-entry', 'created', 'sale-b-1')
    notifyDataChange(TENANT_ID, 'gl-entry', 'created', 'sale-b-2', { amount: '99.00' }, [BRANCH_B])

    expect(wsScopedA.sent).toEqual([])
    expect(sseScopedAEvents).toEqual([])
    expect(wsEmpty.sent).toEqual([])
    expect(sseEmptyEvents).toEqual([])

    expect(wsCompany.sent.map((e) => e.id)).toEqual(['sale-b-1', 'sale-b-2'])
    expect(sseCompanyEvents.map((e) => e.id)).toEqual(['sale-b-1', 'sale-b-2'])
    expect(sseCompanyEvents[1].data).toEqual({ amount: '99.00' })

    wsCompany.close()
    wsScopedA.close()
    wsEmpty.close()
    if (sseCompanyId) wsManager.removeSSEClient(sseCompanyId)
    if (sseScopedAId) wsManager.removeSSEClient(sseScopedAId)
    if (sseEmptyId) wsManager.removeSSEClient(sseEmptyId)
  })

  it('delivers account events to company connections only and filters item events by branch, on WS and SSE (station 1.9c.i, QA-041)', async () => {
    const companyUid = 'user-9ci-company'
    const scopedAUid = 'user-9ci-scoped-a'
    const emptyUid = 'user-9ci-empty'

    scopesByUser.set(companyUid, COMPANY_SCOPE)
    scopesByUser.set(scopedAUid, { mode: 'scoped', branchIds: [BRANCH_A] })
    scopesByUser.set(emptyUid, emptyScope())

    const wsCompany = await connectFakeWs(signWsToken(companyUid, companyUid))
    const wsScopedA = await connectFakeWs(signWsToken(scopedAUid, scopedAUid))
    const wsEmpty = await connectFakeWs(signWsToken(emptyUid, emptyUid))

    const sseCompanyEvents: Array<Record<string, unknown>> = []
    const sseScopedAEvents: Array<Record<string, unknown>> = []
    const sseEmptyEvents: Array<Record<string, unknown>> = []

    const sseCompanyId = await wsManager.addSSEClient(signWsToken(companyUid, companyUid), (chunk) => {
      if (chunk.startsWith('data: ')) sseCompanyEvents.push(JSON.parse(chunk.slice(6)))
      return true
    })
    const sseScopedAId = await wsManager.addSSEClient(signWsToken(scopedAUid, scopedAUid), (chunk) => {
      if (chunk.startsWith('data: ')) sseScopedAEvents.push(JSON.parse(chunk.slice(6)))
      return true
    })
    const sseEmptyId = await wsManager.addSSEClient(signWsToken(emptyUid, emptyUid), (chunk) => {
      if (chunk.startsWith('data: ')) sseEmptyEvents.push(JSON.parse(chunk.slice(6)))
      return true
    })

    expect(sseCompanyId).toBeTruthy()
    expect(sseScopedAId).toBeTruthy()
    expect(sseEmptyId).toBeTruthy()

    wsCompany.sent = []
    wsScopedA.sent = []
    wsEmpty.sent = []

    // A ledger account of the company changes: a branch-limited listener may not learn it,
    // whatever branch ids the publish call carries.
    notifyDataChange(TENANT_ID, 'account', 'updated', 'acc-1', { name: 'Cash', balance: '100.000' })
    notifyDataChange(TENANT_ID, 'account', 'updated', 'acc-2', { name: 'Bank' }, [BRANCH_B])
    // Codex review P2: the publish call carries the branch of the scoped listener
    // itself. A classification that treats `account` as a branch entity type
    // (or as no special type at all) delivers this event to the scoped connection.
    notifyDataChange(TENANT_ID, 'account', 'updated', 'acc-3', { name: 'Petty cash', balance: '7.500' }, [BRANCH_A])
    // An item moves in the branch of the scoped person.
    notifyDataChange(TENANT_ID, 'item', 'updated', 'item-a', { name: 'Widget', costPrice: '5.000' }, [BRANCH_A])
    // An item moves in another branch.
    notifyDataChange(TENANT_ID, 'item', 'updated', 'item-b', { name: 'Gadget', costPrice: '9.000' }, [BRANCH_B])
    // A master-data edit of a company-only handler carries no branch.
    notifyDataChange(TENANT_ID, 'item', 'updated', 'item-master', { name: 'Thing' })

    // Scoped A: the in-scope item event only, identity only (R-D1, R-D3, OD-D3 option 1)
    expect(wsScopedA.sent.map((e) => e.id)).toEqual(['item-a'])
    expect(wsScopedA.sent[0]).toEqual({
      type: 'item',
      action: 'updated',
      tenantId: TENANT_ID,
      id: 'item-a',
      timestamp: expect.any(Number),
    })
    expect(sseScopedAEvents.map((e) => e.id)).toEqual(['item-a'])
    // Codex review P2: the whole event of the scoped connection, on both transports,
    // so a payload that leaks back into it fails the test.
    expect(sseScopedAEvents[0]).toEqual({
      type: 'item',
      action: 'updated',
      tenantId: TENANT_ID,
      id: 'item-a',
      timestamp: expect.any(Number),
    })

    // Codex review P2: no account event reaches the scoped connection, not even the
    // one published with the branch inside its own scope (WS and SSE).
    expect(wsScopedA.sent.filter((e) => e.type === 'account')).toEqual([])
    expect(sseScopedAEvents.filter((e) => e.type === 'account')).toEqual([])

    // An empty scope receives neither an account event nor an item event (fail closed)
    expect(wsEmpty.sent).toEqual([])
    expect(sseEmptyEvents).toEqual([])

    // The company connection keeps every event with its payload (R-D5)
    expect(wsCompany.sent.map((e) => e.id)).toEqual(['acc-1', 'acc-2', 'acc-3', 'item-a', 'item-b', 'item-master'])
    expect(wsCompany.sent[0].data).toEqual({ name: 'Cash', balance: '100.000' })
    expect(sseCompanyEvents.map((e) => e.id)).toEqual(['acc-1', 'acc-2', 'acc-3', 'item-a', 'item-b', 'item-master'])
    expect(sseCompanyEvents[0].data).toEqual({ name: 'Cash', balance: '100.000' })

    // Codex review P2: the full item payload reaches the company connection on both
    // transports, and the same event is identity-only for the scoped connection.
    expect(wsCompany.sent[3]).toEqual({
      type: 'item',
      action: 'updated',
      tenantId: TENANT_ID,
      id: 'item-a',
      data: { name: 'Widget', costPrice: '5.000' },
      timestamp: expect.any(Number),
    })
    expect(sseCompanyEvents[3]).toEqual({
      type: 'item',
      action: 'updated',
      tenantId: TENANT_ID,
      id: 'item-a',
      data: { name: 'Widget', costPrice: '5.000' },
      timestamp: expect.any(Number),
    })
    expect(wsCompany.sent[4].data).toEqual({ name: 'Gadget', costPrice: '9.000' })
    expect(sseCompanyEvents[4].data).toEqual({ name: 'Gadget', costPrice: '9.000' })
    expect(wsCompany.sent[5].data).toEqual({ name: 'Thing' })
    expect(sseCompanyEvents[5].data).toEqual({ name: 'Thing' })
    expect(wsScopedA.sent[0]).not.toHaveProperty('data')
    expect(sseScopedAEvents[0]).not.toHaveProperty('data')

    wsCompany.close()
    wsScopedA.close()
    wsEmpty.close()
    if (sseCompanyId) wsManager.removeSSEClient(sseCompanyId)
    if (sseScopedAId) wsManager.removeSSEClient(sseScopedAId)
    if (sseEmptyId) wsManager.removeSSEClient(sseEmptyId)
  })
})
