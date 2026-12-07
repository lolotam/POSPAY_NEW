/**
 * The failures of the payment connectors of a company.
 *
 * The code of the failure is what the screen reads: the message is for a
 * person, the code is for the program. Neither of them ever carries a secret.
 */
export type TenantConnectorErrorCode =
  /** The provider is hidden by the super admin: no new connection for it. */
  | 'PROVIDER_HIDDEN'
  /** The visibility of the provider could not be verified. */
  | 'PROVIDER_VISIBILITY_UNKNOWN'
  /** The company already has a connection for this provider. */
  | 'CONNECTION_EXISTS'
  /** There is no connection with this id for this company. */
  | 'CONNECTION_NOT_FOUND'
  /** The live mode cannot be used: its credentials are not set. */
  | 'LIVE_NOT_CONFIGURED'
  /** The credentials do not fit the provider or the mode. */
  | 'INVALID_CREDENTIALS'
  /** The mode of the credentials is not one of the two. */
  | 'INVALID_MODE'
  /** The currency of the company cannot be used for a payment connection. */
  | 'INVALID_CURRENCY'
  /** Too many tests of the connection in a short time. */
  | 'RATE_LIMITED'
  /** The secrets of the connection cannot be encrypted: the key is missing. */
  | 'SECRETS_KEY_MISSING'
  /** The secrets of the connection cannot be read: they have to be entered again. */
  | 'SECRETS_UNREADABLE'

/** A failure of the payment connectors of a company, with its status. */
export class TenantConnectorError extends Error {
  readonly code: TenantConnectorErrorCode
  readonly status: number

  constructor(code: TenantConnectorErrorCode, message: string, status: number) {
    super(message)
    this.name = 'TenantConnectorError'
    this.code = code
    this.status = status
  }
}
