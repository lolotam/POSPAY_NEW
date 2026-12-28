// Custom Next.js server with WebSocket support
// Must run before any other Next code so globalThis.AsyncLocalStorage is set
import 'next/dist/server/node-environment'
import 'dotenv/config'
import { randomBytes } from 'crypto'
import { createServer, IncomingMessage, ServerResponse } from 'http'
import type { Socket } from 'net'
import next from 'next'
import { and, eq } from 'drizzle-orm'
import { wsManager } from './src/lib/websocket/server'
import { handleInternalUserScopeChanged } from './src/lib/websocket/internal-user-scope'
import type { EntityType } from './src/lib/websocket/events'
import { logError } from './src/lib/ai/error-logger'
import { isValidInternalSecret } from './src/lib/security/internal-secret'
import { verifyDatabaseLogins } from './src/lib/db/login-checks'
import { withTenant, withoutTenant } from './src/lib/db/tenant-context'
import { systemTenant } from './src/lib/db/system-tenant'
import { hasPermission } from './src/lib/auth/roles'
import { readAccountSessionState } from './src/lib/auth/account-session-version'
import { accountTenants, customRoles, rolePermissionOverrides, insuranceEstimates, users, warehouses, workOrders } from './src/lib/db/schema'
import { emptyScope, loadBranchScope } from './src/lib/branches/scope'
import { allowMobileRequest, handleMobileRequestFailure } from './src/lib/mobile/ingress'

/**
 * Hand the WebSocket manager the two database readers it needs (station 1.9b.ii,
 * B20 and B24). The manager never imports the database itself, so its tests keep
 * using fakes.
 *
 * The scope is read with the loader of the tenant context, inside a tenant
 * transaction of the system: the connection has no session of its own, and the
 * scope belongs to the tenant `users.id` the token names.
 */
function registerConnectionLoaders() {
  wsManager.setScopeLoader(async (tenantId, userId) => {
    return withTenant(systemTenant(tenantId, 'the scope of a live connection'), async (db) => {
      const [person] = await db
        .select({ id: users.id, isActive: users.isActive, role: users.role, customRoleId: users.customRoleId, accountId: users.accountId, sessionVersion: users.sessionVersion })
        .from(users)
        .where(and(eq(users.tenantId, tenantId), eq(users.id, userId)))
        .limit(1)

      if (!person) return { scope: emptyScope(), active: false, sessionVersion: 0 }

      const scope = await loadBranchScope(db, tenantId, person.id)
      if (person.accountId) {
        const [membership] = await db.select({ active: accountTenants.isActive }).from(accountTenants)
          .where(and(eq(accountTenants.tenantId, tenantId), eq(accountTenants.accountId, person.accountId)))
        if (!membership?.active) return { scope: emptyScope(), active: false, sessionVersion: person.sessionVersion }
      }
      const [custom] = person.customRoleId ? await db.select().from(customRoles)
        .where(and(eq(customRoles.tenantId, tenantId), eq(customRoles.id, person.customRoleId))) : []
      const overrides = await db.select().from(rolePermissionOverrides).where(eq(rolePermissionOverrides.tenantId, tenantId))
      function allowed(permission: 'manageRestaurantOrders' | 'takeRestaurantOrders' | 'manageTables') {
        if (person.customRoleId && !custom) return false
        if (!custom && person.role === 'owner') return true
        const role = custom?.baseRole ?? person.role
        const rules = overrides.filter(rule => rule.permissionKey === permission)
        return (custom && rules.find(rule => rule.customRoleId === custom.id)?.isGranted)
          ?? rules.find(rule => rule.role === role)?.isGranted ?? hasPermission(role, permission)
      }
      // The version of the sessions goes with the scope: the manager refuses a
      // connection whose token was minted with another version.
      return { scope, active: person.isActive === true, sessionVersion: person.sessionVersion,
        // The cashier takes the orders of the restaurant: the events of the
        // restaurant reach it, and it never drives the station of the kitchen.
        restaurantAccess: allowed('manageRestaurantOrders') || allowed('takeRestaurantOrders'), tableAccess: allowed('manageTables') }
    })
  })

  // #6b S-03 (round 3): an account-mode connection has no row of a company
  // behind it. It is checked against the account itself and the versions of the
  // sessions of every row linked to it, on the privileged connection (the rows
  // of several companies belong to the answer).
  wsManager.setAccountSessionLoader(async (accountId) => {
    return withoutTenant(async (db) => readAccountSessionState(db, accountId))
  })

  wsManager.setResourceBranchLoader(async (tenantId, type, id) => {
    return withTenant(systemTenant(tenantId, 'the branch of a resource channel'), async (db) => {
      if (type === 'work-order') {
        const [row] = await db
          .select({ branchId: workOrders.branchId })
          .from(workOrders)
          .where(and(eq(workOrders.tenantId, tenantId), eq(workOrders.id, id)))
          .limit(1)
        return row?.branchId ?? null
      }

      // An estimate carries no branch: it reaches one through its warehouse.
      const [row] = await db
        .select({ branchId: warehouses.branchId })
        .from(insuranceEstimates)
        .innerJoin(warehouses, eq(warehouses.id, insuranceEstimates.warehouseId))
        .where(and(eq(insuranceEstimates.tenantId, tenantId), eq(insuranceEstimates.id, id)))
        .limit(1)
      return row?.branchId ?? null
    })
  })
}

// Validate and set default environment variables for Railway
if (!process.env.NEXTAUTH_URL && process.env.RAILWAY_PUBLIC_URL) {
  process.env.NEXTAUTH_URL = process.env.RAILWAY_PUBLIC_URL
  console.log('[Server] Set NEXTAUTH_URL from RAILWAY_PUBLIC_URL:', process.env.NEXTAUTH_URL)
}

if (!process.env.NEXTAUTH_SECRET) {
  if (process.env.NODE_ENV === 'production') {
    console.error('[Server] FATAL: NEXTAUTH_SECRET is required in production')
    process.exit(1)
  }
  // Dev only: a random per-process secret, so no signing key lives in the source. Sessions reset on restart.
  console.warn('[Server] WARNING: NEXTAUTH_SECRET is not set. Using a random secret for this process; sessions will not survive a restart.')
  process.env.NEXTAUTH_SECRET = randomBytes(32).toString('hex')
}

if (!process.env.INTERNAL_API_SECRET) {
  if (process.env.NODE_ENV === 'production') {
    console.error('[Server] FATAL: INTERNAL_API_SECRET is required in production')
    process.exit(1)
  }
  // Dev only: a random per-process secret for internal header calls (tenant lookup, broadcast).
  console.warn('[Server] WARNING: INTERNAL_API_SECRET is not set. Using a random secret for this process.')
  process.env.INTERNAL_API_SECRET = randomBytes(32).toString('hex')
}

if (!process.env.DATABASE_URL) {
  console.error('[Server] ERROR: DATABASE_URL is required')
  process.exit(1)
}

// WSR-004: tenant queries use DATABASE_URL (pospay_tenant), everything else the owner login.
if (
  process.env.NODE_ENV === 'production' &&
  (!process.env.DATABASE_PRIVILEGED_URL || process.env.DATABASE_PRIVILEGED_URL === process.env.DATABASE_URL)
) {
  console.error('[Server] FATAL: DATABASE_PRIVILEGED_URL is required in production and must be a different login from DATABASE_URL')
  process.exit(1)
}

// Global Node handlers: log uncaught errors to AI error logger, then exit (uncaughtException) or continue (unhandledRejection)
process.on('uncaughtException', (err: Error) => {
  logError('uncaughtException', err)
  console.error('[Server] Uncaught exception:', err)
  setTimeout(() => process.exit(1), 2000)
})
process.on('unhandledRejection', (reason: unknown) => {
  const err = reason instanceof Error ? reason : new Error(String(reason))
  logError('unhandledRejection', err)
  console.error('[Server] Unhandled rejection:', err)
})

const dev = process.env.NODE_ENV !== 'production'
// Use 0.0.0.0 to listen on all interfaces (localhost + network)
// Avoid using HOSTNAME env var on Windows as it resolves to computer name
const hostname = '0.0.0.0'
const port = parseInt(process.env.PORT || '3000', 10)

const app = next({ dev, hostname, port })
const handle = app.getRequestHandler()

/**
 * Parse JSON body from request (with size limit to prevent DoS)
 */
const MAX_BODY_SIZE = 1024 * 1024 // 1 MB
function parseJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let body = ''
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_SIZE) {
        req.destroy()
        reject(new Error('Request body too large'))
        return
      }
      body += chunk.toString()
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(body))
      } catch (err) {
        reject(err)
      }
    })
    req.on('error', reject)
  })
}

/**
 * Handle internal broadcast requests from API routes
 */
async function handleInternalBroadcast(
  req: IncomingMessage,
  res: ServerResponse
): Promise<boolean> {
  const url = new URL(req.url || '', `http://${req.headers.host}`)

  // Only handle our internal broadcast endpoints
  if (url.pathname !== '/_internal/broadcast' && url.pathname !== '/_internal/account-broadcast') {
    return false
  }

  // Only accept POST requests
  if (req.method !== 'POST') {
    res.statusCode = 405
    res.end('Method Not Allowed')
    return true
  }

  // Verify it's an internal request with shared secret
  const broadcastHeader = req.headers['x-internal-broadcast']
  if (broadcastHeader !== 'true' && broadcastHeader !== 'account') {
    res.statusCode = 403
    res.end('Forbidden')
    return true
  }

  // Verify shared secret to prevent unauthorized broadcast injection
  if (!isValidInternalSecret(req.headers['x-broadcast-secret'])) {
    res.statusCode = 403
    res.end('Forbidden')
    return true
  }

  try {
    const body = await parseJsonBody(req)

    if (url.pathname === '/_internal/account-broadcast') {
      // Account-level broadcast (user-scoped)
      const { userId, entityType, action, id, data } = body as {
        userId: string
        entityType: EntityType
        action: 'created' | 'updated' | 'deleted'
        id: string
        data?: Record<string, unknown>
      }

      if (!userId || !entityType || !action || !id) {
        res.statusCode = 400
        res.end('Missing required fields')
        return true
      }

      wsManager.broadcastToUser(userId, {
        type: entityType,
        action,
        userId,
        id,
        data,
        timestamp: Date.now(),
      })
    } else {
      // Tenant-level broadcast
      const { tenantId, entityType, action, id, data, branchIds } = body as {
        tenantId: string
        entityType: EntityType
        action: 'created' | 'updated' | 'deleted'
        id: string
        data?: Record<string, unknown>
        branchIds?: string[]
      }

      if (!tenantId || !entityType || !action || !id) {
        res.statusCode = 400
        res.end('Missing required fields')
        return true
      }

      wsManager.broadcastToTenant(
        tenantId,
        entityType,
        {
          type: entityType,
          action,
          tenantId,
          id,
          data,
          timestamp: Date.now(),
        },
        Array.isArray(branchIds) ? branchIds : undefined
      )
    }

    res.statusCode = 200
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ success: true }))
  } catch (err) {
    console.error('[Server] Error handling internal broadcast:', err)
    res.statusCode = 500
    res.end('Internal Server Error')
  }

  return true
}

/**
 * Handle SSE (Server-Sent Events) connections — fallback transport when WebSocket is blocked by proxy.
 * Clients connect to /_events?token=<jwt> and receive a stream of data change events.
 */
async function handleSSE(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url || '', `http://${req.headers.host}`)

  if (url.pathname !== '/_events') return false

  if (req.method === 'OPTIONS') {
    // CORS preflight for SSE
    res.writeHead(204, {
      'Access-Control-Allow-Origin': req.headers.origin || '*',
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET',
      'Access-Control-Allow-Headers': 'Content-Type',
    })
    res.end()
    return true
  }

  if (req.method !== 'GET') {
    res.statusCode = 405
    res.end('Method Not Allowed')
    return true
  }

  const token = url.searchParams.get('token')
  if (!token) {
    res.statusCode = 401
    res.end('Token required')
    return true
  }

  // Write function that catches errors from dead connections
  const writeFn = (data: string): boolean => {
    try {
      return res.write(data)
    } catch {
      return false
    }
  }

  // The end function lets the manager close a stream it must drop (B21).
  const endFn = () => {
    try {
      res.end()
    } catch {
      // The response is already gone.
    }
  }

  const clientId = await wsManager.addSSEClient(token, writeFn, endFn)
  if (!clientId) {
    res.statusCode = 403
    res.end('Invalid token')
    return true
  }

  // Set SSE headers
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no', // Disable Nginx/proxy buffering
    'Access-Control-Allow-Origin': req.headers.origin || '*',
    'Access-Control-Allow-Credentials': 'true',
  })

  // Send initial authenticated event
  res.write(`data: ${JSON.stringify({ type: 'connected', clientId })}\n\n`)

  // Keep-alive comments every 20 seconds to prevent proxy idle timeout
  const keepAlive = setInterval(() => {
    try {
      res.write(':keepalive\n\n')
    } catch {
      clearInterval(keepAlive)
      wsManager.removeSSEClient(clientId)
    }
  }, 20000)

  // Clean up on disconnect
  req.on('close', () => {
    clearInterval(keepAlive)
    wsManager.removeSSEClient(clientId)
  })

  return true
}

app.prepare().then(async () => {
  // WSR-004: refuse to serve when the two database logins are not what they claim to be.
  await verifyDatabaseLogins()

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    // Next can rewrite the request before throwing; mobile exceptions must not reach the web logger.
    const isMobileRequest = req.url?.startsWith('/api/mobile/') === true
    try {
      // The Next matcher excludes APIs, service workers and internal transports.
      if (!allowMobileRequest(req.headers.host, req.url ?? '')) {
        res.writeHead(404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        res.end('{"error":"NOT_FOUND"}')
        return
      }
      if (isMobileRequest) {
        delete req.headers.forwarded
        delete req.headers['x-forwarded-host']
        delete req.headers['x-original-host']
        delete req.headers['x-mobile-mode']
      }

      // Handle SSE connections first (before Next.js)
      if (await handleSSE(req, res)) return

      // Handle the scope change of a live connection (before Next.js)
      if (await handleInternalUserScopeChanged(req, res, { wsManager, parseJsonBody })) return

      // Handle internal broadcast endpoint (before Next.js)
      const handled = await handleInternalBroadcast(req, res)
      if (handled) {
        return
      }

      await handle(req, res)
    } catch (err) {
      if (isMobileRequest) return handleMobileRequestFailure(res)
      const url = req.url ? new URL(req.url, `http://${req.headers.host}`).pathname : undefined
      logError('api-route-handler', err, { path: url })
      console.error('Error handling request:', err)
      res.statusCode = 500
      res.end('Internal Server Error')
    }
  })

  // Initialize WebSocket server for our app (noServer mode)
  wsManager.init()
  registerConnectionLoaders()

  // Get Next.js upgrade handler for HMR WebSocket
  const nextUpgradeHandler = typeof app.getUpgradeHandler === 'function'
    ? app.getUpgradeHandler()
    : null

  console.log('[Server] Next.js upgrade handler available:', !!nextUpgradeHandler)

  // Handle ALL upgrade requests - route to appropriate handler
  server.on('upgrade', (req, socket, head) => {
    if (!allowMobileRequest(req.headers.host, req.url ?? '', true)) {
      socket.destroy()
      return
    }

    const url = new URL(req.url || '', `http://${req.headers.host}`)

    if (url.pathname === '/ws') {
      // Route to our WebSocket server
      wsManager.handleUpgrade(req, socket as Socket, head)
    } else if (nextUpgradeHandler) {
      // Route to Next.js for HMR and other paths
      nextUpgradeHandler(req, socket, head)
    }
  })

  // Graceful shutdown — close WS, HTTP, and DB pools
  let depositSweep: Promise<void> | undefined
  const depositTimer = setInterval(() => {
    if (depositSweep) return
    depositSweep = import('./src/lib/appointments/deposits/work').then(({ sweepDepositWork }) => sweepDepositWork())
      .catch(() => { console.error('[Server] Deposit worker failed') })
      .finally(() => { depositSweep = undefined })
  }, 5000)
  depositTimer.unref()
  const shutdown = () => {
    clearInterval(depositTimer)
    console.log('\nShutting down server...')
    wsManager.shutdown()
    server.close(async () => {
      // Close database pools to release connections
      try {
        await depositSweep
        const { closeAllPools } = await import('./src/lib/db')
        await closeAllPools()
        console.log('Database pools closed')
      } catch {
        // Pool module may not be loaded yet
      }
      console.log('Server closed')
      process.exit(0)
    })
    // Force exit after 10s if graceful shutdown hangs
    setTimeout(() => {
      console.error('Forced shutdown after timeout')
      process.exit(1)
    }, 10000).unref()
  }

  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)

  server.listen(port, hostname, () => {
    console.log(`> Ready on http://${hostname}:${port}`)
    console.log(`> WebSocket server running on ws://${hostname}:${port}/ws`)
  })
}).catch((err) => {
  console.error('Failed to prepare Next.js app:', err)
  process.exit(1)
})
