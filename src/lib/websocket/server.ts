// WebSocket server implementation
import { WebSocketServer, WebSocket } from 'ws'
import type { IncomingMessage } from 'http'
import jwt from 'jsonwebtoken'
import { logError } from '@/lib/ai/error-logger'
import { getClientIp as resolveClientIp } from '@/lib/http/client-ip'
import { WS_AUDIENCE } from '@/lib/auth/token-audience'
import {
  DataChangeEvent,
  PresenceEvent,
  ClientMessage,
  ServerMessage,
  EntityType,
  BRANCH_ENTITY_TYPES,
  COMPANY_ONLY_ENTITY_TYPES,
} from './events'
import { canSubscribe, parseChannel, getDefaultTenantChannels, getAccountChannel } from './channels'
import {
  registerBroadcastProcessor,
  registerAccountBroadcastProcessor,
  registerUserScopeChangedProcessor,
} from './broadcast'
import { isRowInScope, type BranchScope } from '@/lib/branches/scope'

// Connection limits to prevent resource exhaustion
const MAX_CONNECTIONS_PER_IP = 20
const MAX_CONNECTIONS_PER_TENANT = 100

/**
 * The scope of a connection, as the server loaded it (station 1.9b.ii, B20).
 *
 * The scope is read from the database at authentication and on every re-auth,
 * never taken from the token: the token carries no scope at all, so an old token
 * cannot bring an old scope back.
 */
interface ConnectionScopeState {
  restaurantAccess?: boolean
  tableAccess?: boolean
  /** The tenant `users.id` the scope belongs to (the `uid` claim of the token). */
  uid?: string
  /** The scope of the connection; `undefined` when it was never loaded (fail closed). */
  scope?: BranchScope
  /** Expiry of the token the connection authenticated with, in ms since the epoch. */
  tokenExp?: number
  /** The version of the sessions (`users.session_version`) the token was minted with. */
  sv?: number
  /** The account of an account-mode connection (the `accountId` claim of the token). */
  accountId?: string
  /** The instant the token was minted, in seconds since the epoch. */
  tokenIat?: number
  /** The instant of the last password change of the account the token was minted with, in seconds. */
  pw?: number
  /**
   * True from the registration of a connection until the state of its sessions
   * is read again (#6b, P1 (b)). A pending connection receives no event at all:
   * an event published while it waits is dropped, never queued, and the
   * connection is closed when that read finds it stale or inactive.
   */
  pending?: boolean
  /**
   * The generation of the attempt that registered the context of the connection
   * (#6b round 3, P1 (b)). Every authentication and re-authentication of a
   * connection takes a new generation, and only the latest one may register a
   * context, clear `pending` or close the connection.
   *
   * The manager keeps the generation of the latest attempt of a connection as
   * well, because an attempt can start before the connection is registered.
   */
  authGeneration?: number
}

interface AuthenticatedClient extends ConnectionScopeState {
  ws: WebSocket
  userId: string
  userName: string
  tenantId?: string
  mode: 'tenant' | 'account'
  ip: string
  subscriptions: Set<string>
  isAlive: boolean
}

/** SSE client registered for server-sent events fallback */
interface SSEClient extends ConnectionScopeState {
  id: string
  userId: string
  tenantId?: string
  mode: 'tenant' | 'account'
  write: (data: string) => boolean
  /** Ends the HTTP response of the stream; used to close a connection the server drops (B21). */
  end: () => void
}

/** The claims of a verified token. */
interface DecodedToken {
  id: string
  name: string
  tenantId?: string
  tenantSlug: string
  role: string
  mode: 'tenant' | 'account'
  /** The tenant `users.id` of the person; absent on a token minted before B20. */
  uid?: string
  /** The version of the sessions the token was minted with; absent on a token minted before #6b. */
  sv?: number
  /** The account of an account-mode token; absent on a token minted before #6b round 3. */
  accountId?: string
  /** The instant of the last password change of the account the token was minted with, in seconds. */
  pw?: number
  /** The instant the token was minted, in seconds since the epoch. */
  iat?: number
  /** Expiry of the token, in ms since the epoch. */
  exp?: number
}

/** What the scope loader answers for one connection. */
export interface ConnectionScope {
  restaurantAccess?: boolean
  tableAccess?: boolean
  /** The branch scope of the person. */
  scope: BranchScope
  /** False when the person is inactive: the connection is closed (B21). */
  active: boolean
  /**
   * The version of the sessions of the person (`users.session_version`). A
   * connection whose token was minted with another version is closed: the
   * sessions it was opened with are over. Absent counts as 0.
   */
  sessionVersion?: number
}

/**
 * Loads the scope of a person. The manager never imports the database: `server.ts`
 * hands it this function, so the manager tests keep using a fake (B20).
 */
export type ScopeLoader = (tenantId: string, userId: string) => Promise<ConnectionScope>

/** What the loader of an account-mode connection answers (#6b S-03, round 3). */
export interface AccountSessionState {
  /** False when the account is missing or no longer active: the connection is closed. */
  active: boolean
  /**
   * The version of the sessions of the account: the sum of the versions of
   * every row of a company linked to the account. Every statement that raises
   * the version of one of those rows raises this sum, so a token minted with
   * another sum belongs to sessions that are over.
   */
  sessionVersion?: number
  /** The instant of the last change of the password of the account. */
  passwordChangedAt?: Date | string | null
}

/**
 * Loads the state of the sessions of an account. Handed over by `server.ts`
 * like the scope loader, so the manager itself never imports the database.
 */
export type AccountSessionLoader = (accountId: string) => Promise<AccountSessionState>

/**
 * Reads the branch of a row behind a resource channel (`work-order:<id>`,
 * `estimate:<id>`), or null when the row does not exist (B24).
 */
export type ResourceBranchLoader = (
  tenantId: string,
  type: 'work-order' | 'estimate',
  id: string
) => Promise<string | null>

/** A connection the session sweep read, with the generation of its authentication. */
interface SweptConnection {
  ws?: AuthenticatedClient
  sse?: SSEClient
  generation?: number
}

class WebSocketManager {
  private wss: WebSocketServer | null = null
  private clients: Map<WebSocket, AuthenticatedClient> = new Map()
  private connectionsByIp: Map<string, number> = new Map()
  private connectionsByTenant: Map<string, number> = new Map()
  private sseClients: Map<string, SSEClient> = new Map()
  private sseIdCounter = 0
  private heartbeatInterval: NodeJS.Timeout | null = null
  private isShuttingDown = false
  private scopeLoader: ScopeLoader | null = null
  private resourceBranchLoader: ResourceBranchLoader | null = null
  private accountSessionLoader: AccountSessionLoader | null = null
  /** True while a sweep of the versions of the sessions is running (#6b S-03). */
  private versionSweepRunning = false
  /**
   * The generation of the latest authentication or re-authentication attempt of
   * every connection (#6b round 3, P1 (b)).
   *
   * The map is the authority: an attempt starts before the connection may be
   * registered, so the generation it invalidates cannot live on the record
   * alone. An entry is never removed, so a connection that is removed and
   * authenticates again never reuses the generation of an attempt that is still
   * in flight.
   */
  private authGenerations = new WeakMap<WebSocket, number>()

  /**
   * The function that loads the scope of a connection (B20). It is handed over by
   * `server.ts`, which can read the database; the manager itself never imports it.
   */
  setScopeLoader(loader: ScopeLoader | null) {
    this.scopeLoader = loader
  }

  /**
   * The function that reads the state of the sessions of an account (#6b S-03,
   * round 3). It is handed over by `server.ts` like the scope loader.
   */
  setAccountSessionLoader(loader: AccountSessionLoader | null) {
    this.accountSessionLoader = loader
  }

  /** The function that reads the branch of the row behind a resource channel (B24). */
  setResourceBranchLoader(loader: ResourceBranchLoader | null) {
    this.resourceBranchLoader = loader
  }

  /**
   * Initialize the WebSocket server (noServer mode for manual upgrade handling)
   */
  init() {
    console.log('[WebSocket] Initializing WebSocket server...')
    console.log('[WebSocket] NEXTAUTH_SECRET configured:', !!process.env.NEXTAUTH_SECRET)
    
    this.wss = new WebSocketServer({
      noServer: true,
      perMessageDeflate: false, // Disable compression — conflicts with Cloudflare proxy
      maxPayload: 256 * 1024, // 256 KB max message size
    })

    this.wss.on('connection', this.handleConnection.bind(this))

    // Start heartbeat to detect dead connections and reconcile counters
    let heartbeatCycles = 0
    this.versionSweepRunning = false
    this.heartbeatInterval = setInterval(() => {
      this.clients.forEach((client, ws) => {
        // B23: a connection never outlives the token it authenticated with.
        if (this.isTokenExpired(client)) {
          this.removeClient(ws)
          ws.close(4002, 'Token expired')
          return
        }
        if (!client.isAlive) {
          this.removeClient(ws)
          ws.terminate()
          return
        }
        client.isAlive = false
        ws.ping()
      })

      // B23: the same sweep walks the SSE connections, which have no ping.
      this.sseClients.forEach((client, id) => {
        if (this.isTokenExpired(client)) {
          this.sseClients.delete(id)
          this.endSSEClient(client)
        }
      })

      // #6b S-03: the notice that ends the sessions of a person closes the
      // connections that were live when it was sent. A connection registered
      // after it is closed by this sweep, which reads the version of the row
      // again.
      void this.sweepSessionVersions()

      // Every 10 cycles (~5 minutes), reconcile connection counters
      // to prevent drift from any edge-case miscount
      heartbeatCycles++
      if (heartbeatCycles >= 10) {
        heartbeatCycles = 0
        this.reconcileConnectionCounts()
      }
    }, 30000)

    // Register broadcast processor for tenant-scoped API routes
    registerBroadcastProcessor((msg) => {
      const event: DataChangeEvent = {
        type: msg.entityType,
        action: msg.action,
        tenantId: msg.tenantId,
        id: msg.id,
        data: msg.data,
        timestamp: Date.now(),
      }
      this.broadcastToTenant(msg.tenantId, msg.entityType, event, msg.branchIds)
    })

    // Register the processor of a scope change of a person (B22)
    registerUserScopeChangedProcessor((msg) => {
      if (msg.kind === 'disconnect') {
        this.disconnectUser(msg.tenantId, msg.userId)
        return
      }
      void this.refreshUserScope(msg.tenantId, msg.userId)
    })

    // Register broadcast processor for account-level API routes
    registerAccountBroadcastProcessor((msg) => {
      const event: DataChangeEvent = {
        type: msg.entityType,
        action: msg.action,
        userId: msg.userId,
        id: msg.id,
        data: msg.data,
        timestamp: Date.now(),
      }
      this.broadcastToUser(msg.userId, event)
    })

    console.log('[WebSocket] Server initialized successfully')
  }

  /**
   * Starts an authentication or re-authentication attempt of a connection and
   * returns its generation (#6b round 3, P1 (b)).
   *
   * The generation of the connection moves on at once, so every attempt that
   * started earlier is stale from this moment: its result is ignored, it
   * registers no context and it never clears `pending`. A registered connection
   * is pending again from here, until the read that follows the registration of
   * the latest attempt passes.
   */
  private beginAuthAttempt(ws: WebSocket): number {
    const generation = (this.authGenerations.get(ws) || 0) + 1
    this.authGenerations.set(ws, generation)

    const client = this.clients.get(ws)
    if (client) {
      client.pending = true
      client.authGeneration = generation
    }

    return generation
  }

  /**
   * True when a newer attempt started on this connection: whatever this attempt
   * read belongs to a context that was replaced, and its result is ignored
   * (#6b round 3, P1 (b)).
   */
  private isStaleAuthAttempt(ws: WebSocket, generation: number): boolean {
    return this.authGenerations.get(ws) !== generation
  }

  /**
   * Authenticate and register a connected WebSocket client
   *
   * Every attempt of a connection carries a generation (#6b round 3, P1 (b)): a
   * re-authentication can start while an earlier attempt still waits for the
   * read that follows its registration, and both touch the same record. Only the
   * latest attempt may register a context, clear `pending` or close the
   * connection; the result of a stale attempt is ignored.
   */
  private async authenticateClient(ws: WebSocket, token: string, ip: string): Promise<boolean> {
    const generation = this.beginAuthAttempt(ws)

    const decoded = this.verifyToken(token)
    if (!decoded) {
      this.sendError(ws, 'Invalid token', 'INVALID_TOKEN')
      ws.close(4002, 'Invalid token')
      return false
    }

    // B20: the scope of the connection is read on the server, at every authentication
    // and re-authentication, and never taken from the token.
    const loaded = await this.loadConnectionScope(decoded)

    // A newer attempt started while this one read the state of the sessions:
    // this attempt registers no context and closes nothing.
    if (this.isStaleAuthAttempt(ws, generation)) return false

    if (!loaded) {
      this.sendError(ws, 'Authentication failed', 'SCOPE_UNAVAILABLE')
      ws.close(4002, 'Scope unavailable')
      return false
    }

    // Check per-tenant connection limit (only for tenant-mode connections)
    if (decoded.mode === 'tenant' && decoded.tenantId) {
      const currentTenantCount = this.connectionsByTenant.get(decoded.tenantId) || 0
      if (currentTenantCount >= MAX_CONNECTIONS_PER_TENANT) {
        console.warn(`[WebSocket] Connection rejected: tenant ${decoded.tenantId} exceeded limit (${currentTenantCount}/${MAX_CONNECTIONS_PER_TENANT})`)
        this.sendError(ws, 'Too many connections for this tenant', 'TENANT_LIMIT_EXCEEDED')
        ws.close(4029, 'Too many connections')
        return false
      }
    }

    // Check if this is a re-authentication (client already exists)
    const existingClient = this.clients.get(ws)
    if (existingClient) {
      // #6b P1 (b): the connection is registered with its new context before
      // the state of the sessions is read again; it receives no event until
      // that read passes. This attempt is the latest one, so it owns the
      // context of the connection from here.
      existingClient.pending = true
      existingClient.authGeneration = generation

      // Re-authentication: update context without creating a new entry
      // Decrement old tenant counter
      if (existingClient.tenantId) {
        const oldCount = (this.connectionsByTenant.get(existingClient.tenantId) || 1) - 1
        if (oldCount <= 0) this.connectionsByTenant.delete(existingClient.tenantId)
        else this.connectionsByTenant.set(existingClient.tenantId, oldCount)
      }

      // Update client context
      existingClient.userId = decoded.id
      existingClient.userName = decoded.name || 'Unknown'
      existingClient.tenantId = decoded.tenantId
      existingClient.mode = decoded.mode
      existingClient.uid = decoded.uid
      Object.assign(existingClient, loaded)
      existingClient.tokenExp = decoded.exp
      existingClient.sv = decoded.sv
      existingClient.accountId = decoded.accountId
      existingClient.tokenIat = decoded.iat
      existingClient.pw = decoded.pw

      // Reset subscriptions
      existingClient.subscriptions.clear()

      // Subscribe to account channel (always)
      existingClient.subscriptions.add(getAccountChannel(decoded.id))

      // Subscribe to tenant channels if in tenant mode
      if (decoded.mode === 'tenant' && decoded.tenantId) {
        const defaultChannels = getDefaultTenantChannels(decoded.tenantId)
        defaultChannels.forEach((ch) => existingClient.subscriptions.add(ch))
        this.connectionsByTenant.set(decoded.tenantId, (this.connectionsByTenant.get(decoded.tenantId) || 0) + 1)
      }

      // S-03 (round 3): the connection is registered with its subscriptions; the
      // state of the sessions is read AGAIN right after the registration, so a
      // revoke whose notice landed between the check above and this registration
      // closes the connection instead of leaving it to the next sweep.
      const sessionsAreCurrent = await this.sessionIsCurrent(decoded)

      // The result of an attempt that is no longer the latest belongs to a
      // context that was replaced: it never clears `pending` and never closes.
      if (this.isStaleAuthAttempt(ws, generation)) return false

      if (!sessionsAreCurrent) {
        this.removeClient(ws)
        ws.close(4002, 'Session ended')
        return false
      }

      // The read that follows the registration passed: the connection is no
      // longer pending and receives the events published from now on.
      existingClient.pending = false

      this.send(ws, {
        type: 'authenticated',
        tenantId: decoded.tenantId,
        userId: decoded.id,
        mode: decoded.mode,
      })

      console.log(`[WebSocket] Client re-authenticated: ${decoded.id} (mode: ${decoded.mode})`)
      return true
    }

    // Create new authenticated client
    const client: AuthenticatedClient = {
      ws,
      userId: decoded.id,
      userName: decoded.name || 'Unknown',
      tenantId: decoded.tenantId,
      mode: decoded.mode,
      ip,
      subscriptions: new Set(),
      isAlive: true,
      uid: decoded.uid,
      ...loaded,
      tokenExp: decoded.exp,
      sv: decoded.sv,
      accountId: decoded.accountId,
      tokenIat: decoded.iat,
      pw: decoded.pw,
      // #6b P1 (b): registered, but waiting for the read that follows the
      // registration: no event reaches it until that read passes.
      pending: true,
      authGeneration: generation,
    }

    this.clients.set(ws, client)

    // Increment connection counters
    this.connectionsByIp.set(ip, (this.connectionsByIp.get(ip) || 0) + 1)
    if (decoded.mode === 'tenant' && decoded.tenantId) {
      this.connectionsByTenant.set(decoded.tenantId, (this.connectionsByTenant.get(decoded.tenantId) || 0) + 1)
    }

    // Always subscribe to account channel
    client.subscriptions.add(getAccountChannel(decoded.id))

    // Auto-subscribe to default tenant channels if in tenant mode
    if (decoded.mode === 'tenant' && decoded.tenantId) {
      const defaultChannels = getDefaultTenantChannels(decoded.tenantId)
      defaultChannels.forEach((channel) => client.subscriptions.add(channel))
    }

    // S-03 (round 3): the connection is registered with its subscriptions; the
    // state of the sessions is read AGAIN right after the registration, so a
    // revoke whose notice landed between the check above and this registration
    // closes the connection instead of leaving it to the next sweep.
    const sessionsAreCurrent = await this.sessionIsCurrent(decoded)

    // The result of an attempt that is no longer the latest belongs to a
    // context that was replaced: it never clears `pending` and never closes.
    if (this.isStaleAuthAttempt(ws, generation)) return false

    if (!sessionsAreCurrent) {
      this.removeClient(ws)
      ws.close(4002, 'Session ended')
      return false
    }

    // The read that follows the registration passed: the connection is no
    // longer pending and receives the events published from now on.
    client.pending = false

    // Send authenticated confirmation
    this.send(ws, {
      type: 'authenticated',
      tenantId: decoded.tenantId,
      userId: decoded.id,
      mode: decoded.mode,
    })

    console.log(`[WebSocket] Client connected: ${decoded.id} (mode: ${decoded.mode}${decoded.tenantId ? `, tenant: ${decoded.tenantId}` : ''})`)
    return true
  }

  /**
   * Handle new WebSocket connection
   * Supports both URL query token (legacy) and message-based auth (preferred)
   */
  private async handleConnection(ws: WebSocket, req: IncomingMessage) {
    try {
      const ip = this.getClientIp(req)

      // Check for token in query string (backward compatibility)
      const url = new URL(req.url || '', `http://${req.headers.host}`)
      const token = url.searchParams.get('token')

      // Set up common event handlers
      ws.on('pong', () => {
        const c = this.clients.get(ws)
        if (c) c.isAlive = true
      })
      ws.on('close', () => this.handleDisconnect(ws))
      ws.on('error', (err) => {
        console.error('[WebSocket] Client error:', err)
        this.removeClient(ws)
      })

      if (token) {
        // Legacy path: token in URL query string
        if (!(await this.authenticateClient(ws, token, ip))) return
        ws.on('message', (data) => {
          void this.handleMessage(ws, data)
        })
      } else {
        // Preferred path: wait for authenticate message
        const authTimeout = setTimeout(() => {
          if (!this.clients.has(ws)) {
            this.sendError(ws, 'Authentication timeout', 'AUTH_TIMEOUT')
            ws.close(4001, 'Authentication timeout')
          }
        }, 10000) // 10 second timeout for auth message

        ws.on('message', (data) => {
          // If not yet authenticated, expect an authenticate message
          if (!this.clients.has(ws)) {
            try {
              const message = JSON.parse(data.toString())
              if (message.type === 'authenticate' && message.token) {
                clearTimeout(authTimeout)
                void this.authenticateClient(ws, message.token, ip).then((authenticated) => {
                  if (!authenticated) return
                  // Now set up normal message handling
                  ws.removeAllListeners('message')
                  ws.on('message', (d) => {
                    void this.handleMessage(ws, d)
                  })
                })
              } else {
                this.sendError(ws, 'Authentication required', 'AUTH_REQUIRED')
                ws.close(4001, 'Authentication required')
                clearTimeout(authTimeout)
              }
            } catch {
              this.sendError(ws, 'Invalid message', 'INVALID_MESSAGE')
              ws.close(4001, 'Invalid message')
              clearTimeout(authTimeout)
            }
          } else {
            this.handleMessage(ws, data)
          }
        })
      }
    } catch (error) {
      console.error('[WebSocket] Connection error:', error)
      logError('websocket-server', error, {
        errorSource: 'system' as const,
        path: req.url || 'unknown',
        params: {
          method: 'WS_CONNECT',
          clientInfo: `${req.headers['user-agent'] || 'unknown'}`
        }
      })
      ws.close(4000, 'Connection error')
    }
  }

  /**
   * Verify JWT token
   */
  private verifyToken(token: string): DecodedToken | null {
    try {
      const secret = process.env.NEXTAUTH_SECRET
      if (!secret) {
        console.error('[WebSocket] NEXTAUTH_SECRET not set')
        logError('websocket-server', new Error('NEXTAUTH_SECRET not configured for WebSocket authentication'), {
          errorSource: 'system' as const,
          path: 'verifyToken'
        })
        return null
      }

      const decoded = jwt.verify(token, secret, {
        audience: WS_AUDIENCE,
        algorithms: ['HS256'],
      }) as {
        id?: string
        sub?: string
        name?: string
        tenantId?: string
        tenantSlug?: string
        role?: string
        mode?: 'tenant' | 'account'
        accountId?: string
        /** The tenant `users.id` of the person, added by /api/auth/ws-token (B20). */
        uid?: string
        /** The version of the sessions the token was minted with (#6b). */
        sv?: number
        /** The instant of the last password change of the account the token was minted with (#6b round 3). */
        pw?: number
        /** The instant the token was minted, in seconds since the epoch. */
        iat?: number
        /** Expiry of the token, in seconds since the epoch. */
        exp?: number
      }

      // Support both 'id' and 'sub' for user identification
      const userId = decoded.id || decoded.sub
      if (!userId) {
        return null
      }

      const mode = decoded.mode || (decoded.tenantId ? 'tenant' : 'account')

      // Tenant mode requires tenantId
      if (mode === 'tenant' && !decoded.tenantId) {
        return null
      }

      return {
        id: userId,
        name: decoded.name || 'Unknown',
        tenantId: decoded.tenantId,
        tenantSlug: decoded.tenantSlug || '',
        role: decoded.role || 'user',
        mode,
        uid: decoded.uid,
        sv: typeof decoded.sv === 'number' ? decoded.sv : undefined,
        // The account of an account-mode token; the id of the session is the
        // account itself when the token carries no claim (a token minted before
        // round 3).
        accountId: mode === 'account' ? decoded.accountId || userId : undefined,
        pw: typeof decoded.pw === 'number' ? decoded.pw : undefined,
        iat: typeof decoded.iat === 'number' ? decoded.iat : undefined,
        exp: typeof decoded.exp === 'number' ? decoded.exp * 1000 : undefined,
      }
    } catch (error) {
      const err = error as Error & { name?: string }
      if (err?.name === 'TokenExpiredError') {
        console.warn('[WebSocket] Token expired')
      } else {
        console.error('[WebSocket] Token verification failed:', err?.message || error)
        logError('websocket-server', error, {
          errorSource: 'system' as const,
          path: 'verifyToken',
          params: {
            errorType: err?.name || 'unknown',
            message: err?.message || String(error)
          }
        })
      }
      return null
    }
  }

  /**
   * True when the token a connection authenticated with has expired (B23).
   */
  private isTokenExpired(client: ConnectionScopeState): boolean {
    return typeof client.tokenExp === 'number' && client.tokenExp <= Date.now()
  }

  /**
   * The scope of a connection, read on the server (B20).
   *
   * Returns null when the connection must be closed: a tenant token without the
   * `uid` claim, a loader that failed, a person that is not active (fail closed),
   * or a token minted with another version of the sessions of the person.
   *
   * An account-mode token has no row of a company behind it: it is checked
   * against the account itself and the versions of the sessions of every row
   * linked to it (#6b S-03, round 3).
   *
   * When no loader is registered the connection keeps no scope at all, and a
   * connection without a scope receives no event of a branch entity type.
   */
  private async loadConnectionScope(decoded: DecodedToken): Promise<ConnectionScopeState | null> {
    if (decoded.mode === 'account') {
      return (await this.accountSessionIsCurrent(decoded)) ? {} : null
    }
    if (decoded.mode !== 'tenant' || !decoded.tenantId) return {}
    if (!decoded.uid) return null
    if (!this.scopeLoader) return {}

    try {
      const loaded = await this.scopeLoader(decoded.tenantId, decoded.uid)
      if (!loaded.active) return null
      // The token is bound to the version of the sessions it was minted with: a
      // token of a session that was ended must not open a connection again, and a
      // token minted before the column existed counts as version 0.
      if (this.versionOf(decoded.sv) !== this.versionOf(loaded.sessionVersion)) return null
      return { scope: loaded.scope, restaurantAccess: loaded.restaurantAccess, tableAccess: loaded.tableAccess }
    } catch (error) {
      console.error('[WebSocket] Scope load failed:', (error as Error)?.message || error)
      return null
    }
  }

  /**
   * True when the sessions an account-mode token was minted with are still the
   * sessions of the account (#6b S-03, round 3).
   *
   * The account must still be active, the sum of the versions of the sessions of
   * every linked row must still be the one the token carries (every statement
   * that ends the sessions of a linked person raises it), and the password of the
   * account must not have changed since the token was minted — which covers an
   * account that has no row in a company at all.
   *
   * Without a loader nothing can be read: the connection keeps the behaviour it
   * had before the check existed. The custom server always registers one, and a
   * read that FAILS closes the connection (fail closed).
   */
  private async accountSessionIsCurrent(decoded: DecodedToken): Promise<boolean> {
    const loader = this.accountSessionLoader
    if (!loader) return true

    try {
      const loaded = await loader(decoded.accountId || decoded.id)
      return !this.accountStateEnded(decoded, loaded)
    } catch (error) {
      console.error('[WebSocket] Account session check failed:', (error as Error)?.message || error)
      return false
    }
  }

  /** True when the state of the account no longer matches what a connection was opened with. */
  private accountStateEnded(
    state: { sv?: number; pw?: number },
    loaded: AccountSessionState
  ): boolean {
    if (!loaded.active) return true
    if (this.versionOf(state.sv) !== this.versionOf(loaded.sessionVersion)) return true
    const changedAt = loaded.passwordChangedAt ? new Date(loaded.passwordChangedAt) : null
    const changedSec = changedAt && !Number.isNaN(changedAt.getTime())
      ? Math.floor(changedAt.getTime() / 1000)
      : 0
    return changedSec !== this.versionOf(state.pw)
  }

  /**
   * The sessions of a token are still the sessions of the row, read again right
   * after the connection was registered (#6b S-03, round 3).
   *
   * The check of the token runs before the registration, so a revoke whose
   * notice landed in between would leave a connection the notice could not reach:
   * this second read closes it at once instead of leaving it to the next sweep.
   */
  private async sessionIsCurrent(decoded: DecodedToken): Promise<boolean> {
    return (await this.loadConnectionScope(decoded)) !== null
  }

  /** The version of the sessions a value stands for; anything that is not a number counts as 0. */
  private versionOf(value: unknown): number {
    return typeof value === 'number' ? value : 0
  }

  /**
   * Reads the version of the sessions of every connected person again and closes
   * the connections whose token was minted with another version (#6b S-03).
   *
   * One read serves every connection of a person that carries the same version
   * of the token. A loader that fails, or a person that is no longer active,
   * closes the connections (fail closed). A pass that is still running when the
   * next heartbeat fires is skipped, so two passes never overlap.
   */
  private async sweepSessionVersions(): Promise<void> {
    if (this.versionSweepRunning) return
    const loader = this.scopeLoader
    if (!loader) return

    const groups = new Map<
      string,
      {
        tenantId: string
        uid: string
        version: number
        connections: SweptConnection[]
      }
    >()
    const accountGroups = new Map<
      string,
      {
        accountId: string
        state: ConnectionScopeState
        connections: SweptConnection[]
      }
    >()

    const collect = (
      tenantId: string | undefined,
      state: ConnectionScopeState,
      connection: SweptConnection
    ) => {
      // S-03 (round 3): an account-mode connection has no row of a company
      // behind it; it is swept against the account and the rows linked to it.
      if (!tenantId || !state.uid) {
        if (!state.accountId) return
        const accountKey = state.accountId + '|' + this.versionOf(state.sv) + '|' + this.versionOf(state.pw)
        const accountGroup = accountGroups.get(accountKey)
        if (accountGroup) accountGroup.connections.push(connection)
        else accountGroups.set(accountKey, { accountId: state.accountId, state, connections: [connection] })
        return
      }
      const version = this.versionOf(state.sv)
      const key = `${tenantId}|${state.uid}|${version}`
      const group = groups.get(key)
      if (group) group.connections.push(connection)
      else {
        groups.set(key, {
          tenantId,
          uid: state.uid,
          version,
          connections: [connection],
        })
      }
    }

    // The generation of the authentication the sweep read is kept with the
    // connection: a re-authentication that completes while the read is in
    // flight reuses the same object, so only the generation tells them apart.
    this.clients.forEach((client) =>
      collect(client.tenantId, client, { ws: client, generation: this.authGenerations.get(client.ws) })
    )
    this.sseClients.forEach((client) => collect(client.tenantId, client, { sse: client }))
    if (groups.size === 0 && accountGroups.size === 0) return

    this.versionSweepRunning = true
    try {
      const closeAll = (connections: SweptConnection[]) => {
        for (const { ws, sse, generation } of connections) {
          // A connection that is no longer registered was closed meanwhile.
          if (ws && this.clients.get(ws.ws) !== ws) continue
          // A connection that re-authenticated meanwhile is a new context the
          // sweep did not read: it is left to the next sweep.
          if (ws && this.isStaleAuthAttempt(ws.ws, generation ?? 0)) continue
          if (sse && this.sseClients.get(sse.id) !== sse) continue
          this.closeConnection(ws, sse, 'Session ended')
        }
      }

      for (const group of groups.values()) {
        let ended = false
        try {
          const loaded = await loader(group.tenantId, group.uid)
          ended = !loaded.active || this.versionOf(loaded.sessionVersion) !== group.version
        } catch (error) {
          console.error('[WebSocket] Session version sweep failed:', (error as Error)?.message || error)
          ended = true
        }
        if (!ended) continue
        closeAll(group.connections)
      }

      const accountLoader = this.accountSessionLoader
      if (accountLoader) {
        for (const group of accountGroups.values()) {
          let ended = false
          try {
            const loaded = await accountLoader(group.accountId)
            ended = this.accountStateEnded(group.state, loaded)
          } catch (error) {
            console.error('[WebSocket] Account session sweep failed:', (error as Error)?.message || error)
            ended = true
          }
          if (!ended) continue
          closeAll(group.connections)
        }
      }
    } finally {
      this.versionSweepRunning = false
    }
  }

  /**
   * True when a connection may receive an event of this entity type (B17).
   *
   * A company-wide connection receives everything, as today. A scoped connection
   * receives an event of a branch entity type only when the publish call carried
   * branch ids and one of them is inside the scope. An event of a branch entity
   * type without branch ids is dropped. A connection whose scope was never loaded
   * receives no event of a branch entity type at all (fail closed).
   */
  private shouldDeliver(
    client: ConnectionScopeState,
    entityType: EntityType,
    branchIds?: string[]
  ): boolean {
    if ((entityType === 'restaurant-order' || entityType === 'kitchen-order') && !client.restaurantAccess) return false
    if (entityType === 'table' && (!client.tableAccess || client.scope?.mode !== 'company')) return false
    // Codex final review P1 #1: a ledger event names the voucher behind it, so
    // it reaches a company-wide connection only.
    if (COMPANY_ONLY_ENTITY_TYPES.has(entityType)) {
      const scope = client.scope
      return !!scope && scope.mode === 'company'
    }

    if (!BRANCH_ENTITY_TYPES.has(entityType)) return true

    const scope = client.scope
    if (!scope) return false
    if (scope.mode === 'company') return true
    if (!branchIds || branchIds.length === 0) return false

    return branchIds.some((branchId) => scope.branchIds.includes(branchId))
  }

  /**
   * The event a connection receives (B19).
   *
   * A scoped connection receives the identity of the change only: the list it
   * drives refetches through the filtered route, and the payload of another
   * branch never reaches it. A company-wide connection keeps today's payload.
   */
  private eventForClient(client: ConnectionScopeState, message: DataChangeEvent): DataChangeEvent {
    const scope = client.scope
    if (!scope || scope.mode === 'company') return message

    return {
      type: message.type,
      action: message.action,
      tenantId: message.tenantId,
      ...(message.userId === undefined ? {} : { userId: message.userId }),
      ...(message.type === 'kitchen-order' && typeof message.data?.restaurantOrderId === 'string'
        ? { restaurantOrderId: message.data.restaurantOrderId } : {}),
      id: message.id,
      timestamp: message.timestamp,
    }
  }

  /**
   * Ends the HTTP response of an SSE connection and forgets it.
   */
  private endSSEClient(client: SSEClient): void {
    try {
      client.end()
    } catch (error) {
      console.warn('[SSE] Failed to end the response:', (error as Error)?.message || error)
    }
  }

  /**
   * Handle incoming message from client
   */
  private async handleMessage(ws: WebSocket, data: Buffer | ArrayBuffer | Buffer[]) {
    const client = this.clients.get(ws)
    if (!client) return

    try {
      const message = JSON.parse(data.toString()) as ClientMessage

      switch (message.type) {
        case 'subscribe':
          await this.handleSubscribe(client, message.channels)
          break

        case 'unsubscribe':
          this.handleUnsubscribe(client, message.channels)
          break

        case 'ping':
          this.send(ws, { type: 'pong' })
          break

        case 'authenticate':
          // Re-authentication: update context (e.g. account → tenant mode switch)
          await this.authenticateClient(ws, message.token, client.ip)
          break

        default:
          this.sendError(ws, 'Unknown message type', 'UNKNOWN_MESSAGE')
      }
    } catch {
      this.sendError(ws, 'Invalid message format', 'INVALID_MESSAGE')
    }
  }

  /**
   * Handle subscribe request
   */
  private async handleSubscribe(client: AuthenticatedClient, channels: string[]) {
    for (const channel of channels) {
      const parsed = parseChannel(channel)

      // For resource channels (work-order, estimate, staff-chat), use the
      // client's own tenantId as resourceTenantId. The client can only know
      // resource UUIDs they discovered through their own tenant's API, and
      // broadcasts are scoped by the API layer. This prevents cross-tenant
      // subscription while avoiding async DB lookups in the WS hot path.
      let resourceTenantId: string | undefined
      if (parsed.type === 'work-order' || parsed.type === 'estimate' || parsed.type === 'staff-chat') {
        resourceTenantId = client.tenantId
      }

      // Validate subscription permission
      if (!canSubscribe(channel, client.tenantId || '', client.userId, resourceTenantId)) {
        this.sendError(client.ws, `Cannot subscribe to channel: ${channel}`, 'FORBIDDEN')
        continue
      }

      // B24: a scoped connection may follow a work order or an estimate only when
      // the row behind the channel is inside its scope. The refusal is the refusal of
      // an unknown id: it never tells the reader that the row exists elsewhere.
      if (parsed.type === 'work-order' || parsed.type === 'estimate') {
        const scope = client.scope
        if (!scope) {
          this.sendError(client.ws, `Cannot subscribe to channel: ${channel}`, 'FORBIDDEN')
          continue
        }

        if (scope.mode !== 'company') {
          // The loader runs in its own try/catch (B24): a loader that throws
          // must not end the message that carries the subscription, and the
          // refusal must be the refusal of an unknown row, never the refusal
          // of a malformed message.
          const branchId = await this.readResourceBranch(client, parsed.type, parsed.resourceId)

          if (!branchId || !isRowInScope(scope, { branchId })) {
            this.sendError(client.ws, `Cannot subscribe to channel: ${channel}`, 'FORBIDDEN')
            continue
          }
        }
      }

      client.subscriptions.add(channel)
    }
  }

  /**
   * The branch of the row behind a resource channel, or null when it cannot
   * be read: no loader, no tenant, no id, no row, or a loader that failed.
   *
   * The loader runs in its own try/catch (B24): a loader that throws must not
   * end the message that carries the subscription, and the refusal must be the
   * refusal of an unknown row, never the refusal of a malformed message.
   */
  private async readResourceBranch(
    client: AuthenticatedClient,
    type: 'work-order' | 'estimate',
    resourceId: string | undefined
  ): Promise<string | null> {
    if (!this.resourceBranchLoader || !client.tenantId || !resourceId) return null

    try {
      return await this.resourceBranchLoader(client.tenantId, type, resourceId)
    } catch (error) {
      console.error('[WebSocket] Resource branch load failed:', (error as Error)?.message || error)
      return null
    }
  }

  /**
   * Drops the resource subscriptions the new scope no longer allows (B25).
   *
   * A connection that narrows from the branches [A, B] to [A] keeps the
   * subscription to the work order or to the estimate of B, and the broadcast
   * of that channel reaches it. Every resource channel is checked again with
   * the same loader and the same check as `handleSubscribe`, and the channel
   * whose row is missing, has no branch, or is out of scope is dropped (fail
   * closed).
   *
   * A company-wide scope keeps every subscription: it may follow every
   * resource of the company.
   */
  private async pruneResourceSubscriptions(
    client: AuthenticatedClient,
    scope: BranchScope
  ): Promise<void> {
    if (scope.mode === 'company') return

    for (const channel of Array.from(client.subscriptions)) {
      const parsed = parseChannel(channel)
      if (parsed.type !== 'work-order' && parsed.type !== 'estimate') continue

      const branchId = await this.readResourceBranch(client, parsed.type, parsed.resourceId)
      if (!branchId || !isRowInScope(scope, { branchId })) {
        client.subscriptions.delete(channel)
      }
    }
  }

  /**
   * Handle unsubscribe request
   */
  private handleUnsubscribe(client: AuthenticatedClient, channels: string[]) {
    for (const channel of channels) {
      client.subscriptions.delete(channel)
    }
  }

  /**
   * Handle client disconnect
   */
  private handleDisconnect(ws: WebSocket) {
    const client = this.clients.get(ws)
    if (client) {
      this.removeClient(ws)
    }
  }

  /**
   * Remove client from tracking and decrement connection counters
   */
  private removeClient(ws: WebSocket) {
    const client = this.clients.get(ws)
    if (client) {
      // Decrement IP counter
      const ipCount = (this.connectionsByIp.get(client.ip) || 1) - 1
      if (ipCount <= 0) {
        this.connectionsByIp.delete(client.ip)
      } else {
        this.connectionsByIp.set(client.ip, ipCount)
      }

      // Decrement tenant counter (only for tenant-mode connections)
      if (client.tenantId) {
        const tenantCount = (this.connectionsByTenant.get(client.tenantId) || 1) - 1
        if (tenantCount <= 0) {
          this.connectionsByTenant.delete(client.tenantId)
        } else {
          this.connectionsByTenant.set(client.tenantId, tenantCount)
        }
      }
    }
    this.clients.delete(ws)
  }

  /**
   * Reconcile connection count maps with actual connected clients.
   * Prevents counter drift from edge cases (e.g., error paths that skip removeClient).
   */
  private reconcileConnectionCounts() {
    const actualIpCounts = new Map<string, number>()
    const actualTenantCounts = new Map<string, number>()

    this.clients.forEach((client) => {
      actualIpCounts.set(client.ip, (actualIpCounts.get(client.ip) || 0) + 1)
      if (client.tenantId) {
        actualTenantCounts.set(client.tenantId, (actualTenantCounts.get(client.tenantId) || 0) + 1)
      }
    })

    this.connectionsByIp = actualIpCounts
    this.connectionsByTenant = actualTenantCounts
  }

  /**
   * Send message to a specific WebSocket
   */
  private send(ws: WebSocket, message: ServerMessage) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(message))
    }
  }

  /**
   * Send error message
   */
  private sendError(ws: WebSocket, message: string, code?: string) {
    this.send(ws, { type: 'error', message, code })
  }

  /**
   * Broadcast message to all clients subscribed to a channel
   */
  broadcast(channel: string, message: ServerMessage) {
    this.clients.forEach((client) => {
      // #6b P1 (b): a connection waiting for the read that follows its
      // registration receives no event.
      if (client.pending) return
      if (client.subscriptions.has(channel)) {
        this.send(client.ws, message)
      }
    })
  }

  /**
   * Broadcast to a specific tenant — sends to ALL connected clients of that tenant.
   * Client-side filtering (useRealtimeData) handles entity-type matching.
   */
  broadcastToTenant(
    tenantId: string,
    entityType: EntityType,
    message: DataChangeEvent,
    branchIds?: string[]
  ) {
    // WebSocket clients
    this.clients.forEach((client) => {
      if (client.tenantId !== tenantId) return
      // #6b P1 (b): a connection waiting for the read that follows its
      // registration receives no event.
      if (client.pending) return
      if (!this.shouldDeliver(client, entityType, branchIds)) return
      this.send(client.ws, this.eventForClient(client, message))
    })
    // SSE clients
    this.sendSSEToTenant(tenantId, entityType, message, branchIds)
  }

  /**
   * Reload the scope of every live connection of a person (B21).
   *
   * A connection whose scope cannot be loaded, or whose person is no longer
   * active, is closed: the browser asks for a new token on close code 4002.
   */
  async refreshUserScope(tenantId: string, userId: string): Promise<void> {
    const targets = this.connectionsOfUser(tenantId, userId)
    if (targets.length === 0) return

    if (!this.scopeLoader) {
      // Fail closed: a connection whose scope cannot be reloaded is closed.
      targets.forEach(({ ws, sse }) => this.closeConnection(ws, sse, 'Scope unavailable'))
      return
    }

    for (const { ws, sse } of targets) {
      try {
        const loaded = await this.scopeLoader(tenantId, userId)
        // The sessions the connection authenticated with are over when the row
        // moved on: the connection is closed instead of being refreshed.
        const tokenVersion = this.versionOf(ws ? ws.sv : sse?.sv)
        if (!loaded.active || tokenVersion !== this.versionOf(loaded.sessionVersion)) {
          this.closeConnection(ws, sse, 'User inactive')
          continue
        }
        const prevWsScope = ws?.scope
        const prevSseScope = sse?.scope
        if (ws) Object.assign(ws, { scope: loaded.scope, restaurantAccess: loaded.restaurantAccess, tableAccess: loaded.tableAccess })
        if (sse) Object.assign(sse, { scope: loaded.scope, restaurantAccess: loaded.restaurantAccess, tableAccess: loaded.tableAccess })
        // A narrowed scope drops the resource subscriptions it no longer allows.
        if (ws) await this.pruneResourceSubscriptions(ws, loaded.scope)
        // Notify the client UI so any cached company-level scope is dropped immediately.
        // A pending connection receives nothing, not even this control message,
        // until the read that follows its registration passes (#6b, (b)).
        if (ws && !ws.pending && this.isScopeNarrowed(prevWsScope, loaded.scope)) {
          this.send(ws.ws, { type: 'scope-changed' })
        }
        if (sse && !sse.pending && this.isScopeNarrowed(prevSseScope, loaded.scope)) {
          const json = JSON.stringify({ type: 'scope-changed' })
          if (!sse.write(`data: ${json}\n\n`)) {
            this.sseClients.delete(sse.id)
          }
        }
      } catch (error) {
        console.error('[WebSocket] Scope refresh failed:', (error as Error)?.message || error)
        this.closeConnection(ws, sse, 'Scope unavailable')
      }
    }
  }

  /**
   * True when the refreshed scope grants less access than the previous scope
   * (company -> scoped, or one or more branch ids removed).
   */
  private isScopeNarrowed(prev: BranchScope | undefined, next: BranchScope): boolean {
    if (next.mode === 'company') return false
    if (!prev || prev.mode === 'company') return true
    return prev.branchIds.some((branchId) => !next.branchIds.includes(branchId))
  }

  /**
   * Close every live connection of a person without reloading its scope (B21).
   * Used when the person is deactivated.
   */
  disconnectUser(tenantId: string, userId: string): void {
    this.connectionsOfUser(tenantId, userId).forEach(({ ws, sse }) =>
      this.closeConnection(ws, sse, 'User deactivated')
    )
  }

  /** The live connections (WebSocket and SSE) of a person of a tenant. */
  private connectionsOfUser(
    tenantId: string,
    userId: string
  ): Array<{ ws?: AuthenticatedClient; sse?: SSEClient }> {
    const result: Array<{ ws?: AuthenticatedClient; sse?: SSEClient }> = []

    this.clients.forEach((client) => {
      if (client.tenantId === tenantId && client.uid === userId) result.push({ ws: client })
    })
    this.sseClients.forEach((client) => {
      if (client.tenantId === tenantId && client.uid === userId) result.push({ sse: client })
    })

    return result
  }

  /** Close one connection: a WebSocket with 4002, an SSE stream by ending its response. */
  private closeConnection(
    ws: AuthenticatedClient | undefined,
    sse: SSEClient | undefined,
    reason: string
  ): void {
    if (ws) {
      this.removeClient(ws.ws)
      ws.ws.close(4002, reason)
    }
    if (sse) {
      this.sseClients.delete(sse.id)
      this.endSSEClient(sse)
    }
  }

  /**
   * Broadcast to a specific user — sends to ALL connected clients of that user.
   * Used for account-level events (notifications, wallet, subscriptions).
   */
  broadcastToUser(userId: string, message: DataChangeEvent) {
    // WebSocket clients
    this.clients.forEach((client) => {
      if (client.userId === userId) {
        // #6b P1 (b): a connection waiting for the read that follows its
        // registration receives no event.
        if (client.pending) return
        this.send(client.ws, message)
      }
    })
    // SSE clients
    this.sendSSEToUser(userId, message)
  }

  // ==================== SSE Client Management ====================

  /**
   * Register an SSE client. Returns client ID on success, null on auth failure.
   */
  async addSSEClient(
    token: string,
    writeFn: (data: string) => boolean,
    endFn: () => void = () => {}
  ): Promise<string | null> {
    const decoded = this.verifyToken(token)
    if (!decoded) return null

    // B20: the scope of the connection is read on the server, never taken from the token.
    const loaded = await this.loadConnectionScope(decoded)
    if (!loaded) return null

    const id = `sse-${++this.sseIdCounter}`
    const client: SSEClient = {
      id,
      userId: decoded.id,
      tenantId: decoded.tenantId,
      mode: decoded.mode,
      write: writeFn,
      end: endFn,
      uid: decoded.uid,
      ...loaded,
      tokenExp: decoded.exp,
      sv: decoded.sv,
      accountId: decoded.accountId,
      tokenIat: decoded.iat,
      pw: decoded.pw,
      // #6b P1 (b): registered, but waiting for the read that follows the
      // registration: no event reaches the stream until that read passes.
      pending: true,
    }
    this.sseClients.set(id, client)

    // S-03 (round 3): the stream is registered; the state of the sessions is
    // read AGAIN right after the registration, so a revoke whose notice landed
    // between the check above and this registration ends the stream at once
    // instead of leaving it to the next sweep.
    //
    // A stream is never re-authenticated: every call registers a stream of its
    // own, with a record and an id of its own, so no attempt can clear the
    // `pending` of another one. The generations the WebSocket attempts carry
    // (#6b round 3, P1 (b)) are not needed here.
    if (!(await this.sessionIsCurrent(decoded))) {
      this.sseClients.delete(id)
      this.endSSEClient(client)
      return null
    }

    // The read that follows the registration passed: the stream is no longer
    // pending and receives the events published from now on.
    client.pending = false

    console.log(`[SSE] Client connected: ${decoded.id} (mode: ${decoded.mode}${decoded.tenantId ? `, tenant: ${decoded.tenantId}` : ''})`)
    return id
  }

  /**
   * Remove an SSE client by ID.
   */
  removeSSEClient(id: string): void {
    this.sseClients.delete(id)
  }

  /** Send data to SSE clients for a specific tenant */
  private sendSSEToTenant(
    tenantId: string,
    entityType: EntityType,
    message: DataChangeEvent,
    branchIds?: string[]
  ): void {
    this.sseClients.forEach((client, id) => {
      if (client.tenantId !== tenantId) return
      // #6b P1 (b): a stream waiting for the read that follows its registration
      // receives no event.
      if (client.pending) return
      if (!this.shouldDeliver(client, entityType, branchIds)) return

      const json = JSON.stringify(this.eventForClient(client, message))
      if (!client.write(`data: ${json}\n\n`)) {
        this.sseClients.delete(id)
      }
    })
  }

  /** Send data to SSE clients for a specific user */
  private sendSSEToUser(userId: string, message: ServerMessage): void {
    const json = JSON.stringify(message)
    this.sseClients.forEach((client, id) => {
      if (client.userId === userId) {
        // #6b P1 (b): a stream waiting for the read that follows its
        // registration receives no event.
        if (client.pending) return
        if (!client.write(`data: ${json}\n\n`)) {
          this.sseClients.delete(id)
        }
      }
    })
  }

  /**
   * Send presence update for collaborative editing
   */
  sendPresence(resource: string, event: PresenceEvent) {
    this.broadcast(resource, event)
  }

  /**
   * Extract client IP address from request, checking trusted proxy headers first
   */
  private getClientIp(req: IncomingMessage): string {
    const fromProxy = resolveClientIp((name) => {
      const value = req.headers[name]
      return Array.isArray(value) ? value.join(',') : value
    })
    return fromProxy || req.socket.remoteAddress || 'unknown'
  }

  /**
   * Handle WebSocket upgrade request (for noServer mode).
   * Enforces per-IP connection limits before upgrading.
   */
  handleUpgrade(req: IncomingMessage, socket: import('net').Socket, head: Buffer) {
    if (!this.wss) return

    const ip = this.getClientIp(req)
    const currentIpCount = this.connectionsByIp.get(ip) || 0

    if (currentIpCount >= MAX_CONNECTIONS_PER_IP) {
      console.warn(`[WebSocket] Connection rejected: IP ${ip} exceeded limit (${currentIpCount}/${MAX_CONNECTIONS_PER_IP})`)
      // Complete the WebSocket handshake then immediately close with a custom
      // close code.  Writing raw HTTP (e.g. 429) on the socket can confuse
      // reverse proxies (Railway/Cloudflare) and corrupt the stream.
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        ws.close(4029, 'Too many connections')
      })
      return
    }

    this.wss.handleUpgrade(req, socket, head, (ws) => {
      this.wss!.emit('connection', ws, req)
    })
  }

  /**
   * Gracefully shutdown the WebSocket server
   */
  shutdown() {
    this.isShuttingDown = true

    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval)
    }

    this.clients.forEach((client, ws) => {
      ws.close(1001, 'Server shutting down')
    })
    this.clients.clear()
    this.connectionsByIp.clear()
    this.connectionsByTenant.clear()
    this.sseClients.clear()

    if (this.wss) {
      this.wss.close()
    }

    console.log('[WebSocket] Server shutdown complete')
  }

  /**
   * Get connected client count (WebSocket + SSE)
   */
  getClientCount(): number {
    return this.clients.size + this.sseClients.size
  }

  /**
   * Get clients for a specific tenant
   */
  getTenantClients(tenantId: string): AuthenticatedClient[] {
    const result: AuthenticatedClient[] = []
    this.clients.forEach((client) => {
      if (client.tenantId === tenantId) {
        result.push(client)
      }
    })
    return result
  }
}

// Singleton instance
export const wsManager = new WebSocketManager()

// Helper function to notify from API routes
export function notifyDataChange(
  tenantId: string,
  entityType: EntityType,
  action: 'created' | 'updated' | 'deleted',
  id: string,
  data?: Record<string, unknown>,
  branchIds?: string[]
) {
  const event: DataChangeEvent = {
    type: entityType,
    action,
    tenantId,
    id,
    data,
    timestamp: Date.now(),
  }
  wsManager.broadcastToTenant(tenantId, entityType, event, branchIds)
}
