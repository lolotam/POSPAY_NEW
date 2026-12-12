/**
 * Station 4.6, T011: the tenant-scoped operation guards and the replay
 * integration of the salon commission statement
 * (specs/003-salon-commission-statement/contracts/api.md sections 1 and 2).
 *
 * Every operation of the station runs inside the tenant transaction of its
 * route, after the route refused a branch-limited person with
 * `requireCompanyScreen`. This module answers the second question, with the
 * CURRENT state of the company and never with the state of an earlier request:
 *
 *   - the effective permission of the surface (`src/lib/auth/roles.ts`);
 *   - the account membership of the actor (`src/lib/idempotency/server.ts`);
 *   - the authorization of a replay, before the stored answer is released.
 *
 * A membership that was revoked refuses the operation itself, so a stored
 * response is never handed to a person who lost the access.
 */

import { NextResponse } from 'next/server'
import type { CompanySession } from '@/lib/auth'
import { requirePermission, type Permission } from '@/lib/auth/roles'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import {
  resolveMembership,
  type AuthorizeReplay,
  type IdempotencyReservation,
} from '@/lib/idempotency/server'
import type { TenantDb } from '@/lib/db/tenant-context'

/** The surfaces of the station and the permission each one needs. */
export const SALON_STATEMENT_PERMISSIONS = {
  management: 'manageCommissions',
  settlement: 'manageAccounting',
} as const satisfies Record<string, Permission>

export type SalonStatementSurface = keyof typeof SALON_STATEMENT_PERMISSIONS

/** The permission a surface needs. */
export function salonStatementPermission(surface: SalonStatementSurface): Permission {
  return SALON_STATEMENT_PERMISSIONS[surface]
}

/** The handle the guards read through: the transaction of the route. */
export type SalonStatementGuardDb = Pick<TenantDb, 'select'>

/** The actor of an operation, as the replay store keys it. */
export interface SalonStatementActor {
  /** The tenant user of the actor. */
  userId: string
  /** The account membership of the actor, or null for a local user. */
  membershipId: string | null
  /** False when the membership was revoked: the operation is refused. */
  membershipActive: boolean
}

export type SalonStatementAuthorization =
  | { refusal: NextResponse; actor: null }
  | { refusal: null; actor: SalonStatementActor }

/**
 * The refusal of an actor who does not hold the effective permission of the
 * surface (contracts/api.md section 11: 403 FORBIDDEN). The explanation says
 * what the person has to do, and never says what the operation would have
 * done (FR-047).
 */
function permissionRefusal(surface: SalonStatementSurface): NextResponse {
  const error =
    surface === 'settlement'
      ? 'This operation needs the Manage Accounting permission. Ask an administrator of the company to grant it.'
      : 'This operation needs the Manage Commissions permission. Ask an administrator of the company to grant it.'
  return NextResponse.json({ error, code: 'FORBIDDEN' }, { status: 403 })
}

/**
 * The refusal of an actor whose membership is no longer active. The error
 * table names one code for both refusals, so the answer carries FORBIDDEN too
 * and explains the corrective action.
 */
function membershipRefusal(): NextResponse {
  return NextResponse.json(
    {
      error:
        'Your access to this company is no longer active. Ask an administrator of the company to restore it.',
      code: 'FORBIDDEN',
    },
    { status: 403 },
  )
}

/**
 * The refusal of the shared permission helper, with the code of the station.
 * A 401 of the helper stays what it is: there is no session at all.
 */
function permissionErrorOf(
  session: CompanySession,
  surface: SalonStatementSurface,
): NextResponse | null {
  const permissionError = requirePermission(session, salonStatementPermission(surface))
  if (!permissionError) return null
  return permissionError.status === 403 ? permissionRefusal(surface) : permissionError
}

/**
 * Authorizes one operation of the station against the current state of the
 * company. Runs inside the tenant transaction of the route, after the company
 * screen guard, and before anything is read or written.
 *
 * @param session - The company session of the actor
 * @param db - The tenant handle of the request
 * @param surface - The surface the route belongs to
 * @param userId - The tenant user of the actor (resolveUserIdRequired)
 */
export async function authorizeSalonStatementOperation(
  session: CompanySession,
  db: SalonStatementGuardDb,
  surface: SalonStatementSurface,
  userId: string,
): Promise<SalonStatementAuthorization> {
  const permissionError = permissionErrorOf(session, surface)
  if (permissionError) return { refusal: permissionError, actor: null }

  const membership = await resolveMembership(db, session.user.accountId, session.user.tenantId)
  if (membership && !membership.isActive) {
    return { refusal: membershipRefusal(), actor: null }
  }

  return {
    refusal: null,
    actor: {
      userId,
      membershipId: membership?.id ?? null,
      membershipActive: membership?.isActive ?? true,
    },
  }
}

/** The reservation of the idempotency key of a statement write. */
export function salonStatementReservation(input: {
  tenantId: string
  key: string
  scope: string
  actor: SalonStatementActor
  routeResources: Record<string, unknown>
  requestHash: string
}): IdempotencyReservation {
  return {
    tenantId: input.tenantId,
    scope: input.scope,
    key: input.key,
    userId: input.actor.userId,
    membershipId: input.actor.membershipId,
    membershipActive: input.actor.membershipActive,
    routeResources: input.routeResources,
    requestHash: input.requestHash,
  }
}

/**
 * Re-authorizes a replay before the stored answer is released.
 *
 * The stored response is written by the request that owned the key; the person
 * who asks for it now may have lost the permission, the company-wide scope or
 * the membership since then. The refusal answers without a single byte of the
 * cached body (contracts/api.md section 2).
 */
export function salonStatementReplayGuard(
  session: CompanySession,
  db: SalonStatementGuardDb,
  surface: SalonStatementSurface,
): AuthorizeReplay {
  return async () => {
    const permissionError = permissionErrorOf(session, surface)
    if (permissionError) return permissionError

    try {
      requireCompanyScreen(scopeOf(session))
    } catch (error) {
      const refusal = hierarchyErrorResponse(error)
      if (refusal) return refusal
      throw error
    }

    const membership = await resolveMembership(db, session.user.accountId, session.user.tenantId)
    if (membership && !membership.isActive) return membershipRefusal()

    return null
  }
}
