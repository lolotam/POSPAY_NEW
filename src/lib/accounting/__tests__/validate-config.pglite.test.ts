/** @jest-environment node */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
}

const TENANT_INCOMPLETE_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_COMPLETE_ID = '22222222-2222-4222-8222-222222222222'

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

jest.mock('@/lib/db', () => {
  const dbProxy = new Proxy(
    {},
    {
      get(_target, prop) {
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      },
    }
  )

  return {
    db: dbProxy,
    // Deliberately ignore tenantId just like PGlite test harnesses do, so the
    // explicit .where(eq(accountingSettings.tenantId, tenantId)) filter is proved.
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb())
    ),
  }
})

import { requireAccountingConfig } from '@/lib/accounting/validate-config'

describe('requireAccountingConfig tenant filtering (PGlite)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const fakeClient = {
      async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

        const res = await pglite.query(
          text,
          params,
          rowMode === 'array' ? { rowMode: 'array' } : undefined
        )

        return {
          rows: res.rows,
          rowCount: res.affectedRows ?? res.rows.length,
          fields: res.fields,
          command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
        }
      },
      release: () => {},
    }

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journal = JSON.parse(
      fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')
    ) as { entries: Array<{ tag: string }> }

    for (const entry of journal.entries) {
      const rawSql = fs.readFileSync(path.join(drizzleDir, `${entry.tag}.sql`), 'utf8')
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      for (const piece of statements) {
        await pglite.exec(piece)
      }
    }

    testDb = drizzle(fakeClient as never, { schema })

    await testDb.insert(schema.tenants).values([
      {
        id: TENANT_INCOMPLETE_ID,
        name: 'Incomplete Tenant',
        slug: 'incomplete-tenant',
        email: 'incomplete@example.com',
        currency: 'KWD',
      },
      {
        id: TENANT_COMPLETE_ID,
        name: 'Complete Tenant',
        slug: 'complete-tenant',
        email: 'complete@example.com',
        currency: 'KWD',
      },
    ])

    const incomeId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
    const receivableId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
    const cashId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3'

    await testDb.insert(schema.chartOfAccounts).values([
      {
        id: incomeId,
        tenantId: TENANT_COMPLETE_ID,
        name: 'Sales Revenue',
        accountNumber: '4100',
        rootType: 'income',
        accountType: 'income_account',
        currency: 'KWD',
      },
      {
        id: receivableId,
        tenantId: TENANT_COMPLETE_ID,
        name: 'Accounts Receivable',
        accountNumber: '1100',
        rootType: 'asset',
        accountType: 'receivable',
        currency: 'KWD',
      },
      {
        id: cashId,
        tenantId: TENANT_COMPLETE_ID,
        name: 'Cash',
        accountNumber: '1200',
        rootType: 'asset',
        accountType: 'cash',
        currency: 'KWD',
      },
    ])

    // Insert the incomplete tenant FIRST so an unfiltered .limit(1) reads it.
    await testDb.insert(schema.accountingSettings).values([
      {
        id: '99999999-9999-4999-8999-999999999991',
        tenantId: TENANT_INCOMPLETE_ID,
        autoPostSales: true,
        defaultIncomeAccountId: null,
        defaultReceivableAccountId: null,
        defaultCashAccountId: null,
      },
      {
        id: '99999999-9999-4999-8999-999999999992',
        tenantId: TENANT_COMPLETE_ID,
        autoPostSales: true,
        defaultIncomeAccountId: incomeId,
        defaultReceivableAccountId: receivableId,
        defaultCashAccountId: cashId,
      },
    ])
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  it('returns null for a configured tenant even when another tenant has missing accounts', async () => {
    const completeResult = await requireAccountingConfig(null, TENANT_COMPLETE_ID, 'sale')
    expect(completeResult).toBeNull()

    const incompleteResult = await requireAccountingConfig(null, TENANT_INCOMPLETE_ID, 'sale')
    expect(incompleteResult).not.toBeNull()
    expect(incompleteResult?.status).toBe(400)
    const body = (await incompleteResult?.json()) as { code: string }
    expect(body.code).toBe('GL_ACCOUNTS_MISSING')
  })
})
