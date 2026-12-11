import { isValidParams, type ErrorCode, type ErrorIssue, type ErrorParams } from './catalogue'

/**
 * The header a first-party client sends to ask for the new representation.
 *
 * The header selects a representation only: the authorization, the tenant
 * scope and the public disclosure rules are the same in both modes.
 */
export const ERROR_CONTRACT_HEADER = 'X-PosPay-Error-Contract'

/** The version of the contract this build speaks. */
export const ERROR_CONTRACT_VERSION = '1'

/** The headers of a request, from a request or from a header bag. */
function headersOf(source: Request | Headers): Headers {
  return source instanceof Headers ? source : source.headers
}

/**
 * The contract version the request asks for, or `null` when it asks for
 * none. An absent or unsupported value selects the legacy representation.
 */
export function errorContractVersionOf(source: Request | Headers): string | null {
  const raw = headersOf(source).get(ERROR_CONTRACT_HEADER)
  const value = raw?.trim()
  return value ? value : null
}

/** True when the request asks for the new representation. */
export function isErrorContractEnabled(source: Request | Headers): boolean {
  return errorContractVersionOf(source) === ERROR_CONTRACT_VERSION
}

/** The header a first-party client sends to ask for the new representation. */
export function errorContractHeaders(): Record<string, string> {
  return { [ERROR_CONTRACT_HEADER]: ERROR_CONTRACT_VERSION }
}

/** The refusal of one field of a request. */
export interface FieldIssue {
  field: string
  code: ErrorCode
  params?: ErrorParams
}

/** The new parts a response may carry beside its legacy body. */
export interface ErrorRepresentation {
  issue?: ErrorIssue
  fieldIssues?: FieldIssue[]
}

/** The body of an error response: the legacy body, plus the new parts. */
export interface ErrorBody extends Record<string, unknown> {
  issue?: { code: ErrorCode; params?: ErrorParams }
  fieldIssues?: FieldIssue[]
}

/**
 * The parameters a code accepts, minus the ones the catalogue refuses.
 *
 * A parameter the code does not declare, or a value that does not fit its
 * declaration, never leaves the application: it is dropped here, and the
 * descriptor keeps its code. The descriptor of a refusal therefore always
 * names its outcome, even when the producer sent a value the contract does
 * not allow.
 */
function validParamsOf(code: ErrorCode, params: ErrorParams | undefined): ErrorParams | undefined {
  if (!params) return undefined

  const valid: ErrorParams = {}
  for (const [name, value] of Object.entries(params)) {
    if (isValidParams(code, { [name]: value })) {
      valid[name] = value
    }
  }

  return Object.keys(valid).length > 0 ? valid : undefined
}

/**
 * The legacy body of a response, with the new parts added when the request
 * asked for the new representation.
 *
 * The legacy body is returned untouched when the request did not ask for the
 * new representation: the same fields, the same values and the same order,
 * so a client of the old contract reads exactly what it read before.
 */
export function withErrorContract(
  body: Record<string, unknown>,
  representation: ErrorRepresentation,
  enabled: boolean,
): ErrorBody {
  if (!enabled) return body

  const result: ErrorBody = { ...body }

  if (representation.issue) {
    const { code, params } = representation.issue
    const valid = validParamsOf(code, params)
    result.issue = valid ? { code, params: valid } : { code }
  }

  if (representation.fieldIssues && representation.fieldIssues.length > 0) {
    result.fieldIssues = representation.fieldIssues.map((fieldIssue) => {
      const valid = validParamsOf(fieldIssue.code, fieldIssue.params)
      return valid
        ? { field: fieldIssue.field, code: fieldIssue.code, params: valid }
        : { field: fieldIssue.field, code: fieldIssue.code }
    })
  }

  return result
}
