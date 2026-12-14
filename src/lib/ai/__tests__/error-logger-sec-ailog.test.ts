/** @jest-environment node */

/**
 * SEC-AILOG: an error with no company is never sent to the AI provider unless
 * its caller marks it as the platform's own, and no SQL text, bound value or
 * query-string token of an error is stored or sent.
 */

import { DrizzleQueryError } from 'drizzle-orm/errors'

const inserted: Array<Record<string, unknown>> = []
const updated: Array<Record<string, unknown>> = []
let dedupHit = false
const mockGenerateText = jest.fn(async () => ({ text: 'analysis\nsuggestion' }))

function fakeDb() {
  return {
    update: () => ({
      set: (values: Record<string, unknown>) => {
        updated.push(values)
        return { where: () => ({ returning: async () => (dedupHit ? [{ id: 'log-0' }] : []) }) }
      },
    }),
    insert: () => ({
      values: (row: Record<string, unknown>) => {
        inserted.push(row)
        return { returning: async () => [{ id: 'log-1', tenantId: row.tenantId ?? null }] }
      },
    }),
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ aiEnabled: true }] }) }) }),
  }
}

jest.mock('@/lib/db/tenant-context', () => ({
  withoutTenant: async (fn: (db: unknown) => unknown) => fn(fakeDb()),
  withTenant: async (_ctx: unknown, fn: (db: unknown) => unknown) => fn(fakeDb()),
}))
jest.mock('@/lib/db/system-tenant', () => ({ systemTenant: (id: string) => ({ user: { tenantId: id } }) }))
jest.mock('../gemini', () => ({
  isAIEnabled: () => true,
  generateText: (...args: unknown[]) => mockGenerateText(...(args as [])),
}))

import { logError } from '../error-logger'
import { sanitizeError, sanitizeErrorMessage } from '../error-sanitize'

const TENANT = '11111111-1111-4111-8111-111111111111'
const flush = () => new Promise((resolve) => setTimeout(resolve, 20))

/** A real DrizzleQueryError over a Postgres unique violation, with a multi-line bound value. */
function databaseError(query = 'insert into "users" ("email", "note") values ($1, $2)'): Error {
  const cause = Object.assign(new Error('duplicate key value violates unique constraint "users_email_key"'), {
    code: '23505',
    severity: 'ERROR',
    constraint: 'users_email_key',
    table: 'users',
    detail: 'Key (email)=(secret@customer.test) already exists.',
  })
  return new DrizzleQueryError(query, ['secret@customer.test', 'line one\n    at secret-in-a-param (fake.ts:1:1)'], cause)
}

describe('SEC-AILOG', () => {
  let consoleError: jest.SpyInstance

  beforeEach(() => {
    inserted.length = 0
    updated.length = 0
    dedupHit = false
    mockGenerateText.mockClear()
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => consoleError.mockRestore())

  it('never sends an error with no company to the AI provider', async () => {
    logError('api/items', new Error('boom'))
    await flush()

    expect(inserted).toHaveLength(1)
    expect(mockGenerateText).not.toHaveBeenCalled()
  })

  it('sends an error with no company only when its caller marks it as the platform own', async () => {
    logError('cron/cleanup', new Error('boom'), { platformOnly: true })
    await flush()

    expect(mockGenerateText).toHaveBeenCalledTimes(1)
  })

  it('stores and sends no SQL text or bound value of a database error, multi-line values included', async () => {
    logError('api/users', databaseError(), { tenantId: TENANT })
    await flush()

    const stored = JSON.stringify(inserted[0])
    expect(stored).not.toMatch(/insert into/i)
    expect(stored).not.toContain('secret@customer.test')
    expect(stored).not.toContain('secret-in-a-param')
    expect(stored).toContain('23505')
    expect(stored).toContain('users_email_key')

    const prompt = JSON.stringify(mockGenerateText.mock.calls[0])
    expect(prompt).not.toMatch(/insert into/i)
    expect(prompt).not.toContain('secret@customer.test')
    expect(prompt).not.toContain('secret-in-a-param')
  })

  it('stores no bound value in the stack the de-duplication update writes', async () => {
    dedupHit = true
    logError('api/users', databaseError(), { tenantId: TENANT })
    await flush()

    expect(JSON.stringify(updated.map((u) => u.stack))).not.toContain('secret-in-a-param')
    expect(JSON.stringify(updated.map((u) => u.stack))).not.toContain('secret@customer.test')
  })

  it('keeps two different failing queries apart in the de-duplication keys', () => {
    const a = sanitizeError(databaseError('insert into "users" ("email") values ($1)'))
    const b = sanitizeError(databaseError('update "users" set "email" = $1 where "id" = $2'))

    expect(a.message).toBe(b.message)
    expect(a.identity).not.toBe(b.identity)
    expect(a.identity).not.toMatch(/insert|update|values/i)
  })

  it('stores the path without its query string and the params by name only', async () => {
    logError('ws', new Error('connect failed'), {
      tenantId: TENANT,
      path: '/ws?token=secret-token',
      params: { message: 'raw secret detail' },
    })
    await flush()

    const stored = JSON.stringify(inserted[0])
    expect(stored).not.toContain('secret-token')
    expect(stored).not.toContain('raw secret detail')
    expect(stored).toContain('paramKeys')
  })

  it('prints the raw error once to the server console', async () => {
    const error = databaseError()
    logError('api/users', error, { tenantId: TENANT })
    await flush()

    const raw = consoleError.mock.calls.filter((call) => String(call[1]).includes('Failed query:'))
    expect(raw).toHaveLength(1)
  })

  it('withholds a Postgres key value and keeps the stack frames', () => {
    const { message, stack } = sanitizeError(new Error('Key (email)=(a@b.c) already exists.'))

    expect(message).toBe('Key (email)=(withheld)')
    expect(stack).toMatch(/^ {4}at \S/m)
  })

  it('sanitizes a long hostile message in linear time', () => {
    const hostile = 'select '.repeat(200_000)
    const started = Date.now()
    sanitizeErrorMessage(hostile)
    expect(Date.now() - started).toBeLessThan(200)
  })
})

describe('SEC-AILOG round 2', () => {
  it('withholds a token carried in an invitation path and the query of any url', () => {
    const { sanitizeUrl } = jest.requireActual('../error-sanitize') as typeof import('../error-sanitize')
    expect(sanitizeUrl('https://a.test/invite/abc123?x=1#y')).toBe('https://a.test/invite/(token)')
  })

  it('withholds a Postgres key value that runs over a second line', () => {
    expect(sanitizeErrorMessage('Key (note)=(line one\nline two) already exists.')).toBe('Key (note)=(withheld)')
  })

  it('withholds a message that quotes SQL without the Failed query prefix', () => {
    expect(sanitizeErrorMessage('bad: SELECT name FROM users WHERE id = 7')).not.toMatch(/users/)
  })

  it('reads no frames from a stack whose header is not the message', () => {
    const error = new Error('safe')
    error.stack = 'Custom header\n    at secret-line (x.ts:1:1)'
    expect(sanitizeError(error).stack).toBeUndefined()
  })

  it('keeps two text-only Failed query errors apart in the de-duplication keys', () => {
    const a = sanitizeError(new Error('Failed query: select 1 from a\nparams: 1'))
    const b = sanitizeError(new Error('Failed query: select 1 from b\nparams: 1'))
    expect(a.identity).not.toBe(b.identity)
  })

  it('takes Postgres fields only from database errors in the cause chain', () => {
    const cause = Object.assign(new Error('x'), { code: '23505', severity: 'ERROR', table: 'users' })
    const wrapper = Object.assign(new Error('wrap', { cause }), { table: 'secret_wrapper_table' })
    expect(sanitizeError(wrapper).message).not.toContain('secret_wrapper_table')
  })
})
