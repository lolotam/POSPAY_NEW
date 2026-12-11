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
 * The error response of a route.
 *
 * The legacy body is sent as it is, with its status and its headers, when
 * the request did not ask for the new representation. When it did, the
 * descriptor is added beside the legacy body, and the response declares the
 * header it varies by: a cache that holds the new representation never
 * hands it to a client of the old contract, and a cache that holds the
 * legacy body still answers a client of the new contract, which reads both.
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

  if (enabled) {
    response.headers.set('Vary', ERROR_CONTRACT_HEADER)
  }

  return response
}
