import { z } from 'zod'

/**
 * The bodies the routes of the payment connectors of a company accept.
 *
 * The credentials are never taken from the body of the list of the
 * connectors: the body of a credential write carries the fields the company
 * sends, and a field that is not there keeps the value it had.
 */

/**
 * The provider of a connection.
 *
 * The three names are the ones of the gateway layer (`GatewayProvider`); the
 * schema spells them out so the type of the body is the type of the provider.
 */
export const connectorProviderSchema = z.enum(['myfatoorah', 'tap', 'upayments'])

/** The mode of a connection: the sandbox or the live environment. */
export const connectorModeSchema = z.enum(['sandbox', 'live'])

/** The body of the creation of a connection. */
export const createConnectionSchema = z.object({
  provider: connectorProviderSchema,
  label: z.string().trim().min(1).max(100).optional(),
})

/**
 * The body of the writing of the credentials of a mode.
 *
 * Every field is optional: a field that is not there keeps the value it had.
 * The mode is not: it says which set of credentials is written.
 */
export const setCredentialsSchema = z.object({
  mode: connectorModeSchema,
  // MyFatoorah's legacy API tokens are long (well over 500 characters), so the
  // cap only guards against absurd bodies.
  apiKey: z.string().trim().min(1).max(4096).optional(),
  webhookSecret: z.string().trim().min(1).max(4096).optional(),
  merchantId: z.string().trim().min(1).max(200).optional(),
})

/** The body of the writing of the name of a connection. */
export const setLabelSchema = z.object({
  label: z.string().trim().max(100).optional(),
})

/** The body of the writing of the mode of a connection. */
export const setModeSchema = z.object({
  mode: connectorModeSchema,
})

/** The body of the test of a connection. */
export const testConnectionSchema = z.object({
  mode: connectorModeSchema,
})

/** The query of the clearing of the credentials of a mode. */
export const clearCredentialsQuerySchema = z.object({
  mode: connectorModeSchema,
})
