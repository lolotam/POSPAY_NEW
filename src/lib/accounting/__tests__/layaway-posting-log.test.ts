/** @jest-environment node */

/**
 * R34 round 2 (P2): the log of a refused layaway posting carries the company
 * and never the raw error. The error log asks the company for its consent
 * before it sends a record to an AI provider only when it knows the company,
 * and the sentence of a database error carries the SQL and its values.
 */

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

import { logError } from '@/lib/ai/error-logger'
import { LayawayPostingFailedError, logLayawayPostingRefusal } from '@/lib/accounting/layaway-posting'

const TENANT_ID = '11111111-1111-4111-8111-1111111111c1'
const RAW_SQL = 'Failed query: insert into "gl_entries" ("tenant_id","debit") values ($1,$2) params: 11111111,4.000'

describe('logLayawayPostingRefusal', () => {
  const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})
  afterAll(() => consoleError.mockRestore())

  it('logs the company and a clean sentence, never the SQL of the failed write', () => {
    const cause = new Error(RAW_SQL)
    cause.name = 'DrizzleQueryError'

    logLayawayPostingRefusal('api/layaways/payments', new LayawayPostingFailedError('the ledger refused the voucher', { cause }), TENANT_ID)

    expect(logError).toHaveBeenCalledTimes(1)
    const [source, logged, context] = (logError as jest.Mock).mock.calls[0]
    expect(source).toBe('api/layaways/payments')
    expect(context).toEqual({ tenantId: TENANT_ID })
    expect((logged as Error).message).toBe('GL_POSTING_FAILED: the ledger refused the layaway payment (DrizzleQueryError)')
    expect(JSON.stringify({ message: (logged as Error).message, stack: (logged as Error).stack })).not.toMatch(/gl_entries|params:|insert into/i)
  })
  it('never logs an error name it does not know, since a name can carry anything', () => {
    ;(logError as jest.Mock).mockClear()
    const cause = new Error('boom')
    cause.name = RAW_SQL

    logLayawayPostingRefusal('api/layaways', new LayawayPostingFailedError('the ledger refused the voucher', { cause }), TENANT_ID)

    const [, logged] = (logError as jest.Mock).mock.calls[0]
    expect((logged as Error).message).toBe('GL_POSTING_FAILED: the ledger refused the layaway payment (unknown)')
  })
  it('logs the kind from the fixed list even when the name changes between two reads', () => {
    ;(logError as jest.Mock).mockClear()
    const cause = new Error('boom')
    let reads = 0
    Object.defineProperty(cause, 'name', { get: () => (reads++ === 0 ? 'DrizzleQueryError' : RAW_SQL) })

    logLayawayPostingRefusal('api/layaways', new LayawayPostingFailedError('the ledger refused the voucher', { cause }), TENANT_ID)

    const [, logged] = (logError as jest.Mock).mock.calls[0]
    expect((logged as Error).message).toBe('GL_POSTING_FAILED: the ledger refused the layaway payment (DrizzleQueryError)')
    expect((logged as Error).stack).not.toMatch(/gl_entries|insert into/i)
  })
})
