import { NextResponse } from 'next/server'
import type { ZodType, ZodError } from 'zod'
import { errorResponse } from '@/lib/errors/response'
import { isErrorCode, isValidParams, type ErrorCode, type ErrorParams } from '@/lib/errors/catalogue'
import type { FieldIssue } from '@/lib/errors/contract'
// Station 5.8 (023): the reader that tells a refusal of the station from an
// ordinary validation issue. Its module is pure and never imports this one.
import { extractPlatformValidationRefusal } from './schemas/delivery-platforms'

type ValidationSuccess<T> = { success: true; data: T }
type ValidationFailure = { success: false; response: NextResponse }
type ValidationResult<T> = ValidationSuccess<T> | ValidationFailure
type BodyValidationOptions = { keepNulls?: boolean; moneyFields?: string[]; preserveBlankFields?: readonly string[]; preserveNullFields?: readonly string[]; preserveIdentifierFields?: readonly string[]; strictBody?: boolean; checkRaw?: (body: unknown) => NextResponse | null }

/**
 * The key a schema carries to refuse a raw body itself (station 5.8, 023). The
 * guard of `validateBody` reads it before anything is stripped.
 *
 * The symbol is well known on purpose: a schema that reaches the client bundle
 * names the key with `Symbol.for` and never imports this module, which is a
 * server one.
 */
const RAW_BODY_GUARD_SYMBOL = Symbol.for('pospay.validation.checkRaw')

/** The refusal a schema writes for a raw body: the status, the code and the sentence. */
type RawBodyGuardRefusal = { status: number; code: string; error: string }

/** The guard a schema carries: its refusal of the raw body, or null when it refuses nothing. */
type RawBodyGuard = (body: unknown) => RawBodyGuardRefusal | null

/** The refusal of the validator, as the contract describes it. */
type ZodIssue = ZodError['issues'][number]

/** The refusal that the validator wrote itself. */
type CustomZodIssue = Extract<ZodIssue, { code: 'custom' }>

/**
 * Parse and validate JSON request body against a Zod schema.
 * Returns discriminated union for clean error handling in API routes.
 *
 * Preprocesses the JSON body to convert null values to undefined so that
 * Zod `.optional()` fields accept them. JSON has no `undefined` — only `null` —
 * so frontends sending `{ field: null }` would otherwise be rejected by
 * `.optional()` (which only allows `undefined`).  This conversion is safe
 * because API routes already use `value || null` / `value ?? null` when
 * writing to the database, so the distinction is not relied upon.
 *
 * Pass `{ keepNulls: true }` on an update route that writes only the fields it
 * receives and must be able to clear a column: an explicit `null` then reaches
 * the schema (its fields must be `.nullish()`), and `""` is still removed.
 * Use `preserveNullFields` to retain explicit nulls in selected top-level fields.
 * Use `preserveBlankFields` to pass nulls and empty strings through for
 * specific top-level fields when both values have update semantics.
 *
 * A schema may carry the raw-body guard of station 5.8: the guard reads the
 * body before anything is stripped and its refusal is answered as it is.
 *
 * A non-JSON Content-Type is refused with 415 so a cross-site "simple" request
 * (text/plain, form) cannot reach a JSON route without a CORS preflight (SC5).
 *
 * The refusal of the validator keeps its legacy body, with its `error` and its
 * `details`, for every client. A request that opts into the error contract
 * (see `X-PosPay-Error-Contract`) also receives the descriptor of the refusal
 * and the descriptor of every field, so the display side can translate the
 * outcome instead of showing the prose of the server.
 *
 * Usage:
 *   const parsed = await validateBody(request, createCustomerSchema)
 *   if (!parsed.success) return parsed.response
 *   const { name, email } = parsed.data
 */
export async function validateBody<T>(
  request: Request,
  schema: ZodType<T>,
  options?: BodyValidationOptions
): Promise<ValidationResult<T>> {
  if (!isJsonContentType(request.headers.get('content-type'))) {
    return {
      success: false,
      response: errorResponse(
        request,
        { error: 'Content-Type must be application/json' },
        { status: 415, issue: { code: 'UNSUPPORTED_MEDIA_TYPE' } }
      ),
    }
  }

  let rawBody: unknown
  try {
    rawBody = await request.json()
  } catch {
    return {
      success: false,
      response: errorResponse(
        request,
        { error: 'Invalid JSON in request body' },
        { status: 400, issue: { code: 'INVALID_JSON' } }
      ),
    }
  }

  // Station layaway-cash (R02/P8): the money fields of the raw body are checked
  // before anything is stripped, trimmed, coerced or defaulted, so an explicit
  // null, an empty string, padded text or a value with too much precision is
  // refused instead of being silently repaired by the schema.
  if (options?.moneyFields && options.moneyFields.length > 0) {
    const invalidField = findInvalidMoneyInput(rawBody, options.moneyFields)
    if (invalidField) {
      return {
        success: false,
        response: NextResponse.json(
          {
            error: 'Check the amounts, deductions and allocations.',
            code: 'PAYMENT_AMOUNTS_INVALID',
            field: invalidField,
          },
          { status: 400 }
        ),
      }
    }
  }

  const refusal = options?.checkRaw?.(rawBody)
  if (refusal) return { success: false, response: refusal }

  // Station 5.8 (023): a schema that carries the raw-body guard refuses the
  // body it was given before anything is stripped, so an explicit null or an
  // empty string is refused with the code of the station and is never removed
  // as an empty value on the way to the schema.
  const rawBodyGuard = (schema as ZodType<T> & { [RAW_BODY_GUARD_SYMBOL]?: RawBodyGuard })[RAW_BODY_GUARD_SYMBOL]
  const guarded = rawBodyGuard?.(rawBody)
  if (guarded) {
    return {
      success: false,
      response: errorResponse(request, { error: guarded.error, code: guarded.code }, { status: guarded.status }),
    }
  }

  // Strip empty strings and (unless keepNulls is true) null values before Zod parses
  const preprocessed = options?.strictBody ? rawBody : stripNullValues(rawBody, options)

  const result = schema.safeParse(preprocessed)
  if (!result.success) {
    return {
      success: false,
      response: errorResponse(
        request,
        {
          error: 'Validation failed',
          details: formatZodErrors(result.error),
        },
        {
          status: 400,
          issue: { code: 'VALIDATION_FAILED' },
          fieldIssues: formatFieldIssues(result.error),
        }
      ),
    }
  }

  return { success: true, data: result.data }
}

/**
 * Parse and validate URL search params against a Zod schema.
 * Use z.coerce.number() in schemas to auto-convert string params to numbers.
 *
 * The refusal keeps its legacy body for every client; a request that opts
 * into the error contract also receives the descriptor of the refusal and
 * the descriptor of every field.
 *
 * A query that is refused with a code of station 5.8 (023) is answered as
 * that refusal, with its status and its code, the way `validateBody` answers
 * the raw-body guard of a schema (review round 5). Every other refused query
 * is answered as it always was.
 *
 * Usage:
 *   const parsed = validateSearchParams(request, customersListSchema)
 *   if (!parsed.success) return parsed.response
 *   const { page, pageSize, search } = parsed.data
 */
export function validateSearchParams<T>(
  request: Request,
  schema: ZodType<T>
): ValidationResult<T> {
  const url = new URL(request.url)
  const params: Record<string, string> = {}
  url.searchParams.forEach((value, key) => {
    params[key] = value
  })

  const result = schema.safeParse(params)
  if (!result.success) {
    const platformRefusal = extractPlatformValidationRefusal(result.error)
    if (platformRefusal) {
      return {
        success: false,
        response: errorResponse(
          request,
          { error: platformRefusal.error, code: platformRefusal.code },
          { status: platformRefusal.status },
        ),
      }
    }
    return {
      success: false,
      response: errorResponse(
        request,
        {
          error: 'Invalid query parameters',
          details: formatZodErrors(result.error),
        },
        {
          status: 400,
          issue: { code: 'INVALID_QUERY_PARAMETERS' },
          fieldIssues: formatFieldIssues(result.error),
        }
      ),
    }
  }

  return { success: true, data: result.data }
}

/**
 * Validate dynamic route path params (e.g., { id: string }).
 *
 * The request is optional: a route that has it passes it, so the refusal
 * carries the descriptor of the contract when the request asked for the new
 * representation. A route that does not pass it keeps the legacy body.
 *
 * Usage:
 *   const parsed = validateParams(params, idParamSchema, request)
 *   if (!parsed.success) return parsed.response
 *   const { id } = parsed.data
 */
export function validateParams<T>(
  params: Record<string, string>,
  schema: ZodType<T>,
  request?: Request
): ValidationResult<T> {
  const result = schema.safeParse(params)
  if (!result.success) {
    const body = {
      error: 'Invalid path parameters',
      details: formatZodErrors(result.error),
    }
    const representation = {
      status: 400,
      issue: { code: 'INVALID_PATH_PARAMETERS' as const },
      fieldIssues: formatFieldIssues(result.error),
    }

    return {
      success: false,
      response: request
        ? errorResponse(request, body, representation)
        : NextResponse.json(body, { status: 400 }),
    }
  }

  return { success: true, data: result.data }
}

/** True when the header's media type (parameters ignored, case-insensitive) is exactly application/json. */
function isJsonContentType(contentType: string | null): boolean {
  if (!contentType) return false
  return contentType.split(';')[0].trim().toLowerCase() === 'application/json'
}

function formatZodErrors(error: ZodError): Array<{ field: string; message: string }> {
  return error.issues.map((issue) => ({
    field: issue.path.join('.'),
    message: issue.message,
  }))
}

/**
 * The descriptor of every field the validator refused.
 *
 * The order of the fields is the order of the validator, and the path of a
 * field is the dotted path of the schema, the same path the legacy
 * `details` use.
 */
function formatFieldIssues(error: ZodError): FieldIssue[] {
  return error.issues.map((issue) => fieldIssueOf(issue))
}

/** The descriptor of one refusal of the validator. */
function fieldIssueOf(issue: ZodIssue): FieldIssue {
  const field = issue.path.join('.')

  switch (issue.code) {
    case 'invalid_type':
      return fieldIssue(field, 'INVALID_TYPE', { expected: String(issue.expected) })
    case 'invalid_format': {
      const code = formatIssueCode(issue.format)
      return code === 'INVALID_FORMAT'
        ? fieldIssue(field, code, { format: String(issue.format) })
        : fieldIssue(field, code)
    }
    case 'too_small':
      return issue.origin === 'string'
        ? fieldIssue(field, 'TOO_SHORT', { min: Number(issue.minimum) })
        : fieldIssue(field, 'TOO_SMALL', { min: Number(issue.minimum) })
    case 'too_big':
      return issue.origin === 'string'
        ? fieldIssue(field, 'TOO_LONG', { max: Number(issue.maximum) })
        : fieldIssue(field, 'TOO_BIG', { max: Number(issue.maximum) })
    case 'invalid_value':
      return fieldIssue(field, 'INVALID_VALUE', {
        value: issue.values.map((value) => String(value)).join(', ').slice(0, 64),
      })
    case 'not_multiple_of':
      return fieldIssue(field, 'INVALID_VALUE', { value: String(issue.divisor) })
    case 'unrecognized_keys':
      return fieldIssue(field, 'UNRECOGNIZED_KEYS', { keys: issue.keys.join(', ').slice(0, 200) })
    case 'invalid_union':
      return fieldIssue(field, 'INVALID_UNION')
    case 'custom':
      return customIssueOf(field, issue)
    default:
      return fieldIssue(field, 'INVALID_VALUE')
  }
}

/**
 * The descriptor of a refusal that the validator wrote itself.
 *
 * A validator that refuses a value in its own words names the outcome of the
 * refusal in the parameters of the refusal: the code of the catalogue is the
 * name of an outcome, so the display side can translate it instead of
 * showing the sentence of the server. A refusal that names no known code
 * keeps the generic one.
 */
function customIssueOf(field: string, issue: CustomZodIssue): FieldIssue {
  const code = issue.params?.code
  return isErrorCode(code) ? fieldIssue(field, code) : fieldIssue(field, 'INVALID_VALUE')
}

/**
 * The code of a refusal of a format. The formats the product knows have
 * their own code; the others share the generic one.
 */
function formatIssueCode(format: string): ErrorCode {
  switch (format) {
    case 'email':
      return 'INVALID_EMAIL'
    case 'uuid':
    case 'guid':
      return 'INVALID_UUID'
    case 'date':
    case 'time':
    case 'datetime':
      return 'INVALID_DATE'
    default:
      return 'INVALID_FORMAT'
  }
}

/**
 * A field issue with the parameters the catalogue allows for its code: a
 * parameter the code does not declare is never sent.
 */
function fieldIssue(field: string, code: ErrorCode, params?: ErrorParams): FieldIssue {
  return params && isValidParams(code, params) ? { field, code, params } : { field, code }
}

/** A plain base-10 decimal with an optional sign and one to three decimals. */
const MONEY_TEXT = /^-?\d+(\.\d{1,3})?$/

/**
 * The first in-scope money field of a raw JSON body that is not an exact decimal
 * (station layaway-cash, R02/P8), or null when every field is acceptable.
 *
 * A field is acceptable when it is absent (only an absent property qualifies for
 * omission) or when it is a finite JSON number whose `String(n)` is a plain
 * decimal with at most three fractional digits, or a string of that exact shape.
 * Everything else is refused: `null`, `""`, padded text, a leading `+`, exponent
 * notation, a non-finite number, another type, or more precision than the money
 * columns can hold. Nothing is rounded, truncated or coerced.
 *
 * A path may name a nested field (`items[].unitPrice`) and is walked through
 * arrays and objects.
 */
export function findInvalidMoneyInput(raw: unknown, paths: readonly string[]): string | null {
  for (const path of paths) {
    const segments = path.split('.')
    let current: unknown[] = [raw]

    for (const segment of segments) {
      const next: unknown[] = []
      const isArraySegment = segment.endsWith('[]')
      const key = isArraySegment ? segment.slice(0, -2) : segment

      for (const node of current) {
        if (node === null || typeof node !== 'object') continue
        if (isArraySegment) {
          const list = (node as Record<string, unknown>)[key]
          if (!Array.isArray(list)) continue
          for (const item of list) next.push(item)
          continue
        }
        next.push((node as Record<string, unknown>)[key])
      }

      current = next
    }

    for (const value of current) {
      if (value === undefined) continue
      if (!isExactMoneyInput(value)) return path
    }
  }

  return null
}

/** True when the raw JSON value is a number or a text an exact amount can be read from. */
function isExactMoneyInput(value: unknown): boolean {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return false
    return MONEY_TEXT.test(String(value))
  }
  if (typeof value === 'string') return MONEY_TEXT.test(value)
  return false
}

/**
 * Recursively remove null and empty-string keys from objects so that Zod sees
 * them as missing (i.e. `undefined`).  This handles two common frontend
 * patterns that clash with Zod validation:
 *
 *   1. `null` from `JSON.stringify({ field: someValue || null })`
 *      — Zod `.optional()` rejects null (only accepts undefined)
 *
 *   2. `""` from HTML inputs / selects that initialize to empty string
 *      — Zod `.email()`, `.uuid()`, `.min(N)`, `.enum()` reject ""
 *
 * Both are safe to strip because API routes use `value || null` when writing
 * to the database, treating undefined and null/empty identically.
 *
 * With `{ keepNulls: true }` explicit `null` values are kept and only `""`
 * is removed, for update routes where `null` means "clear this column".
 *
 * Array elements are NOT stripped — only object properties.
 */
export function stripNullValues(
  value: unknown,
  options?: BodyValidationOptions
): unknown {
  const keepNulls = options?.keepNulls ?? false
  const identifierFields = options?.preserveIdentifierFields ?? []
  if (Array.isArray(value)) {
    return value.map((item) => stripNullValues(item, { keepNulls, preserveNullFields: options?.preserveNullFields, preserveBlankFields: options?.preserveBlankFields, preserveIdentifierFields: identifierFields }))
  }
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (identifierFields.includes(k)) {
        out[k] = v
        continue
      }
      if ((v === '' || (!keepNulls && v === null && !options?.preserveNullFields?.includes(k))) &&
        !options?.preserveBlankFields?.includes(k)) continue
      out[k] = stripNullValues(v, { keepNulls, preserveNullFields: options?.preserveNullFields, preserveBlankFields: options?.preserveBlankFields, preserveIdentifierFields: identifierFields })
    }
    return out
  }
  return value
}
