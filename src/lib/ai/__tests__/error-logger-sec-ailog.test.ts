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
/** The rows the tenants re-read of the logger returns (L3: parametrised). */
let tenantRows: Array<{ aiEnabled: boolean }> = [{ aiEnabled: true }]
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
    select: () => ({ from: () => ({ where: () => ({ limit: async () => tenantRows }) }) }),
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

jest.mock('next/headers', () => ({ cookies: jest.fn(async () => { throw new Error('outside a request') }) }))

import { cookies } from 'next/headers'
import { logError } from '../error-logger'
import { boundedRawError, sanitizeBrowserInfo, sanitizeError, sanitizeErrorMessage, sanitizeUrl } from '../error-sanitize'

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
    tenantRows = [{ aiEnabled: true }]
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

describe('SEC-AILOG round 4', () => {
  let consoleError: jest.SpyInstance

  beforeEach(() => {
    inserted.length = 0
    updated.length = 0
    dedupHit = false
    tenantRows = [{ aiEnabled: true }]
    mockGenerateText.mockClear()
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => consoleError.mockRestore())

  it('M1 withholds a statement keyword that carries no clause word', () => {
    expect(sanitizeErrorMessage("SELECT 'x'")).toBe('(message withheld: it quotes SQL)')
    expect(sanitizeErrorMessage('bad: INSERT "users"')).toBe('(message withheld: it quotes SQL)')
  })

  it('M1 withholds a Postgres key value written without a space', () => {
    expect(sanitizeErrorMessage('Key(email)=(secret@customer.test) already exists.')).toBe('Key(email)=(withheld)')
  })

  it('M1 removes a params block together with its continuation lines', () => {
    const sanitized = sanitizeErrorMessage(
      'boom\nparams: secret-one\n    at secret-in-a-param (fake.ts:1:1)\nsecond secret line',
    )

    expect(sanitized).toBe('boom')
    expect(sanitized).not.toContain('secret-one')
    expect(sanitized).not.toContain('secret-in-a-param')
    expect(sanitized).not.toContain('second secret line')
  })

  it('M1 keeps its scans linear on a hostile params and url text', () => {
    const hostile = ('params: "x\nhttps://a.test/invite/abc?token=abc\n').repeat(20_000)
    const started = Date.now()
    sanitizeErrorMessage(hostile)
    expect(Date.now() - started).toBeLessThan(200)
  })

  it('M2 sanitizes a url embedded in a message like sanitizeUrl does', () => {
    const sanitized = sanitizeErrorMessage('failed at https://x.test/reset-password?token=abc#step')
    expect(sanitized).toBe('failed at https://x.test/reset-password')

    const invited = sanitizeErrorMessage('see https://x.test/invite/abc123?x=1 for the link')
    expect(invited).not.toContain('abc123')
    expect(invited).not.toContain('x=1')
    expect(invited).toContain('https://x.test/invite/(token)')
  })

  it('M3 reads frames only from a stack that starts with the header', () => {
    const error = new Error('boom')
    error.stack = 'boom\n    at secret-line (x.ts:1:1)'

    expect(sanitizeError(error).stack).toBeUndefined()
  })

  it('M3 sanitizes the urls of the frames it keeps', () => {
    const error = new Error('boom')
    error.stack = 'Error: boom\n    at load (https://x.test/invite/abc123?token=abc:1:2)\n    at keep (/app/src/x.ts:3:4)'

    const { stack } = sanitizeError(error)
    expect(stack).toContain('/invite/(token)')
    expect(stack).toContain('at keep (/app/src/x.ts:3:4)')
    expect(stack).not.toContain('abc123')
    expect(stack).not.toContain('token=abc')
  })

  it('M4 withholds a payment reference carried in a url path', () => {
    expect(sanitizeUrl('https://a.test/pay/ORD-123?x=1')).toBe('https://a.test/pay/(token)')
  })

  it('M6 keeps only the whitelisted browser fields, each capped', () => {
    const safe = sanitizeBrowserInfo({
      userAgent: 'x'.repeat(500),
      language: 'en',
      platform: 'Win32',
      screen: { width: 1920, height: 1080, secret: 'no' },
      viewport: { width: 800, height: 600 },
      timezone: 'Asia/Kuwait',
      cookie: 'session=secret',
      evil: 'secret-token',
    })

    expect(safe).not.toBeNull()
    expect(Object.keys(safe as object).sort()).toEqual(['language', 'platform', 'screen', 'timezone', 'userAgent', 'viewport'])
    expect((safe as Record<string, string>).userAgent).toHaveLength(200)
    expect((safe as Record<string, unknown>).screen).toEqual({ width: 1920, height: 1080 })
    expect(JSON.stringify(safe).length).toBeLessThanOrEqual(2000)
  })

  it('M6 drops a browser info that is not an object or holds nothing whitelisted', () => {
    expect(sanitizeBrowserInfo('session=secret')).toBeNull()
    expect(sanitizeBrowserInfo(null)).toBeNull()
    expect(sanitizeBrowserInfo({ cookie: 'session=secret' })).toBeNull()
  })

  it('L1 keeps the class name of a DrizzleQueryError whose name is Error', () => {
    const error = databaseError()
    expect(error.name).toBe('Error')

    const { message, identity } = sanitizeError(error)
    expect(message).toContain('DrizzleQueryError')
    expect(identity).toContain('DrizzleQueryError')
    expect(message).toContain('23505')
    expect(message).not.toContain('secret@customer.test')
  })

  it('L2 does not throw on a thrown value that cannot be printed', () => {
    const thrown = Object.create(null)

    expect(boundedRawError(thrown)).toBe('(unprintable thrown value)')
    expect(() => logError('api/items', thrown)).not.toThrow()
  })

  it('L2 stores a thrown value that cannot be printed', async () => {
    logError('api/items', Object.create(null), { tenantId: TENANT })
    await flush()

    expect(inserted).toHaveLength(1)
    expect(inserted[0].message).toBe('(unprintable thrown value)')
  })

  it.each([
    ['the company has AI off', [{ aiEnabled: false }]],
    ['the company row is missing', []],
  ])('L3 sends nothing to the AI provider when %s, whatever platformOnly says', async (_case, rows) => {
    tenantRows = rows as Array<{ aiEnabled: boolean }>
    logError('api/items', new Error('boom'), { tenantId: TENANT, platformOnly: true })
    await flush()

    expect(inserted).toHaveLength(1)
    expect(mockGenerateText).not.toHaveBeenCalled()
  })
})

describe('SEC-AILOG round 4 follow-up', () => {
  it('follow-up 1 removes every params line of a repeated block', () => {
    const sanitized = sanitizeErrorMessage('boom\nparams: one\nparams: two')

    expect(sanitized).not.toContain('one')
    expect(sanitized).not.toContain('two')
  })

  it('follow-up 2 withholds a statement keyword whose quote opens the next line', () => {
    expect(sanitizeErrorMessage("SELECT\n'x'")).toBe('(message withheld: it quotes SQL)')
  })

  it('follow-up 2 keeps a params block until a known Postgres field', () => {
    const sanitized = sanitizeErrorMessage('boom\nparams: one\nEmail: example.test')

    expect(sanitized).not.toContain('example.test')
    expect(sanitizeErrorMessage('boom\nparams: one\ndetail: Key (email)=(a@b.c)')).toContain('detail:')
  })

  it('follow-up 3 cuts the query of an IPv6 url and of a bare query string', () => {
    expect(sanitizeErrorMessage('boom http://[::1]/reset-password?token=example')).toBe('boom http://[::1]/reset-password')
    expect(sanitizeErrorMessage('boom ?note=(sample)&token=example')).not.toContain('token=example')
  })

  it('follow-up 4 reads no frames when the header is only a prefix of the stack', () => {
    const error = new Error('boom')
    error.stack = 'Error: booming\n    at app (x.ts:1:2)'

    expect(sanitizeError(error).stack).toBeUndefined()
  })

  it('follow-up 5 does not throw when the constructor getter of the error throws', () => {
    const error = Object.assign(new Error('boom'), { query: 'select 1 from a', params: [] })
    Object.defineProperty(error, 'constructor', {
      get() {
        throw new Error('constructor is a trap')
      },
    })

    expect(() => sanitizeError(error)).not.toThrow()
    expect(sanitizeError(error).message).toContain('Database error')
  })

  it('follow-up 6 keeps a plain bug-report title that quotes a word', () => {
    expect(sanitizeErrorMessage("Can't select 'Cash' on checkout")).toBe("Can't select 'Cash' on checkout")
    expect(sanitizeErrorMessage("Cannot delete 'x' from cart")).toBe("Cannot delete 'x' from cart")
  })

  it('follow-up 6 still withholds the titles that quote a statement', () => {
    expect(sanitizeErrorMessage("SELECT 'x'")).toBe('(message withheld: it quotes SQL)')
    expect(sanitizeErrorMessage('select * from users')).toBe('(message withheld: it quotes SQL)')
    expect(sanitizeErrorMessage('delete from users where id = 1')).toBe('(message withheld: it quotes SQL)')
    expect(sanitizeErrorMessage("SELECT\n'x'")).toBe('(message withheld: it quotes SQL)')
    expect(sanitizeErrorMessage('bad: SELECT name FROM users WHERE id = 7')).toBe('(message withheld: it quotes SQL)')
  })

  it('follow-up 6 keeps its scan linear on a hostile labelled text', () => {
    const hostile = ('a: select "x" from b\n').repeat(20_000)
    const started = Date.now()
    sanitizeErrorMessage(hostile)
    expect(Date.now() - started).toBeLessThan(200)
  })
})

  it('follow-up A counts a statement keyword that follows an opening quote or parenthesis', () => {
    expect(sanitizeErrorMessage('Query "SELECT * FROM users WHERE email = \'a@b\'" failed')).toBe('(message withheld: it quotes SQL)')
    expect(sanitizeErrorMessage('failed (select * from users where id = 1)')).toBe('(message withheld: it quotes SQL)')
  })

  it('follow-up A keeps a sentence whose keyword is not quoted', () => {
    expect(sanitizeErrorMessage("Can't select 'Cash' on checkout")).toBe("Can't select 'Cash' on checkout")
  })

  it('follow-up B cuts a query or a fragment that carries parameters', () => {
    expect(sanitizeErrorMessage('boom ?token=abc')).not.toContain('token=abc')
    expect(sanitizeErrorMessage('boom #access_token=x')).not.toContain('access_token=x')
    expect(sanitizeErrorMessage('boom ?a=1&b=2')).not.toContain('a=1&b=2')
  })

  it('follow-up B keeps ordinary text that carries a number sign or a question mark', () => {
    expect(sanitizeErrorMessage('order #1234 failed')).toBe('order #1234 failed')
    expect(sanitizeErrorMessage('item#5')).toBe('item#5')
  })

  it('follow-up B leaves sanitizeUrl cutting any query or fragment', () => {
    expect(sanitizeUrl('https://a.test/pos?x=1#y')).toBe('https://a.test/pos')
    expect(sanitizeUrl('https://a.test/pos#step')).toBe('https://a.test/pos')
  })

describe('I18N-AI-OTHER: the error analysis follows the language of the request', () => {
  beforeEach(() => {
    tenantRows = [{ aiEnabled: true }]
    mockGenerateText.mockClear()
    jest.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => jest.restoreAllMocks())

  function lastPrompt(): string {
    const calls = mockGenerateText.mock.calls as unknown as Array<[string, { systemPrompt: string }]>
    return calls[calls.length - 1][1].systemPrompt
  }

  it('writes the analysis in English when the request carries an English cookie', async () => {
    jest.mocked(cookies).mockImplementationOnce(async () => ({ get: () => ({ name: 'pp_locale', value: 'en' }) }) as never)
    logError('api/items', new Error('boom en'), { tenantId: TENANT })
    await flush()
    expect(lastPrompt()).toContain('Write the analysis and the suggestion in English.')
  })

  it('writes it in Arabic when no request is there to ask', async () => {
    logError('api/items', new Error('boom ar'), { tenantId: TENANT })
    await flush()
    expect(lastPrompt()).toContain('Write the analysis and the suggestion in Modern Standard Arabic.')
    // No currency is forced on an error, and the base prompt no longer asks for English.
    expect(lastPrompt()).not.toMatch(/\d decimals|plain-English/)
  })
})
