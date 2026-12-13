/** @jest-environment node */

/**
 * The public answer of an unavailable supplied reference (spec 007,
 * contracts/reference-validation.md §3).
 */

import { ERROR_CONTRACT_HEADER } from '@/lib/errors/contract'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { ERROR_MESSAGE_KEYS } from '@/lib/errors/message-keys'
import {
  referenceErrorResponse,
  ReferenceUnavailableError,
} from '@/lib/validation/tenant-references'
import {
  EXPECTED_LEGACY_BODY,
  EXPECTED_V1_BODY,
  contractHeaders,
  readRaw,
  variesByContract,
} from '@/lib/db/test-support/tenant-reference-equivalence'

function request(mode: 'absent' | 'v1' | 'unsupported'): Request {
  return new Request('http://localhost/api/work-orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...contractHeaders(mode) },
  })
}

describe('referenceErrorResponse', () => {
  it('answers the legacy body when the contract header is absent', async () => {
    const response = referenceErrorResponse(request('absent'), new ReferenceUnavailableError())
    expect(response).not.toBeNull()
    const raw = await readRaw(response as Response)
    expect(raw.status).toBe(400)
    expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
    expect(variesByContract(raw.vary)).toBe(true)
  })

  it('answers the structured descriptor when the client asks for version 1', async () => {
    const response = referenceErrorResponse(request('v1'), new ReferenceUnavailableError())
    const raw = await readRaw(response as Response)
    expect(raw.status).toBe(400)
    expect(raw.body).toBe(EXPECTED_V1_BODY)
    expect(variesByContract(raw.vary)).toBe(true)
  })

  it('falls back to the legacy body for an unsupported version', async () => {
    const response = referenceErrorResponse(request('unsupported'), new ReferenceUnavailableError())
    const raw = await readRaw(response as Response)
    expect(raw.status).toBe(400)
    expect(raw.body).toBe(EXPECTED_LEGACY_BODY)
  })

  it('sends no parameter, field issue or detail', async () => {
    for (const mode of ['absent', 'v1', 'unsupported'] as const) {
      const response = referenceErrorResponse(request(mode), new ReferenceUnavailableError())
      const body = JSON.parse((await readRaw(response as Response)).body) as Record<string, unknown>
      expect(Object.keys(body).sort()).toEqual(mode === 'v1' ? ['error', 'issue'] : ['error'])
      if (mode === 'v1') expect(body.issue).toEqual({ code: 'VALIDATION_FAILED' })
    }
  })

  it('returns null for every unrelated error', () => {
    expect(referenceErrorResponse(request('absent'), new Error('boom'))).toBeNull()
    expect(referenceErrorResponse(request('absent'), new TypeError('bad'))).toBeNull()
    expect(referenceErrorResponse(request('absent'), 'string')).toBeNull()
    expect(referenceErrorResponse(request('absent'), null)).toBeNull()
    expect(referenceErrorResponse(request('absent'), undefined)).toBeNull()
  })

  it('keeps the existing catalogue code and localized messages', () => {
    expect(ERROR_CONTRACT_HEADER).toBe('X-PosPay-Error-Contract')
    expect(resolveErrorDescriptor({ error: 'Validation failed' })).toEqual({ code: 'VALIDATION_FAILED' })
    expect(resolveErrorDescriptor({ error: 'Validation failed', issue: { code: 'VALIDATION_FAILED' } })).toEqual({
      code: 'VALIDATION_FAILED',
    })
    expect(ERROR_MESSAGE_KEYS.VALIDATION_FAILED).toBe('codes.VALIDATION_FAILED')
  })
})
