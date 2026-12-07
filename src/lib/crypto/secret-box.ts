import crypto from 'node:crypto'

/**
 * The envelope encryption of the secrets a company enters.
 *
 * The secrets of a payment provider are stored in the database, so they are
 * encrypted before they are written: AES-256-GCM with a random 12-byte IV per
 * encryption and a 16-byte tag. The stored blob is
 *
 *   v<keyVersion>.<iv base64>.<tag base64>.<ciphertext base64>
 *
 * The version is the prefix of the blob and not a column: a row carries two
 * blobs (the sandbox and the live mode) and one column for both of them would
 * lie as soon as one of them is written again after a rotation.
 *
 * The key comes from the environment and is read at call time, never at module
 * load, because `next build` runs without the environment of the runtime.
 *
 *   PAYMENT_SECRETS_KEY           base64 of exactly 32 bytes: the current key
 *   PAYMENT_SECRETS_KEY_VERSION   the version of the current key (default 1)
 *   PAYMENT_SECRETS_KEY_PREVIOUS  base64 of exactly 32 bytes: the key of the
 *                                 version before the current one, so a blob
 *                                 written before a rotation can still be read
 *
 * Every write is encrypted with the current key, so a rotation rewrites a blob
 * the next time it is saved.
 */

/** The environment variable that carries the current key. */
export const SECRETS_KEY_ENV = 'PAYMENT_SECRETS_KEY'

/** The environment variable that carries the version of the current key. */
export const SECRETS_KEY_VERSION_ENV = 'PAYMENT_SECRETS_KEY_VERSION'

/** The environment variable that carries the key of the previous version. */
export const SECRETS_KEY_PREVIOUS_ENV = 'PAYMENT_SECRETS_KEY_PREVIOUS'

/** The length of a key, in bytes. AES-256 takes 32 of them. */
const KEY_BYTES = 32

/** The length of the IV of the cipher, in bytes. */
const IV_BYTES = 12

/** The length of the tag of the cipher, in bytes. */
const TAG_BYTES = 16

/** The default version of a key that names none. */
export const DEFAULT_SECRETS_KEY_VERSION = 1

/**
 * Why a secret could not be encrypted or decrypted.
 *
 * The message of the error never carries a key, a plaintext or a blob: the
 * error is written to a log, and a log is read by people.
 */
export type SecretBoxErrorCode =
  /** The key of the environment is missing. */
  | 'SECRETS_KEY_MISSING'
  /** The key of the environment is not 32 bytes. */
  | 'SECRETS_KEY_INVALID'
  /** The blob was written with a version this deployment cannot read. */
  | 'SECRETS_VERSION_UNSUPPORTED'
  /** The blob does not decrypt: it was tampered with, or the AAD does not match. */
  | 'SECRETS_DECRYPT_FAILED'
  /** The blob is not a blob of this format. */
  | 'SECRETS_BLOB_INVALID'

/** A failure of the secret box. Its message never carries a secret. */
export class SecretBoxError extends Error {
  readonly code: SecretBoxErrorCode

  constructor(code: SecretBoxErrorCode, message: string) {
    super(message)
    this.name = 'SecretBoxError'
    this.code = code
  }
}

/**
 * The version of the current key.
 *
 * A version that is not a positive integer is refused: a deployment that names
 * a version it cannot read has to say so at once, not write blobs that no
 * other deployment can read either.
 */
export function currentSecretKeyVersion(): number {
  const raw = (process.env[SECRETS_KEY_VERSION_ENV] ?? '').trim()
  if (raw === '') return DEFAULT_SECRETS_KEY_VERSION
  if (!/^\d+$/.test(raw)) {
    throw new SecretBoxError(
      'SECRETS_KEY_INVALID',
      SECRETS_KEY_VERSION_ENV + ' must be a positive integer',
    )
  }
  const version = Number(raw)
  if (version < 1) {
    throw new SecretBoxError(
      'SECRETS_KEY_INVALID',
      SECRETS_KEY_VERSION_ENV + ' must be a positive integer',
    )
  }
  return version
}

/**
 * Reads a key of the environment and returns its bytes.
 *
 * A missing key and a key of the wrong length are two different failures, and
 * neither of them says what the key was.
 */
function readKeyFromEnv(name: string): Buffer | null {
  const raw = (process.env[name] ?? '').trim()
  if (raw === '') return null

  let key: Buffer
  try {
    key = Buffer.from(raw, 'base64')
  } catch {
    throw new SecretBoxError('SECRETS_KEY_INVALID', name + ' is not valid base64')
  }
  if (key.length !== KEY_BYTES) {
    throw new SecretBoxError(
      'SECRETS_KEY_INVALID',
      name + ' must be the base64 of exactly ' + KEY_BYTES + ' bytes',
    )
  }
  return key
}

/** The current key. Throws when it is missing or not 32 bytes. */
export function currentSecretKey(): Buffer {
  const key = readKeyFromEnv(SECRETS_KEY_ENV)
  if (!key) {
    throw new SecretBoxError(
      'SECRETS_KEY_MISSING',
      SECRETS_KEY_ENV + ' is not set: the secrets cannot be encrypted',
    )
  }
  return key
}

/**
 * The key of a version.
 *
 * The current version uses the current key. The version before it uses the
 * previous key, so a blob written before the rotation can still be read. Any
 * other version fails closed: the deployment cannot read it, and the company
 * has to enter its credentials again.
 */
function keyForVersion(version: number): Buffer {
  const current = currentSecretKeyVersion()
  if (version === current) return currentSecretKey()

  if (version === current - 1) {
    const previous = readKeyFromEnv(SECRETS_KEY_PREVIOUS_ENV)
    if (!previous) {
      throw new SecretBoxError(
        'SECRETS_VERSION_UNSUPPORTED',
        'The secrets of this connection were written with the key version ' +
          version +
          ' and this deployment cannot read them. Please enter the credentials again.',
      )
    }
    return previous
  }

  throw new SecretBoxError(
    'SECRETS_VERSION_UNSUPPORTED',
    'The secrets of this connection were written with the key version ' +
      version +
      ' and this deployment cannot read them. Please enter the credentials again.',
  )
}

/**
 * Encrypts a secret.
 *
 * The AAD is bound to the ciphertext: a blob that is moved to another row, to
 * another company, to another provider or to another mode does not decrypt.
 *
 * Every call uses a new random IV, so the same plaintext never produces the
 * same blob twice.
 */
export function encryptSecret(plaintext: string, aad: string): string {
  const version = currentSecretKeyVersion()
  const key = currentSecretKey()

  const iv = crypto.randomBytes(IV_BYTES)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  if (aad) cipher.setAAD(Buffer.from(aad, 'utf8'))

  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()

  return (
    'v' +
    version +
    '.' +
    iv.toString('base64') +
    '.' +
    tag.toString('base64') +
    '.' +
    ciphertext.toString('base64')
  )
}

/**
 * Decrypts a secret.
 *
 * The failure of a decryption says nothing about the plaintext: a blob that was
 * tampered with, a blob of another row and a blob of a key this deployment
 * cannot read all fail the same way, and the message asks for the credentials
 * to be entered again.
 */
export function decryptSecret(blob: string, aad: string): string {
  const text = (blob ?? '').trim()
  const parts = text.split('.')
  if (parts.length !== 4) {
    throw new SecretBoxError('SECRETS_BLOB_INVALID', 'The stored secret is not readable')
  }

  const versionText = parts[0]
  if (!/^v\d+$/.test(versionText)) {
    throw new SecretBoxError('SECRETS_BLOB_INVALID', 'The stored secret is not readable')
  }
  const version = Number(versionText.slice(1))

  const key = keyForVersion(version)

  let iv: Buffer
  let tag: Buffer
  let ciphertext: Buffer
  try {
    iv = Buffer.from(parts[1], 'base64')
    tag = Buffer.from(parts[2], 'base64')
    ciphertext = Buffer.from(parts[3], 'base64')
  } catch {
    throw new SecretBoxError('SECRETS_BLOB_INVALID', 'The stored secret is not readable')
  }
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
    throw new SecretBoxError('SECRETS_BLOB_INVALID', 'The stored secret is not readable')
  }

  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
    if (aad) decipher.setAAD(Buffer.from(aad, 'utf8'))
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
  } catch {
    throw new SecretBoxError(
      'SECRETS_DECRYPT_FAILED',
      'The stored secret could not be read. Please enter the credentials again.',
    )
  }
}

/**
 * The AAD of a payment connection.
 *
 * It names the company, the row, the provider and the mode: a blob that is
 * copied into another row, another company, another provider or another mode
 * does not decrypt.
 */
export function paymentConnectionAad(params: {
  tenantId: string
  connectionId: string
  provider: string
  mode: string
}): string {
  return (
    'payment_connection:' +
    params.tenantId +
    ':' +
    params.connectionId +
    ':' +
    params.provider +
    ':' +
    params.mode
  )
}
