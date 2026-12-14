/**
 * The shared authorization of the staff file (station 4.13, T015).
 *
 * Every one of the five person-facing handlers of the station asks the same
 * question in the same way, and the answer of the question is the answer of
 * the route:
 *
 *   1. the person is authenticated and the session carries a company;
 *   2. the company screen is a company screen: a person limited to some
 *      branches is refused BEFORE any protected work, with the refusal of the
 *      product (403 and the reason COMPANY_SCOPE_REQUIRED);
 *   3. the company is available and active;
 *   4. the permission of the station is read FRESH, inside the transaction of
 *      the request, from the state of the company at that instant: no cache,
 *      no default role and no second identity;
 *   5. the module that carries the permission is open for the role of the
 *      person.
 *
 * The mapping of the eight refusals of the fresh read is written ONCE, in
 * this file, and it is exhaustive: a new refusal of the helper does not
 * compile until it has an answer here.
 *
 * Nothing of the helper is changed: the station reads it as it is.
 */

import { NextResponse } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import {
  requireFreshPermission,
  type FreshPermissionRefusalCode,
} from '@/lib/auth/require-fresh-permission'
import type { Permission, UserRole } from '@/lib/auth/roles'
import { moduleAccess, tenants, users } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { StaffDocumentError } from './errors'
import type { StaffDocumentReleaseAuthorizer } from './release'

/** The permission of the station. */
export const STAFF_DOCUMENTS_PERMISSION: Permission = 'manageStaffDocuments'

/** The module that carries the permission of the station. */
export const STAFF_DOCUMENTS_MODULE = 'hr'

/** The stable codes the interface translates. */
export type StaffDocumentRefusalCode =
  | 'UNAUTHORIZED'
  | 'COMPANY_ACCESS_DENIED'
  | 'PERMISSION_NOT_HELD'
  | 'MODULE_DISABLED'
  | 'PERMISSION_UNREADABLE'
  | 'FEATURE_UNAVAILABLE'

/** The answer of the shared authorization. */
export type StaffDocumentAccess =
  | {
      kind: 'granted'
      /** The member of the staff who acts. */
      userId: string
      /** The account of the person, when the session carries one. */
      accountId: string | null
      /** The role the permission was decided on. */
      role: UserRole
    }
  | {
      kind: 'refused'
      /** The status of the answer. */
      status: number
      /** The stable code of the refusal. */
      code: StaffDocumentRefusalCode
    }

/**
 * The mapping of the eight refusals of the fresh read (contracts/list-staff.md).
 *
 * The table is exhaustive over the union of the helper: a refusal that is not
 * mapped does not compile.
 */
const FRESH_PERMISSION_REFUSALS: Record<
  FreshPermissionRefusalCode,
  { status: number; code: StaffDocumentRefusalCode }
> = {
  NO_TENANT_CONTEXT: { status: 503, code: 'PERMISSION_UNREADABLE' },
  NO_ACTIVE_ACTOR: { status: 403, code: 'COMPANY_ACCESS_DENIED' },
  AMBIGUOUS_ACTOR: { status: 403, code: 'COMPANY_ACCESS_DENIED' },
  MEMBERSHIP_MISSING: { status: 403, code: 'COMPANY_ACCESS_DENIED' },
  MEMBERSHIP_INACTIVE: { status: 403, code: 'COMPANY_ACCESS_DENIED' },
  PERMISSION_NOT_HELD: { status: 403, code: 'PERMISSION_NOT_HELD' },
  MODULE_DISABLED: { status: 403, code: 'MODULE_DISABLED' },
  PERMISSION_UNREADABLE: { status: 503, code: 'PERMISSION_UNREADABLE' },
}

/**
 * The answer of one refusal of the fresh read: the status and the stable code
 * of the table of the contract.
 *
 * The function is the ONE place where a refusal of the helper becomes an
 * answer of a route, and it is exhaustive: a refusal that is not mapped does
 * not compile.
 */
export function staffDocumentRefusalFor(
  code: FreshPermissionRefusalCode,
): { status: number; code: StaffDocumentRefusalCode } {
  return FRESH_PERMISSION_REFUSALS[code]
}

/** The answer of the shared authorization when the person may act. */
export interface StaffDocumentActor {
  /**
   * The member of the staff who acts. The helper reads the account as its
   * fallback when the person is not named, and it refuses an account with
   * several rows in the company.
   */
  userId?: string | null
  /** The account of the person, when the session carries one. */
  accountId?: string | null
}

/**
 * Reads the permission of the station inside the transaction of the request.
 *
 * @param tx - The tenant transaction of the request
 * @param context - The company and the person who acts
 * @returns The permission is held, or the typed reason it is refused
 */
export async function authorizeStaffDocuments(
  tx: TenantDb,
  context: { tenantId: string } & StaffDocumentActor,
): Promise<StaffDocumentAccess> {
  const decision = await requireFreshPermission(tx, {
    permission: STAFF_DOCUMENTS_PERMISSION,
    userId: context.userId,
    accountId: context.accountId ?? null,
  })

  if (decision.kind === 'refused') {
    const mapped = FRESH_PERMISSION_REFUSALS[decision.code]
    return { kind: 'refused', status: mapped.status, code: mapped.code }
  }

  // The module that carries the permission: only an explicit row that closes
  // the module for the role of the person refuses the operation. The matrix
  // of the modules reads the role of the row of the person, not the role its
  // custom role is based on.
  const [actor] = context.userId
    ? await tx
        .select({ role: users.role })
        .from(users)
        .where(and(eq(users.tenantId, context.tenantId), eq(users.id, context.userId)))
        .limit(1)
    : []

  if (actor) {
    const [module] = await tx
      .select({ isEnabled: moduleAccess.isEnabled })
      .from(moduleAccess)
      .where(
        and(
          eq(moduleAccess.tenantId, context.tenantId),
          eq(moduleAccess.moduleKey, STAFF_DOCUMENTS_MODULE),
          eq(moduleAccess.role, actor.role),
        ),
      )
      .limit(1)

    if (module && module.isEnabled === false) {
      return { kind: 'refused', status: 403, code: 'MODULE_DISABLED' }
    }
  }

  return {
    kind: 'granted',
    userId: context.userId ?? '',
    accountId: context.accountId ?? null,
    role: decision.role,
  }
}

/**
 * True when the station is available for the company: the staff file is a
 * feature of the salon.
 */
export async function isStaffFileAvailable(
  tx: TenantDb,
  tenantId: string,
): Promise<boolean> {
  const [tenant] = await tx
    .select({ businessType: tenants.businessType, status: tenants.status })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1)

  if (!tenant) return false
  return tenant.businessType === 'salon' && tenant.status === 'active'
}

/**
 * The session that the guard of the station reads.
 */
export interface StaffDocumentsRequestSession {
  user: {
    id: string
    accountId: string | null
    tenantId: string
  }
}

/**
 * The answer of the guard of the station: the person may act, or the refusal
 * that the route returns as it is.
 */
export type StaffDocumentsGuard =
  | { ok: true; userId: string }
  | { ok: false; response: NextResponse }

/**
 * The guard that every one of the five handlers of the station calls.
 *
 * The order of the guard is the order of the contract: the company has to be
 * available and active, the permission of the station is read FRESH inside the
 * transaction of the request, and the station has to be available for the
 * company.
 *
 * @param tx - The tenant transaction of the request
 * @param session - The session of the request
 */
export async function guardStaffDocumentsRequest(
  tx: TenantDb,
  session: StaffDocumentsRequestSession,
): Promise<StaffDocumentsGuard> {
  const tenantId = session.user.tenantId

  const [tenant] = await tx
    .select({ status: tenants.status })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1)

  if (!tenant || tenant.status !== 'active') {
    return {
      ok: false,
      response: staffDocumentRefusalResponse({
        status: 403,
        code: 'COMPANY_ACCESS_DENIED',
      }),
    }
  }

  const access = await authorizeStaffDocuments(tx, {
    tenantId,
    userId: session.user.id,
    accountId: session.user.accountId,
  })

  if (access.kind === 'refused') {
    return { ok: false, response: staffDocumentRefusalResponse(access) }
  }

  const available = await isStaffFileAvailable(tx, tenantId)
  if (!available) {
    return {
      ok: false,
      response: staffDocumentRefusalResponse({
        status: 403,
        code: 'FEATURE_UNAVAILABLE',
      }),
    }
  }

  return { ok: true, userId: access.userId }
}

/**
 * The authorizer of the rows of the general files that a revision releases
 * (station 4.13, T086).
 *
 * The station asks the same two questions about every row of the release:
 * the screen of the company, and the fresh permission of the station. The
 * association of the row with the revision is asked by the seam itself.
 *
 * The authorizer is built INSIDE the transaction of the request: the fresh
 * read of the permission answers from the state of the company at that
 * instant, and a refusal is a refusal of the permission, never a foreign
 * dependency.
 *
 * @param tx - The tenant transaction of the request
 * @param session - The session of the request
 */
export function staffDocumentReleaseAuthorizer(
  tx: TenantDb,
  session: StaffDocumentsRequestSession,
): StaffDocumentReleaseAuthorizer {
  return async () => {
    requireCompanyScreen(scopeOf(session))

    const access = await authorizeStaffDocuments(tx, {
      tenantId: session.user.tenantId,
      userId: session.user.id,
      accountId: session.user.accountId,
    })

    if (access.kind === 'refused') {
      throw new StaffDocumentError(
        access.code,
        access.status,
        'The operation is not available.',
      )
    }
  }
}

/** The headers every answer of the station carries. */
export const STAFF_DOCUMENT_NO_STORE_HEADERS = {
  'Cache-Control': 'private, no-store',
} as const

/**
 * The answer of a refusal of the permission: the common envelope of the
 * station, with the stable code the interface translates.
 */
export function staffDocumentRefusalResponse(access: {
  status: number
  code: StaffDocumentRefusalCode
}): NextResponse {
  return NextResponse.json(
    { error: 'The operation is not available.', code: access.code },
    { status: access.status, headers: STAFF_DOCUMENT_NO_STORE_HEADERS },
  )
}

/**
 * The answer of a refusal of the scope: the envelope of the product keeps its
 * own property, and no other refusal uses it.
 */
export function staffDocumentScopeResponse(): NextResponse {
  return NextResponse.json(
    { error: 'This screen is only available to company-wide users.', reason: 'COMPANY_SCOPE_REQUIRED' },
    { status: 403, headers: STAFF_DOCUMENT_NO_STORE_HEADERS },
  )
}

/**
 * The answer of a request without a session.
 */
export function staffDocumentUnauthorizedResponse(): NextResponse {
  return NextResponse.json(
    { error: 'Unauthorized', code: 'UNAUTHORIZED' },
    { status: 401, headers: STAFF_DOCUMENT_NO_STORE_HEADERS },
  )
}
