/**
 * The refusal of the API of the commission rules, read as a key of the
 * `commissions` namespace (station 4.4).
 *
 * The reader never sees the code of the API: every refusal carries a key, and
 * the screen writes the message of the key in the language of the reader.
 */

/** The key of every code the API of the commission rules answers with. */
export const COMMISSION_ERROR_KEYS = {
  COMMISSION_PLAN_INVALID: 'errors.planInvalid',
  COMMISSION_PLAN_NOT_FOUND: 'errors.planNotFound',
  COMMISSION_PLAN_NAME_EXISTS: 'errors.planNameExists',
  COMMISSION_PLAN_HAS_VERSIONS: 'errors.planHasVersions',
  COMMISSION_VERSION_NOT_FOUND: 'errors.versionNotFound',
  COMMISSION_VERSION_EXISTS: 'errors.versionExists',
  COMMISSION_VERSION_CONFLICT: 'errors.versionConflict',
  COMMISSION_STAFF_NOT_FOUND: 'errors.staffNotFound',
  COMMISSION_SERVICE_NOT_FOUND: 'errors.serviceNotFound',
  COMMISSION_SERVICE_INVALID: 'errors.serviceInvalid',
  COMMISSION_OVERRIDE_EXISTS: 'errors.overrideExists',
  COMMISSION_OVERRIDE_INVALID: 'errors.overrideInvalid',
  COMMISSION_OVERRIDE_NOT_FOUND: 'errors.overrideNotFound',
  COMMISSION_OVERRIDE_IN_EFFECT: 'errors.overrideInEffect',
  COMPANY_SCOPE_REQUIRED: 'errors.companyScopeRequired',
  BRANCH_OUT_OF_SCOPE: 'errors.branchOutOfScope',
} as const

/** The key of every reason the engine refuses a plan body with. */
export const COMMISSION_REASON_KEYS = {
  INVALID_PLAN: 'errors.reason.INVALID_PLAN',
  INVALID_COMBINATION: 'errors.reason.INVALID_COMBINATION',
  INVALID_CALC: 'errors.reason.INVALID_CALC',
  INVALID_THRESHOLD: 'errors.reason.INVALID_THRESHOLD',
  MIXED_THRESHOLDS: 'errors.reason.MIXED_THRESHOLDS',
  STEPS_NOT_ASCENDING: 'errors.reason.STEPS_NOT_ASCENDING',
  NO_STEPS: 'errors.reason.NO_STEPS',
  INVALID_COMMISSIONABLE_LINES: 'errors.reason.INVALID_COMMISSIONABLE_LINES',
  SALARY_MULTIPLE_UNSUPPORTED: 'errors.reason.SALARY_MULTIPLE_UNSUPPORTED',
  PACKAGE_SALE_DISABLED: 'errors.reason.PACKAGE_SALE_DISABLED',
} as const

export type CommissionErrorKey =
  (typeof COMMISSION_ERROR_KEYS)[keyof typeof COMMISSION_ERROR_KEYS]
export type CommissionReasonKey =
  (typeof COMMISSION_REASON_KEYS)[keyof typeof COMMISSION_REASON_KEYS]

/** Every key a refusal of the API can be read as. */
export type CommissionMessageKey =
  | CommissionErrorKey
  | CommissionReasonKey
  | 'errors.forbidden'
  | 'errors.unauthorized'
  | 'errors.notFound'
  | 'errors.serverError'
  | 'errors.networkError'
  | 'errors.unknown'

/**
 * The key of the message of a refusal of the API.
 *
 * @param status The status of the answer
 * @param payload The body of the answer, when it has one
 * @returns The key of the message the reader sees
 */
export function commissionErrorKey(status: number, payload: unknown): CommissionMessageKey {
  const body = (payload ?? {}) as { code?: unknown; reason?: unknown }
  const code = typeof body.code === 'string' ? body.code : ''
  const reason = typeof body.reason === 'string' ? body.reason : ''

  if (code === 'COMMISSION_PLAN_INVALID') {
    const reasonKey =
      COMMISSION_REASON_KEYS[reason as keyof typeof COMMISSION_REASON_KEYS] ??
      'errors.planInvalid'
    return reasonKey
  }

  const known = COMMISSION_ERROR_KEYS[code as keyof typeof COMMISSION_ERROR_KEYS]
  if (known) return known

  if (status === 0) return 'errors.networkError'
  if (status === 403) return 'errors.forbidden'
  if (status === 401) return 'errors.unauthorized'
  if (status === 404) return 'errors.notFound'
  if (status >= 500) return 'errors.serverError'
  return 'errors.unknown'
}
