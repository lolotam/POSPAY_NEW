/** @jest-environment node */
// Regression tests for SC5: JSON routes refuse non-JSON Content-Type (2026-12-02).
import { z } from 'zod'
import { validateBody } from '@/lib/validation/helpers'

const testSchema = z.object({ name: z.string() })
const VALID_JSON_BODY = '{"name":"ok"}'

function buildRequest(contentType: string | null, body: string = VALID_JSON_BODY): Request {
  if (contentType === null) {
    return new Request('http://localhost/api/test', {
      method: 'POST',
      body: new Blob([body]),
    })
  }

  return new Request('http://localhost/api/test', {
    method: 'POST',
    headers: { 'content-type': contentType },
    body,
  })
}

describe('SC5: validateBody Content-Type enforcement', () => {
  describe('accepted JSON Content-Type headers', () => {
    it.each([
      'application/json',
      'application/json; charset=utf-8',
      'Application/JSON',
    ])('parses body and returns success for %s', async (contentType) => {
      const request = buildRequest(contentType)
      const result = await validateBody(request, testSchema)

      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data).toEqual({ name: 'ok' })
      }
    })
  })

  describe('rejected non-JSON or missing Content-Type headers', () => {
    it.each([
      null,
      'text/plain',
      'text/plain;charset=UTF-8',
      'application/x-www-form-urlencoded',
      'multipart/form-data; boundary=x',
      'application/jsonx',
    ])('returns 415 when Content-Type is %s', async (contentType) => {
      const request = buildRequest(contentType)
      if (contentType === null) {
        expect(request.headers.get('content-type')).toBeNull()
      }

      const result = await validateBody(request, testSchema)

      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.response.status).toBe(415)
      }
    })
  })

  it('returns 400 when Content-Type is application/json but body is invalid JSON', async () => {
    const request = buildRequest('application/json', 'not json')
    const result = await validateBody(request, testSchema)

    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.response.status).toBe(400)
    }
  })
})
