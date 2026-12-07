/** @jest-environment node */
import crypto from 'node:crypto'
import {
  decryptSecret,
  encryptSecret,
  paymentConnectionAad,
  SecretBoxError,
  SECRETS_KEY_ENV,
  SECRETS_KEY_PREVIOUS_ENV,
  SECRETS_KEY_VERSION_ENV,
} from '../secret-box'

/**
 * The envelope encryption of the secrets of a company.
 *
 * Every key of this file is made here and never leaves the process: the tests
 * of a secret are worth nothing when they use a key of a deployment.
 */

const KEY_BYTES = 32
const PLAINTEXT = '{"apiKey":"sk_test_fake_key_1234","webhookSecret":"fake_secret"}'
const AAD = paymentConnectionAad({
  tenantId: '11111111-1111-4111-8111-111111111111',
  connectionId: '22222222-2222-4222-8222-222222222222',
  provider: 'myfatoorah',
  mode: 'sandbox',
})

function fakeKey(): string {
  return crypto.randomBytes(KEY_BYTES).toString('base64')
}

describe('the secret box', () => {
  const originalEnv = { ...process.env }

  beforeEach(() => {
    process.env[SECRETS_KEY_ENV] = fakeKey()
    process.env[SECRETS_KEY_VERSION_ENV] = '1'
    delete process.env[SECRETS_KEY_PREVIOUS_ENV]
  })

  afterEach(() => {
    process.env = { ...originalEnv }
  })

  it('reads a secret it wrote', () => {
    const blob = encryptSecret(PLAINTEXT, AAD)
    expect(decryptSecret(blob, AAD)).toBe(PLAINTEXT)
  })

  it('never writes the plaintext into the blob', () => {
    const blob = encryptSecret(PLAINTEXT, AAD)
    expect(blob).not.toContain(PLAINTEXT)
    expect(blob).not.toContain('sk_test_fake_key_1234')
  })

  it('writes a new blob every time, even for the same plaintext', () => {
    const first = encryptSecret(PLAINTEXT, AAD)
    const second = encryptSecret(PLAINTEXT, AAD)
    expect(first).not.toBe(second)
    expect(decryptSecret(first, AAD)).toBe(decryptSecret(second, AAD))
  })

  it('names its version in the prefix of the blob', () => {
    const blob = encryptSecret(PLAINTEXT, AAD)
    expect(blob.startsWith('v1.')).toBe(true)
    expect(blob.split('.')).toHaveLength(4)
  })

  it('refuses a blob that was written for another row, another company, another provider or another mode', () => {
    const blob = encryptSecret(PLAINTEXT, AAD)

    const otherAad = paymentConnectionAad({
      tenantId: '33333333-3333-4333-8333-333333333333',
      connectionId: '22222222-2222-4222-8222-222222222222',
      provider: 'myfatoorah',
      mode: 'sandbox',
    })
    const otherMode = paymentConnectionAad({
      tenantId: '11111111-1111-4111-8111-111111111111',
      connectionId: '22222222-2222-4222-8222-222222222222',
      provider: 'myfatoorah',
      mode: 'live',
    })
    const otherProvider = paymentConnectionAad({
      tenantId: '11111111-1111-4111-8111-111111111111',
      connectionId: '22222222-2222-4222-8222-222222222222',
      provider: 'tap',
      mode: 'sandbox',
    })

    expect(() => decryptSecret(blob, otherAad)).toThrow(SecretBoxError)
    expect(() => decryptSecret(blob, otherMode)).toThrow(SecretBoxError)
    expect(() => decryptSecret(blob, otherProvider)).toThrow(SecretBoxError)
    expect(() => decryptSecret(blob, 'payment_connection:other')).toThrow(SecretBoxError)
  })

  it('refuses a blob whose tag was tampered with', () => {
    const blob = encryptSecret(PLAINTEXT, AAD)
    const parts = blob.split('.')
    const tag = Buffer.from(parts[2], 'base64')
    tag[0] = tag[0] ^ 0xff
    const tampered = [parts[0], parts[1], tag.toString('base64'), parts[3]].join('.')

    expect(() => decryptSecret(tampered, AAD)).toThrow(SecretBoxError)
  })

  it('refuses a blob that another key wrote', () => {
    const blob = encryptSecret(PLAINTEXT, AAD)
    process.env[SECRETS_KEY_ENV] = fakeKey()

    expect(() => decryptSecret(blob, AAD)).toThrow(SecretBoxError)
  })

  it('refuses to write when the key is missing', () => {
    delete process.env[SECRETS_KEY_ENV]
    expect(() => encryptSecret(PLAINTEXT, AAD)).toThrow(SecretBoxError)
    try {
      encryptSecret(PLAINTEXT, AAD)
    } catch (error) {
      expect((error as SecretBoxError).code).toBe('SECRETS_KEY_MISSING')
    }
  })

  it('refuses a key that is not 32 bytes', () => {
    process.env[SECRETS_KEY_ENV] = crypto.randomBytes(16).toString('base64')
    expect(() => encryptSecret(PLAINTEXT, AAD)).toThrow(SecretBoxError)
  })

  it('reads a blob of the version before the rotation with the previous key', () => {
    const oldKey = process.env[SECRETS_KEY_ENV]
    const blob = encryptSecret(PLAINTEXT, AAD)

    // The rotation: a new key becomes the current one, and the key of the
    // version before it is kept for the blobs that were written with it.
    process.env[SECRETS_KEY_PREVIOUS_ENV] = oldKey
    process.env[SECRETS_KEY_ENV] = fakeKey()
    process.env[SECRETS_KEY_VERSION_ENV] = '2'

    expect(decryptSecret(blob, AAD)).toBe(PLAINTEXT)
  })

  it('writes with the current key after a rotation', () => {
    const oldKey = process.env[SECRETS_KEY_ENV]
    process.env[SECRETS_KEY_PREVIOUS_ENV] = oldKey
    process.env[SECRETS_KEY_ENV] = fakeKey()
    process.env[SECRETS_KEY_VERSION_ENV] = '2'

    const blob = encryptSecret(PLAINTEXT, AAD)
    expect(blob.startsWith('v2.')).toBe(true)

    // The new blob is read with the current key alone.
    delete process.env[SECRETS_KEY_PREVIOUS_ENV]
    expect(decryptSecret(blob, AAD)).toBe(PLAINTEXT)
  })

  it('fails closed on a version it cannot read, and asks for the credentials again', () => {
    const blob = encryptSecret(PLAINTEXT, AAD)
    process.env[SECRETS_KEY_VERSION_ENV] = '3'

    try {
      decryptSecret(blob, AAD)
      throw new Error('the blob of an old version should not be read')
    } catch (error) {
      const failure = error as SecretBoxError
      expect(failure).toBeInstanceOf(SecretBoxError)
      expect(failure.code).toBe('SECRETS_VERSION_UNSUPPORTED')
      expect(failure.message).toContain('again')
      expect(failure.message).not.toContain(process.env[SECRETS_KEY_ENV] ?? 'unset')
      expect(failure.message).not.toContain(PLAINTEXT)
    }
  })

  it('fails closed on a version before the one it can read', () => {
    const blob = encryptSecret(PLAINTEXT, AAD)
    process.env[SECRETS_KEY_VERSION_ENV] = '2'
    // No previous key is set, so the version 1 cannot be read either.

    try {
      decryptSecret(blob, AAD)
      throw new Error('the blob of an old version should not be read')
    } catch (error) {
      expect((error as SecretBoxError).code).toBe('SECRETS_VERSION_UNSUPPORTED')
    }
  })

  it('refuses a blob that is not a blob of this format', () => {
    expect(() => decryptSecret('not-a-blob', AAD)).toThrow(SecretBoxError)
    expect(() => decryptSecret('v1.only.three', AAD)).toThrow(SecretBoxError)
    expect(() => decryptSecret('x1.a.b.c', AAD)).toThrow(SecretBoxError)
  })

  it('binds the AAD to the company, the row, the provider and the mode', () => {
    expect(AAD).toBe(
      'payment_connection:11111111-1111-4111-8111-111111111111:' +
        '22222222-2222-4222-8222-222222222222:myfatoorah:sandbox',
    )
  })
})
