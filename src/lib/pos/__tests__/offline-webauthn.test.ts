/** @jest-environment node */
import { createHash } from 'node:crypto'
import { isoCBOR } from '@simplewebauthn/server/helpers'
import { locked } from '../offline/device'
import { attemptOnce, person } from '../offline/webauthn'

jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))

jest.mock('../offline/device', () => ({
  ...jest.requireActual('../offline/device'),
  consume: jest.fn(),
  locked: jest.fn(),
  profile: jest.fn(),
  orderingAccess: jest.fn(),
}))

jest.mock('../offline/signing', () => ({
  signed: () => ({ token: 'signed-descriptor', publicKeys: {} }),
}))

const rpId = 'register.test'
const origin = `https://${rpId}`
const challenge = 'Zml4ZWQtY2hhbGxlbmdl'
const credentialId = 'Y3JlZA'
const publicKey = Buffer.from(isoCBOR.encode(new Map<number, number | Uint8Array>([
  [1, 2], [3, -7], [-1, 1],
  [-2, Buffer.from('-wxRbPsLR66gon4wt9W3Ar0f76teLhgkHdMcu2CoZvQ', 'base64url')],
  [-3, Buffer.from('8v_z6I8aEX-MFh5IJkqLutKF4QUFhbJaFJk92Z-_xXQ', 'base64url')],
])))

// DER vectors from a fixed P-256 key and a SHA-256-derived nonce sequence.
const shortR = '3043021f48ac4986b4cb5dcc204b3f5e80084ed5da84bc47caa0d88f78a36b59cadcc402206d73a9033fee83a2b8f716aa673f57b71ddd285d057c47999d33a3882e79c6bb'
const shortS = '30430220232fec2815064d4cc467fd9686f5424b578d8015837db0d11476c7cc90379f8c021f7b511de44d06aa931d76f034e9f42f6267813f24af2e9401a0d1a3334cfca5'
const fullWidth = '304402200ebb351fc6004c6b2ff673f76a32fa9c89edd7372f4b6d45e47b8b1acffaad4b0220648925c4014bb6f56e5580a7fdad08defdc6cd1f8b5a38827d327928109f5bbb'

it.each([
  ['31-byte r', 200, shortR],
  ['31-byte s', 200, shortS],
  ['32-byte r and s', 200, fullWidth],
  ['tampered 31-byte r signature', 403, shortR.slice(0, -2) + 'ba'],
])('%s returns %i', async (_name, status, signature) => {
  const device = { id: 'device', branchId: 'branch', enrolledAt: new Date(0) }
  jest.mocked(locked).mockResolvedValue(device as Awaited<ReturnType<typeof locked>>)
  const credential = {
    id: 'binding', credentialId, publicKey, origin, rpId,
    version: 1, signCount: BigInt(1), userHandle: 'dXNlcg',
  }
  const set = jest.fn().mockReturnValue({
    where: jest.fn().mockReturnValue({
      returning: jest.fn().mockResolvedValue([{ ...credential, signCount: BigInt(2) }]),
    }),
  })
  const db = {
    select: jest.fn().mockReturnValue({
      from: jest.fn().mockReturnValue({
        where: jest.fn().mockReturnValue({ for: jest.fn().mockResolvedValue([credential]) }),
      }),
    }),
    execute: jest.fn(),
    update: jest.fn().mockReturnValue({ set }),
  }
  const context = {
    db, origin, tenantId: 'tenant', userId: 'user', sessionDigest: 'session',
    session: { user: { offlineSignIn: { deviceId: device.id, issuedAt: Date.now(), proof: 'sign-in' } } },
  } as unknown as Parameters<typeof person>[0]
  const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.get', origin, challenge }))
  const authenticatorData = Buffer.concat([
    createHash('sha256').update(rpId).digest(),
    Buffer.from([5, 0, 0, 0, 2]),
  ])
  const input = {
    deviceId: device.id, challengeId: 'ceremony', challenge, deviceProof: 'device-proof', wrapVerified: true,
    response: {
      id: credentialId, rawId: credentialId, type: 'public-key', clientExtensionResults: {},
      response: {
        clientDataJSON: clientDataJSON.toString('base64url'),
        authenticatorData: authenticatorData.toString('base64url'),
        signature: Buffer.from(signature, 'hex').toString('base64url'),
      },
    },
  } satisfies Parameters<typeof person>[1]

  const response = await attemptOnce(context, input.challengeId, () => person(context, input, credential.id))
  expect(response.status).toBe(status)
  if (status === 403) {
    expect(await response.json()).toEqual({ error: 'CREDENTIAL_BINDING_INVALID' })
    expect(set).not.toHaveBeenCalledWith({ signCount: BigInt(2) })
    return
  }
  expect(set).toHaveBeenCalledWith({ signCount: BigInt(2) })
  expect(await response.json()).toMatchObject({ credentialVersion: 1, descriptor: 'signed-descriptor' })
})
