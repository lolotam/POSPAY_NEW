/** @jest-environment node */

import Module from 'node:module'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import {
  getFreeWalletAmount,
  hasPendingCheckout,
  WALLET_RESERVATION_WINDOW_HOURS,
} from '../wallet-reservations'

// Load PGlite via Node's native Module._load outside Jest's VM sandbox,
// because PGlite's CJS bundle uses dynamic import() which Jest's VM rejects
// without --experimental-vm-modules.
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

let pglite: PGliteType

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

const db = drizzle(fakeClient as never)

const ACCOUNT_A = '11111111-1111-4111-8111-111111111111'
const ACCOUNT_B = '22222222-2222-4222-8222-222222222222'
const SUB_CURRENT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const SUB_OTHER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
const UNKNOWN_ACCOUNT = '99999999-9999-4999-8999-999999999999'

interface ReservationFixture {
  accountId?: string
  subscriptionId: string | null
  status?: 'pending' | 'success' | 'failed' | 'cancelled' | 'refunded' | 'charged_back'
  walletCreditApplied: string
  ageHours?: number
}

const MINIMAL_SCHEMA_SQL = `
  CREATE TYPE payhere_transaction_status AS ENUM (
    'pending',
    'success',
    'failed',
    'cancelled',
    'refunded',
    'charged_back'
  );

  CREATE TABLE accounts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    wallet_balance numeric(10,2) NOT NULL DEFAULT 0
  );

  CREATE TABLE payhere_transactions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL,
    subscription_id uuid,
    order_id varchar(100) NOT NULL UNIQUE,
    amount numeric(12,2) NOT NULL,
    status payhere_transaction_status NOT NULL DEFAULT 'pending',
    wallet_credit_applied numeric(12,2) DEFAULT '0',
    created_at timestamp NOT NULL DEFAULT now()
  );
`

describe('getFreeWalletAmount (PGlite)', () => {
  beforeAll(async () => {
    pglite = new PGlite()
    await pglite.exec(MINIMAL_SCHEMA_SQL)
  })

  beforeEach(async () => {
    await pglite.query('TRUNCATE payhere_transactions, accounts')
  })

  afterAll(async () => {
    await pglite.close()
  })

  test.each<{
    scenario: string
    balance: string
    rows: ReservationFixture[]
    expected: number
  }>([
    {
      scenario: 'no pending rows returns full balance',
      balance: '50.00',
      rows: [],
      expected: 50,
    },
    {
      scenario: 'pending row for another subscription within window subtracts credit',
      balance: '50.00',
      rows: [
        {
          subscriptionId: SUB_OTHER,
          walletCreditApplied: '20.00',
          ageHours: 1,
        },
      ],
      expected: 30,
    },
    {
      scenario: 'pending row for the same subscription is ignored on retry',
      balance: '50.00',
      rows: [
        {
          subscriptionId: SUB_CURRENT,
          walletCreditApplied: '20.00',
          ageHours: 1,
        },
      ],
      expected: 50,
    },
    {
      scenario: 'pending row for another subscription outside window is ignored',
      balance: '50.00',
      rows: [
        {
          subscriptionId: SUB_OTHER,
          walletCreditApplied: '20.00',
          ageHours: WALLET_RESERVATION_WINDOW_HOURS + 1,
        },
      ],
      expected: 50,
    },
    {
      scenario: 'non-pending row for another subscription is ignored',
      balance: '50.00',
      rows: [
        {
          subscriptionId: SUB_OTHER,
          status: 'success',
          walletCreditApplied: '20.00',
          ageHours: 1,
        },
      ],
      expected: 50,
    },
    {
      scenario: 'pending row with null subscription_id still counts as reserved',
      balance: '50.00',
      rows: [
        {
          subscriptionId: null,
          walletCreditApplied: '20.00',
          ageHours: 1,
        },
      ],
      expected: 30,
    },
    {
      scenario: 'reservations exceeding balance clamps free amount to 0',
      balance: '10.00',
      rows: [
        {
          subscriptionId: SUB_OTHER,
          walletCreditApplied: '25.00',
          ageHours: 1,
        },
      ],
      expected: 0,
    },
    {
      scenario: 'exact cents arithmetic avoids floating-point drift',
      balance: '10.10',
      rows: [
        {
          subscriptionId: SUB_OTHER,
          walletCreditApplied: '0.20',
          ageHours: 1,
        },
      ],
      expected: 9.9,
    },
    {
      scenario: 'pending row belonging to a different account is ignored',
      balance: '50.00',
      rows: [
        {
          accountId: ACCOUNT_B,
          subscriptionId: SUB_OTHER,
          walletCreditApplied: '20.00',
          ageHours: 1,
        },
      ],
      expected: 50,
    },
  ])('$scenario', async ({ balance, rows, expected }) => {
    await pglite.query(
      'INSERT INTO accounts (id, wallet_balance) VALUES ($1, $2)',
      [ACCOUNT_A, balance]
    )

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]
      const ageHours = row.ageHours ?? 1
      await pglite.query(
        `INSERT INTO payhere_transactions
          (account_id, subscription_id, order_id, amount, status, wallet_credit_applied, created_at)
         VALUES
          ($1, $2, $3, $4, $5, $6, now() - make_interval(hours => $7::int))`,
        [
          row.accountId ?? ACCOUNT_A,
          row.subscriptionId,
          `ORDER-${i + 1}`,
          '100.00',
          row.status ?? 'pending',
          row.walletCreditApplied,
          ageHours,
        ]
      )
    }

    const free = await db.transaction((tx) =>
      getFreeWalletAmount(tx as never, ACCOUNT_A, SUB_CURRENT)
    )

    expect(free).toBe(expected)
  })

  it('unknown accountId returns 0', async () => {
    const free = await db.transaction((tx) =>
      getFreeWalletAmount(tx as never, UNKNOWN_ACCOUNT, SUB_CURRENT)
    )

    expect(free).toBe(0)
  })
})

describe('hasPendingCheckout', () => {
  beforeAll(async () => {
    pglite = new PGlite()
    await pglite.exec(MINIMAL_SCHEMA_SQL)
  })

  beforeEach(async () => {
    await pglite.query('TRUNCATE payhere_transactions, accounts')
  })

  afterAll(async () => {
    await pglite.close()
  })

  async function insertPayhereRow(row: {
    subscriptionId: string | null
    status?: ReservationFixture['status']
    ageHours: number
    orderId: string
  }) {
    await pglite.query(
      `INSERT INTO payhere_transactions
        (account_id, subscription_id, order_id, amount, status, wallet_credit_applied, created_at)
       VALUES
        ($1, $2, $3, $4, $5, $6, now() - make_interval(hours => $7::int))`,
      [
        ACCOUNT_A,
        row.subscriptionId,
        row.orderId,
        '100.00',
        row.status ?? 'pending',
        '0.00',
        row.ageHours,
      ]
    )
  }

  test.each<{
    scenario: string
    rows: Array<{
      subscriptionId: string | null
      status?: 'pending' | 'success' | 'failed' | 'cancelled'
      ageHours: number
    }>
  }>([
    {
      scenario: 'no rows for subscription returns pending false',
      rows: [],
    },
    {
      scenario: 'pending row outside reservation window returns pending false',
      rows: [{ subscriptionId: SUB_CURRENT, status: 'pending', ageHours: WALLET_RESERVATION_WINDOW_HOURS + 1 }],
    },
    {
      scenario: 'non-pending row with status success returns pending false',
      rows: [{ subscriptionId: SUB_CURRENT, status: 'success', ageHours: 1 }],
    },
    {
      scenario: 'non-pending row with status failed returns pending false',
      rows: [{ subscriptionId: SUB_CURRENT, status: 'failed', ageHours: 1 }],
    },
    {
      scenario: 'non-pending row with status cancelled returns pending false',
      rows: [{ subscriptionId: SUB_CURRENT, status: 'cancelled', ageHours: 1 }],
    },
    {
      scenario: 'pending row for a different subscription returns pending false',
      rows: [{ subscriptionId: SUB_OTHER, status: 'pending', ageHours: 1 }],
    },
  ])('$scenario', async ({ rows }) => {
    for (let i = 0; i < rows.length; i++) {
      await insertPayhereRow({ ...rows[i], orderId: `HPC-FALSE-${i + 1}` })
    }

    const result = await db.transaction((tx) =>
      hasPendingCheckout(tx as never, SUB_CURRENT)
    )

    expect(result).toEqual({ pending: false })
  })

  it('pending row created 1 hour ago returns pending true with remaining seconds near window minus 1h', async () => {
    await insertPayhereRow({
      subscriptionId: SUB_CURRENT,
      status: 'pending',
      ageHours: 1,
      orderId: 'HPC-TRUE-1',
    })

    const result = await db.transaction((tx) =>
      hasPendingCheckout(tx as never, SUB_CURRENT)
    )

    expect(result.pending).toBe(true)
    if (result.pending) {
      const expected = (WALLET_RESERVATION_WINDOW_HOURS - 1) * 3600
      expect(Number.isInteger(result.expiresInSeconds)).toBe(true)
      expect(result.expiresInSeconds).toBeGreaterThan(0)
      expect(result.expiresInSeconds).toBeLessThanOrEqual(WALLET_RESERVATION_WINDOW_HOURS * 3600)
      expect(Math.abs(result.expiresInSeconds - expected)).toBeLessThanOrEqual(120)
    }
  })

  it('two pending rows (1h and 5h ago) returns expiresInSeconds from the newest row', async () => {
    await insertPayhereRow({
      subscriptionId: SUB_CURRENT,
      status: 'pending',
      ageHours: 5,
      orderId: 'HPC-OLD-5H',
    })
    await insertPayhereRow({
      subscriptionId: SUB_CURRENT,
      status: 'pending',
      ageHours: 1,
      orderId: 'HPC-NEW-1H',
    })

    const result = await db.transaction((tx) =>
      hasPendingCheckout(tx as never, SUB_CURRENT)
    )

    expect(result.pending).toBe(true)
    if (result.pending) {
      const expectedFromNewest = (WALLET_RESERVATION_WINDOW_HOURS - 1) * 3600
      expect(Number.isInteger(result.expiresInSeconds)).toBe(true)
      expect(Math.abs(result.expiresInSeconds - expectedFromNewest)).toBeLessThanOrEqual(120)
    }
  })
})
