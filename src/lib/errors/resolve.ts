import { isErrorCode, isValidIssue, type ErrorCode, type ErrorParams } from './catalogue'

/**
 * The descriptor of a public outcome, kept by the display side so a language
 * switch can render it again in the new language.
 */
export interface ErrorDescriptor {
  code: ErrorCode
  params?: ErrorParams
}

/**
 * The legacy sentences that name a public outcome.
 *
 * The list is an allowlist of exact sentences, never a pattern: a sentence
 * that is not on the list is not turned into a code, and the display falls
 * back to the generic message of the status. A translation key is never
 * built from the text of a response.
 */
export const LEGACY_TEXT_CODES: Record<string, ErrorCode> = {
  'Customer not found': 'CUSTOMER_NOT_FOUND',
  'A customer with this phone number already exists': 'CUSTOMER_PHONE_EXISTS',
  'An invitation has already been sent to this email': 'INVITE_ALREADY_SENT',
  'This country is not supported': 'COUNTRY_NOT_SUPPORTED',
  'Content-Type must be application/json': 'UNSUPPORTED_MEDIA_TYPE',
  'Invalid JSON in request body': 'INVALID_JSON',
  'Validation failed': 'VALIDATION_FAILED',
  'Invalid query parameters': 'INVALID_QUERY_PARAMETERS',
  'Invalid path parameters': 'INVALID_PATH_PARAMETERS',
  'Unauthorized': 'UNAUTHORIZED',
  'This customer was modified by another user. Please refresh and try again.': 'CONFLICT',
  'SMS is disabled. Please enable it in settings.': 'SMS_DISABLED',
  'Customer not found.': 'CUSTOMER_NOT_FOUND',

  // The company settings screens (station 2.6a). The producer routes keep
  // their legacy bodies, so the adapter reads the sentence of the body and
  // turns it into the code of the catalogue.
  'A warehouse with this code already exists': 'WAREHOUSE_CODE_EXISTS',
  'This warehouse was modified by another user. Please refresh and try again.':
    'WAREHOUSE_MODIFIED',
  'Cannot unset the default warehouse. Set another warehouse as default first.':
    'WAREHOUSE_DEFAULT_REQUIRED',
  'Cannot delete the default warehouse. Set another warehouse as default first.':
    'WAREHOUSE_DEFAULT_REQUIRED',
  'Cannot delete warehouse with stock. Transfer or adjust stock first.':
    'WAREHOUSE_HAS_STOCK',
  'Cannot delete warehouse with pending stock transfers':
    'WAREHOUSE_HAS_PENDING_TRANSFERS',
  'Cannot deactivate warehouse with pending stock transfers':
    'WAREHOUSE_HAS_PENDING_TRANSFERS',
  'Cannot deactivate warehouse with open work orders': 'WAREHOUSE_HAS_OPEN_WORK_ORDERS',
  'Cannot deactivate warehouse with open POS sessions': 'WAREHOUSE_HAS_OPEN_POS_SESSIONS',
  'Warehouse not found': 'WAREHOUSE_NOT_FOUND',
  'Warehouse not found or inactive': 'WAREHOUSE_NOT_FOUND',
  'Vehicle type not found': 'VEHICLE_TYPE_NOT_FOUND',
  'Vehicle type not found or cannot be modified': 'VEHICLE_TYPE_NOT_FOUND',
  'Cannot modify system default vehicle types': 'SYSTEM_DEFAULT_READONLY',
  'Cannot delete system default vehicle types': 'SYSTEM_DEFAULT_READONLY',
  'Only owners and managers can modify system default vehicle types':
    'SYSTEM_DEFAULT_READONLY',
  'Cannot modify system default templates': 'SYSTEM_DEFAULT_READONLY',
  'Cannot delete system default templates': 'SYSTEM_DEFAULT_READONLY',
  'Template not found': 'INSPECTION_TEMPLATE_NOT_FOUND',
  'Source template not found': 'INSPECTION_TEMPLATE_NOT_FOUND',
  'Custom role not found': 'CUSTOM_ROLE_NOT_FOUND',
  'A custom role with this name already exists': 'CUSTOM_ROLE_NAME_EXISTS',
  'Cannot create custom roles based on owner': 'CUSTOM_ROLE_OWNER_BASE',
  'Cannot base custom roles on owner': 'CUSTOM_ROLE_OWNER_BASE',
  'Cannot delete a custom role that has users assigned to it. Reassign users first.':
    'CUSTOM_ROLE_HAS_USERS',
  'Owner permissions cannot be modified': 'ROLE_PERMISSIONS_OWNER_READONLY',
  'POS profile not found': 'POS_PROFILE_NOT_FOUND',
  'A profile with this code already exists': 'POS_PROFILE_CODE_EXISTS',
  'Cannot delete the only active POS profile. Create another profile first.':
    'POS_PROFILE_ONLY_ACTIVE',
  'This register is busy. Try again in a moment.': 'POS_PROFILE_BUSY',
  'A commission rate with this configuration already exists': 'COMMISSION_RATE_EXISTS',
  'Percentage rate cannot exceed 100%': 'COMMISSION_RATE_INVALID',
  'Commission rate not found': 'COMMISSION_RATE_NOT_FOUND',
  'Commission not found': 'COMMISSION_NOT_FOUND',
  'Commission already calculated for this user': 'COMMISSION_ALREADY_CALCULATED',
  'Commission already calculated for this sale and user': 'COMMISSION_ALREADY_CALCULATED',
  'Commission already calculated for this work order and user':
    'COMMISSION_ALREADY_CALCULATED',
  'Cannot modify a paid commission': 'COMMISSION_PAID_READONLY',
  'Cannot modify a cancelled commission': 'COMMISSION_CANCELLED_READONLY',
  'Cannot modify a commission that is part of a payout': 'COMMISSION_IN_PAYOUT',
  'Commission payout not found': 'COMMISSION_PAYOUT_NOT_FOUND',
  'Payment method is required when marking payout as paid':
    'COMMISSION_PAYOUT_PAYMENT_METHOD_REQUIRED',
  'No approved commissions found for this user in the specified period':
    'COMMISSION_PAYOUT_NO_ELIGIBLE',
  'Program not found': 'LOYALTY_PROGRAM_NOT_FOUND',
  'Labor guide not found': 'LABOR_GUIDE_NOT_FOUND',
  'Audit already running': 'AUDIT_ALREADY_RUNNING',
  'Error log not found': 'ERROR_LOG_NOT_FOUND',
  'Access denied': 'FORBIDDEN',
  'Print settings were changed by someone else. Reload to see the latest settings.':
    'CONFLICT',

  // The access, the registration and the invitations (station 2.6b). The
  // producers keep their legacy bodies, so the adapter reads the sentence
  // of the body and turns it into a code.
  'This email is already registered': 'EMAIL_ALREADY_REGISTERED',
  'This mobile number is already registered': 'MOBILE_ALREADY_REGISTERED',
  'No verification code found. Please request a new one.':
    'VERIFICATION_CODE_NOT_FOUND',
  'Verification code has expired. Please request a new one.':
    'VERIFICATION_CODE_EXPIRED',
  'Too many incorrect attempts. Please request a new code.':
    'VERIFICATION_ATTEMPTS_EXCEEDED',
  'Invalid or expired reset link. Please request a new one.': 'RESET_LINK_INVALID',
  'Invalid reset link. Please request a new one.': 'RESET_LINK_INVALID',
  'Account not found. Please request a new reset link.': 'ACCOUNT_NOT_FOUND',
  'User not found. Please request a new reset link.': 'USER_NOT_FOUND',
  'This login uses your account. Reset your password from the account "Forgot password" page (/forgot-password).':
    'LINKED_ACCOUNT_RESET',
  'Invalid or expired invite': 'INVITE_INVALID',
  "We couldn't accept this invite with those details. If you already have an account, choose 'I already have an account' and enter its password. Otherwise choose 'I'm new here'.":
    'INVITE_ACCEPT_FAILED',
  'Password is required': 'REQUIRED',
  'Full name and password are required for new staff members': 'VALIDATION_FAILED',
  'Password must be at least 8 characters long': 'PASSWORD_TOO_WEAK',
  'Password must contain at least one lowercase letter': 'PASSWORD_TOO_WEAK',
  'Password must contain at least one uppercase letter': 'PASSWORD_TOO_WEAK',
  'Password must contain at least one number': 'PASSWORD_TOO_WEAK',
  'Too many requests. Please try again later.': 'RATE_LIMITED',

  // The onboarding wizard (station 2.6c). The producers keep their legacy
  // bodies, so the adapter reads the sentence of the body and turns it into
  // the code of the catalogue.
  'Company not found': 'SETUP_COMPANY_NOT_FOUND',
  'No access to this company': 'SETUP_ACCESS_DENIED',
  'Only the business owner can save setup progress': 'SETUP_OWNER_REQUIRED',
  'Only the business owner can reset setup': 'SETUP_OWNER_REQUIRED',
  'Only the business owner can complete setup': 'SETUP_OWNER_REQUIRED',
  'Setup already completed': 'SETUP_ALREADY_COMPLETED',
  'Cannot reset setup after it has been completed': 'SETUP_ALREADY_COMPLETED',
  'Invalid step index': 'SETUP_STEP_INVALID',
  'Unknown step': 'SETUP_UNKNOWN_STEP',
  'Failed to save setup step': 'SETUP_SAVE_FAILED',
  'Failed to load setup progress': 'SETUP_LOAD_FAILED',
  'Failed to reset setup progress': 'SETUP_RESET_FAILED',
  'Failed to load company info': 'SETUP_LOAD_FAILED',
  'Failed to reset setup': 'SETUP_RESET_FAILED',
  'Setup failed. Please try again. Details have been logged.': 'SETUP_COMPLETE_FAILED',
  'Storage quota exceeded. Please upgrade your plan.': 'STORAGE_LIMIT',

  // The notification administration of station 2.6e and the outbound messages
  // of station 2.6f. The producers keep their legacy bodies, so the adapter
  // reads the sentence of the body and turns it into the code of the
  // catalogue.
  'Invite not found': 'INVITE_NOT_FOUND',
  'Invite has already been accepted': 'INVITE_ALREADY_ACCEPTED',
  'SMS settings not configured': 'SMS_SETTINGS_MISSING',
  'SMS settings not configured. Please save settings first.': 'SMS_SETTINGS_MISSING',
  'SMS is disabled': 'SMS_DISABLED',
  'SMS is not enabled': 'SMS_DISABLED',
  'SMS Gateway URL is not configured': 'SMS_GATEWAY_UNCONFIGURED',
  'SMS Gateway URL is not configured.': 'SMS_GATEWAY_UNCONFIGURED',
  'Invalid phone number. Expected a GCC mobile number.': 'INVALID_RECIPIENT_PHONE',
  'SMS delivery failed': 'SMS_DELIVERY_FAILED',
  'Email delivery failed': 'EMAIL_DELIVERY_FAILED',
  'Message could not be sent': 'DELIVERY_FAILED',
}

/** True when the value is a record and not an array. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The code of a legacy value: a code of the catalogue, or a sentence of the
 * allowlist. `null` when the value names no known outcome.
 */
function legacyCodeOf(value: unknown): ErrorCode | null {
  if (typeof value !== 'string') return null
  if (isErrorCode(value)) return value
  return LEGACY_TEXT_CODES[value] ?? null
}

/**
 * The descriptor of a response body, or `null` when the body names no
 * known outcome.
 *
 * The order is the order of the contract: the new descriptor first, then the
 * fields that already identified the outcome (the semantic `code`, the
 * hierarchy `reason`), then the legacy sentence, then the machine
 * discriminator of a nested result.
 *
 * The body of an unfamiliar response is read at runtime and never trusted:
 * an unknown code, a parameter the code does not allow and a malformed body
 * all answer `null`, and the caller falls back to the generic message of
 * the status.
 */
export function resolveErrorDescriptor(body: unknown): ErrorDescriptor | null {
  if (!isRecord(body)) return null

  const issue = body.issue
  if (isValidIssue(issue)) {
    return issue.params ? { code: issue.code, params: issue.params } : { code: issue.code }
  }

  if (isErrorCode(body.code)) {
    return { code: body.code }
  }

  if (isErrorCode(body.reason)) {
    return { code: body.reason }
  }

  const legacy = legacyCodeOf(body.error)
  if (legacy) {
    return { code: legacy }
  }

  if (isRecord(body.data)) {
    const nested = legacyCodeOf(body.data.error)
    if (nested) {
      return { code: nested }
    }
  }

  return null
}
