import type { TenantContext } from './tenant-context'

/**
 * The system tenant context (station 1.9, K1).
 *
 * A tenant transaction runs either for a person (a company session) or for the system
 * itself: the audit runner, the notification renderer, the cron-style routes, the
 * setup and activation paths, the invite paths and the scripts. Those paths have no
 * branch scope of a person, so they read every branch of the tenant.
 *
 * The value is explicit on purpose: `withTenant` takes no bare tenant id any more,
 * so every call site states whether it acts for a person or for the system, and the
 * local ESLint rule keeps the system context out of the ordinary routes.
 */

/** A tenant transaction that runs for the system, not for a person of the company. */
export interface SystemTenant {
  readonly kind: 'system'
  /** The tenant the transaction runs in. */
  readonly tenantId: string
  /** Why the system acts here; it travels with the context for the logs and the review. */
  readonly reason: string
}

/**
 * The system tenant context of one tenant.
 *
 * @param tenantId - The tenant the transaction runs in
 * @param reason - A short sentence naming the system path (audit, cron, invite, ...)
 */
export function systemTenant(tenantId: string, reason: string): SystemTenant {
  return { kind: 'system', tenantId, reason }
}

/** True when the context is a system tenant. */
export function isSystemTenant(ctx: unknown): ctx is SystemTenant {
  return (
    typeof ctx === 'object' &&
    ctx !== null &&
    (ctx as { kind?: unknown }).kind === 'system' &&
    typeof (ctx as { tenantId?: unknown }).tenantId === 'string'
  )
}

/** The explicit tenant of a user session or system job. */
export function tenantIdOf(ctx: TenantContext): string {
  return isSystemTenant(ctx) ? ctx.tenantId : ctx.user.tenantId
}
