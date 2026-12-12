import { ERROR_CONTRACT_HEADER } from '@/lib/errors/contract'

/**
 * The public refusal of an unavailable supplied reference, exactly as the
 * contract of spec 007 writes it. The comparison is made on the raw bytes of
 * the body, never on a parsed and reserialized object.
 */
export const EXPECTED_LEGACY_BODY = '{"error":"Validation failed"}'
export const EXPECTED_V1_BODY = '{"error":"Validation failed","issue":{"code":"VALIDATION_FAILED"}}'

/** The three negotiations every applicable family has to exercise. */
export type ContractMode = 'absent' | 'v1' | 'unsupported'

/** The headers of one negotiation. */
export function contractHeaders(mode: ContractMode): Record<string, string> {
  if (mode === 'absent') return {}
  if (mode === 'v1') return { [ERROR_CONTRACT_HEADER]: '1' }
  return { [ERROR_CONTRACT_HEADER]: '2' }
}

/** The body the contract promises for one negotiation. */
export function expectedBody(mode: ContractMode): string {
  return mode === 'v1' ? EXPECTED_V1_BODY : EXPECTED_LEGACY_BODY
}

export interface RawResponse {
  status: number
  /** The raw bytes of the body, as the client receives them. */
  body: string
  /**
   * Every header of the response, the identifier of the request apart.
   *
   * The comparison of two answers of the same request is made on this bag and
   * not on the `Vary` header alone: a header that names the owner, the branch
   * or the tenant of an unavailable record would disclose it, and `Vary` alone
   * would never see it.
   */
  headers: Record<string, string>
  /** The `Vary` header of the response, for the contract negotiation. */
  vary: string | null
}

/**
 * The headers that name the request itself.
 *
 * A request identifier is different for every request, so two answers of the
 * same request can never carry the same one. It is the only header the
 * comparison of two answers leaves out.
 */
const REQUEST_ID_HEADERS = new Set([
  'x-request-id',
  'x-requestid',
  'x-correlation-id',
  'x-trace-id',
])

/**
 * The headers of a response, the identifier of the request apart.
 *
 * The names are lower cased, so the comparison of two answers does not depend
 * on the case a header was written with.
 */
export function comparableHeaders(headers: Headers): Record<string, string> {
  const bag: Record<string, string> = {}
  headers.forEach((value, name) => {
    const key = name.toLowerCase()
    if (REQUEST_ID_HEADERS.has(key)) return
    bag[key] = value
  })
  return bag
}

/**
 * Reads a response without parsing its body.
 *
 * A route handler whose inferred answer type includes `undefined` is accepted
 * here, and a missing answer is a hard failure of the suite instead of a
 * silent pass.
 */
export async function readRaw(response: Response | undefined): Promise<RawResponse> {
  if (!response) throw new Error('The route did not answer this request.')
  return {
    status: response.status,
    body: await response.text(),
    headers: comparableHeaders(response.headers),
    vary: response.headers.get('Vary'),
  }
}

/**
 * Removes an identifier the surrounding response infrastructure generated, and
 * nothing else.
 *
 * The bodies of the contract carry no request identifier; a build that adds
 * one must still be comparable, so only that value is neutralized and every
 * other byte stays untouched.
 */
export function withoutRequestId(body: string): string {
  return body.replace(/("(?:requestId|request_id|traceId|trace_id)":")[^"]*(")/g, '$1<id>$2')
}

/** True when the response declares the header of the contract in `Vary`. */
export function variesByContract(vary: string | null): boolean {
  if (!vary) return false
  return vary
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .includes(ERROR_CONTRACT_HEADER.toLowerCase())
}

/**
 * True when two answers carry exactly the same headers.
 *
 * Every header counts, not only `Vary`: the whole point of the equivalence of
 * a missing reference and a foreign reference is that a client cannot tell
 * them apart, and a header is as much a part of the answer as the body.
 */
export function sameHeaders(left: RawResponse, right: RawResponse): boolean {
  const names = new Set([...Object.keys(left.headers), ...Object.keys(right.headers)])
  for (const name of names) {
    if (left.headers[name] !== right.headers[name]) return false
  }
  return true
}
