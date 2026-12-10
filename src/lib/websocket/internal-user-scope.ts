/**
 * The internal endpoint that tells the live connections of a person that its
 * scope changed (station 1.9b.ii, B22).
 *
 * The endpoint is authenticated with `INTERNAL_API_SECRET`, exactly like the
 * broadcast endpoint: only a process of this deployment may move the scope of
 * a live connection.
 *
 * The handler lives in its own module so a test can call it without a
 * server. The module has no side effect at import time.
 */

import type { IncomingMessage, ServerResponse } from 'http'
import { isValidInternalSecret } from '@/lib/security/internal-secret'

/** The live connections the endpoint acts on. */
export interface UserScopeChangedManager {
  /** Closes every live connection of the person. */
  disconnectUser(tenantId: string, userId: string): void
  /** Reloads the scope of every live connection of the person. */
  refreshUserScope(tenantId: string, userId: string): Promise<void>
}

/** What the handler needs besides the request and the answer. */
export interface InternalUserScopeChangedOptions {
  /** The manager that owns the live connections. */
  wsManager: UserScopeChangedManager
  /** Reads the body of the request. */
  parseJsonBody: (req: IncomingMessage) => Promise<Record<string, unknown>>
}

/**
 * Handles a scope change of a person.
 *
 * Returns false when the request is not for this endpoint, so the caller
 * passes it on to the next handler.
 */
export async function handleInternalUserScopeChanged(
  req: IncomingMessage,
  res: ServerResponse,
  options: InternalUserScopeChangedOptions
): Promise<boolean> {
  const url = new URL(req.url || '', `http://${req.headers.host}`)
  if (url.pathname !== '/_internal/user-scope-changed') return false

  if (req.method !== 'POST') {
    res.statusCode = 405
    res.end('Method Not Allowed')
    return true
  }

  if (req.headers['x-internal-broadcast'] !== 'user-scope-changed') {
    res.statusCode = 403
    res.end('Forbidden')
    return true
  }

  if (!isValidInternalSecret(req.headers['x-broadcast-secret'])) {
    res.statusCode = 403
    res.end('Forbidden')
    return true
  }

  try {
    const body = await options.parseJsonBody(req)
    const { tenantId, userId, kind } = body as {
      tenantId?: string
      userId?: string
      kind?: string
    }

    if (!tenantId || !userId || (kind !== 'refresh' && kind !== 'disconnect')) {
      res.statusCode = 400
      res.end('Missing required fields')
      return true
    }

    if (kind === 'disconnect') {
      options.wsManager.disconnectUser(tenantId, userId)
    } else {
      await options.wsManager.refreshUserScope(tenantId, userId)
    }

    res.statusCode = 200
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ success: true }))
  } catch (err) {
    console.error('[Server] Error handling a scope change:', err)
    res.statusCode = 500
    res.end('Internal Server Error')
  }

  return true
}
