import { NextResponse } from 'next/server'
import { requireFreshPermission, type FreshPermissionRequest } from '@/lib/auth/require-fresh-permission'
import type { TenantDb } from '@/lib/db/tenant-context'
import { isUomError } from '@/lib/uom/errors'
import { errorResponse } from '@/lib/errors/response'
import { isErrorCode } from '@/lib/errors/catalogue'
import type { CompanySession } from '@/lib/auth'
import { and, eq } from 'drizzle-orm'
import { users } from '@/lib/db/schema'
import { compareMoneyExact } from '@/lib/money'

const decisions = {
  ON_ACCOUNT_NEEDS_CUSTOMER:400, CREDIT_REASON_REQUIRED:400, INVALID_CUSTOMER_POLICY:400,
  INVALID_CUSTOMER_TAG:400, INVALID_CUSTOMER_OPERATION:400, INVALID_ORDER_COVERAGE:400,
  CUSTOMER_CREDIT_FORBIDDEN:403, CUSTOMER_TAG_FORBIDDEN:403, CUSTOMER_REFERENCE_NOT_FOUND:404,
  CUSTOMER_SOURCE_MISMATCH:409, CUSTOMER_SOURCE_STALE:409, CUSTOMER_POLICY_STALE:409,
  CUSTOMER_REQUEST_CONFLICT:409, CUSTOMER_FULLY_BLOCKED:409, CUSTOMER_CREDIT_BLOCKED:409,
  CUSTOMER_BLOCK_REVIEW:409, CREDIT_LIMIT_EXCEEDED:409, CUSTOMER_TAG_EXISTS:409,
  ORDER_FULFILMENT_REQUIRED:409, CUSTOMER_POLICY_ACTIVE:409, CUSTOMER_OPEN_ORDER:409,
  VEHICLE_PAYMENT_UNVERIFIED:409, CREDIT_MISMATCH:409, CUSTOMER_COMMIT_FAILED:500, GL_POSTING_FAILED:500,
} as const

type Code = keyof typeof decisions
export class CustomerError extends Error {
  constructor(readonly code:Code) { super(code) }
}
class GuestError extends Error {}

export function customerDecision(e:unknown) {
  if (e instanceof GuestError) return { status:400, body:{ error:e.message } }
  if (isUomError(e)) return { status:e.status, body:{error:e.message,code:e.code} }
  if (e instanceof CustomerError) return { status:decisions[e.code], body:{error:e.code,code:e.code} }
}

const refusalMessages: Record<Code,string> = {
  ON_ACCOUNT_NEEDS_CUSTOMER: 'A customer must be selected for this sale.',
  CREDIT_REASON_REQUIRED: 'A reason is required to change the customer credit policy.',
  INVALID_CUSTOMER_POLICY: 'The customer credit policy is invalid.',
  INVALID_CUSTOMER_TAG: 'The customer tag is invalid.',
  INVALID_CUSTOMER_OPERATION: 'The customer operation is invalid.',
  INVALID_ORDER_COVERAGE: 'The order prepayment coverage is invalid.',
  CUSTOMER_CREDIT_FORBIDDEN: 'You are not allowed to change the customer credit policy.',
  CUSTOMER_TAG_FORBIDDEN: 'You are not allowed to manage customer tags.',
  CUSTOMER_REFERENCE_NOT_FOUND: 'The referenced record was not found.',
  CUSTOMER_SOURCE_MISMATCH: 'The customer does not match the source document.',
  CUSTOMER_SOURCE_STALE: 'The source document changed or is no longer available.',
  CUSTOMER_POLICY_STALE: 'The customer credit policy changed. Reload and try again.',
  CUSTOMER_REQUEST_CONFLICT: 'This request key was already used for a different request.',
  CUSTOMER_FULLY_BLOCKED: 'This customer is fully blocked from new trade.',
  CUSTOMER_CREDIT_BLOCKED: 'This customer is blocked from new credit.',
  CUSTOMER_BLOCK_REVIEW: 'This work is under customer block review.',
  CREDIT_LIMIT_EXCEEDED: "This sale would exceed the customer's credit limit.",
  CUSTOMER_TAG_EXISTS: 'A customer tag with this name already exists.',
  ORDER_FULFILMENT_REQUIRED: 'The order cannot be fulfilled in its current state.',
  CUSTOMER_POLICY_ACTIVE: 'The customer has an active credit block.',
  CUSTOMER_OPEN_ORDER: 'The customer has an open order.',
  VEHICLE_PAYMENT_UNVERIFIED: 'The vehicle payment could not be verified.',
  CREDIT_MISMATCH: 'The credit allocation does not match.',
  CUSTOMER_COMMIT_FAILED: 'The customer operation could not be saved.',
  GL_POSTING_FAILED: 'The payment could not be posted to the ledger, so nothing was saved. Please try again.',
}

export function customerRefusal(request:Request, e:unknown) {
  const d = customerDecision(e)
  if (!d) return
  const headers = { 'Cache-Control':'private, no-store' }
  if (e instanceof CustomerError) {
    return errorResponse(request,{ error:refusalMessages[e.code],code:e.code },
      { status:d.status,issue:{ code:e.code },headers })
  }
  if (isUomError(e)) {
    return errorResponse(request,d.body,
      { status:d.status,...(isErrorCode(e.code) ? { issue:{ code:e.code } } : {}),headers })
  }
  return NextResponse.json(d.body,{status:d.status,headers})
}

export function checkBuyer(customerId:string|null|undefined, deferred:boolean,
  kind:'account'|'legacy'|'split'|'partial'|'source', supplied?:string|null) {
  if (supplied && supplied !== customerId) throw new CustomerError('CUSTOMER_SOURCE_MISMATCH')
  if (customerId || !deferred) return
  if (kind === 'legacy') throw new GuestError('A customer must be selected for credit sales')
  if (kind === 'split') throw new GuestError('SPLIT_CUSTOMER_REQUIRED')
  throw new CustomerError('ON_ACCOUNT_NEEDS_CUSTOMER')
}

export function protectedPolicyFields(raw:unknown, mapping:Record<string,string> = {}) {
  const keys = raw && typeof raw === 'object' ? Object.keys(raw) : []
  return [...keys,...Object.keys(mapping),...Object.values(mapping)].some(key =>
    /^(creditlimit|blockstatus|displayreason|policyversion|creditoverride|overridecreditlimit)$/
      .test(String(key).normalize('NFKC').replace(/[\s_-]/g,'').toLowerCase()))
}

export async function refuseProfilePolicy(request:Request) {
  const raw:unknown = await request.clone().json().catch(() => null)
  if (protectedPolicyFields(raw)) return customerRefusal(request,new CustomerError('CUSTOMER_CREDIT_FORBIDDEN'))
}

/** Bind account-backed sessions to a tenant user without provisioning.
 * A local id must match that exact user. Legacy sessions only carry an
 * account id, so count inactive candidates too before accepting a match. */
export async function policyActorId(db: TenantDb, session: CompanySession): Promise<string> {
  const { tenantId, id, accountId } = session.user
  if (!accountId) return id
  const candidates = await db.select({ id: users.id, active: users.isActive })
    .from(users)
    .where(and(
      eq(users.tenantId, tenantId),
      eq(users.accountId, accountId),
      id === accountId ? undefined : eq(users.id, id),
    ))
    .limit(2)
  if (candidates.length !== 1 || !candidates[0].active) {
    throw new CustomerError('CUSTOMER_CREDIT_FORBIDDEN')
  }
  return candidates[0].id
}

export async function requireCustomerAuthority(db:TenantDb, actor:Omit<FreshPermissionRequest,'permission'>,
  action:'policy'|'createTag'|'linkTag'|'readTags') {
  const granted = async (permission:FreshPermissionRequest['permission']) =>
    (await requireFreshPermission(db,{...actor,permission})).kind === 'granted'
  if (action === 'policy') {
    if (!await granted('manageCustomerCredit')) throw new CustomerError('CUSTOMER_CREDIT_FORBIDDEN')
  } else if (!(action !== 'linkTag' && await granted('manageSettings')) &&
             !(action !== 'createTag' && await granted('manageCustomers'))) {
    throw new CustomerError('CUSTOMER_TAG_FORBIDDEN')
  }
}

export function policyView(p:{creditLimit:string|null;blockStatus:string;displayReason:string|null;policyVersion:string}) {
  const {creditLimit,blockStatus,displayReason,policyVersion} = p
  return {creditLimit,blockStatus,displayReason,policyVersion}
}

// Station 6.8 (031 T018 / 035 T083–T085): the pure policy-transition core.
// The four-field snapshot domain is fixed by `customer_policy_valid` in the
// immutable migration 0188: a decimal-string limit (or jsonb null for
// unlimited), the two block codes, the two approved display codes and a
// decimal-string version that steps by one per committed change.

export type PolicyBlockStatus = 'active' | 'full' | 'credit_only'
export type PolicyDisplayReason = 'contact_management' | 'payment_review' | null

export type PolicySnapshot = {
  creditLimit: string | null
  blockStatus: PolicyBlockStatus
  displayReason: PolicyDisplayReason
  policyVersion: string
}

export type PolicyPatchInput = {
  expectedVersion: string
  reason: string
  creditLimit?: string | null
  blockStatus?: PolicyBlockStatus
  displayReason?: Exclude<PolicyDisplayReason, null> | null
}

/** The stored limit text: at most 11 integer digits at scale three, exactly
 * the domain `customer_policy_valid` accepts for the event snapshots. */
export const POLICY_LIMIT_PATTERN = /^[0-9]{1,11}\.[0-9]{3}$/

/** Builds the `before` snapshot from the locked customer row. The numeric
 * column already arrives as the exact scale-three text of the company. */
export function policySnapshotFrom(row: {
  creditLimit: string | null
  blockStatus: PolicyBlockStatus
  displayReason: string | null
  policyVersion: string
}): PolicySnapshot {
  if (row.displayReason !== null && row.displayReason !== 'contact_management' && row.displayReason !== 'payment_review') {
    throw new CustomerError('CUSTOMER_COMMIT_FAILED')
  }
  return {
    creditLimit: row.creditLimit,
    blockStatus: row.blockStatus,
    displayReason: row.displayReason ?? null,
    policyVersion: String(row.policyVersion),
  }
}

export function nextPolicyVersion(current: string): string {
  return (BigInt(current) + BigInt(1)).toString()
}

/** The resulting snapshot of one validated patch. The schema already enforces
 * the limit-XOR-block combination, so exactly one branch applies. */
export function nextPolicySnapshot(before: PolicySnapshot, input: PolicyPatchInput): PolicySnapshot {
  const policyVersion = nextPolicyVersion(before.policyVersion)
  if (input.creditLimit !== undefined) {
    return {
      creditLimit: input.creditLimit,
      blockStatus: before.blockStatus,
      displayReason: before.displayReason,
      policyVersion,
    }
  }
  return {
    creditLimit: before.creditLimit,
    blockStatus: input.blockStatus as PolicyBlockStatus,
    displayReason: (input.displayReason ?? null) as PolicyDisplayReason,
    policyVersion,
  }
}

/** True when the validated patch would not change any policy field. This is
 * checked before the stale-version comparison on every fresh key (AC-10a,
 * AC-14a): a no-op is 400 INVALID_CUSTOMER_POLICY even against an old version. */
export function policyChangeIsNoOp(before: PolicySnapshot, input: PolicyPatchInput): boolean {
  if (input.creditLimit !== undefined) {
    if (input.creditLimit === null) return before.creditLimit === null
    return before.creditLimit !== null && compareMoneyExact(input.creditLimit, before.creditLimit) === 0
  }
  return input.blockStatus === before.blockStatus &&
    (input.displayReason ?? null) === before.displayReason
}

/** The durable replay binding of data-model.md `PolicyEvent.requestKey`: the
 * stored event replays only when the target customer, the trimmed reason, the
 * expected version pinned by its `before` snapshot and the requested resulting
 * fields all match. Any mismatch is 409 CUSTOMER_REQUEST_CONFLICT, including a
 * reused key aimed at another customer. */
export function policyRequestMatchesEvent(
  event: { customerId: string; reason: string; before: unknown; after: unknown },
  input: PolicyPatchInput & { customerId: string },
): boolean {
  if (event.customerId !== input.customerId || event.reason !== input.reason) return false
  const before = event.before as Partial<PolicySnapshot> | null
  const after = event.after as Partial<PolicySnapshot> | null
  if (!before || !after || typeof before.policyVersion !== 'string') return false
  if (before.policyVersion !== input.expectedVersion) return false
  // A retry must request the same change, even if the other policy fields
  // already had the requested values. The writer rejects no-op events.
  const changedLimit = before.creditLimit !== after.creditLimit
  if (changedLimit !== (input.creditLimit !== undefined)) return false
  if (input.creditLimit !== undefined) {
    return 'creditLimit' in after && (after.creditLimit ?? null) === (input.creditLimit ?? null)
  }
  return 'blockStatus' in after && after.blockStatus === input.blockStatus &&
    (after.displayReason ?? null) === (input.displayReason ?? null)
}

/** Return the reduced limit, preserving exact legacy storage precision.
 * Unlimited to finite counts as a reduction. Clearing or raising never does. */
export function reducedCreditLimit(before: PolicySnapshot, after: PolicySnapshot): string | null {
  const limit = after.creditLimit
  if (limit === null) return null
  return before.creditLimit === null || compareMoneyExact(limit, before.creditLimit) < 0
    ? limit
    : null
}

/** The immutable stored 200 body of one event: the resulting policy plus the
 * original warning or its absence. Replay returns this verbatim. */
export function policyEventResponse(after: PolicySnapshot, warning: boolean):
  PolicySnapshot & { warning?: string } {
  if (!warning) return after
  return { ...after, warning: 'CREDIT_EXPOSURE_ABOVE_LIMIT' }
}

/** Marks a response as private, no-store. Every surface of this station
 * carries company money aggregates or private reasons, so even the validation
 * and scope refusals set the header explicitly. */
export function withNoStore(response: NextResponse): NextResponse {
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}
