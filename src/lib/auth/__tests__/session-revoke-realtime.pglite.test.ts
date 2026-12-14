/** @jest-environment node */

/**
 * POSPAY #6b, round 1 (S-03): the realtime token is bound to the version of the
 * company session that issued it.
 *
 * A token minted before the sessions of the person were ended must not open a
 * connection again: not at connect, not at re-authentication, not for SSE.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { EventEmitter } from 'node:events'
import type { IncomingMessage } from 'node:http'
import { and, eq, sql } from 'drizzle-orm'
import jwt from 'jsonwebtoken'
import { WebSocket } from 'ws'
import bcrypt from 'bcryptjs'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[]
  ) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) {
    throw new Error('PGlite testPool is not initialized yet')
  }
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/utils/activity-log', () => ({
  logActivity: jest.fn(),
}))

type Token = Record<string, unknown>
type AuthorizeFn = (
  credentials: Record<string, unknown>,
  request: { headers: { get: (name: string) => string | null } }
) => Promise<Record<string, unknown> | null>
type JwtCallback = (params: {
  token: Token
  user?: Record<string, unknown>
  trigger?: string
  session?: Record<string, unknown>
}) => Promise<Token>
type SessionCallback = (params: {
  session: { user: Record<string, unknown> }
  token: Token
}) => Promise<{ user: Record<string, unknown> }>

let capturedJwtCallback: JwtCallback | undefined
let capturedSessionCallback: SessionCallback | undefined
let capturedAuthorize: AuthorizeFn | undefined
const mockAuthFn = jest.fn()

// Mock the third-party next-auth SDK boundary (ESM in node_modules) to capture
// the callbacks and the credentials provider of the company configuration.
jest.mock('next-auth', () => ({
  __esModule: true,
  default: (config: {
    callbacks?: { jwt?: JwtCallback; session?: SessionCallback }
    providers?: Array<{ id?: string; authorize?: AuthorizeFn }>
  }) => {
    const providers = config.providers ?? []
    if (providers.some((provider) => provider?.id === 'transfer')) {
      capturedJwtCallback = config.callbacks?.jwt
      capturedSessionCallback = config.callbacks?.session
      capturedAuthorize = providers.find((provider) => provider.id === 'credentials')?.authorize
    }
    return {
      handlers: {},
      signIn: jest.fn(),
      signOut: jest.fn(),
      auth: (...args: unknown[]) => mockAuthFn(...args),
    }
  },
}))

jest.mock('next-auth/providers/credentials', () => ({
  __esModule: true,
  default: (config: unknown) => config,
}))

import '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { COMPANY_SCOPE, emptyScope } from '@/lib/branches/scope'
import { GET as issueWsToken } from '@/app/api/auth/ws-token/route'
import { setAccountPassword } from '@/lib/auth/sync-account-password'
import { readAccountSessionState } from '@/lib/auth/account-session-version'
import { wsManager } from '@/lib/websocket/server'
import type { DataChangeEvent } from '@/lib/websocket/events'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_SLUG = 'realtime-a'
const USER_ID = '22222222-2222-4222-8222-111111111111'
const LINKED_USER_ID = '22222222-2222-4222-8222-333333333333'
const ACCOUNT_ID = '33333333-3333-4333-8333-111111111111'
const EMAIL = 'owner@realtime.test'
const LINKED_EMAIL = 'linked@realtime.test'
const PASSWORD = 'OldPass123!'
const AUTHORIZE_REQUEST = { headers: { get: () => null } }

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

/** Let the pending promises of the manager run. */
async function settle(): Promise<void> {
  for (let tick = 0; tick < 40; tick++) {
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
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
  await settle()
  return ws
}

/** A sign-in: the provider answers, the jwt callback signs, the session callback reads. */
async function companySession(
  email = EMAIL,
  password = PASSWORD,
): Promise<{ user: Record<string, unknown> }> {
  const user = await capturedAuthorize!(
    { email, password, tenantSlug: TENANT_SLUG },
    AUTHORIZE_REQUEST,
  )
  expect(user).not.toBeNull()
  const token = await capturedJwtCallback!({
    token: { iat: Math.floor(Date.now() / 1000) },
    user: user as Record<string, unknown>,
  })
  return capturedSessionCallback!({ session: { user: {} }, token })
}

/** The realtime token of the session of the signed-in person. */
async function issueToken(email = EMAIL, password = PASSWORD): Promise<string> {
  mockAuthFn.mockResolvedValue(await companySession(email, password))
  const res = await issueWsToken()
  expect(res.status).toBe(200)
  const body = (await res.json()) as { token: string }
  return body.token
}

async function bump(userId: string): Promise<void> {
  await withoutTenant(async (tx) => {
    await tx
      .update(schema.users)
      .set({ sessionVersion: sql`${schema.users.sessionVersion} + 1` })
      .where(eq(schema.users.id, userId))
  })
}

/** The row of the person of a company, the way the custom server reads it. */
async function readPerson(tenantId: string, userId: string) {
  const person = await withoutTenant(async (tx) => {
    const [row] = await tx
      .select({
        isActive: schema.users.isActive,
        sessionVersion: schema.users.sessionVersion,
      })
      .from(schema.users)
      .where(and(eq(schema.users.tenantId, tenantId), eq(schema.users.id, userId)))
      .limit(1)
    return row
  })

  return person
    ? { scope: COMPANY_SCOPE, active: person.isActive === true, sessionVersion: person.sessionVersion }
    : { scope: emptyScope(), active: false, sessionVersion: 0 }
}

/**
 * The loader of the custom server: the row of the person, with the version of
 * its sessions. `afterRead` runs right after a read, which is how a test makes
 * a revoke land between two reads of the manager.
 */
function installPersonLoader(afterRead?: () => Promise<void>): void {
  wsManager.setScopeLoader(async (tenantId, userId) => {
    const loaded = await readPerson(tenantId, userId)
    if (afterRead) await afterRead()
    return loaded
  })
}

/** The session of the account portal. */
function accountSession() {
  return {
    user: {
      id: ACCOUNT_ID,
      accountId: ACCOUNT_ID,
      email: LINKED_EMAIL,
      name: 'Linked Account',
    },
  }
}

/** The realtime token of the account portal (an account-mode token). */
async function issueAccountToken(): Promise<string> {
  mockAuthFn.mockResolvedValue(accountSession())
  const res = await issueWsToken()
  expect(res.status).toBe(200)
  const body = (await res.json()) as { token: string }
  return body.token
}

describe('the realtime token is bound to the version of the session that issued it (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE
  let errorSpy: jest.SpyInstance
  let warnSpy: jest.SpyInstance

  beforeAll(async () => {
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})

    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    testPool = {
      ...basePool,
      async query(queryOrText, values) {
        const client = await basePool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }

    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    const hash = await bcrypt.hash(PASSWORD, 4)
    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: TENANT_ID,
        name: 'Realtime Co',
        slug: TENANT_SLUG,
        email: EMAIL,
        businessType: 'retail',
        status: 'active',
      })
      await tx.insert(schema.accounts).values({
        id: ACCOUNT_ID,
        email: LINKED_EMAIL,
        passwordHash: hash,
        fullName: 'Linked Account',
      })
      await tx.insert(schema.users).values([
        {
          id: USER_ID,
          tenantId: TENANT_ID,
          email: EMAIL,
          passwordHash: hash,
          fullName: 'Owner',
          role: 'owner',
          isActive: true,
        },
        {
          id: LINKED_USER_ID,
          tenantId: TENANT_ID,
          accountId: ACCOUNT_ID,
          email: LINKED_EMAIL,
          passwordHash: hash,
          fullName: 'Linked',
          role: 'cashier',
          isActive: true,
        },
      ])
    })

    wsManager.init()
    installPersonLoader()
    // The loader of an account-mode connection: the account, and the sum of the
    // versions of the sessions of the rows linked to it.
    wsManager.setAccountSessionLoader(async (accountId) =>
      withoutTenant((tx) => readAccountSessionState(tx, accountId)),
    )
  }, 240_000)

  afterAll(async () => {
    wsManager.setScopeLoader(null)
    wsManager.setAccountSessionLoader(null)
    wsManager.shutdown()
    errorSpy.mockRestore()
    warnSpy.mockRestore()
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  it('the realtime token carries the version of the session that issued it (S-03)', async () => {
    const session = await companySession()
    expect(session.user.sessionVersion).toBe(0)

    mockAuthFn.mockResolvedValue(session)
    const res = await issueWsToken()
    expect(res.status).toBe(200)

    const decoded = jwt.decode((await res.json() as { token: string }).token) as {
      sv?: number
      uid?: string
      mode?: string
    }
    expect(decoded.mode).toBe('tenant')
    expect(decoded.uid).toBe(USER_ID)
    expect(decoded.sv).toBe(0)
  })

  it('a password sync closes the live WS and SSE connections of the linked person (S-03)', async () => {
    const token = await issueToken(LINKED_EMAIL, PASSWORD)
    const ws = await connectFakeWs(token)
    expect(ws.sent.some((message) => message.type === 'authenticated')).toBe(true)

    let sseEnded = false
    const sse = await wsManager.addSSEClient(token, () => true, () => {
      sseEnded = true
    })
    expect(sse).toBeTruthy()

    // The password of the account changes: every linked row of a company ends
    // its sessions, and the live connections of that person go with them.
    await setAccountPassword(ACCOUNT_ID, await bcrypt.hash('NewPass456!', 4), new Date())
    await settle()

    expect(ws.closedWith?.code).toBe(4002)
    expect(sseEnded).toBe(true)
  })

  it('a token issued before the version was bumped is refused at connect, at re-authentication and for SSE (S-03)', async () => {
    const stale = await issueToken()
    const first = await connectFakeWs(stale)
    expect(first.sent.some((message) => message.type === 'authenticated')).toBe(true)

    // The sessions of the person are ended.
    await bump(USER_ID)

    const refused = await connectFakeWs(stale)
    expect(refused.closedWith?.code).toBe(4002)
    expect(await wsManager.addSSEClient(stale, () => true)).toBeNull()

    // A token issued after the bump opens a connection, and re-authenticating
    // that connection with the stale token closes it.
    const fresh = await issueToken()
    const live = await connectFakeWs(fresh)
    expect(live.sent.some((message) => message.type === 'authenticated')).toBe(true)
    expect(live.closedWith).toBeNull()

    live.emit('message', Buffer.from(JSON.stringify({ type: 'authenticate', token: stale })))
    await settle()
    expect(live.closedWith?.code).toBe(4002)

    const sse = await wsManager.addSSEClient(fresh, () => true)
    expect(sse).toBeTruthy()
    if (sse) wsManager.removeSSEClient(sse)
    first.close()
  })

  it('a connection whose registration races a revoke is dropped at once (S-03)', async () => {
    const token = await issueToken()

    // The sessions of the person end right after the first check of the token,
    // while the connection is not registered yet: the notice cannot reach a
    // connection that does not exist. The read that follows the registration
    // drops the connection instead of leaving it to the next sweep.
    let reads = 0
    installPersonLoader(async () => {
      reads += 1
      if (reads === 1) await bump(USER_ID)
    })

    try {
      const ws = await connectFakeWs(token)
      expect(reads).toBeGreaterThanOrEqual(2)
      expect(ws.closedWith?.code).toBe(4002)
      expect(ws.sent.some((message) => message.type === 'authenticated')).toBe(false)
    } finally {
      installPersonLoader()
    }
  })

  it('an account-mode token cannot open a connection after the account was deactivated (S-03)', async () => {
    const token = await issueAccountToken()

    const live = await connectFakeWs(token)
    expect(live.sent.some((message) => message.type === 'authenticated')).toBe(true)
    live.close()

    await withoutTenant(async (tx) => {
      await tx
        .update(schema.accounts)
        .set({ isActive: false })
        .where(eq(schema.accounts.id, ACCOUNT_ID))
    })

    try {
      const refused = await connectFakeWs(token)
      expect(refused.closedWith?.code).toBe(4002)
      expect(await wsManager.addSSEClient(token, () => true)).toBeNull()

      // The issuer does not hand a token to an account that is no longer active.
      mockAuthFn.mockResolvedValue(accountSession())
      expect((await issueWsToken()).status).toBe(401)
    } finally {
      await withoutTenant(async (tx) => {
        await tx
          .update(schema.accounts)
          .set({ isActive: true })
          .where(eq(schema.accounts.id, ACCOUNT_ID))
      })
    }
  })

  it('an account-mode token cannot open a connection after the password of the account changed (S-03)', async () => {
    const token = await issueAccountToken()

    const live = await connectFakeWs(token)
    expect(live.sent.some((message) => message.type === 'authenticated')).toBe(true)
    live.close()

    // The password of the account changes: the version of the sessions of every
    // linked row rises with it, so the token of the account portal is stale.
    await setAccountPassword(ACCOUNT_ID, await bcrypt.hash('NewPass456!', 4), new Date())
    await settle()

    const refused = await connectFakeWs(token)
    expect(refused.closedWith?.code).toBe(4002)
    expect(await wsManager.addSSEClient(token, () => true)).toBeNull()

    // A token issued after the change opens a connection again.
    const fresh = await issueAccountToken()
    const reopened = await connectFakeWs(fresh)
    expect(reopened.sent.some((message) => message.type === 'authenticated')).toBe(true)
    reopened.close()
  })
  // #6b S-03 (b), round 3: a connection is registered before the state of its
  // sessions is read again, so an event published in that window must not reach
  // it. The event is dropped, never queued, and a connection whose re-check
  // finds another version of the sessions is closed and unregistered.

  /** A ledger event of the company: the kind of event a revoked session must not receive. */
  function ledgerEvent(id: string): DataChangeEvent {
    return { type: 'journal-entry', action: 'created', tenantId: TENANT_ID, id, timestamp: Date.now() }
  }

  /** An account event of the person: the other path that delivers an event to a connection. */
  function accountEvent(id: string): DataChangeEvent {
    return { type: 'account-notification', action: 'created', userId: USER_ID, id, timestamp: Date.now() }
  }

  /** Holds the re-check that follows the registration of a connection open until the test releases it. */
  function holdRecheck(): { wait: () => Promise<void>; release: () => void } {
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    return { wait: () => held, release: () => release() }
  }

  /** Lets the pending promises of the manager run until `condition` holds. */
  async function waitUntil(condition: () => boolean): Promise<void> {
    for (let tick = 0; tick < 400; tick++) {
      if (condition()) return
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
    throw new Error('the connection was never registered')
  }

  /** True once a WebSocket of the tenant that `known` does not hold is registered. */
  function newTenantClient(known: Set<unknown>): () => boolean {
    return () => wsManager.getTenantClients(TENANT_ID).some((client) => !known.has(client.ws))
  }

  /** The ids of the registered SSE streams. */
  function sseIds(): Set<string> {
    const streams = (wsManager as unknown as { sseClients: Map<string, unknown> }).sseClients
    return new Set(streams.keys())
  }

  /** True once an SSE stream that `known` does not hold is registered. */
  function newSseClient(known: Set<string>): () => boolean {
    return () => [...sseIds()].some((id) => !known.has(id))
  }

  it('a broadcast issued while a WS connection waits for the re-check is not delivered (S-03 (b))', async () => {
    const token = await issueToken()
    const known = new Set<unknown>(wsManager.getTenantClients(TENANT_ID).map((client) => client.ws))
    const registered = newTenantClient(known)
    const recheck = holdRecheck()

    // The re-check that follows the registration is held open, so the test
    // publishes while the connection is registered and still waits for it.
    installPersonLoader(async () => {
      if (registered()) await recheck.wait()
    })

    try {
      const connecting = connectFakeWs(token)
      await waitUntil(registered)

      wsManager.broadcastToTenant(TENANT_ID, 'journal-entry', ledgerEvent('je-pending'))
      wsManager.broadcastToUser(USER_ID, accountEvent('an-pending'))
      recheck.release()

      const ws = await connecting
      // The re-check passed: the connection is live.
      expect(ws.sent.some((message) => message.type === 'authenticated')).toBe(true)
      expect(ws.closedWith).toBeNull()
      // The events published while it was pending are dropped, not queued.
      expect(ws.sent.filter((message) => message.type === 'journal-entry')).toEqual([])
      expect(ws.sent.filter((message) => message.type === 'account-notification')).toEqual([])
    } finally {
      recheck.release()
      installPersonLoader()
      wsManager
        .getTenantClients(TENANT_ID)
        .filter((client) => !known.has(client.ws))
        .forEach((client) => (client.ws as unknown as FakeWebSocket).close())
    }
  })

  it('a broadcast issued while an SSE stream waits for the re-check is not delivered (S-03 (b))', async () => {
    const token = await issueToken()
    const known = sseIds()
    const registered = newSseClient(known)
    const recheck = holdRecheck()
    const chunks: string[] = []

    installPersonLoader(async () => {
      if (registered()) await recheck.wait()
    })

    let sseId: string | null = null
    try {
      const adding = wsManager.addSSEClient(token, (chunk) => {
        chunks.push(chunk)
        return true
      })
      await waitUntil(registered)

      wsManager.broadcastToTenant(TENANT_ID, 'journal-entry', ledgerEvent('je-pending'))
      wsManager.broadcastToUser(USER_ID, accountEvent('an-pending'))
      recheck.release()

      sseId = await adding
      expect(sseId).toBeTruthy()
      // The events published while the stream was pending are dropped, not queued.
      expect(chunks).toEqual([])
    } finally {
      recheck.release()
      installPersonLoader()
      ;[...sseIds()].filter((id) => !known.has(id)).forEach((id) => wsManager.removeSSEClient(id))
    }
  })

  it('a WS connection whose re-check finds a bumped version is closed and gets nothing (S-03 (b))', async () => {
    const token = await issueToken()
    const known = new Set<unknown>(wsManager.getTenantClients(TENANT_ID).map((client) => client.ws))
    const registered = newTenantClient(known)
    const recheck = holdRecheck()

    let reads = 0
    installPersonLoader(async () => {
      reads += 1
      // The sessions of the person end right after the first check of the
      // token, while the connection is not registered yet.
      if (reads === 1) await bump(USER_ID)
      if (registered()) await recheck.wait()
    })

    try {
      const connecting = connectFakeWs(token)
      await waitUntil(registered)
      expect(reads).toBeGreaterThanOrEqual(2)

      wsManager.broadcastToTenant(TENANT_ID, 'journal-entry', ledgerEvent('je-revoked'))
      wsManager.broadcastToUser(USER_ID, accountEvent('an-revoked'))
      recheck.release()

      const ws = await connecting
      expect(ws.closedWith?.code).toBe(4002)
      expect(ws.sent).toEqual([])
    } finally {
      recheck.release()
      installPersonLoader()
      wsManager
        .getTenantClients(TENANT_ID)
        .filter((client) => !known.has(client.ws))
        .forEach((client) => (client.ws as unknown as FakeWebSocket).close())
    }
  })

  it('an SSE stream whose re-check finds a bumped version is ended and gets nothing (S-03 (b))', async () => {
    const token = await issueToken()
    const known = sseIds()
    const registered = newSseClient(known)
    const recheck = holdRecheck()
    const chunks: string[] = []
    let ended = false

    let reads = 0
    installPersonLoader(async () => {
      reads += 1
      if (reads === 1) await bump(USER_ID)
      if (registered()) await recheck.wait()
    })

    try {
      const adding = wsManager.addSSEClient(
        token,
        (chunk) => {
          chunks.push(chunk)
          return true
        },
        () => {
          ended = true
        },
      )
      await waitUntil(registered)

      wsManager.broadcastToTenant(TENANT_ID, 'journal-entry', ledgerEvent('je-revoked'))
      wsManager.broadcastToUser(USER_ID, accountEvent('an-revoked'))
      recheck.release()

      expect(await adding).toBeNull()
      expect(ended).toBe(true)
      expect(chunks).toEqual([])
    } finally {
      recheck.release()
      installPersonLoader()
      ;[...sseIds()].filter((id) => !known.has(id)).forEach((id) => wsManager.removeSSEClient(id))
    }
  })

  it('a connection gets events once the re-check that follows its registration has passed (S-03 (b))', async () => {
    const token = await issueToken()

    const ws = await connectFakeWs(token)
    expect(ws.sent.some((message) => message.type === 'authenticated')).toBe(true)

    const chunks: string[] = []
    const sseId = await wsManager.addSSEClient(token, (chunk) => {
      chunks.push(chunk)
      return true
    })
    expect(sseId).toBeTruthy()

    wsManager.broadcastToTenant(TENANT_ID, 'journal-entry', ledgerEvent('je-live'))
    wsManager.broadcastToUser(USER_ID, accountEvent('an-live'))

    expect(ws.sent.some((message) => message.type === 'journal-entry' && message.id === 'je-live')).toBe(true)
    expect(ws.sent.some((message) => message.type === 'account-notification' && message.id === 'an-live')).toBe(true)
    expect(chunks.some((chunk) => chunk.includes('je-live'))).toBe(true)
    expect(chunks.some((chunk) => chunk.includes('an-live'))).toBe(true)

    ws.close()
    if (sseId) wsManager.removeSSEClient(sseId)
  })
})
