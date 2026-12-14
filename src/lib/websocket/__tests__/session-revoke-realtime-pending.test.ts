/** @jest-environment node */

/**
 * #6b round 3, P1 (b): a connection receives no event while it waits for the
 * read of the state of its sessions that follows its registration.
 *
 * The check of the token runs BEFORE the connection is registered, so a revoke
 * whose notice landed between that check and the registration cannot reach the
 * connection. The manager reads the state of the sessions AGAIN right after the
 * registration and closes the connection when it moved on — but the connection
 * is already registered at that point, and an event published in that window
 * reached it. A connection is therefore PENDING from its registration until
 * that second read passes: no event is delivered to it, and an event published
 * meanwhile is dropped, never queued.
 */

import { EventEmitter } from 'node:events'
import type { IncomingMessage } from 'node:http'
import jwt from 'jsonwebtoken'
import { WebSocket } from 'ws'

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { WS_AUDIENCE } from '@/lib/auth/token-audience'
import { COMPANY_SCOPE, type BranchScope } from '@/lib/branches/scope'
import { notifyDataChange, wsManager } from '@/lib/websocket/server'

const TEST_SECRET = 'test-session-revoke-pending-secret'
const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_A = 'aaaa1111-1111-4111-8111-111111111111'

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

/** A token of a session of the company, bound to the version of that session. */
function signWsToken(id: string, uid: string, sv: number): string {
  return jwt.sign(
    {
      id,
      uid,
      sv,
      name: `User ${id}`,
      tenantId: TENANT_ID,
      tenantSlug: 'pending-delivery-test',
      role: 'manager',
      mode: 'tenant',
    },
    TEST_SECRET,
    { expiresIn: '1h', audience: WS_AUDIENCE }
  )
}

/** Opens a connection through the handler of the manager, with a token in the query. */
function openConnection(ws: FakeWebSocket, token: string): void {
  const req = {
    url: `/?token=${encodeURIComponent(token)}`,
    headers: { host: 'localhost:3000' },
    socket: { remoteAddress: '127.0.0.1' },
  } as unknown as IncomingMessage

  const wss = (wsManager as unknown as { wss: EventEmitter }).wss
  wss.emit('connection', ws, req)
}

/** Let the pending promises of the manager run. */
async function settle(): Promise<void> {
  for (let tick = 0; tick < 30; tick++) {
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
}

/** The ids of the events among the messages a connection received. */
function eventIds(messages: Array<Record<string, unknown>>): string[] {
  return messages
    .filter((message) => typeof message.id === 'string')
    .map((message) => message.id as string)
}

interface HeldRead {
  /** Resolves once the read that follows the registration started. */
  started: Promise<void>
  /** Releases that read. */
  release: () => void
  /** How many times the loader was called. */
  reads: () => number
}

interface LoadedState {
  active: boolean
  sessionVersion: number
}

type Loader = (
  tenantId: string,
  userId: string
) => Promise<{ active: boolean; scope: BranchScope; sessionVersion: number }>

/**
 * A scope loader whose SECOND read — the one that follows the registration of
 * a connection — is held open until the test releases it. The first read is the
 * check of the token, which runs before the registration.
 *
 * The state is read at the moment the loader answers, so a test can make a
 * revoke land while the connection is registered and waiting.
 */
function loaderHoldingTheSecondRead(state: LoadedState): { loader: Loader; held: HeldRead } {
  let reads = 0
  let markStarted!: () => void
  const started = new Promise<void>((resolve) => {
    markStarted = resolve
  })
  let releaseRead!: () => void
  const opened = new Promise<void>((resolve) => {
    releaseRead = resolve
  })

  const loader: Loader = async () => {
    reads += 1
    if (reads === 2) {
      markStarted()
      await opened
    }
    return { active: state.active, scope: COMPANY_SCOPE, sessionVersion: state.sessionVersion }
  }

  return { loader, held: { started, release: releaseRead, reads: () => reads } }
}

describe('#6b round 3, P1 (b): a pending connection receives no event', () => {
  const originalSecret = process.env.NEXTAUTH_SECRET

  beforeAll(() => {
    process.env.NEXTAUTH_SECRET = TEST_SECRET
    wsManager.init()
  })

  beforeEach(() => {
    // Every test starts with an empty manager and no loader of its own.
    wsManager.shutdown()
    wsManager.init()
    wsManager.setScopeLoader(null)
    wsManager.setAccountSessionLoader(null)
  })

  afterAll(() => {
    wsManager.setScopeLoader(null)
    wsManager.setAccountSessionLoader(null)
    wsManager.shutdown()
    if (originalSecret === undefined) delete process.env.NEXTAUTH_SECRET
    else process.env.NEXTAUTH_SECRET = originalSecret
  })

  it('a broadcast published while a WS connection waits for its post-registration read is not delivered', async () => {
    const uid = 'user-ws-pending'
    const state: LoadedState = { active: true, sessionVersion: 0 }
    const { loader, held } = loaderHoldingTheSecondRead(state)
    wsManager.setScopeLoader(loader)

    const ws = new FakeWebSocket()
    openConnection(ws, signWsToken('account-ws-pending', uid, 0))

    // The read that follows the registration is in flight: the connection is
    // registered and waits for the answer.
    await held.started
    expect(held.reads()).toBe(2)
    expect(wsManager.getClientCount()).toBe(1)
    expect(ws.closedWith).toBeNull()

    // The event published in that window must not reach it.
    notifyDataChange(TENANT_ID, 'sale', 'created', 'sale-while-pending', { total: 1 }, [BRANCH_A])
    expect(ws.sent).toEqual([])

    held.release()
    await settle()

    // The read passed: the connection is authenticated, and the event published
    // while it was pending was dropped, never queued.
    expect(ws.closedWith).toBeNull()
    expect(ws.sent.map((message) => message.type)).toEqual(['authenticated'])
    expect(eventIds(ws.sent)).toEqual([])

    ws.close()
  })

  it('a broadcast published while an SSE connection waits for its post-registration read is not delivered', async () => {
    const uid = 'user-sse-pending'
    const state: LoadedState = { active: true, sessionVersion: 0 }
    const { loader, held } = loaderHoldingTheSecondRead(state)
    wsManager.setScopeLoader(loader)

    const chunks: string[] = []
    let ended = false
    const connecting = wsManager.addSSEClient(
      signWsToken('account-sse-pending', uid, 0),
      (chunk) => {
        chunks.push(chunk)
        return true
      },
      () => {
        ended = true
      }
    )

    await held.started
    expect(held.reads()).toBe(2)
    expect(wsManager.getClientCount()).toBe(1)

    // The event published in that window must not reach the stream.
    notifyDataChange(TENANT_ID, 'sale', 'created', 'sale-while-pending', { total: 1 }, [BRANCH_A])
    expect(chunks).toEqual([])

    held.release()
    const id = await connecting

    expect(id).toBeTruthy()
    expect(ended).toBe(false)
    // Dropped, never queued.
    expect(chunks).toEqual([])

    if (id) wsManager.removeSSEClient(id)
  })

  it('a WS connection whose post-registration read finds a bumped version is closed and gets nothing', async () => {
    const uid = 'user-ws-stale'
    const state: LoadedState = { active: true, sessionVersion: 0 }
    const { loader, held } = loaderHoldingTheSecondRead(state)
    wsManager.setScopeLoader(loader)

    const ws = new FakeWebSocket()
    openConnection(ws, signWsToken('account-ws-stale', uid, 0))
    await held.started

    // The sessions of the person end while the connection is registered and
    // waits for the read.
    state.sessionVersion = 1
    notifyDataChange(TENANT_ID, 'sale', 'created', 'sale-while-pending', { total: 1 }, [BRANCH_A])
    expect(ws.sent).toEqual([])

    held.release()
    await settle()

    expect(ws.closedWith?.code).toBe(4002)
    expect(ws.sent).toEqual([])
    expect(wsManager.getClientCount()).toBe(0)

    // A connection that is no longer registered receives nothing either.
    notifyDataChange(TENANT_ID, 'sale', 'created', 'sale-after-close', { total: 2 }, [BRANCH_A])
    expect(ws.sent).toEqual([])
  })

  it('an SSE connection whose post-registration read finds a bumped version is ended and gets nothing', async () => {
    const uid = 'user-sse-stale'
    const state: LoadedState = { active: true, sessionVersion: 0 }
    const { loader, held } = loaderHoldingTheSecondRead(state)
    wsManager.setScopeLoader(loader)

    const chunks: string[] = []
    let ended = false
    const connecting = wsManager.addSSEClient(
      signWsToken('account-sse-stale', uid, 0),
      (chunk) => {
        chunks.push(chunk)
        return true
      },
      () => {
        ended = true
      }
    )

    await held.started
    state.sessionVersion = 1
    notifyDataChange(TENANT_ID, 'sale', 'created', 'sale-while-pending', { total: 1 }, [BRANCH_A])
    expect(chunks).toEqual([])

    held.release()
    const id = await connecting

    expect(id).toBeNull()
    expect(ended).toBe(true)
    expect(chunks).toEqual([])
    expect(wsManager.getClientCount()).toBe(0)
  })

  it('a connection whose post-registration read passes receives the events published after it', async () => {
    const uid = 'user-after-check'
    const { loader, held } = loaderHoldingTheSecondRead({ active: true, sessionVersion: 0 })
    wsManager.setScopeLoader(loader)

    const ws = new FakeWebSocket()
    openConnection(ws, signWsToken('account-after-check', uid, 0))
    await held.started
    held.release()
    await settle()

    expect(ws.closedWith).toBeNull()
    expect(ws.sent.some((message) => message.type === 'authenticated')).toBe(true)

    notifyDataChange(TENANT_ID, 'sale', 'created', 'sale-after-check', { total: 1 }, [BRANCH_A])
    expect(eventIds(ws.sent)).toEqual(['sale-after-check'])

    ws.close()
  })
})
