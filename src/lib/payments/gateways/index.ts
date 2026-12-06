import { createMyfatoorahGateway, parseMyfatoorahEvent } from './myfatoorah'
import { createTapGateway, parseTapEvent } from './tap'
import {
  defaultGatewayFetch,
  GatewayError,
  type GatewayConnection,
  type GatewayEventPeek,
  type GatewayFetch,
  type GatewayProvider,
  type PaymentGateway,
} from './types'

/**
 * The gateway registry.
 *
 * Every provider plugs in here, so the code that starts a payment, reads a status
 * or verifies a webhook never names a provider. UPayments arrives in the next
 * release; until then it fails loudly instead of silently doing nothing.
 */

export type GatewayFactory = (
  connection: GatewayConnection,
  fetchImpl: GatewayFetch,
) => PaymentGateway

function notAvailable(provider: string): GatewayFactory {
  return () => {
    throw new GatewayError('The ' + provider + ' connector is not available in this release')
  }
}

export const GATEWAY_FACTORIES: Record<GatewayProvider, GatewayFactory> = {
  myfatoorah: createMyfatoorahGateway,
  tap: createTapGateway,
  upayments: notAvailable('UPayments'),
}

/** Builds the connector of a connection. The connection is the only input. */
export function createGateway(
  connection: GatewayConnection,
  fetchImpl: GatewayFetch = defaultGatewayFetch,
): PaymentGateway {
  const factory = GATEWAY_FACTORIES[connection.provider]
  if (!factory) {
    throw new GatewayError('Unknown payment provider: ' + String(connection.provider))
  }
  return factory(connection, fetchImpl)
}

/**
 * Reads the identity of a webhook event without verifying it.
 *
 * The pipeline has to know which row an event belongs to before it can verify the
 * signature: the row carries the connection the payment was started with, and only that
 * connection's secret can verify it. This is a lookup, never a write.
 */
export function parseGatewayEvent(
  provider: GatewayProvider,
  rawBody: string,
): GatewayEventPeek | null {
  switch (provider) {
    case 'myfatoorah':
      return parseMyfatoorahEvent(rawBody)
    case 'tap':
      return parseTapEvent(rawBody)
    default:
      return null
  }
}

export * from './types'
export * from './connections'
export { createMyfatoorahGateway } from './myfatoorah'
export { createTapGateway } from './tap'
