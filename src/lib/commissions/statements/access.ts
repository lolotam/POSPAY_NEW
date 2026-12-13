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
import { and, eq } from 'drizzle-orm'
import type { CompanySession } from '@/lib/auth'
import { users } from '@/lib/db/schema'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import type { Permission } from '@/lib/auth/roles'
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

/**
 * The handle the guards read through: the transaction of the route. The
 * effective permission of the actor is read from the row of the person in
 * the company, so the handle is the whole tenant transaction.
 */
export type SalonStatementGuardDb = TenantDb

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
 * The refusal of an account that names SEVERAL people of the company.
 *
 * The role of the person is not decided when the account of the session has
 * several rows in the company, and the refusal says so with its own code:
 * AMBIGUOUS_ACTOR is the code the helper of the fresh permission answers
 * with, and the caller of the helper must not hide it behind FORBIDDEN.
 */
function ambiguousActorRefusal(): NextResponse {
  return NextResponse.json(
    {
      error:
        'This account has several people in the company, so the role of the person is not decided. Ask an administrator of the company to fix it.',
      code: 'AMBIGUOUS_ACTOR',
    },
    { status: 403 },
  )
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
 * The refusal of a person who does not hold the effective permission of the
 * surface, read from the row of the person in the company AND from the
 * permissions of the company themselves.
 *
 * The session carries the role the token was signed with, and that role can
 * be older than the role of the person (QA-021): an accountant who moved to
 * a role without manageAccounting keeps an open session and would
 * otherwise keep the permission of the token. The row of the company is the
 * truth, and it is read inside the transaction of the request, the way the
 * guard of the users and of the custom roles of the repository reads it
 * (the approach of the payments of station B8).
 *
 * The permission of the role is read from the DATABASE as well, with no
 * cache: the cache of the permissions answers for up to five minutes, so a
 * company that revoked the permission of a role would keep it in the hands of
 * its actors for the rest of that time, and an operation that approves or
 * settles money may not wait for a cache. The helper answers a typed
 * refusal, and a read that fails refuses the operation: the guard never
 * admits an operation it could not check (fail closed).
 *
 * A person who is not an active user of the company holds nothing at all.
 */
async function effectivePermissionRefusal(
  db: SalonStatementGuardDb,
  session: CompanySession,
  surface: SalonStatementSurface,
  actorId: string | null,
): Promise<NextResponse | null> {
  const decision = await requireFreshPermission(db, {
    permission: salonStatementPermission(surface),
    // The RESOLVED row of the person is what the helper reads; the account
    // of the session is the fallback of a session that names no row of the
    // company.
    userId: actorId,
    accountId: session.user.accountId ?? null,
  })

  return decision.kind === 'granted' ? null : permissionRefusal(surface)
}

/**
 * The row of the person in the company, read inside the transaction of the
 * request.
 *
 * The id of the session is the row of the person when the company has a row
 * with that id. It is not always: a session of the account portal carries the
 * id of the ACCOUNT, and the row of the person is then found through the
 * account (P1-1 of the fourth review).
 *
 * An account that names SEVERAL rows of the company leaves the role of the
 * person undecided, and every row counts, active or not. The refusal is
 * AMBIGUOUS_ACTOR, the code of the helper of the fresh permission, and it
 * is answered BEFORE the row a caller resolved on its own: the resolver of
 * the application takes the FIRST row of the account it finds, and the row it
 * takes must never decide the role of the person (P3 of the review of PR
 * 168).
 *
 * @param db - The tenant handle of the request
 * @param session - The company session of the actor
 * @param given - The row of the person a caller resolved on its own
 */
async function resolveActorId(
  db: SalonStatementGuardDb,
  session: CompanySession,
  given?: string | null,
): Promise<ActorResolution> {
  const tenantId = session.user.tenantId
  const accountId = session.user.accountId

  // The rows of the account of the session, in this company.
  const accountRows = accountId
    ? await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.tenantId, tenantId), eq(users.accountId, accountId)))
    : []

  // The id of the session is the row of the person when the company has a
  // row with that id: the person is named, and the account of the session is
  // never a second chance for a row that does not exist.
  const [sessionRow] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.id, session.user.id)))
    .limit(1)

  if (!sessionRow && accountRows.length > 1) {
    return { kind: 'ambiguous' }
  }

  const candidates = [...new Set([given, session.user.id].filter((value): value is string => Boolean(value)))]
  for (const candidate of candidates) {
    const [row] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.id, candidate)))
      .limit(1)
    if (row) return { kind: 'resolved', id: row.id }
  }

  // The account that names exactly one row of the company: that row is the
  // person. An account that names none has no person at all.
  if (accountRows.length === 1) return { kind: 'resolved', id: accountRows[0].id }
  return { kind: 'unknown' }
}

/** The row of the person, or the reason there is none. */
type ActorResolution =
  | { kind: 'resolved'; id: string }
  | { kind: 'ambiguous' }
  | { kind: 'unknown' }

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
  userId?: string | null,
): Promise<SalonStatementAuthorization> {
  // The row of the person is resolved inside this transaction: the session
  // may carry the id of the ACCOUNT, and the row of the person is then found
  // through the account (P1-1 of the fourth review).
  const resolution = await resolveActorId(db, session, userId)
  if (resolution.kind === 'ambiguous') {
    // The account of the session names several people of the company: the
    // role of the person is not decided, and the operation is refused with
    // its own code.
    return { refusal: ambiguousActorRefusal(), actor: null }
  }
  if (resolution.kind === 'unknown') {
    // The helper refuses a person it cannot name; this is the second lock on
    // the same door.
    return { refusal: permissionRefusal(surface), actor: null }
  }
  const actorId = resolution.id

  // The effective permission is read from the database, inside this
  // transaction, before anything is read or written.
  const permissionError = await effectivePermissionRefusal(db, session, surface, actorId)
  if (permissionError) return { refusal: permissionError, actor: null }

  const membership = await resolveMembership(db, session.user.accountId, session.user.tenantId)
  // A membership that was DELETED (no row at all) refuses the operation as
  // well: the helper read the membership in the same snapshot (P1-2 of the
  // fourth review), and this check is the second lock on the same door.
  if (session.user.accountId && !membership) {
    return { refusal: membershipRefusal(), actor: null }
  }
  if (membership && !membership.isActive) {
    return { refusal: membershipRefusal(), actor: null }
  }

  return {
    refusal: null,
    actor: {
      userId: actorId,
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
    // The row of the person is resolved again: the person who asks for the
    // stored answer may be a session of the account (P1-1 of the fourth
    // review).
    const resolution = await resolveActorId(db, session)
    if (resolution.kind === 'ambiguous') return ambiguousActorRefusal()
    if (resolution.kind === 'unknown') return permissionRefusal(surface)
    const actorId = resolution.id

    // The effective permission is read again, from the database, before the
    // stored answer is released to the person who asks for it now.
    const permissionError = await effectivePermissionRefusal(db, session, surface, actorId)
    if (permissionError) return permissionError

    try {
      requireCompanyScreen(scopeOf(session))
    } catch (error) {
      const refusal = hierarchyErrorResponse(error)
      if (refusal) return refusal
      throw error
    }

    const membership = await resolveMembership(db, session.user.accountId, session.user.tenantId)
    if (session.user.accountId && !membership) return membershipRefusal()
    if (membership && !membership.isActive) return membershipRefusal()

    return null
  }
}
