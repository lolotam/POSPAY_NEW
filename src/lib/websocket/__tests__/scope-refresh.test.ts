/** @jest-environment node */

/**
 * Station 1.9b.ii (B20, B21, B22, B23):
 * - Missing `uid` or failing/inactive scope loader closes WS with 4002 and refuses SSE.
 * - `refreshUserScope` reloads live WS + SSE connections in place (narrowing/widening).
 * - `refreshUserScope` closes WS with 4002 and calls SSE `end()` when loader fails or user becomes inactive.
 * - `disconnectUser` closes live WS with 4002 and calls SSE `end()` without calling the scope loader.
 * - Heartbeat sweep closes WS with 4002 and ends SSE when token `exp` has passed (B23).
 * - `notifyUserScopeChanged` invokes `globalThis.__userScopeChangedProcessor` or posts to `/_internal/user-scope-changed` with `INTERNAL_API_SECRET`.
 */

import { EventEmitter } from 'node:events'
import http from 'node:http'
import type { IncomingMessage } from 'node:http'
import jwt from 'jsonwebtoken'
import { WebSocket } from 'ws'

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { WS_AUDIENCE } from '@/lib/auth/token-audience'
import { COMPANY_SCOPE, emptyScope, type BranchScope } from '@/lib/branches/scope'
import { notifyUserScopeChanged } from '@/lib/websocket/broadcast'
import { notifyDataChange, wsManager } from '@/lib/websocket/server'

const TEST_SECRET = 'test-scope-refresh-secret'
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

function signWsToken(
  id: string,
  options: { uid?: string; expiresInSeconds?: number; sv?: number } = {}
): string {
  return jwt.sign(
    {
      id,
      ...(options.uid ? { uid: options.uid } : {}),
      ...(options.sv === undefined ? {} : { sv: options.sv }),
      name: `User ${id}`,
      tenantId: TENANT_ID,
      tenantSlug: 'refresh-test',
      role: 'manager',
      mode: 'tenant',
    },
    TEST_SECRET,
    {
      expiresIn: options.expiresInSeconds ?? 3600,
      audience: WS_AUDIENCE,
    }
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
  await new Promise<void>((resolve) => setImmediate(resolve))
  await new Promise<void>((resolve) => setImmediate(resolve))
  return ws
}

describe('Station 1.9b.ii (B20-B23): live scope refresh, disconnect, and token expiry', () => {
  const originalSecret = process.env.NEXTAUTH_SECRET
  const originalInternalSecret = process.env.INTERNAL_API_SECRET
  const originalPort = process.env.PORT
  let currentLoader: (tenantId: string, userId: string) => Promise<{ active: boolean; scope: BranchScope }>

  beforeAll(() => {
    process.env.NEXTAUTH_SECRET = TEST_SECRET
    wsManager.init()
  })

  afterAll(() => {
    wsManager.setScopeLoader(null)
    wsManager.shutdown()
    if (originalSecret === undefined) delete process.env.NEXTAUTH_SECRET
    else process.env.NEXTAUTH_SECRET = originalSecret
    if (originalInternalSecret === undefined) delete process.env.INTERNAL_API_SECRET
    else process.env.INTERNAL_API_SECRET = originalInternalSecret
    if (originalPort === undefined) delete process.env.PORT
    else process.env.PORT = originalPort
  })

  beforeEach(() => {
    currentLoader = async () => ({ active: true, scope: COMPANY_SCOPE })
    wsManager.setScopeLoader((tenantId, userId) => currentLoader(tenantId, userId))
  })

  it('rejects tenant connection without uid claim or when loader fails / user inactive (B20)', async () => {
    const noUidToken = signWsToken('u-no-uid')
    const wsNoUid = await connectFakeWs(noUidToken)
    expect(wsNoUid.closedWith?.code).toBe(4002)
    expect(await wsManager.addSSEClient(noUidToken, () => true)).toBeNull()

    currentLoader = async () => {
      throw new Error('DB down')
    }
    const validToken = signWsToken('u-err', { uid: 'u-err' })
    const wsErr = await connectFakeWs(validToken)
    expect(wsErr.closedWith?.code).toBe(4002)
    expect(await wsManager.addSSEClient(validToken, () => true)).toBeNull()

    currentLoader = async () => ({ active: false, scope: emptyScope() })
    const wsInactive = await connectFakeWs(validToken)
    expect(wsInactive.closedWith?.code).toBe(4002)
    expect(await wsManager.addSSEClient(validToken, () => true)).toBeNull()
  })

  it('refreshUserScope sends no scope-changed to a connection that is still pending (#6b, (b))', async () => {
    const uid = 'user-pending-refresh'
    let activeScope: BranchScope = COMPANY_SCOPE
    currentLoader = async () => ({ active: true, scope: activeScope })

    const token = signWsToken('account-id-pending', { uid })
    const ws = await connectFakeWs(token)
    const sseRaw: Array<Record<string, unknown>> = []
    const sseId = await wsManager.addSSEClient(token, (chunk) => {
      if (chunk.startsWith('data: ')) sseRaw.push(JSON.parse(chunk.slice(6)) as Record<string, unknown>)
      return true
    })
    expect(sseId).toBeTruthy()

    // The post-registration read of both connections has not passed yet.
    const internals = wsManager as unknown as {
      clients: Map<unknown, { userId?: string; pending?: boolean }>
      sseClients: Map<string, { pending?: boolean }>
    }
    for (const client of internals.clients.values()) client.pending = true
    internals.sseClients.get(sseId as string)!.pending = true

    ws.sent = []
    sseRaw.length = 0
    activeScope = { mode: 'scoped', branchIds: [BRANCH_A] }
    await wsManager.refreshUserScope(TENANT_ID, uid)

    expect(ws.sent).not.toContainEqual({ type: 'scope-changed' })
    expect(sseRaw).not.toContainEqual({ type: 'scope-changed' })
  })

  it('refreshUserScope narrows and widens a live WS + SSE connection in place (B21)', async () => {
    const uid = 'user-live-refresh'
    let activeScope: BranchScope = COMPANY_SCOPE
    currentLoader = async () => ({ active: true, scope: activeScope })

    const token = signWsToken('account-id-1', { uid })
    const ws = await connectFakeWs(token)
    const sseEvents: string[] = []
    const sseRawMessages: Array<Record<string, unknown>> = []
    let sseEnded = false
    const sseId = await wsManager.addSSEClient(
      token,
      (chunk) => {
        if (chunk.startsWith('data: ')) {
          const parsed = JSON.parse(chunk.slice(6)) as Record<string, unknown>
          sseRawMessages.push(parsed)
          if (typeof parsed.id === 'string') sseEvents.push(parsed.id)
        }
        return true
      },
      () => {
        sseEnded = true
      }
    )
    expect(sseId).toBeTruthy()
    ws.sent = []

    // Initially company: receives both A and B
    notifyDataChange(TENANT_ID, 'sale', 'created', 'sale-1-a', { x: 1 }, [BRANCH_A])
    notifyDataChange(TENANT_ID, 'sale', 'created', 'sale-1-b', { x: 2 }, [BRANCH_B])
    expect(ws.sent.map((e) => e.id)).toEqual(['sale-1-a', 'sale-1-b'])
    expect(sseEvents).toEqual(['sale-1-a', 'sale-1-b'])

    // Narrow to Branch A only and refresh in place
    activeScope = { mode: 'scoped', branchIds: [BRANCH_A] }
    ws.sent = []
    sseRawMessages.length = 0
    await wsManager.refreshUserScope(TENANT_ID, uid)
    expect(ws.closedWith).toBeNull()
    expect(sseEnded).toBe(false)
    expect(ws.sent).toContainEqual({ type: 'scope-changed' })
    expect(sseRawMessages).toContainEqual({ type: 'scope-changed' })

    ws.sent = []
    sseEvents.length = 0
    notifyDataChange(TENANT_ID, 'sale', 'created', 'sale-2-a', { x: 1 }, [BRANCH_A])
    notifyDataChange(TENANT_ID, 'sale', 'created', 'sale-2-b', { x: 2 }, [BRANCH_B])
    expect(ws.sent.map((e) => e.id)).toEqual(['sale-2-a'])
    expect(ws.sent[0]).not.toHaveProperty('data')
    expect(sseEvents).toEqual(['sale-2-a'])

    // Narrow further to empty scope
    activeScope = emptyScope()
    await wsManager.refreshUserScope(TENANT_ID, uid)
    ws.sent = []
    sseEvents.length = 0
    notifyDataChange(TENANT_ID, 'sale', 'created', 'sale-3-a', { x: 1 }, [BRANCH_A])
    expect(ws.sent).toEqual([])
    expect(sseEvents).toEqual([])

    ws.close()
    if (sseId) wsManager.removeSSEClient(sseId)
  })

  it('refreshUserScope closes WS with 4002 and ends SSE when loader fails or user becomes inactive (B21)', async () => {
    const uid = 'user-refresh-close'
    let active = true
    let fail = false
    currentLoader = async () => {
      if (fail) throw new Error('loader failure')
      return { active, scope: { mode: 'scoped', branchIds: [BRANCH_A] } }
    }

    const token = signWsToken(uid, { uid })
    const ws1 = await connectFakeWs(token)
    let sse1Ended = false
    const sse1 = await wsManager.addSSEClient(token, () => true, () => {
      sse1Ended = true
    })
    expect(sse1).toBeTruthy()

    fail = true
    await wsManager.refreshUserScope(TENANT_ID, uid)
    expect(ws1.closedWith?.code).toBe(4002)
    expect(sse1Ended).toBe(true)

    // Now test inactive user
    fail = false
    active = true
    const ws2 = await connectFakeWs(token)
    let sse2Ended = false
    const sse2 = await wsManager.addSSEClient(token, () => true, () => {
      sse2Ended = true
    })
    expect(sse2).toBeTruthy()

    active = false
    await wsManager.refreshUserScope(TENANT_ID, uid)
    expect(ws2.closedWith?.code).toBe(4002)
    expect(sse2Ended).toBe(true)
  })

  it('disconnectUser closes WS with 4002 and ends SSE without calling the scope loader (B21)', async () => {
    const uid = 'user-deactivated'
    const loaderSpy = jest.fn(async () => ({ active: true, scope: COMPANY_SCOPE }))
    currentLoader = loaderSpy

    const token = signWsToken(uid, { uid })
    const ws = await connectFakeWs(token)
    let sseEnded = false
    const sseId = await wsManager.addSSEClient(token, () => true, () => {
      sseEnded = true
    })
    expect(sseId).toBeTruthy()

    loaderSpy.mockClear()
    wsManager.disconnectUser(TENANT_ID, uid)

    expect(loaderSpy).not.toHaveBeenCalled()
    expect(ws.closedWith?.code).toBe(4002)
    expect(sseEnded).toBe(true)
  })

  it('closes connections whose token exp has passed on heartbeat sweep for both WS and SSE (B23)', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] })
    try {
      // Re-init manager under fake timers so heartbeatInterval uses the fake timer.
      wsManager.shutdown()
      wsManager.init()
      wsManager.setScopeLoader(async () => ({ active: true, scope: COMPANY_SCOPE }))

      const shortToken = signWsToken('u-exp', { uid: 'u-exp', expiresInSeconds: 5 })
      const ws = await connectFakeWs(shortToken)
      let sseEnded = false
      const sseId = await wsManager.addSSEClient(shortToken, () => true, () => {
        sseEnded = true
      })
      expect(sseId).toBeTruthy()

      // Advance past both 5s exp and 30s heartbeat sweep
      jest.advanceTimersByTime(31_000)

      expect(ws.closedWith?.code).toBe(4002)
      expect(sseEnded).toBe(true)
    } finally {
      jest.useRealTimers()
      // Restore normal init state for subsequent tests
      wsManager.shutdown()
      wsManager.init()
    }
  })

  it('the heartbeat sweep closes WS and SSE connections whose session version moved on (#6b S-03)', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] })
    try {
      wsManager.shutdown()
      wsManager.init()
      let version = 0
      wsManager.setScopeLoader(async () => ({
        active: true,
        scope: COMPANY_SCOPE,
        sessionVersion: version,
      }))

      const uid = 'user-heartbeat-sv'
      const token = signWsToken('account-heartbeat', { uid, sv: 0 })
      const ws = await connectFakeWs(token)
      expect(ws.sent.some((message) => message.type === 'authenticated')).toBe(true)

      let sseEnded = false
      const sseId = await wsManager.addSSEClient(token, () => true, () => {
        sseEnded = true
      })
      expect(sseId).toBeTruthy()

      // The sessions of the person are ended while the notice never reached the
      // server: the sweep of the heartbeat reads the version of the row again,
      // so a connection that was registered after the notice is closed too.
      version = 1
      jest.advanceTimersByTime(31_000)
      for (let tick = 0; tick < 30; tick++) {
        await new Promise<void>((resolve) => setImmediate(resolve))
      }

      expect(ws.closedWith?.code).toBe(4002)
      expect(sseEnded).toBe(true)
    } finally {
      jest.useRealTimers()
      wsManager.shutdown()
      wsManager.init()
    }
  })

  it('notifyUserScopeChanged falls back to POST /_internal/user-scope-changed with INTERNAL_API_SECRET when no global processor is registered (B22)', async () => {
    const savedProcessor = globalThis.__userScopeChangedProcessor
    globalThis.__userScopeChangedProcessor = undefined
    process.env.INTERNAL_API_SECRET = 'unit-test-internal-secret'

    let receivedHeaders: http.IncomingHttpHeaders | undefined
    let receivedBody: unknown
    let receivedUrl: string | undefined
    let resolveRequest!: () => void
    const requestReceived = new Promise<void>((resolve) => {
      resolveRequest = resolve
    })

    const server = http.createServer((req, res) => {
      receivedUrl = req.url
      receivedHeaders = req.headers
      let raw = ''
      req.on('data', (chunk) => {
        raw += chunk.toString()
      })
      req.on('end', () => {
        receivedBody = JSON.parse(raw)
        res.statusCode = 200
        res.end(JSON.stringify({ success: true }))
        resolveRequest()
      })
    })

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const address = server.address() as { port: number }
    const savedPort = process.env.PORT
    process.env.PORT = String(address.port)

    try {
      notifyUserScopeChanged(TENANT_ID, 'target-user-1', 'refresh')
      await Promise.race([
        requestReceived,
        new Promise<void>((resolve) => setTimeout(resolve, 3000)),
      ])

      expect(receivedUrl).toBe('/_internal/user-scope-changed')
      expect(receivedHeaders?.['x-internal-broadcast']).toBe('user-scope-changed')
      expect(receivedHeaders?.['x-broadcast-secret']).toBe('unit-test-internal-secret')
      expect(receivedBody).toEqual({
        tenantId: TENANT_ID,
        userId: 'target-user-1',
        kind: 'refresh',
      })
    } finally {
      if (savedPort === undefined) delete process.env.PORT
      else process.env.PORT = savedPort
      globalThis.__userScopeChangedProcessor = savedProcessor
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})
