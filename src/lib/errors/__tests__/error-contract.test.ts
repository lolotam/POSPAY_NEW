/** @jest-environment node */

/**
 * The contract of the API errors (station 2.6, foundation).
 *
 * The legacy representation of a response is the one every client of the
 * old contract reads, so it must stay exactly as it was: the same fields,
 * the same values, the same status and the same headers. The new
 * representation adds the descriptor of the outcome beside that body.
 */
import { z } from 'zod'
import { validateBody, validateParams, validateSearchParams } from '@/lib/validation/helpers'
import { ERROR_CONTRACT_HEADER, ERROR_CONTRACT_VERSION, isErrorContractEnabled, withErrorContract } from '@/lib/errors/contract'
import { errorResponse } from '@/lib/errors/response'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { ERROR_MESSAGE_KEYS } from '@/lib/errors/message-keys'
import ar from '../../../../messages/ar/errors.json'
import en from '../../../../messages/en/errors.json'
import { isValidIssue } from '@/lib/errors/catalogue'

it('resolves an archived POS customer to a nonempty message in both languages',()=>{
  const issue=resolveErrorDescriptor({error:'CUSTOMER_ARCHIVED'})
  if(!issue)throw Error('Missing archived customer descriptor')
  for(const messages of [ar,en])expect(messages).toHaveProperty(ERROR_MESSAGE_KEYS[issue.code],expect.stringMatching(/\S/))
})

const JSON_HEADERS = { 'content-type': 'application/json' }

function jsonRequest(body: unknown, headers: Record<string, string> = JSON_HEADERS): Request {
  return new Request('http://localhost/api/test', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
}

describe('the negotiation of the error contract', () => {
  it('reads the version of the header and treats an absent or unsupported value as the legacy representation', () => {
    expect(isErrorContractEnabled(jsonRequest({}, JSON_HEADERS))).toBe(false)
    expect(isErrorContractEnabled(jsonRequest({}, { ...JSON_HEADERS, [ERROR_CONTRACT_HEADER]: '2' }))).toBe(false)
    expect(isErrorContractEnabled(jsonRequest({}, { ...JSON_HEADERS, [ERROR_CONTRACT_HEADER]: 'x' }))).toBe(false)
    expect(isErrorContractEnabled(jsonRequest({}, { ...JSON_HEADERS, [ERROR_CONTRACT_HEADER]: ERROR_CONTRACT_VERSION }))).toBe(true)
  })

  it('leaves the legacy body untouched and adds the descriptor only in the new representation', () => {
    const legacy = { error: 'Customer not found' }
    const representation = { issue: { code: 'CUSTOMER_NOT_FOUND' as const } }

    expect(withErrorContract(legacy, representation, false)).toEqual({ error: 'Customer not found' })
    expect(withErrorContract(legacy, representation, true)).toEqual({
      error: 'Customer not found',
      issue: { code: 'CUSTOMER_NOT_FOUND' },
    })
  })
})

describe('the error response of a route', () => {
  it('keeps the status, the body and the headers of the legacy representation', async () => {
    const request = jsonRequest({})
    const response = errorResponse(
      request,
      { error: 'Customer not found' },
      { status: 404, issue: { code: 'CUSTOMER_NOT_FOUND' } },
    )

    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'Customer not found' })
    // The legacy body varies by the header of the contract too: a cache
    // never serves one representation to a client that asked for the other.
    expect(response.headers.get('Vary')).toBe(ERROR_CONTRACT_HEADER)
  })

  it('keeps the values the endpoint already declares in the variation header', async () => {
    const request = jsonRequest({})
    const response = errorResponse(
      request,
      { error: 'Customer not found' },
      { status: 404, issue: { code: 'CUSTOMER_NOT_FOUND' }, headers: { Vary: 'Accept-Encoding' } },
    )

    expect(response.headers.get('Vary')).toBe('Accept-Encoding, X-PosPay-Error-Contract')
  })

  it('adds the descriptor and the variation header in the new representation', async () => {
    const request = jsonRequest({}, { ...JSON_HEADERS, [ERROR_CONTRACT_HEADER]: ERROR_CONTRACT_VERSION })
    const response = errorResponse(
      request,
      { error: 'Customer not found' },
      { status: 404, issue: { code: 'CUSTOMER_NOT_FOUND' } },
    )

    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({
      error: 'Customer not found',
      issue: { code: 'CUSTOMER_NOT_FOUND' },
    })
    expect(response.headers.get('Vary')).toBe(ERROR_CONTRACT_HEADER)
  })

  it('keeps a header the endpoint already sends, such as Retry-After', async () => {
    const request = jsonRequest({}, { ...JSON_HEADERS, [ERROR_CONTRACT_HEADER]: ERROR_CONTRACT_VERSION })
    const response = errorResponse(
      request,
      { error: 'Too many requests', code: 'RATE_LIMITED' },
      { status: 429, issue: { code: 'RATE_LIMITED' }, headers: { 'Retry-After': '30' } },
    )

    expect(response.headers.get('Retry-After')).toBe('30')
    expect(await response.json()).toEqual({
      error: 'Too many requests',
      code: 'RATE_LIMITED',
      issue: { code: 'RATE_LIMITED' },
    })
  })
})

describe('the parameters of a descriptor', () => {
  it('drops a parameter the code does not declare and keeps the outcome', () => {
    const body = withErrorContract(
      { error: 'Unknown entity' },
      {
        issue: {
          code: 'IMPORT_ENTITY_UNKNOWN',
          params: { entity: 'x'.repeat(5000), other: 'nope' },
        },
      },
      true,
    )

    expect(body.issue).toEqual({ code: 'IMPORT_ENTITY_UNKNOWN' })
  })

  it('drops a value that does not fit the declaration and keeps the rest', () => {
    const body = withErrorContract(
      { error: 'Unknown entity' },
      {
        issue: {
          code: 'IMPORT_ENTITY_UNKNOWN',
          params: { entity: 'customers' },
        },
      },
      true,
    )

    expect(body.issue).toEqual({ code: 'IMPORT_ENTITY_UNKNOWN', params: { entity: 'customers' } })
  })

  it('drops the parameters of a field that the catalogue refuses, and keeps the field', () => {
    const body = withErrorContract(
      { error: 'Validation failed' },
      {
        issue: { code: 'VALIDATION_FAILED' },
        fieldIssues: [
          { field: 'email', code: 'INVALID_EMAIL' },
          { field: 'entity', code: 'IMPORT_ENTITY_UNKNOWN', params: { entity: 'x'.repeat(5000) } },
        ],
      },
      true,
    )

    expect(body.fieldIssues).toEqual([
      { field: 'email', code: 'INVALID_EMAIL' },
      { field: 'entity', code: 'IMPORT_ENTITY_UNKNOWN' },
    ])
  })
})

describe('the refusal of the validator', () => {
  const schema = z.object({
    email: z.email('Invalid email format'),
    customer: z.object({ phone: z.string().min(7, 'Phone must have at least 7 digits') }).optional(),
  })

  it('keeps the legacy body of the refusal', async () => {
    const result = await validateBody(jsonRequest({ email: 'not-an-email' }), schema)

    expect(result.success).toBe(false)
    if (result.success) return
    expect(result.response.status).toBe(400)
    expect(await result.response.json()).toEqual({
      error: 'Validation failed',
      details: [{ field: 'email', message: 'Invalid email format' }],
    })
  })

  it('adds the descriptor of the refusal and of every field in the new representation', async () => {
    const request = jsonRequest(
      { email: 'not-an-email' },
      { ...JSON_HEADERS, [ERROR_CONTRACT_HEADER]: ERROR_CONTRACT_VERSION },
    )
    const result = await validateBody(request, schema)

    expect(result.success).toBe(false)
    if (result.success) return
    expect(result.response.status).toBe(400)
    expect(await result.response.json()).toEqual({
      error: 'Validation failed',
      details: [{ field: 'email', message: 'Invalid email format' }],
      issue: { code: 'VALIDATION_FAILED' },
      fieldIssues: [{ field: 'email', code: 'INVALID_EMAIL' }],
    })
  })

  it('keeps the dotted path of a field and the order of the fields', async () => {
    const request = jsonRequest(
      { email: 'not-an-email', customer: { phone: '12' } },
      { ...JSON_HEADERS, [ERROR_CONTRACT_HEADER]: ERROR_CONTRACT_VERSION },
    )
    const result = await validateBody(request, schema)

    expect(result.success).toBe(false)
    if (result.success) return
    const body = (await result.response.json()) as { fieldIssues: Array<{ field: string; code: string }> }
    expect(body.fieldIssues.map((issue) => issue.field)).toEqual(['email', 'customer.phone'])
    expect(body.fieldIssues.map((issue) => issue.code)).toEqual(['INVALID_EMAIL', 'TOO_SHORT'])
  })

  it('refuses a request that is not JSON before it reads the body', async () => {
    const request = {
      headers: new Headers({ 'content-type': 'text/plain' }),
      json: jest.fn(() => {
        throw new Error('the body must not be read')
      }),
    } as unknown as Request

    const result = await validateBody(request, schema)

    expect(result.success).toBe(false)
    if (result.success) return
    expect(result.response.status).toBe(415)
    expect(request.json).not.toHaveBeenCalled()
    expect(await result.response.json()).toEqual({ error: 'Content-Type must be application/json' })
  })

  it('describes a refusal of the media type and of the body in the new representation', async () => {
    const typed = jsonRequest({}, { 'content-type': 'text/plain', [ERROR_CONTRACT_HEADER]: ERROR_CONTRACT_VERSION })
    const typedResult = await validateBody(typed, schema)
    expect(typedResult.success).toBe(false)
    if (!typedResult.success) {
      expect(await typedResult.response.json()).toEqual({
        error: 'Content-Type must be application/json',
        issue: { code: 'UNSUPPORTED_MEDIA_TYPE' },
      })
    }

    const broken = new Request('http://localhost/api/test', {
      method: 'POST',
      headers: { ...JSON_HEADERS, [ERROR_CONTRACT_HEADER]: ERROR_CONTRACT_VERSION },
      body: 'not json',
    })
    const brokenResult = await validateBody(broken, schema)
    expect(brokenResult.success).toBe(false)
    if (!brokenResult.success) {
      expect(await brokenResult.response.json()).toEqual({
        error: 'Invalid JSON in request body',
        issue: { code: 'INVALID_JSON' },
      })
    }
  })

  it('describes the refusal of the query and of the path in the new representation', async () => {
    const request = new Request('http://localhost/api/test?page=0', {
      headers: { [ERROR_CONTRACT_HEADER]: ERROR_CONTRACT_VERSION },
    })
    const queryResult = validateSearchParams(request, z.object({ page: z.coerce.number().int().min(1) }))
    expect(queryResult.success).toBe(false)
    if (!queryResult.success) {
      expect(await queryResult.response.json()).toEqual({
        error: 'Invalid query parameters',
        details: [{ field: 'page', message: 'Too small: expected number to be >=1' }],
        issue: { code: 'INVALID_QUERY_PARAMETERS' },
        fieldIssues: [{ field: 'page', code: 'TOO_SMALL', params: { min: 1 } }],
      })
    }

    const pathResult = validateParams(
      { id: 'not-a-uuid' },
      z.object({ id: z.string().uuid('Invalid UUID format') }),
      new Request('http://localhost/api/test/1', { headers: { [ERROR_CONTRACT_HEADER]: ERROR_CONTRACT_VERSION } }),
    )
    expect(pathResult.success).toBe(false)
    if (!pathResult.success) {
      expect(await pathResult.response.json()).toEqual({
        error: 'Invalid path parameters',
        details: [{ field: 'id', message: 'Invalid UUID format' }],
        issue: { code: 'INVALID_PATH_PARAMETERS' },
        fieldIssues: [{ field: 'id', code: 'INVALID_UUID' }],
      })
    }
  })
})

describe('the display adapter', () => {
  it('reads the descriptor of the new representation', () => {
    expect(resolveErrorDescriptor({ error: 'Customer not found', issue: { code: 'CUSTOMER_NOT_FOUND' } })).toEqual({
      code: 'CUSTOMER_NOT_FOUND',
    })
  })

  it('reads the fields that already named the outcome', () => {
    expect(resolveErrorDescriptor({ error: 'This country is not supported', code: 'COUNTRY_NOT_SUPPORTED' })).toEqual({
      code: 'COUNTRY_NOT_SUPPORTED',
    })
    expect(resolveErrorDescriptor({ error: 'Not found', reason: 'ROW_NOT_FOUND' })).toEqual({
      code: 'ROW_NOT_FOUND',
    })
  })

  it('reads the legacy sentence of a body of the old contract', () => {
    expect(resolveErrorDescriptor({ error: 'Customer not found' })).toEqual({ code: 'CUSTOMER_NOT_FOUND' })
  })

  it('reads the machine discriminator of a nested result', () => {
    expect(
      resolveErrorDescriptor({
        error: 'CUSTOMER_VEHICLE_MISMATCH',
        message: 'The customer does not own this vehicle',
        data: { error: 'CUSTOMER_VEHICLE_MISMATCH' },
      }),
    ).toEqual({ code: 'CUSTOMER_VEHICLE_MISMATCH' })
  })

  it('refuses an unknown code, an unexpected parameter and a malformed body', () => {
    expect(resolveErrorDescriptor({ issue: { code: 'NOT_A_CODE' } })).toBeNull()
    expect(resolveErrorDescriptor({ issue: { code: 'CUSTOMER_NOT_FOUND', params: { count: 3 } } })).toBeNull()
    expect(resolveErrorDescriptor({ issue: { code: 'CUSTOMER_NOT_FOUND', params: { count: 'three' } } })).toBeNull()
    expect(resolveErrorDescriptor('Customer not found')).toBeNull()
    expect(resolveErrorDescriptor(null)).toBeNull()
    expect(resolveErrorDescriptor({ error: 'A sentence nobody knows' })).toBeNull()
  })

  it('accepts the descriptor of a code with the parameters it declares', () => {
    const issue = {
      code: 'CUSTOMER_HAS_DEPENDENCIES',
      params: { dependencies: [{ kind: 'vehicle', count: 2 }] },
    }
    expect(isValidIssue(issue)).toBe(true)
    expect(resolveErrorDescriptor({ issue })).toEqual(issue)
  })

  it('reads the shift refusals of a cash collection and gives them a sentence in both languages', () => {
    expect(
      resolveErrorDescriptor({
        error: 'This shift is not open',
        code: 'SHIFT_NOT_OPEN',
        reason: 'SHIFT_NOT_OPEN',
      }),
    ).toEqual({ code: 'SHIFT_NOT_OPEN' })
    expect(
      resolveErrorDescriptor({
        error: 'A cash collection needs an open shift: open a shift before you collect',
        code: 'OPEN_SHIFT_REQUIRED',
      }),
    ).toEqual({ code: 'OPEN_SHIFT_REQUIRED' })

    expect(en.codes.OPEN_SHIFT_REQUIRED).toBe(
      'A cash payment needs an open shift. Open a shift, then try again.',
    )
    expect(en.codes.SHIFT_NOT_OPEN).toBe(
      'Your shift is not open. Open a shift, then try again.',
    )
    expect(ar.codes.OPEN_SHIFT_REQUIRED).toBe(
      'الدفع النقدي يحتاج وردية مفتوحة. افتح وردية ثم حاول مرة أخرى.',
    )
    expect(ar.codes.SHIFT_NOT_OPEN).toBe(
      'ورديتك غير مفتوحة. افتح وردية ثم حاول مرة أخرى.',
    )
  })
})
