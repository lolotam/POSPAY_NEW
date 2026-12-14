/** @jest-environment node */

/**
 * SEC-AILOG: an error with no company is never sent to the AI provider unless
 * its caller marks it as the platform's own, and the SQL text and bound values
 * of a database error are stored and sent nowhere.
 */

const inserted: Array<Record<string, unknown>> = []
const mockGenerateText = jest.fn(async () => ({ text: 'analysis\nsuggestion' }))

function fakeDb() {
  return {
    update: () => ({
      set: () => ({
        where: () => ({ returning: async () => [] }),
      }),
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
import { sanitizeError } from '../error-sanitize'

const flush = () => new Promise((resolve) => setTimeout(resolve, 20))

function drizzleError(): Error {
  const cause = Object.assign(new Error('duplicate key value violates unique constraint "users_email_key"'), {
    code: '23505',
    constraint: 'users_email_key',
    table: 'users',
    detail: 'Key (email)=(secret@customer.test) already exists.',
  })
  const error = new Error('Failed query: insert into "users" ("email", "password_hash") values ($1, $2)\nparams: secret@customer.test,hash-value')
  error.name = 'DrizzleQueryError'
  ;(error as { cause?: unknown }).cause = cause
  error.stack = `${error.name}: ${error.message}\n    at NodePgPreparedQuery.queryWithCache (session.ts:73:11)`
  return error
}

describe('SEC-AILOG', () => {
  beforeEach(() => {
    inserted.length = 0
    mockGenerateText.mockClear()
  })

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

  it('stores and sends no SQL text or bound value of a database error', async () => {
    logError('api/users', drizzleError(), { tenantId: '11111111-1111-4111-8111-111111111111' })
    await flush()

    const stored = JSON.stringify(inserted[0])
    expect(stored).not.toMatch(/insert into/i)
    expect(stored).not.toContain('secret@customer.test')
    expect(stored).not.toContain('hash-value')
    expect(stored).toContain('23505')
    expect(stored).toContain('users_email_key')

    expect(mockGenerateText).toHaveBeenCalledTimes(1)
    const prompt = JSON.stringify(mockGenerateText.mock.calls[0])
    expect(prompt).not.toMatch(/insert into/i)
    expect(prompt).not.toContain('secret@customer.test')
  })

  it('keeps the stack frames and withholds key values in a Postgres detail', () => {
    const { message, stack } = sanitizeError(new Error('Key (email)=(a@b.c) already exists.'))

    expect(message).toBe('Key (email)=(withheld) already exists.')
    expect(stack).toMatch(/^\s+at\s/m)
  })
})
