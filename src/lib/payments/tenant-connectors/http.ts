import { NextResponse } from 'next/server'
import { SecretBoxError } from '@/lib/crypto/secret-box'
import { TenantConnectorError } from './errors'

/**
 * The answers of the routes of the payment connectors of a company.
 *
 * The code of the failure is what the screen reads; the message is for a
 * person. Neither of them ever carries a secret: the message of a failure of
 * the encryption says that the credentials have to be entered again, and
 * nothing else.
 */

/**
 * The answer of a failure of the connectors, or null when the failure is not
 * one of them.
 */
export function connectorErrorResponse(error: unknown): NextResponse | null {
  if (error instanceof TenantConnectorError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status },
    )
  }

  if (error instanceof SecretBoxError) {
    // A key that is not there and a key that is not 32 bytes are the same
    // failure for the caller: the server cannot encrypt the credentials
    // right now, and the company has to try again later.
    if (error.code === 'SECRETS_KEY_MISSING' || error.code === 'SECRETS_KEY_INVALID') {
      return NextResponse.json(
        {
          error:
            'The server cannot encrypt the credentials right now. Please try again later.',
          code: 'SECRETS_KEY_MISSING',
        },
        { status: 503 },
      )
    }

    // A blob that cannot be read is a blob that was written with a key this
    // deployment does not have, or a blob that was tampered with. The message
    // says the same thing in both cases and carries nothing of the blob.
    return NextResponse.json(
      {
        error: 'The stored credentials cannot be read. Please enter them again.',
        code: 'SECRETS_UNREADABLE',
      },
      { status: 409 },
    )
  }

  return null
}
