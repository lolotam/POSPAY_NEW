import { NextResponse } from 'next/server'
import { requireFreshPermission, type FreshPermissionRequest } from '@/lib/auth/require-fresh-permission'
import type { TenantDb } from '@/lib/db/tenant-context'
import { isUomError } from '@/lib/uom/errors'
import { errorResponse } from '@/lib/errors/response'
import { isErrorCode } from '@/lib/errors/catalogue'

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
