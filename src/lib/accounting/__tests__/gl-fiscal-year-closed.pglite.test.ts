/** @jest-environment node */

/**
 * F5 writer contract (payroll corrections §4.3 / §6.3 F5-10):
 * both ledger writers throw the typed closed-year refusal with the v1 message
 * verbatim, write no row, and glRefusal remains 400-only.
 */

import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import type { PoolClient } from 'pg'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import * as schema from '@/lib/db/schema'
import * as gl from '@/lib/accounting/gl'
import { glRefusal } from '@/lib/accounting/gl-refusal'

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.setTimeout(900_000)

type QueryConfig = string | { text: string; values?: unknown[]; rowMode?: 'array' }

interface TestClient {
  query: (queryOrText: QueryConfig, values?: unknown[]) => Promise<unknown>
  release: () => void
}

interface ClosedYearErrorConstructor {
  new (message?: string): Error & { readonly code?: string; readonly name: string }
}

let db: any
let pglite: PGliteType
let client: TestClient
let tenantId: string
let closedYearId: string
let accountA: string
let accountB: string

async function rows<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const result = (await client.query(text, params)) as { rows?: T[] }
  return result.rows ?? []
}

function closedYearErrorClass(): ClosedYearErrorConstructor | undefined {
  return (gl as unknown as { GLFiscalYearClosedError?: ClosedYearErrorConstructor }).GLFiscalYearClosedError
}

function requireClosedYearErrorClass(): ClosedYearErrorConstructor {
  const Kind = closedYearErrorClass()
  if (typeof Kind !== 'function') {
    throw new Error('GLFiscalYearClosedError is not exported from src/lib/accounting/gl.ts')
  }
  return Kind
}

async function catchFailure(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run()
    return undefined
  } catch (error) {
    return error
  }
}

async function countVoucherRows(voucherId: string): Promise<number> {
  const [row] = await rows<{ count: number }>(
    `SELECT count(*)::int AS count
       FROM public.gl_entries
      WHERE tenant_id = $1::uuid AND voucher_id = $2::uuid`,
    [tenantId, voucherId],
  )
  return row?.count ?? 0
}

beforeAll(async () => {
  pglite = await createMigratedPglite()
  const pool = pgliteAsPool(pglite)
  client = await pool.connect()
  db = drizzle(client as unknown as PoolClient, { schema })

  tenantId = randomUUID()
  closedYearId = randomUUID()
  accountA = randomUUID()
  accountB = randomUUID()

  await rows(
    `INSERT INTO public.tenants (id, name, slug, email, business_type, currency, tax_rate,
       tax_inclusive, timezone) VALUES ($1::uuid, 'Closed-year GL', $2, $3, 'retail', 'KWD', 0,
       false, 'Asia/Kuwait')`,
    [tenantId, `closed-gl-${tenantId.slice(0, 8)}`, 'owner@closed-gl.test'],
  )
  await rows(
    `INSERT INTO public.tenant_usage (tenant_id) VALUES ($1::uuid) ON CONFLICT DO NOTHING`,
    [tenantId],
  )
  await rows(
    `INSERT INTO public.chart_of_accounts (id, tenant_id, name, account_number, root_type,
       account_type, is_group, currency, balance, is_active) VALUES
       ($1::uuid, $3::uuid, 'Closed-year asset A', '1101', 'asset', 'current_asset', false, 'KWD', '0.000', true),
       ($2::uuid, $3::uuid, 'Closed-year asset B', '1102', 'asset', 'current_asset', false, 'KWD', '0.000', true)`,
    [accountA, accountB, tenantId],
  )
  await rows(
    `INSERT INTO public.fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
     VALUES ($1::uuid, $2::uuid, 'FY-2026-CLOSED', '2026-01-01', '2026-12-31', true)`,
    [closedYearId, tenantId],
  )
}, 600_000)

afterAll(async () => {
  if (pglite) await pglite.close()
})

describe('closed fiscal year writer refusals (F5)', () => {
  it('createGLEntries throws GLFiscalYearClosedError with the verbatim v1 message and writes no rows', async () => {
    const ClosedError = requireClosedYearErrorClass()
    const voucherId = randomUUID()
    const caught = await catchFailure(() =>
      db.transaction((tx: any) =>
        gl.createGLEntries(tx, {
          tenantId,
          postingDate: '2026-06-15',
          voucherType: 'journal_entry',
          voucherId,
          fiscalYearId: closedYearId,
          entries: [
            { accountId: accountA, debit: '10.000', credit: '0.000' },
            { accountId: accountB, debit: '0.000', credit: '10.000' },
          ],
        }),
      ),
    )

    expect(caught).toBeInstanceOf(ClosedError)
    const error = caught as Error & { code?: string; name?: string }
    expect(error.name).toBe('GLFiscalYearClosedError')
    expect(error.code).toBe('GL_FISCAL_YEAR_CLOSED')
    expect(error.message).toBe(
      'Cannot post to closed fiscal year "FY-2026-CLOSED". Reopen the fiscal year first.',
    )
    expect(error.message).toMatch(/\bclosed\b|\boutside the fiscal year\b/i)
    expect(await countVoucherRows(voucherId)).toBe(0)
  })

  it('createExactGLEntries throws GLFiscalYearClosedError with the verbatim v1 message and writes no rows', async () => {
    const ClosedError = requireClosedYearErrorClass()
    const voucherId = randomUUID()
    const caught = await catchFailure(() =>
      db.transaction((tx: any) =>
        gl.createExactGLEntries(tx, {
          tenantId,
          postingDate: '2026-06-15',
          voucherType: 'payroll_run',
          voucherId,
          voucherNumber: 'EXACT-CLOSED-1',
          fiscalYearId: closedYearId,
          entries: [
            { accountId: accountA, debit: '10.000', credit: '0.000' },
            { accountId: accountB, debit: '0.000', credit: '10.000' },
          ],
        }),
      ),
    )

    expect(caught).toBeInstanceOf(ClosedError)
    const error = caught as Error & { code?: string; name?: string }
    expect(error.name).toBe('GLFiscalYearClosedError')
    expect(error.code).toBe('GL_FISCAL_YEAR_CLOSED')
    expect(error.message).toBe('The fiscal year FY-2026-CLOSED is closed')
    expect(error.message).toMatch(/\bclosed\b|\boutside the fiscal year\b/i)
    expect(await countVoucherRows(voucherId)).toBe(0)
  })

  it('keeps glRefusal 400-only for the new closed-year class', () => {
    const ClosedError = requireClosedYearErrorClass()
    const closed = new ClosedError('The fiscal year FY-2026-CLOSED is closed')
    expect(glRefusal(closed)).toBeNull()
  })
})
