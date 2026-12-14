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

/** A token of a session of the account (account mode), bound to the version of that session. */
function signAccountToken(id: string, accountId: string, sv: number): string {
  return jwt.sign(
    {
      id,
      accountId,
      sv,
      name: `Account ${id}`,
      mode: 'account',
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

/**
 * Opens a connection through the handler of the manager WITHOUT a token in the
 * query: the client authenticates with a message, the way it re-authenticates.
 */
function openConnectionForMessages(ws: FakeWebSocket): void {
  const req = {
    url: '/',
    headers: { host: 'localhost:3000' },
    socket: { remoteAddress: '127.0.0.1' },
  } as unknown as IncomingMessage

  const wss = (wsManager as unknown as { wss: EventEmitter }).wss
  wss.emit('connection', ws, req)
}

/** Sends an authenticate message, the way a client authenticates and re-authenticates. */
function sendAuthenticate(ws: FakeWebSocket, token: string): void {
  ws.emit('message', Buffer.from(JSON.stringify({ type: 'authenticate', token })))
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

/** The state a read of the scope of a person answers with. */
interface ScopeState {
  active: boolean
  scope: BranchScope
  sessionVersion: number
}

/** The state a read of the sessions of an account answers with. */
interface AccountState {
  active: boolean
  sessionVersion: number
}

/** A read of the state of the sessions that the test holds open. */
interface ControlledRead<T> {
  /** Resolves once that read started. */
  started: Promise<void>
  /** Answers that read with this state. */
  release: (state: T) => void
}

interface ControlledLoader<T> {
  loader: () => Promise<T>
  reads: Array<ControlledRead<T>>
}

/**
 * A loader whose EVERY read is held open until the test answers it, so a test
 * can start two attempts of one connection and resolve them in any order.
 */
function controlledLoader<T>(): ControlledLoader<T> {
  const reads: Array<ControlledRead<T>> = []

  const loader = (): Promise<T> => {
    let markStarted!: () => void
    const started = new Promise<void>((resolve) => {
      markStarted = resolve
    })
    let answer!: (state: T) => void
    const opened = new Promise<T>((resolve) => {
      answer = resolve
    })
    reads.push({ started, release: answer })
    markStarted()
    return opened
  }

  return { loader, reads }
}

/** The read of that index, once it started. */
async function readAt<T>(reads: Array<ControlledRead<T>>, index: number): Promise<ControlledRead<T>> {
  for (let tick = 0; tick < 200 && reads.length <= index; tick++) {
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
  const read = reads[index]
  if (!read) throw new Error(`read ${index} never started`)
  await read.started
  return read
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

  it('the result of an attempt a re-auth superseded never clears pending, and the latest attempt closes the connection', async () => {
    const uid = 'user-ws-generation'
    const account = controlledLoader<AccountState>()
    const scope = controlledLoader<ScopeState>()
    wsManager.setAccountSessionLoader(account.loader)
    wsManager.setScopeLoader(scope.loader)

    const ws = new FakeWebSocket()
    openConnectionForMessages(ws)

    // Attempt A: the connection authenticates in account mode, and the read
    // that follows its registration is held open.
    sendAuthenticate(ws, signAccountToken('account-ws-generation', 'account-ws-generation', 0))
    const aTokenCheck = await readAt(account.reads, 0)
    aTokenCheck.release({ active: true, sessionVersion: 0 })
    const aRegistrationRead = await readAt(account.reads, 1)
    expect(wsManager.getClientCount()).toBe(1)

    // Attempt B: the client switches to company mode while A still waits. It
    // registers its context on the same record, and its own read is held open.
    sendAuthenticate(ws, signWsToken('account-ws-generation', uid, 0))
    const bTokenCheck = await readAt(scope.reads, 0)
    bTokenCheck.release({ active: true, scope: COMPANY_SCOPE, sessionVersion: 0 })
    const bRegistrationRead = await readAt(scope.reads, 1)

    // A's read passes — but A is no longer the latest attempt of the connection.
    aRegistrationRead.release({ active: true, sessionVersion: 0 })
    await settle()

    // The connection still waits for B: the event published now is dropped.
    notifyDataChange(TENANT_ID, 'sale', 'created', 'sale-while-superseded', { total: 1 }, [BRANCH_A])

    expect(ws.closedWith).toBeNull()
    expect(ws.sent).toEqual([])

    // B's read finds the sessions of the company over: the connection is closed
    // and received nothing at all.
    bRegistrationRead.release({ active: true, scope: COMPANY_SCOPE, sessionVersion: 1 })
    await settle()

    expect(ws.closedWith?.code).toBe(4002)
    expect(ws.sent).toEqual([])
    expect(wsManager.getClientCount()).toBe(0)
  })

  it('when the latest attempt passes, the connection receives the events published after it and nothing published while it waited', async () => {
    const uid = 'user-ws-generation-live'
    const account = controlledLoader<AccountState>()
    const scope = controlledLoader<ScopeState>()
    wsManager.setAccountSessionLoader(account.loader)
    wsManager.setScopeLoader(scope.loader)

    const ws = new FakeWebSocket()
    openConnectionForMessages(ws)

    sendAuthenticate(ws, signAccountToken('account-ws-generation-live', 'account-ws-generation-live', 0))
    const aTokenCheck = await readAt(account.reads, 0)
    aTokenCheck.release({ active: true, sessionVersion: 0 })
    const aRegistrationRead = await readAt(account.reads, 1)

    sendAuthenticate(ws, signWsToken('account-ws-generation-live', uid, 0))
    const bTokenCheck = await readAt(scope.reads, 0)
    bTokenCheck.release({ active: true, scope: COMPANY_SCOPE, sessionVersion: 0 })
    const bRegistrationRead = await readAt(scope.reads, 1)

    // A's read passes; it is superseded, so it clears nothing and confirms nothing.
    aRegistrationRead.release({ active: true, sessionVersion: 0 })
    await settle()

    notifyDataChange(TENANT_ID, 'sale', 'created', 'sale-while-superseded', { total: 1 }, [BRANCH_A])
    expect(ws.sent).toEqual([])

    // B's read passes: the connection is live, and only B confirmed it.
    bRegistrationRead.release({ active: true, scope: COMPANY_SCOPE, sessionVersion: 0 })
    await settle()

    expect(ws.closedWith).toBeNull()
    expect(ws.sent.map((message) => message.type)).toEqual(['authenticated'])
    // Dropped, never queued.
    expect(eventIds(ws.sent)).toEqual([])

    notifyDataChange(TENANT_ID, 'sale', 'created', 'sale-after-reauth', { total: 2 }, [BRANCH_A])
    expect(eventIds(ws.sent)).toEqual(['sale-after-reauth'])

    ws.close()
  })

  it('an attempt a newer one superseded before its registration registers no context', async () => {
    const uid = 'user-ws-generation-pre'
    const scope = controlledLoader<ScopeState>()
    wsManager.setScopeLoader(scope.loader)

    const ws = new FakeWebSocket()
    openConnectionForMessages(ws)

    // Two attempts start before the connection is registered at all.
    sendAuthenticate(ws, signWsToken('account-pre-a', uid, 0))
    sendAuthenticate(ws, signWsToken('account-pre-b', uid, 0))
    const aTokenCheck = await readAt(scope.reads, 0)
    const bTokenCheck = await readAt(scope.reads, 1)

    // The first attempt answers first, but a newer one started meanwhile: it
    // registers nothing, so no read follows a registration of its own.
    aTokenCheck.release({ active: true, scope: COMPANY_SCOPE, sessionVersion: 0 })
    await settle()

    expect(wsManager.getClientCount()).toBe(0)
    expect(scope.reads.length).toBe(2)
    expect(ws.sent).toEqual([])

    // The latest attempt registers its own context and waits for its read.
    bTokenCheck.release({ active: true, scope: COMPANY_SCOPE, sessionVersion: 0 })
    const bRegistrationRead = await readAt(scope.reads, 2)
    expect(wsManager.getTenantClients(TENANT_ID).map((client) => client.userId)).toEqual(['account-pre-b'])

    bRegistrationRead.release({ active: true, scope: COMPANY_SCOPE, sessionVersion: 0 })
    await settle()

    expect(ws.closedWith).toBeNull()
    expect(ws.sent.map((message) => message.type)).toEqual(['authenticated'])

    notifyDataChange(TENANT_ID, 'sale', 'created', 'sale-after-latest-attempt', { total: 1 }, [BRANCH_A])
    expect(eventIds(ws.sent)).toEqual(['sale-after-latest-attempt'])

    ws.close()
  })

  it('the session sweep never closes a connection that re-authenticated while its read was in flight (PR #227 bot P2)', async () => {
    const uid = 'user-ws-sweep-reauth'
    const scope = controlledLoader<ScopeState>()
    wsManager.setScopeLoader(scope.loader)

    const ws = new FakeWebSocket()
    openConnectionForMessages(ws)
    sendAuthenticate(ws, signWsToken('account-sweep', uid, 0))
    ;(await readAt(scope.reads, 0)).release({ active: true, scope: COMPANY_SCOPE, sessionVersion: 0 })
    ;(await readAt(scope.reads, 1)).release({ active: true, scope: COMPANY_SCOPE, sessionVersion: 0 })
    await settle()
    expect(ws.closedWith).toBeNull()

    // The sweep reads the sessions of the connection as it was (version 0)...
    const sweep = (wsManager as unknown as { sweepSessionVersions: () => Promise<void> }).sweepSessionVersions()
    const sweepRead = await readAt(scope.reads, 2)

    // ...and a re-authentication with the new version completes meanwhile, on
    // the same connection object.
    sendAuthenticate(ws, signWsToken('account-sweep', uid, 1))
    ;(await readAt(scope.reads, 3)).release({ active: true, scope: COMPANY_SCOPE, sessionVersion: 1 })
    ;(await readAt(scope.reads, 4)).release({ active: true, scope: COMPANY_SCOPE, sessionVersion: 1 })
    await settle()

    // The read the sweep started answers with the new version: it ends the
    // context it read, never the new one.
    sweepRead.release({ active: true, scope: COMPANY_SCOPE, sessionVersion: 1 })
    await sweep
    await settle()

    expect(ws.closedWith).toBeNull()
    notifyDataChange(TENANT_ID, 'sale', 'created', 'sale-after-sweep', { total: 1 }, [BRANCH_A])
    expect(eventIds(ws.sent)).toContain('sale-after-sweep')

    ws.close()
  })
})
