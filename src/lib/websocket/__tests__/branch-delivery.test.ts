/** @jest-environment node */

/**
 * Station 1.9b.ii (B16, B17, B19, B25):
 * - Scoped connection (WS + SSE) receives only in-scope branch events, with `data` stripped.
 * - Out-of-scope branch events and branch-entity events missing `branchIds` are dropped.
 * - Connection with no loaded scope receives no branch-entity events (fail closed).
 * - Two-ended events (stock-transfer) are delivered if either branch is in scope.
 * - Non-branch entity types (e.g. item, customer) are delivered regardless of scope.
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
  const scopesByUser = new Map<string, BranchScope>()

  beforeAll(() => {
    process.env.NEXTAUTH_SECRET = TEST_SECRET
    wsManager.init()
    wsManager.setScopeLoader(async (_tenantId, userId) => ({
      active: true,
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
    // 6. Non-branch master entity (item) delivered to everyone including empty scope
    notifyDataChange(TENANT_ID, 'item', 'updated', 'item-1', { name: 'Widget' })

    // Scoped A WS assertions (B17, B19)
    expect(wsScopedA.sent.map((e) => e.id)).toEqual(['sale-a-1', 'st-ab', 'item-1'])
    expect(wsScopedA.sent[0]).toEqual({
      type: 'sale',
      action: 'created',
      tenantId: TENANT_ID,
      id: 'sale-a-1',
      timestamp: expect.any(Number),
    })
    expect(wsScopedA.sent[0]).not.toHaveProperty('data')
    expect(wsScopedA.sent[1]).not.toHaveProperty('data')

    // Scoped A SSE assertions
    expect(sseScopedAEvents.map((e) => e.id)).toEqual(['sale-a-1', 'st-ab', 'item-1'])
    expect(sseScopedAEvents[0]).not.toHaveProperty('data')

    // Empty scope receives only non-branch entity
    expect(wsEmpty.sent.map((e) => e.id)).toEqual(['item-1'])
    expect(sseEmptyEvents.map((e) => e.id)).toEqual(['item-1'])

    // Company receives all 6 with full data payload intact (B25)
    expect(wsCompany.sent.map((e) => e.id)).toEqual([
      'sale-a-1',
      'sale-b-1',
      'wo-no-branch',
      'st-ab',
      'st-bc',
      'item-1',
    ])
    expect(wsCompany.sent[0].data).toEqual({ total: '15.00', secretNote: 'A' })
    expect(wsCompany.sent[1].data).toEqual({ total: '99.00', secretNote: 'B' })
    expect(sseCompanyEvents.map((e) => e.id)).toEqual([
      'sale-a-1',
      'sale-b-1',
      'wo-no-branch',
      'st-ab',
      'st-bc',
      'item-1',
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
})
