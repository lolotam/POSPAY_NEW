/** @jest-environment node */

import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { NextRequest } from 'next/server'
import { Pool, type PoolClient, type QueryConfig } from 'pg'
import { PUT as changeAccount } from '@/app/api/accounting/accounts/[id]/route'
import { PUT as changeMode } from '@/app/api/accounting/modes-of-payment/[id]/route'
import { POST as createSale } from '@/app/api/sales/route'
import { authWithCompany } from '@/lib/auth'
import { db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { localhostUrl, withOfflineBootstrap } from '@/lib/db/test-support/offline-bootstrap'
import { SHIFT_ID, buildSession, saleBody, salesRequest, seedCompany, seedOpenShift } from '@/lib/db/test-support/shift-checkout'
import { logAndBroadcast } from '@/lib/websocket/broadcast'

type Writer = 'issue' | 'change'
type QueryHook = (writer: Writer, text: string, values: readonly unknown[], client: PoolClient) => Promise<void>
const mockWriter = new AsyncLocalStorage<Writer>()
const mockSqlErrors: { writer: Writer; code: string }[] = []
const mockTransactions: { writer: Writer; sql: string }[] = []
let mockPool: Pool
let mockAfterQuery: QueryHook | undefined

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => mockPool,
  getTenantPool: () => ({
    async connect() {
      const client = await mockPool.connect()
      const writer = mockWriter.getStore()
      return {
        release: () => client.release(),
        async query(query: string | QueryConfig, values?: unknown[]) {
          const text = typeof query === 'string' ? query : query.text
          let result
          try {
            result = await client.query(query, values)
          } catch (error) {
            const code = (error as { code?: string }).code
            if (writer && code) mockSqlErrors.push({ writer, code })
            throw error
          }
          if (writer) {
            if (/^(commit|rollback)\b/i.test(text)) mockTransactions.push({ writer, sql: text })
            await mockAfterQuery?.(writer, text, values ?? (typeof query === 'string' ? [] : query.values ?? []), client)
          }
          return result
        },
      }
    },
  }),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserId: (...args: Parameters<typeof import('@/lib/auth/resolve-user').resolveUserId>) =>
    jest.requireActual<typeof import('@/lib/auth/resolve-user')>('@/lib/auth/resolve-user').resolveUserId(...args),
  resolveUserIdRequired: (...args: Parameters<typeof import('@/lib/auth/resolve-user').resolveUserIdRequired>) =>
    jest.requireActual<typeof import('@/lib/auth/resolve-user')>('@/lib/auth/resolve-user').resolveUserIdRequired(...args),
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(), checkRefundAnomalies: jest.fn(), checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn(), logInfo: jest.fn() }))
jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(), broadcastAccountChange: jest.fn(), logAndBroadcast: jest.fn(),
}))

const testPgUrl = process.env.TEST_PG_URL
const describePg = testPgUrl ? describe : describe.skip
const { tenantId, id: actorId } = buildSession().user
const gift = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa21'
const original = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa22'
const alternate = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa23'
const modeId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa24'
const giftItem = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa25'
const injectedRollback = new Error('EX1 requested first-writer rollback after the real UPDATE')

type FirstLock = { pid: number; xid: string | null; sql: string; rowId: string; tenantId: string }
type ObservedWait = { pid: number; xid: string | null; blockers: number[]; event: string; statement: string }
type Outcome = { status: number; body: { id?: string; code?: string; error?: string } }

function record(caseName: string, evidence: object) {
  const line = JSON.stringify({ caseName, ...evidence })
  if (process.env.W03_SCHEDULES) appendFileSync(process.env.W03_SCHEDULES, line + '\n')
}

function put(resource: string, id: string, body: object) {
  return new NextRequest(`http://localhost/api/accounting/${resource}/${id}`, {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
}

async function outcome(response: Response): Promise<Outcome> {
  const { id, code, error } = await response.json() as Outcome['body']
  return { status: response.status, body: { id, code, error } }
}

describePg('EX1 gift-only retained issuance funding (PostgreSQL)', () => {
  let admin: Pool
  let databaseName: string | undefined
  let advance: string
  let fiscalYear: string
  let branch: string
  let customer: string
  let warehouse: string
  let oldRole: string | undefined

  beforeAll(async () => {
    oldRole = process.env.DATABASE_APP_ROLE
    const url = localhostUrl(testPgUrl!)
    admin = new Pool({ connectionString: url.toString(), max: 1, connectionTimeoutMillis: 3000 })
    await withOfflineBootstrap(admin, async (client) => {
      const server = await client.query<{ version: string }>("select current_setting('server_version_num') version")
      expect(server.rows[0].version).toBe('180007')
      const name = 'qa_gift_funding_' + randomUUID().replaceAll('-', '')
      await client.query(`CREATE DATABASE "${name}" TEMPLATE template0`)
      databaseName = name
      url.pathname = '/' + name
      const ddl = new Pool({ connectionString: url.toString(), max: 1, options: '-c synchronous_commit=off' })
      try {
        for (const migration of readMigrationFiles({ migrationsFolder: path.join(process.cwd(), 'drizzle') })) {
          for (const statement of migration.sql) if (statement.trim()) await ddl.query(statement)
        }
      } finally {
        await ddl.end()
      }
    })
    mockPool = new Pool({ connectionString: url.toString(), max: 3, connectionTimeoutMillis: 3000, statement_timeout: 15_000 })
    process.env.DATABASE_APP_ROLE = 'app_user'
    await seedCompany(db)
    await seedOpenShift(db)
    const [opening] = await db.select().from(schema.posOpeningEntries).where(eq(schema.posOpeningEntries.id, SHIFT_ID))
    branch = opening.branchId!
    warehouse = opening.warehouseId!
    const [party] = await db.select().from(schema.customers).where(eq(schema.customers.tenantId, tenantId))
    customer = party.id
    const [settings] = await db.select().from(schema.accountingSettings).where(eq(schema.accountingSettings.tenantId, tenantId))
    advance = settings.defaultAdvanceReceivedAccountId!
    fiscalYear = settings.currentFiscalYearId!
    await db.insert(schema.chartOfAccounts).values([
      { id: original, tenantId, currency: 'KWD', name: 'Funding bank A', accountNumber: '1221', rootType: 'asset', accountType: 'bank' },
      { id: alternate, tenantId, currency: 'KWD', name: 'Funding bank B', accountNumber: '1222', rootType: 'asset', accountType: 'bank' },
      { id: gift, tenantId, currency: 'KWD', name: 'Gift liability', accountNumber: '2321', rootType: 'liability', accountType: 'current_liability' },
    ])
    await db.update(schema.accountingSettings).set({ defaultGiftCardLiabilityAccountId: gift })
      .where(eq(schema.accountingSettings.tenantId, tenantId))
    await db.insert(schema.modesOfPayment).values({
      id: modeId, tenantId, name: 'Bank transfer', type: 'bank', methodKey: 'bank_transfer', defaultAccountId: original,
    })
    await db.insert(schema.items).values({
      id: giftItem, tenantId, name: 'Gift card', sku: 'EX1-GIFT', sellingPrice: '10.999', trackStock: false, isGiftCard: true,
    })
    jest.mocked(authWithCompany).mockImplementation(async () => buildSession())
  }, 120_000)

  afterAll(async () => {
    if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = oldRole
    try {
      await mockPool?.end()
      if (databaseName) await admin.query(`DROP DATABASE "${databaseName}"`)
    } finally {
      await admin?.end()
    }
  })

  beforeEach(async () => {
    for (const table of [schema.idempotencyKeys, schema.activityLogs, schema.glEntries, schema.giftCards,
      schema.customerCreditTransactions, schema.payments, schema.saleItems, schema.sales]) {
      await db.delete(table).where(eq(table.tenantId, tenantId))
    }
    await db.update(schema.customers).set({ balance: '0.000' }).where(eq(schema.customers.id, customer))
    await db.update(schema.chartOfAccounts).set({ balance: '0.000' }).where(eq(schema.chartOfAccounts.tenantId, tenantId))
    await db.update(schema.chartOfAccounts).set({ accountType: 'bank' }).where(eq(schema.chartOfAccounts.id, original))
    await db.update(schema.modesOfPayment).set({ defaultAccountId: original }).where(eq(schema.modesOfPayment.id, modeId))
    await db.update(schema.accountingSettings).set({ defaultAdvanceReceivedAccountId: advance })
      .where(eq(schema.accountingSettings.tenantId, tenantId))
    mockSqlErrors.length = 0
    mockTransactions.length = 0
    jest.clearAllMocks()
  })

  afterEach(async () => {
    mockAfterQuery = undefined
    const active = await admin.query('select pid from pg_stat_activity where datname = $1 and xact_start is not null', [databaseName])
    record(expect.getState().currentTestName!, { sqlErrors: mockSqlErrors, transactions: mockTransactions, openTransactions: active.rows })
    expect(active.rows).toEqual([])
    expect(mockSqlErrors).toEqual([])
  })

  function issue() {
    const body = saleBody({ unitPrice: 10.999, total: 10.999, posOpeningEntryId: SHIFT_ID })
    delete body.payments
    return mockWriter.run('issue', async () => outcome(await createSale(salesRequest({
      ...body,
      cartItems: [{ itemId: giftItem, name: 'Gift card', quantity: 1, unitPrice: 10.999 }],
      amountPaid: 11.235, paymentMethod: 'bank_transfer', creditAmount: 0, addOverpaymentToCredit: true,
    }, randomUUID()))))
  }

  type Change = 'mapping' | 'type'
  function edit(kind: Change, rollBack = false) {
    return mockWriter.run('change', async () => {
      try {
        return outcome(await (kind === 'mapping'
          ? changeMode(put('modes-of-payment', modeId, { defaultAccountId: alternate }), { params: Promise.resolve({ id: modeId }) })
          : changeAccount(put('accounts', original, { accountType: 'current_asset' }), { params: Promise.resolve({ id: original }) })))
      } catch (error) {
        if (rollBack && (error === injectedRollback || (error as Error).cause === injectedRollback)) {
          return { status: 500, body: { error: injectedRollback.message } }
        }
        throw error
      }
    })
  }

  async function snapshot() {
    const [sale, payments, wallet, cards, gl, balances, customerRows, keys] = await Promise.all([
      db.select({ id: schema.sales.id, tenantId: schema.sales.tenantId, branchId: schema.sales.branchId,
        customerId: schema.sales.customerId, warehouseId: schema.sales.warehouseId, invoiceNo: schema.sales.invoiceNo,
        total: schema.sales.total, changeAmount: schema.sales.changeAmount }).from(schema.sales).where(eq(schema.sales.tenantId, tenantId)),
      db.select({ id: schema.payments.id, tenantId: schema.payments.tenantId, branchId: schema.payments.branchId,
        saleId: schema.payments.saleId, method: schema.payments.method, amount: schema.payments.amount,
        appliedAmount: schema.payments.appliedAmount }).from(schema.payments).where(eq(schema.payments.tenantId, tenantId)),
      db.select({ id: schema.customerCreditTransactions.id, tenantId: schema.customerCreditTransactions.tenantId,
        customerId: schema.customerCreditTransactions.customerId, type: schema.customerCreditTransactions.type,
        amount: schema.customerCreditTransactions.amount, balanceAfter: schema.customerCreditTransactions.balanceAfter,
        referenceId: schema.customerCreditTransactions.referenceId, referenceType: schema.customerCreditTransactions.referenceType,
        createdBy: schema.customerCreditTransactions.createdBy }).from(schema.customerCreditTransactions)
        .where(eq(schema.customerCreditTransactions.tenantId, tenantId)),
      db.select({ id: schema.giftCards.id, tenantId: schema.giftCards.tenantId, purchaseSaleId: schema.giftCards.purchaseSaleId,
        issuedTo: schema.giftCards.issuedTo, createdBy: schema.giftCards.createdBy, status: schema.giftCards.status,
        initialBalance: schema.giftCards.initialBalance, currentBalance: schema.giftCards.currentBalance })
        .from(schema.giftCards).where(eq(schema.giftCards.tenantId, tenantId)),
      db.select().from(schema.glEntries).where(eq(schema.glEntries.tenantId, tenantId)).orderBy(schema.glEntries.id),
      db.select({ id: schema.chartOfAccounts.id, balance: schema.chartOfAccounts.balance }).from(schema.chartOfAccounts)
        .where(eq(schema.chartOfAccounts.tenantId, tenantId)).orderBy(schema.chartOfAccounts.id),
      db.select({ balance: schema.customers.balance }).from(schema.customers).where(eq(schema.customers.id, customer)),
      db.select({ key: schema.idempotencyKeys.key, resourceId: schema.idempotencyKeys.resourceId })
        .from(schema.idempotencyKeys).where(eq(schema.idempotencyKeys.tenantId, tenantId)),
    ])
    return { sale, payments, wallet, cards, gl, balances, customerRows, keys }
  }

  function expectIssued(state: Awaited<ReturnType<typeof snapshot>>, response: Outcome, funding: string) {
    expect(response).toMatchObject({ status: 200, body: { id: expect.any(String) } })
    const saleId = response.body.id
    expect(state.sale).toEqual([expect.objectContaining({ id: saleId, tenantId, branchId: branch,
      customerId: customer, warehouseId: warehouse, total: '10.999', invoiceNo: expect.any(String) })])
    expect(state.payments).toEqual([expect.objectContaining({ tenantId, branchId: branch, saleId,
      method: 'bank_transfer', amount: '11.235', appliedAmount: '10.999' })])
    expect(state.customerRows).toEqual([{ balance: '0.236' }])
    expect(state.wallet).toEqual([expect.objectContaining({ tenantId, customerId: customer, referenceId: saleId,
      referenceType: 'sale', type: 'overpayment', amount: '0.236', balanceAfter: '0.236', createdBy: actorId })])
    expect(state.cards).toEqual([expect.objectContaining({ tenantId, purchaseSaleId: saleId, issuedTo: customer,
      createdBy: actorId, status: 'active', initialBalance: '10.999', currentBalance: '10.999' })])
    expect(state.gl).toHaveLength(4)
    const leg = (voucherType: string, accountId: string, debit: string, credit: string) => expect.objectContaining({
      tenantId, fiscalYearId: fiscalYear, voucherId: saleId, voucherNumber: state.sale[0].invoiceNo,
      voucherType, accountId, debit, credit,
    })
    expect(state.gl).toEqual(expect.arrayContaining([
      leg('sale', funding, '0.236', '0.000'), leg('sale', advance, '0.000', '0.236'),
      leg('gift_card_sale', funding, '10.999', '0.000'), leg('gift_card_sale', gift, '0.000', '10.999'),
    ]))
    expect(state.balances.filter((row) => row.balance !== '0.000')).toEqual(expect.arrayContaining([
      { id: funding, balance: '11.235' }, { id: advance, balance: '-0.236' }, { id: gift, balance: '-10.999' },
    ]))
    expect(state.balances.filter((row) => row.balance !== '0.000')).toHaveLength(3)
    expect(state.keys).toHaveLength(1)
  }

  async function observe(holder: FirstLock, follower: Promise<Outcome>) {
    let completed = false
    void follower.then(() => { completed = true }, () => { completed = true })
    const deadline = Date.now() + 5000
    while (Date.now() < deadline) {
      const { rows } = await admin.query<ObservedWait>(`
        select pid, backend_xid::text as xid, pg_blocking_pids(pid) as blockers,
               wait_event as event, query as statement
        from pg_stat_activity
        where datname = $1 and pid <> $2 and wait_event_type = 'Lock' and $2 = any(pg_blocking_pids(pid))`,
      [databaseName, holder.pid])
      if (rows.length) return { state: 'blocked', wait: rows[0] } as const
      if (completed) return { state: 'completed-before-release', wait: null } as const
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    return { state: 'no-observed-wait-before-deadline', wait: null } as const
  }

  const accountLock = /from "chart_of_accounts"[\s\S]*for no key update/i
  const modeUpdate = /^update "modes_of_payment"/i
  const accountUpdate = /^update "chart_of_accounts"/i
  const modeLock = /from "modes_of_payment"[\s\S]*for update/i
  const firstVoucher = /^insert into "gl_entries"/i

  const races = [
    { kind: 'mapping', first: 'issue', rollBack: false, funding: original },
    { kind: 'mapping', first: 'change', rollBack: false, funding: alternate },
    { kind: 'mapping', first: 'change', rollBack: true, funding: original },
    { kind: 'type', first: 'issue', rollBack: false, funding: original },
    { kind: 'type', first: 'change', rollBack: false, funding: null },
    { kind: 'type', first: 'change', rollBack: true, funding: original },
  ] as const

  it.each(races)('serializes $kind with $first first (rollback=$rollBack)', async ({ kind, first, rollBack, funding }) => {
    const before = await snapshot()
    const held = Promise.withResolvers<FirstLock>()
    const release = Promise.withResolvers<void>()
    const changedRow = kind === 'mapping' ? modeId : original
    const tableUpdate = kind === 'mapping' ? modeUpdate : accountUpdate
    let stopped = false
    let issuanceAccountLock: string | undefined
    mockAfterQuery = async (writer, text, values, client) => {
      if (writer === 'issue' && accountLock.test(text) && values.includes(original)) issuanceAccountLock = text
      if (stopped || writer !== first) return
      if (first === 'issue' ? !firstVoucher.test(text) : !(tableUpdate.test(text) && values.includes(changedRow))) return
      stopped = true
      const { rows: [backend] } = await client.query<{ pid: number; xid: string | null }>(
        'select pg_backend_pid() pid, pg_current_xact_id_if_assigned()::text xid',
      )
      held.resolve({ ...backend, sql: text, rowId: changedRow, tenantId })
      await release.promise
      if (rollBack) throw injectedRollback
    }

    const lead = first === 'issue' ? issue() : edit(kind, rollBack)
    let follower: Promise<Outcome> | undefined
    let holder: FirstLock
    let observed: Awaited<ReturnType<typeof observe>>
    try {
      holder = await Promise.race([held.promise, lead.then((response) => {
        throw new Error('First writer returned without reaching the barrier: ' + JSON.stringify(response))
      })])
      follower = first === 'issue' ? edit(kind) : issue()
      observed = await observe(holder, follower)
    } finally {
      release.resolve()
      await Promise.allSettled(follower ? [lead, follower] : [lead])
    }
    const [saleResponse, editResponse] = first === 'issue' ? [await lead, await follower] : [await follower, await lead]
    const state = await snapshot()
    const [mapping] = await db.select().from(schema.modesOfPayment).where(eq(schema.modesOfPayment.id, modeId))
    const [account] = await db.select().from(schema.chartOfAccounts).where(eq(schema.chartOfAccounts.id, original))
    record(expect.getState().currentTestName!, {
      holder, observed, issuanceAccountLock, saleResponse, editResponse, state,
      mapping: mapping.defaultAccountId, accountType: account.accountType,
    })

    expect(holder.xid).toEqual(expect.any(String))
    expect(editResponse.status).toBe(rollBack ? 500 : 200)
    expect(mapping.defaultAccountId).toBe(kind === 'mapping' && !rollBack ? alternate : original)
    expect(account.accountType).toBe(kind === 'type' && !rollBack ? 'current_asset' : 'bank')
    if (rollBack) expect(mockTransactions).toContainEqual({ writer: 'change', sql: 'rollback' })

    // Soft-collect the two independent oracles so a missing wait does not hide a stale-account posting.
    const errors: string[] = []
    try {
      expect(observed.state).toBe('blocked')
      expect(observed.wait).toMatchObject({ blockers: [holder.pid], pid: expect.any(Number) })
      expect(observed.wait?.pid).not.toBe(holder.pid)
      expect(observed.wait?.statement).toMatch(first === 'issue'
        ? kind === 'mapping' ? modeLock : accountUpdate
        : kind === 'mapping' ? /from "modes_of_payment"/i : accountLock)
    } catch (error) { errors.push(String(error)) }
    try {
      if (funding) expectIssued(state, saleResponse, funding)
      else {
        expect(saleResponse).toMatchObject({ status: 400, body: { code: 'GL_ACCOUNT_INVALID' } })
        expect(state).toEqual(before)
        expect(mockTransactions).toContainEqual({ writer: 'issue', sql: 'rollback' })
      }
    } catch (error) { errors.push(String(error)) }
    expect(errors).toEqual([])
  }, 45_000)

  it.each([
    { misconfigured: 'funding', code: 'GIFT_CARD_TENDER_IS_LIABILITY' },
    { misconfigured: 'advances', code: 'GL_ACCOUNTS_MISSING' },
  ])('leaves no card, voucher or wallet on invalid $misconfigured', async ({ misconfigured, code }) => {
    if (misconfigured === 'funding') {
      await db.update(schema.modesOfPayment).set({ defaultAccountId: gift }).where(eq(schema.modesOfPayment.id, modeId))
    } else {
      await db.update(schema.accountingSettings).set({ defaultAdvanceReceivedAccountId: null })
        .where(eq(schema.accountingSettings.tenantId, tenantId))
    }
    const before = await snapshot()
    let staged: object | undefined
    mockAfterQuery = async (writer, text, _values, client) => {
      if (writer !== 'issue' || !/^insert into "gift_cards"/i.test(text)) return
      const { rows } = await client.query(`select
        (select count(*)::int from gift_cards where tenant_id=$1) as cards,
        (select count(*)::int from customer_credit_transactions where tenant_id=$1) as wallet,
        (select balance::text from customers where tenant_id=$1 and id=$2) as balance`, [tenantId, customer])
      staged = rows[0]
    }
    const response = await issue()
    const after = await snapshot()
    record(expect.getState().currentTestName!, { staged, response, before, after })
    expect(response).toMatchObject({ status: 400, body: { code } })
    if (misconfigured === 'funding') {
      expect(staged).toEqual({ cards: 1, wallet: 1, balance: '0.236' })
    } else {
      expect(staged).toBeUndefined()
      expect(response.body.error).toContain('missing Customer Advances account')
    }
    expect(mockTransactions).toContainEqual({ writer: 'issue', sql: 'rollback' })
    expect(after).toEqual(before)
    expect(logAndBroadcast).not.toHaveBeenCalled()
  }, 30_000)
})
