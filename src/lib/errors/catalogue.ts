/**
 * The public error codes of the API contract of station 2.6.
 *
 * A code is the stable name of an outcome that the product may show to a
 * person. A code never changes meaning; a new outcome gets a new code.
 *
 * Every code declares the parameters it accepts, with their names, their
 * types and their bounds. The declaration is the one contract between the
 * producer of a response and the display of it: a producer cannot send a
 * parameter the catalogue does not allow, and a display cannot read a
 * parameter the producer was not allowed to send.
 */

/** The kinds of value a parameter of a code may carry. */
export type ErrorParamKind = 'string' | 'integer' | 'number' | 'boolean' | 'enum' | 'dependencyList'

export interface ErrorParamSpec {
  kind: ErrorParamKind
  /** The values an `enum` parameter accepts. */
  values?: readonly string[]
  /** The lowest value a numeric parameter accepts. */
  min?: number
  /** The highest value a numeric parameter accepts. */
  max?: number
  /** The longest text a `string` parameter accepts. */
  maxLength?: number
}

/** The kinds of record that may depend on a customer. */
export const DEPENDENCY_KINDS = ['workOrder', 'vehicle', 'layaway', 'appointment', 'sale'] as const
export type DependencyKind = (typeof DEPENDENCY_KINDS)[number]

/** One dependent record: the kind of the record and how many there are. */
export interface ErrorDependency {
  kind: DependencyKind
  count: number
}

/** The declaration of one code. */
export interface ErrorCodeSpec {
  /** The parameters the code accepts, by name. */
  params: Record<string, ErrorParamSpec>
}

/**
 * The catalogue of the public codes.
 *
 * The codes of a domain that another station owns are declared here too, so
 * every producer of the station reads one list and every display side knows
 * the whole vocabulary of the contract.
 */
export const ERROR_CATALOGUE = {
  // The transport and the generic refusals.
  VALIDATION_FAILED: { params: {} },
  INVALID_JSON: { params: {} },
  UNSUPPORTED_MEDIA_TYPE: { params: {} },
  INVALID_QUERY_PARAMETERS: { params: {} },
  INVALID_PATH_PARAMETERS: { params: {} },
  UNAUTHORIZED: { params: {} },
  FORBIDDEN: { params: {} },
  NOT_FOUND: { params: {} },
  CONFLICT: { params: {} },
  RATE_LIMITED: { params: { retryAfterSeconds: { kind: 'integer', min: 0 } } },
  INTERNAL_ERROR: { params: {} },
  NETWORK_ERROR: { params: {} },
  // The storage quota of a company: the producers keep their legacy body and
  // carry the code of the quota in the `code` field of the body.
  STORAGE_LIMIT: { params: {} },
  UNEXPECTED_RESPONSE: { params: {} },
  UNKNOWN_ERROR: { params: {} },

  // The field level: one code per kind of validator refusal.
  REQUIRED: { params: {} },
  INVALID_EMAIL: { params: {} },
  INVALID_PHONE: { params: {} },
  INVALID_UUID: { params: {} },
  INVALID_NUMBER: { params: {} },
  INVALID_DATE: { params: {} },
  DATE_IN_FUTURE: { params: {} },
  INVALID_ENUM: { params: { value: { kind: 'string', maxLength: 64 } } },
  INVALID_VALUE: { params: { value: { kind: 'string', maxLength: 64 } } },
  INVALID_TYPE: { params: { expected: { kind: 'string', maxLength: 64 } } },
  INVALID_FORMAT: { params: { format: { kind: 'string', maxLength: 64 } } },
  TOO_SHORT: { params: { min: { kind: 'integer', min: 0 } } },
  TOO_LONG: { params: { max: { kind: 'integer', min: 0 } } },
  TOO_SMALL: { params: { min: { kind: 'number' } } },
  TOO_BIG: { params: { max: { kind: 'number' } } },
  INVALID_UNION: { params: {} },
  UNRECOGNIZED_KEYS: { params: { keys: { kind: 'string', maxLength: 200 } } },

  // The customers.
  CUSTOMER_ARCHIVED: { params: {} },
  CUSTOMER_NOT_FOUND: { params: {} },
  CUSTOMER_POS_DEFAULT: { params: {} },
  CUSTOMER_OPEN_ORDER: { params: {} },
  CUSTOMER_HAS_DEPENDENCIES: { params: { dependencies: { kind: 'dependencyList' } } },
  CUSTOMER_PHONE_EXISTS: { params: {} },
  CUSTOMER_VEHICLE_MISMATCH: { params: {} },

  // The access, the registration and the invitations.
  INVITE_ALREADY_SENT: { params: {} },
  INVITE_ACCEPT_FAILED: { params: {} },
  COUNTRY_NOT_SUPPORTED: { params: {} },
  ROW_NOT_FOUND: { params: {} },

  // The registration of station 2.6b: the outcomes the registration steps show.
  EMAIL_ALREADY_REGISTERED: { params: {} },
  MOBILE_ALREADY_REGISTERED: { params: {} },
  VERIFICATION_CODE_NOT_FOUND: { params: {} },
  VERIFICATION_CODE_EXPIRED: { params: {} },
  VERIFICATION_ATTEMPTS_EXCEEDED: { params: {} },
  VERIFICATION_CODE_INCORRECT: { params: { remaining: { kind: 'integer', min: 0 } } },
  PASSWORD_TOO_WEAK: { params: {} },

  // The recovery of station 2.6b: the reset link and the account it names.
  RESET_LINK_INVALID: { params: {} },
  ACCOUNT_NOT_FOUND: { params: {} },
  USER_NOT_FOUND: { params: {} },
  LINKED_ACCOUNT_RESET: { params: {} },

  // The invitation of station 2.6b: the lookup and the acceptance.
  INVITE_INVALID: { params: {} },

  // The company settings (station 2.6a): the refusals of the settings producers.
  WAREHOUSE_NOT_FOUND: { params: {} },
  WAREHOUSE_CODE_EXISTS: { params: {} },
  WAREHOUSE_MODIFIED: { params: {} },
  WAREHOUSE_DEFAULT_REQUIRED: { params: {} },
  WAREHOUSE_HAS_STOCK: { params: {} },
  WAREHOUSE_HAS_PENDING_TRANSFERS: { params: {} },
  WAREHOUSE_HAS_OPEN_WORK_ORDERS: { params: {} },
  WAREHOUSE_HAS_OPEN_POS_SESSIONS: { params: {} },
  VEHICLE_TYPE_NOT_FOUND: { params: {} },
  SYSTEM_DEFAULT_READONLY: { params: {} },
  INSPECTION_TEMPLATE_NOT_FOUND: { params: {} },
  INSPECTION_REQUIRED_ITEMS_MISSING: { params: {} },
  CUSTOM_ROLE_NOT_FOUND: { params: {} },
  CUSTOM_ROLE_NAME_EXISTS: { params: {} },
  CUSTOM_ROLE_OWNER_BASE: { params: {} },
  CUSTOM_ROLE_HAS_USERS: { params: {} },
  ROLE_PERMISSIONS_OWNER_READONLY: { params: {} },
  POS_PROFILE_NOT_FOUND: { params: {} },
  POS_PROFILE_CODE_EXISTS: { params: {} },
  POS_PROFILE_BUSY: { params: {} },
  POS_PROFILE_ONLY_ACTIVE: { params: {} },
  COMMISSION_RATE_EXISTS: { params: {} },
  COMMISSION_RATE_INVALID: { params: {} },
  COMMISSION_RATE_NOT_FOUND: { params: {} },
  COMMISSION_NOT_FOUND: { params: {} },
  COMMISSION_ALREADY_CALCULATED: { params: {} },
  COMMISSION_PAID_READONLY: { params: {} },
  COMMISSION_CANCELLED_READONLY: { params: {} },
  COMMISSION_IN_PAYOUT: { params: {} },
  COMMISSION_PAYOUT_NOT_FOUND: { params: {} },
  COMMISSION_PAYOUT_PAYMENT_METHOD_REQUIRED: { params: {} },
  COMMISSION_PAYOUT_NO_ELIGIBLE: { params: {} },
  LOYALTY_PROGRAM_NOT_FOUND: { params: {} },
  LABOR_GUIDE_NOT_FOUND: { params: {} },
  AUDIT_ALREADY_RUNNING: { params: {} },
  ERROR_LOG_NOT_FOUND: { params: {} },

  // The onboarding wizard (station 2.6c): the refusals of the setup producers.
  SETUP_COMPANY_NOT_FOUND: { params: {} },
  SETUP_ACCESS_DENIED: { params: {} },
  SETUP_OWNER_REQUIRED: { params: {} },
  SETUP_ALREADY_COMPLETED: { params: {} },
  SETUP_STEP_INVALID: { params: {} },
  SETUP_UNKNOWN_STEP: { params: {} },
  SETUP_SAVE_FAILED: { params: {} },
  SETUP_LOAD_FAILED: { params: {} },
  SETUP_RESET_FAILED: { params: {} },
  SETUP_COMPLETE_FAILED: { params: {} },

  // The outbound messages.
  SMS_DISABLED: { params: {} },
  SMS_SETTINGS_MISSING: { params: {} },
  SMS_GATEWAY_UNCONFIGURED: { params: {} },
  INVALID_RECIPIENT_PHONE: { params: {} },
  DELIVERY_RATE_LIMITED: { params: { retryAfterSeconds: { kind: 'integer', min: 0 } } },
  SMS_DELIVERY_FAILED: { params: {} },
  EMAIL_DELIVERY_FAILED: { params: {} },
  DELIVERY_FAILED: { params: {} },

  // The printouts of station 2.6d: the document itself could not be printed.
  PRINT_FAILED: { params: {} },
  PRINT_ERROR: { params: {} },

  // The notification administration of station 2.6e: the templates and the
  // logs of the company.
  NOTIFICATION_TEMPLATE_NOT_FOUND: { params: {} },

  // The invitations of station 2.6f: the record of the invitation and the
  // state of that record.
  INVITE_NOT_FOUND: { params: {} },
  INVITE_ALREADY_ACCEPTED: { params: {} },

  // The import of station 2.6g-rest: the file, the type of data and the rows.
  IMPORT_FILE_REQUIRED: { params: {} },
  IMPORT_ENTITY_UNKNOWN: { params: { entity: { kind: 'string', maxLength: 64 } } },
  IMPORT_ENTITY_NOT_SUPPORTED: { params: { entity: { kind: 'string', maxLength: 64 } } },
  IMPORT_FILE_TYPE_UNSUPPORTED: { params: {} },
  IMPORT_FILE_EMPTY: { params: {} },
  IMPORT_FILE_PARSE_FAILED: { params: {} },
  IMPORT_FILE_TOO_LARGE: { params: {} },
  IMPORT_LEGACY_XLS_UNSUPPORTED: { params: {} },
  IMPORT_COLUMN_MAPPING_INVALID: { params: {} },
  IMPORT_ROWS_INVALID: { params: { count: { kind: 'integer', min: 0 } } },
  IMPORT_NO_VALID_ROWS: { params: {} },
  IMPORT_FAILED: { params: {} },
  IMPORT_JOB_NOT_FOUND: { params: {} },

  // The export of station 2.6g-rest: the type of data and the file itself.
  EXPORT_ENTITY_REQUIRED: { params: {} },
  EXPORT_ENTITY_UNKNOWN: { params: { entity: { kind: 'string', maxLength: 64 } } },
  EXPORT_ENTITY_NOT_SUPPORTED: { params: { entity: { kind: 'string', maxLength: 64 } } },
  EXPORT_FAILED: { params: {} },

  // The sales of station 2.6g-rest: the invoice, its void and its payments.
  SALE_NOT_FOUND: { params: {} },
  SALE_ALREADY_VOIDED: { params: {} },
  RETURN_CANNOT_BE_VOIDED: { params: {} },
  SALE_HAS_ACTIVE_RETURN: { params: {} },
  SALE_HAS_ACCOUNTING_ALLOCATIONS: { params: {} },
  SALE_OVERPAYMENT_SPENT: { params: {} },
  SALE_ALREADY_PAID: { params: {} },
  SALE_VOIDED_CANNOT_TAKE_PAYMENT: { params: {} },
  SALE_PAYMENT_REQUIRES_CUSTOMER: { params: {} },
  OVERPAYMENT: { params: { remaining: { kind: 'string', maxLength: 64 } } },
  SALE_PAYMENT_AMOUNT_REQUIRED: { params: {} },
  SALE_INSUFFICIENT_CREDIT: { params: {} },
  // The credit limit of a customer that is set is a rule: a sale that puts an
  // amount on the account of the customer is refused when the customer would
  // owe more than the limit (R3, owner decision A of 2026-12-14).
  CREDIT_LIMIT_EXCEEDED: { params: {} },
  SALE_PAYMENT_FAILED: { params: {} },
  SALE_VOID_FAILED: { params: {} },
  // Shift refusals: an operation needs an open shift and none is open, or the shift it
  // works in (named in the request or the last one of the cashier) is not open.
  OPEN_SHIFT_REQUIRED: { params: {} },
  SHIFT_NOT_OPEN: { params: {} },

  // The stock transfers of station 2.6g-rest: the two ends, the items and
  // the stock of the source.
  // The layaways: a layaway that is paid in full cannot be forfeited, and
  // the money of a cancelled or forfeited layaway goes back to the store
  // credit of the customer and to nowhere else.
  LAYAWAY_FULLY_PAID_CANNOT_FORFEIT: { params: {} },
  LAYAWAY_PAYOUT_REFUSED: { params: {} },
  // The tax of the lines of a layaway that cannot be proven against the
  // header of the contract: the invoice of the completion would carry a tax
  // that the return of a line cannot reverse.
  LAYAWAY_TAX_SPLIT_UNPROVEN: { params: {} },
  // The ledger of a layaway: the account the money lands on is missing or
  // cannot carry the voucher, and the advance of the layaway does not hold
  // what the customer paid.
  GL_ACCOUNTS_MISSING: { params: {} },
  GL_ACCOUNT_INVALID: { params: {} },
  // The fiscal year of a voucher that is not a fiscal year of the company of
  // the voucher (R36, fix round 4, P7).
  GL_FISCAL_YEAR_NOT_FOUND: { params: {} },
  LAYAWAY_ADVANCE_MISMATCH: { params: {} },
  GL_POSTING_FAILED: { params: {} },
  // The tenders of a sale that cannot be proven (the money of a layaway that
  // comes in through its instalments): no money is paid back on it.
  SALE_TENDERS_UNVERIFIED: { params: {} },

  // The returns of a sale: a line cannot be returned more than what is left of it.
  RETURN_ITEM_OVER_QUANTITY: { params: {} },

  // The returns of a sale: a serial number that an earlier return of the
  // same invoice already took back cannot be returned again.
  RETURN_SERIAL_ALREADY_RETURNED: { params: {} },

  STOCK_TRANSFER_SOURCE_NOT_FOUND: { params: {} },
  STOCK_TRANSFER_DESTINATION_NOT_FOUND: { params: {} },
  STOCK_TRANSFER_INVALID_SOURCE: { params: {} },
  STOCK_TRANSFER_ITEM_NOT_FOUND: { params: { itemId: { kind: 'string', maxLength: 64 } } },
  SERVICE_ITEM: { params: { name: { kind: 'string', maxLength: 120 } } },
  INSUFFICIENT_STOCK: { params: {} },
  STOCK_TRANSFER_INSUFFICIENT_STOCK: {
    params: {
      itemName: { kind: 'string', maxLength: 200 },
      available: { kind: 'number' },
      requested: { kind: 'number' },
    },
  },
  STOCK_TRANSFER_CREATE_FAILED: { params: {} },
  STOCK_TRANSFER_FETCH_FAILED: { params: {} },

  // The opening balances of station 2.6g-rest: the posting of the entries of
  // the company.
  OPENING_BALANCES_ALREADY_POSTED: { params: {} },
  OPENING_BALANCE_OUTSIDE_FISCAL_YEAR: { params: {} },
  OPENING_BALANCE_ENTRY_REQUIRED: { params: {} },
  OPENING_BALANCE_AMOUNT_PRECISION: { params: {} },
  OPENING_BALANCE_UNBALANCED: { params: { difference: { kind: 'string', maxLength: 64 } } },
  ACCOUNTING_SETTINGS_NOT_FOUND: { params: {} },
  OPENING_BALANCE_NO_BALANCES: { params: {} },
  OPENING_BALANCE_NO_EQUITY_ACCOUNT: { params: {} },
  OPENING_BALANCE_LOAD_FAILED: { params: {} },
  OPENING_BALANCE_CREATE_FAILED: { params: {} },

  // The person whose session writes: the session names a user the company of
  // the session does not have.
  TENANT_USER_NOT_FOUND: { params: {} },
  SPLIT_SERIAL_UNAVAILABLE: { params: {} },
  SPLIT_SERIAL_WAREHOUSE: { params: {} },
  SPLIT_GIFT_CARD: { params: {} },
  SPLIT_DELIVERY_FEE: { params: {} },
  SPLIT_DELIVERY_VOID_PENDING: { params: {} },
  INVALID_DELIVERY_REVENUE_ACCOUNT: { params: {} },
  INVALID_APPROVAL_CODE: { params: {} },
  SPLIT_TERMINAL_REFERENCE_USED: { params: {} },
  TABLE_NOT_FOUND: { params: {} },

  // The customer credit policy, the tags and the blocked-customer refusals
  // (station 031): the producers of src/lib/customers/policy.ts.
  ON_ACCOUNT_NEEDS_CUSTOMER: { params: {} },
  CREDIT_REASON_REQUIRED: { params: {} },
  INVALID_CUSTOMER_POLICY: { params: {} },
  INVALID_CUSTOMER_TAG: { params: {} },
  INVALID_CUSTOMER_OPERATION: { params: {} },
  INVALID_ORDER_COVERAGE: { params: {} },
  CUSTOMER_CREDIT_FORBIDDEN: { params: {} },
  CUSTOMER_TAG_FORBIDDEN: { params: {} },
  CUSTOMER_REFERENCE_NOT_FOUND: { params: {} },
  CUSTOMER_SOURCE_MISMATCH: { params: {} },
  CUSTOMER_SOURCE_STALE: { params: {} },
  CUSTOMER_POLICY_STALE: { params: {} },
  CUSTOMER_REQUEST_CONFLICT: { params: {} },
  CUSTOMER_FULLY_BLOCKED: { params: {} },
  CUSTOMER_CREDIT_BLOCKED: { params: {} },
  CUSTOMER_BLOCK_REVIEW: { params: {} },
  CUSTOMER_TAG_EXISTS: { params: {} },
  ORDER_FULFILMENT_REQUIRED: { params: {} },
  CUSTOMER_POLICY_ACTIVE: { params: {} },
  VEHICLE_PAYMENT_UNVERIFIED: { params: {} },
  CREDIT_MISMATCH: { params: {} },
  CUSTOMER_COMMIT_FAILED: { params: {} },
  DELIVERY_SETTINGS_FORBIDDEN: { params: {} },
  DELIVERY_CONFIG_INCOMPLETE: { params: {} },
  DELIVERY_ZONE_INVALID: { params: {} },
  DELIVERY_ZONE_OVERLAP: { params: {} },
  DELIVERY_HOURS_INVALID: { params: {} },
  DELIVERY_AREA_REQUIRED: { params: {} },
  DELIVERY_ADDRESS_REQUIRED: { params: {} },
  DELIVERY_PHONE_REQUIRED: { params: {} },
  DELIVERY_OUT_OF_ZONE: { params: {} },
  DELIVERY_ZONE_AMBIGUOUS: { params: {} },
  DELIVERY_PREP_CUTOFF: { params: {} },
  DELIVERY_BRANCH_CLOSED: { params: {} },
  DELIVERY_MINIMUM_NOT_MET: { params: {} },
  DELIVERY_FEE_MISMATCH: { params: {} },
  DELIVERY_QUOTE_CHANGED: { params: {} },
  DELIVERY_OVERRIDE_FORBIDDEN: { params: {} },
  DELIVERY_OVERRIDE_REASON_REQUIRED: { params: {} },
  DELIVERY_OVERRIDE_INVALID: { params: {} },
  DELIVERY_SCHEDULING_UNSUPPORTED: { params: {} },
  DELIVERY_REQUIRES_ONLINE: { params: {} },
  DELIVERY_NOT_CONFIRMED: { params: {} },
  DELIVERY_AVAILABILITY_UNAVAILABLE: { params: {} },

  // Station layaway-cash (R09-R12): the refusals of the station.
  SHIFT_SELECTION_REQUIRED: { params: {} },
  REFUND_OPEN_SHIFT_REQUIRED: { params: {} },
  REFUND_CASH_EXCEEDS_DRAWER: { params: {} },
  LAYAWAY_TENDER_UNVERIFIED: { params: {} },
  PAYMENT_AMOUNTS_INVALID: { params: {} },
  CASH_INVOICE_DIRECT_ONLY: { params: {} },
  AMOUNT_OVER_OUTSTANDING: { params: { amount: { kind: 'string', maxLength: 32 } } },
  LAYAWAY_BALANCE_MISMATCH: { params: {} },
  LAYAWAY_HAS_RECEIPTS: { params: {} },
  LAYAWAY_DEPOSIT_TOO_LOW: { params: { amount: { kind: 'string', maxLength: 32 } } },
  LAYAWAY_TOTAL_MISMATCH: { params: {} },
  LAYAWAY_METHOD_UNSUPPORTED: { params: {} },
  LAYAWAY_STORE_CREDIT_ONLY: { params: {} },
  LAYAWAY_INVOICE_VOID_BLOCKED: { params: {} },
  SHIFT_HAS_COLLECTIONS: { params: {} },
  PAYMENT_CLASSIFICATION_INVALID: { params: {} },
  CASH_ALLOCATION_NOT_ALLOWED: { params: {} },
  ADVANCE_ALLOCATION_MISMATCH: { params: {} },
  IDEMPOTENCY_KEY_INVALID: { params: {} },
  IDEMPOTENCY_KEY_CONFLICT: { params: {} },
  IDEMPOTENCY_IN_PROGRESS: { params: {} },
} as const satisfies Record<string, ErrorCodeSpec>

/** The name of a public error code. */
export type ErrorCode = keyof typeof ERROR_CATALOGUE

/** The value a parameter of a code may carry. */
export type ErrorParamValue = string | number | boolean | ErrorDependency[]

/** The parameters of a code, by name. */
export type ErrorParams = Record<string, ErrorParamValue>

/** The descriptor of a public outcome: `issue: { code, params? }`. */
export interface ErrorIssue {
  code: ErrorCode
  params?: ErrorParams
}

/** True when the value is the name of a code of the catalogue. */
export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ERROR_CATALOGUE, value)
}

/** True when the value is a record and not an array. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** True when the value is a dependent record of the catalogue. */
function isDependency(value: unknown): value is ErrorDependency {
  if (!isRecord(value)) return false
  return (
    typeof value.kind === 'string' &&
    (DEPENDENCY_KINDS as readonly string[]).includes(value.kind) &&
    typeof value.count === 'number' &&
    Number.isInteger(value.count) &&
    value.count >= 0
  )
}

/** True when the value fits the declaration of the parameter. */
function isParamValue(spec: ErrorParamSpec, value: unknown): boolean {
  switch (spec.kind) {
    case 'string':
      return typeof value === 'string' && (spec.maxLength === undefined || value.length <= spec.maxLength)
    case 'integer':
      return (
        typeof value === 'number' &&
        Number.isInteger(value) &&
        (spec.min === undefined || value >= spec.min) &&
        (spec.max === undefined || value <= spec.max)
      )
    case 'number':
      return (
        typeof value === 'number' &&
        Number.isFinite(value) &&
        (spec.min === undefined || value >= spec.min) &&
        (spec.max === undefined || value <= spec.max)
      )
    case 'boolean':
      return typeof value === 'boolean'
    case 'enum':
      return typeof value === 'string' && (spec.values ?? []).includes(value)
    case 'dependencyList':
      return Array.isArray(value) && value.every(isDependency)
  }
}

/**
 * True when the parameters of the code are the ones the code declares: every
 * parameter is allowed, and every value fits its declaration.
 */
export function isValidParams(code: ErrorCode, params: unknown): params is ErrorParams {
  if (!isRecord(params)) return false
  const spec: ErrorCodeSpec = ERROR_CATALOGUE[code]
  for (const [name, value] of Object.entries(params)) {
    const paramSpec: ErrorParamSpec | undefined = spec.params[name]
    if (!paramSpec) return false
    if (!isParamValue(paramSpec, value)) return false
  }
  return true
}

/**
 * True when the value is a descriptor of a public outcome that the display
 * side may use: a known code and, when there are parameters, only the ones
 * the code declares.
 */
export function isValidIssue(issue: unknown): issue is ErrorIssue {
  if (!isRecord(issue)) return false
  if (!isErrorCode(issue.code)) return false
  if (issue.params === undefined) return true
  return isValidParams(issue.code, issue.params)
}
