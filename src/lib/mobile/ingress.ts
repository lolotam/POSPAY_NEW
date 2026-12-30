import type { ServerResponse } from 'node:http'

const MOBILE_PATHS = new Set([
  '/api/mobile/session',
  '/api/mobile/branch',
  '/api/mobile/context',
  '/api/mobile/account/register',
  '/api/mobile/account/forgot-password',
  '/api/mobile/account/reset-password',
  '/api/mobile/account/eligibility',
  '/api/mobile/account/create-company',
  '/api/mobile/account/roles',
  '/api/mobile/account/invite',
  '/api/mobile/account/contact',
  '/api/mobile/account/accept-invite',
  '/api/mobile/account/preferences',
  '/api/mobile/pos',
  '/api/mobile/pos/open',
  '/api/mobile/pos/sale',
  '/api/mobile/pos/close',
  '/api/mobile/pos/lookup',
  '/api/mobile/restaurant',
  '/api/mobile/services',
  '/api/mobile/management',
  '/api/mobile/drafts/bind',
  '/api/mobile/operations',
  '/api/mobile/returns/preview',
  '/api/mobile/returns/confirm',
  '/api/mobile/print-jobs/list',
  // The first-party Android release manifest (037-H T048, FR-026).
  '/api/mobile/release-manifest',
])

// The draft endpoints of one sealed handle: a lowercase installation UUID
// followed by exactly one enumerated action, never a wildcard segment.
const MOBILE_DRAFT_HANDLE_PATH =
  /^\/api\/mobile\/drafts\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/(?:quote|review-access)$/

// The operation endpoints of one operation id: a lowercase UUID optionally
// followed by exactly one enumerated action, never a wildcard segment.
const MOBILE_OPERATION_HANDLE_PATH =
  /^\/api\/mobile\/operations\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\/(?:close|external|resolve|confirm))?$/

// The status endpoint of one return operation id: a lowercase UUID, never a
// wildcard segment (037-D T029).
const MOBILE_RETURN_HANDLE_PATH =
  /^\/api\/mobile\/returns\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// The statement endpoint of one customer id: a lowercase UUID followed by
// exactly the statement action, never a wildcard segment (037-F T040).
const MOBILE_CUSTOMER_STATEMENT_PATH =
  /^\/api\/mobile\/customers\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/statement$/

// The claim and outcome endpoints of one print job id: a lowercase UUID
// followed by exactly one enumerated action, never a wildcard segment
// (037-G T044). The list endpoint of one document is an ordinary fixed path.
const MOBILE_PRINT_JOB_HANDLE_PATH =
  /^\/api\/mobile\/print-jobs\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/(?:claim|outcome)$/

export function handleMobileRequestFailure(res: Pick<ServerResponse, 'headersSent' | 'writeHead' | 'end' | 'destroy'>): void {
  if (res.headersSent) {
    res.destroy()
    return
  }
  res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' })
  res.end('{"error":"VALIDATION_UNAVAILABLE"}')
}

const BARE_HOSTNAME = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i

const MOBILE_API_PATH = /^\/api\/mobile(?:\/|$)/i

function mobileApiHost(): string | undefined {
  const configured = process.env.MOBILE_API_HOST
  return typeof configured === 'string' && BARE_HOSTNAME.test(configured) ? configured.toLowerCase() : undefined
}

function namesApiHost(host: string, mobileHost: string): boolean {
  const pattern = `(^|[^a-z0-9-])${mobileHost.replace(/\./g, '\\.')}($|[^a-z0-9-])`
  return new RegExp(pattern, 'i').test(host)
}

function namesMobileApi(path: string): boolean {
  // Ordinary web requests need no URL parsing; encoded or noncanonical paths can be rewritten.
  if (path.startsWith('/') && !/[%.\\]/.test(path) && !path.includes('//')) return MOBILE_API_PATH.test(path)
  const forms = [path]
  try {
    const { pathname } = new URL(path, 'http://target.invalid')
    forms.push(pathname)
    forms.push(decodeURIComponent(pathname.replace(/%2f|%5c/gi, '/')))
  } catch {
    // A target that cannot be decoded is judged on the readings made so far.
  }
  return forms.some((form) => MOBILE_API_PATH.test(form.replace(/\/+/g, '/')))
}

// Only the raw Host header can identify the dedicated API, never a forwarding header.
export function allowMobileRequest(host: string | undefined, url: string, upgrade = false): boolean {
  const mobileHost = mobileApiHost()
  const path = url.split('?', 1)[0]

  if (typeof host !== 'string') return !namesMobileApi(path)
  if (host === mobileHost) {
    return !upgrade && (MOBILE_PATHS.has(path) || MOBILE_DRAFT_HANDLE_PATH.test(path) ||
      MOBILE_OPERATION_HANDLE_PATH.test(path) || MOBILE_RETURN_HANDLE_PATH.test(path) ||
      MOBILE_CUSTOMER_STATEMENT_PATH.test(path) || MOBILE_PRINT_JOB_HANDLE_PATH.test(path))
  }
  if (mobileHost !== undefined && namesApiHost(host, mobileHost)) return false
  return !namesMobileApi(path)
}
