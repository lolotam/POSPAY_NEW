import {
  isSalonBusinessType,
  isServiceCapableBusinessType,
} from '@/lib/business-type'

const SALON_FORBIDDEN_TOP_LEVEL_SEGMENTS = new Set([
  'work-orders',
  'vehicles',
  'service-types',
  'insurance-estimates',
  'insurance-companies',
  'auto-service',
])

const SALON_FORBIDDEN_SETTINGS_SEGMENTS = new Set([
  'commissions',
  'vehicle-types',
  'inspection-templates',
  'labor-guides',
])

/** Decodes one segment of a pathname without throwing on a malformed escape. */
function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/**
 * Tells whether a tenant pathname belongs to a business type that does not own it.
 *
 * The guard answers before the shell renders, so a request of a forbidden
 * module gets the first-hop HTTP 404 instead of a streamed 200 of the page
 * of "not found". Appointments require a service-capable business type, while
 * commissions and workshop-only routes are forbidden for salons.
 *
 * @param pathname - The resolved pathname of the request
 * @param slug - The slug of the company of the request
 * @param businessType - The business type of the company
 */
export function isBusinessTypeForbiddenTenantPath(
  pathname: string,
  slug: string,
  businessType?: string | null,
): boolean {
  if (!pathname || !slug) return false

  const cleanPath = pathname.split(/[?#]/, 1)[0]
  const segments = cleanPath
    .split('/')
    .filter((segment) => segment.length > 0)
    .map(decodeSegment)

  if (segments.length < 3 || segments[0] !== 'c' || segments[1] !== slug) {
    return false
  }

  const first = segments[2]
  const second = segments[3]

  if (first === 'appointments') {
    return !isServiceCapableBusinessType(businessType)
  }

  if (SALON_FORBIDDEN_TOP_LEVEL_SEGMENTS.has(first)) {
    return isSalonBusinessType(businessType)
  }

  if (
    first === 'settings' &&
    second !== undefined &&
    SALON_FORBIDDEN_SETTINGS_SEGMENTS.has(second)
  ) {
    return isSalonBusinessType(businessType)
  }

  if (first === 'my' && second === 'commissions') {
    return isSalonBusinessType(businessType)
  }

  return false
}
