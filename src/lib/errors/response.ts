import { NextResponse } from 'next/server'
import {
  ERROR_CONTRACT_HEADER,
  isErrorContractEnabled,
  withErrorContract,
  type ErrorRepresentation,
} from './contract'

export interface ErrorResponseOptions extends ErrorRepresentation {
  status: number
  /** The headers the endpoint already sends, such as `Retry-After`. */
  headers?: HeadersInit
}

/**
 * The value of the `Vary` header of a response.
 *
 * The header of the contract is always among the values the response varies
 * by, in both representations: a cache that holds the legacy body never hands
 * it to a client that asked for the new representation, and a cache that
 * holds the new representation never hands it to a client of the old
 * contract. The values the endpoint already declares are kept.
 */
export function varyHeaderOf(existing: string | null | undefined): string {
  const values = (existing ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value.length > 0)

  if (!values.some((value) => value.toLowerCase() === ERROR_CONTRACT_HEADER.toLowerCase())) {
    values.push(ERROR_CONTRACT_HEADER)
  }

  return values.join(', ')
}

/**
 * The error response of a route.
 *
 * The legacy body is sent as it is, with its status and its headers, when
 * the request did not ask for the new representation. When it did, the
 * descriptor is added beside the legacy body. Both representations declare the
 * header they vary by, so a cache never serves one representation to a
 * client that asked for the other.
 */
export function errorResponse(
  request: Request,
  body: Record<string, unknown>,
  options: ErrorResponseOptions,
): NextResponse {
  const enabled = isErrorContractEnabled(request)
  const payload = withErrorContract(body, options, enabled)

  const response = NextResponse.json(payload, {
    status: options.status,
    headers: options.headers,
  })

  response.headers.set('Vary', varyHeaderOf(response.headers.get('Vary')))

  return response
}
