import { NextRequest, NextResponse } from 'next/server'
import { allowMobileRequest } from '@/lib/mobile/ingress'

export const MOBILE_SESSION_PATH = '/api/mobile/session'
export const MOBILE_BRANCH_PATH = '/api/mobile/branch'
export const MOBILE_POS_PATH = '/api/mobile/pos'
export const MOBILE_POS_OPEN_PATH = '/api/mobile/pos/open'
export const MOBILE_POS_SALE_PATH = '/api/mobile/pos/sale'
export const MOBILE_POS_CLOSE_PATH = '/api/mobile/pos/close'
export const MOBILE_POS_LOOKUP_PATH = '/api/mobile/pos/lookup'
export const MOBILE_RESTAURANT_PATH = '/api/mobile/restaurant'
export const MOBILE_SERVICES_PATH = '/api/mobile/services'
export const MOBILE_MANAGEMENT_PATH = '/api/mobile/management'
export const MOBILE_CUSTOMER_STATEMENT_BASE = '/api/mobile/customers'
export const MOBILE_DRAFTS_BIND_PATH = '/api/mobile/drafts/bind'
export const MOBILE_OPERATIONS_PATH = '/api/mobile/operations'
export const MOBILE_RETURNS_PREVIEW_PATH = '/api/mobile/returns/preview'
export const MOBILE_RETURNS_CONFIRM_PATH = '/api/mobile/returns/confirm'
export const MOBILE_RETURNS_STATUS_PATH = '/api/mobile/returns'
export const MOBILE_PRINT_JOBS_PATH = '/api/mobile/print-jobs'

export const MOBILE_VERSION_HEADER = 'X-PosPay-Mobile-Version'
export const MOBILE_CONTRACT_VERSION = '1'

export type MobileErrorCode =
  | 'NOT_FOUND'
  | 'MOBILE_VERSION_UNSUPPORTED'
  | 'INVALID_REQUEST'
  | 'INVALID_CREDENTIALS'
  | 'MOBILE_NOT_ALLOWED'
  | 'TOO_MANY_ATTEMPTS'
  | 'UNAUTHENTICATED'
  | 'BRANCH_DENIED'
  | 'VALIDATION_UNAVAILABLE'
  | 'COMPANY_CREATION_DENIED'
  | 'INVITE_INVALID'
  | 'INVITE_ACCEPT_FAILED'
  | 'INVITE_ALREADY_PENDING'
  | 'RESET_LINK_INVALID'
  | 'COUNTRY_NOT_SUPPORTED'
  | 'EMAIL_ALREADY_REGISTERED'
  | 'MOBILE_ALREADY_REGISTERED'
  | 'SHIFT_ALREADY_OPEN'
  | 'SHIFT_NOT_OPEN'
  | 'INSUFFICIENT_STOCK'
  | 'IDEMPOTENCY_CONFLICT'
  | 'OPERATION_STALE'
  | 'OPERATION_CONFLICT'
  | 'OPERATION_NOT_CLOSABLE'
  | 'EXTERNAL_COLLECTION_BLOCKED'
  | 'OPERATION_RESOLUTION_REFUSED'
  | 'RETURN_EXCEEDS_REMAINING'
  | 'REFUND_CASH_EXCEEDS_DRAWER'
  // The refusal codes of the mobile print jobs (037-G T044, FR-020): the
  // capability the device presented no longer matches the registration, the
  // original is already claimed and an uncertain delivery never produces an
  // automatic duplicate, and an outcome is recorded once.
  | 'PRINT_CAPABILITY_STALE'
  | 'PRINT_ALREADY_CLAIMED'
  | 'PRINT_OUTCOME_INVALID'
  // The refusal codes of the PosPayRestaurant v1 bridge (037-E1 T033): the
  // codes the shared restaurant fixture contract answers with.
  | 'FORBIDDEN'
  | 'ORDER_TYPE_NOT_ALLOWED'
  | 'TABLE_OCCUPIED'
  | 'INVALID_STATE'
  | 'SPLIT_INELIGIBLE'
  // The refusal codes of the PosPayServices v1 bridge (037-E2 T034/T035): the
  // codes the shared services fixture contract answers with.
  | 'APPOINTMENT_CHANGED'
  | 'WORK_ORDER_CHANGED'
  | 'VEHICLE_CHANGED'
  | 'VEHICLE_SOLD'
  | 'PERFORMERS_INVALID'
  // The refusal codes of the PosPayManagement v1 bridge (037-F T036/T037):
  // the codes the shared management fixture contract answers with.
  | 'STAFF_CHANGED'
  | 'ITEM_CHANGED'
  | 'CUSTOMER_CHANGED'
  | 'STOCK_CHANGED'
  | 'REVIEW_STALE'
  | 'COLLECTION_CHANGED'

export type MobileRefusalStatus = 400 | 401 | 403 | 404 | 409 | 429 | 503

const NO_STORE_HEADERS: Record<string, string> = { 'Cache-Control': 'private, no-store' }

export function mobileJson(body: unknown, status = 200, headers?: Record<string, string>): NextResponse {
  return NextResponse.json(body, { status, headers: { ...NO_STORE_HEADERS, ...headers } })
}

export function mobileRefusal(
  status: MobileRefusalStatus,
  code: MobileErrorCode,
  headers?: Record<string, string>,
): NextResponse {
  return mobileJson({ error: code }, status, headers)
}

export function mobileIngressRefusal(request: NextRequest, path: string): NextResponse | null {
  try {
    const url = new URL(request.url)
    const host = request.headers.get('host')
    const configured = (process.env.MOBILE_API_HOST ?? '').trim().toLowerCase()
    const onConfiguredHost = configured !== '' && host !== null && host.trim().toLowerCase() === configured
    const served =
      onConfiguredHost &&
      url.pathname === path &&
      allowMobileRequest(host ?? undefined, `${url.pathname}${url.search}`, request.headers.get('upgrade') !== null)
    if (!served) return mobileRefusal(404, 'NOT_FOUND')
  } catch {
    return mobileRefusal(404, 'NOT_FOUND')
  }

  if (request.headers.get(MOBILE_VERSION_HEADER) !== MOBILE_CONTRACT_VERSION) {
    return mobileRefusal(400, 'MOBILE_VERSION_UNSUPPORTED')
  }
  return null
}

type MobileOperation = 'sign-in' | 'session validation' | 'sign-out' | 'branch read' | 'context' | 'account' | 'invite delivery' | 'demo catalog' | 'demo shift' | 'demo sale' | 'demo lookup' | 'demo restaurant' | 'demo services' | 'demo management' | 'demo statement' | 'operation reserve' | 'operation discovery' | 'operation status' | 'operation close' | 'operation external' | 'operation resolve' | 'operation confirm' | 'return preview' | 'return confirm' | 'return status' | 'print job list' | 'print job claim' | 'print job outcome'

export function mobileValidationUnavailable(operation: MobileOperation) {
  // Database exceptions may include bound values, so log only the fixed operation name.
  console.error(`[mobile] ${operation} is unavailable`)
  return { ok: false, status: 503, code: 'VALIDATION_UNAVAILABLE' } as const
}

export function mobileUnavailableRefusal(operation: MobileOperation): NextResponse {
  const { status, code } = mobileValidationUnavailable(operation)
  return mobileRefusal(status, code)
}

const BEARER_PATTERN = /^Bearer (\S+)$/i

export function mobileBearerCredential(request: NextRequest): string | null {
  const header = request.headers.get('authorization')
  if (header === null) return null
  return BEARER_PATTERN.exec(header)?.[1] ?? null
}

const MAX_LOGIN_BODY_BYTES = 4096

export function loginBodyWithinLimit(request: NextRequest, limit = MAX_LOGIN_BODY_BYTES): boolean {
  const declared = request.headers.get('content-length')
  if (declared === null) return true
  return /^\d{1,10}$/.test(declared) && Number(declared) <= limit
}

export function withBoundedLoginBody(request: NextRequest, limit = MAX_LOGIN_BODY_BYTES): NextRequest {
  if (request.body === null) return request
  const reader = request.body.getReader()
  let received = 0
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read()
      if (done) {
        controller.close()
        return
      }
      received += value.byteLength
      // Content-Length is optional and cannot enforce the limit for streamed requests.
      if (received > limit) {
        controller.error(new Error('LOGIN_BODY_TOO_LARGE'))
        void reader.cancel().catch(() => {})
        return
      }
      controller.enqueue(value)
    },
    cancel: (reason) => reader.cancel(reason),
  })
  return new NextRequest(request.url, { method: request.method, headers: request.headers, body })
}
