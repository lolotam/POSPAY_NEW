/** @jest-environment node */

import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { origin } from '@/lib/db/test-support/offline-fixture'
import { describeIf, fixture, isolatedPostgresRaces, mockPool } from '@/lib/db/test-support/offline-postgres'
import { POST as cancelJournal } from '@/app/api/accounting/journal-entries/[id]/cancel/route'
import { POST as createPayment } from '@/app/api/accounting/payment-entries/route'
import { POST as submitPayment } from '@/app/api/accounting/payment-entries/[id]/submit/route'
import { POST as reconcile } from '@/app/api/accounting/payment-reconciliation/reconcile/route'
import { POST as unreconcile } from '@/app/api/accounting/payment-reconciliation/unreconcile/route'
import { errorContractHeaders } from '@/lib/errors/contract'

const { race } = isolatedPostgresRaces()
const journalLock = /from "journal_entries"[\s\S]*for (no key )?update\b/i

function post(path: string, body: object = {}) {
  return new NextRequest(origin + '/api/accounting/' + path, {
    method: 'POST',
    headers: {
      ...errorContractHeaders(),
      host: new URL(origin).host,
      'Content-Type': 'application/json',
      'Idempotency-Key': randomUUID(),
    },
    body: JSON.stringify(body),
  })
}

const params = (id: string) => ({ params: Promise.resolve({ id }) })
const cancel = (id: string) =>
  cancelJournal(post('journal-entries/' + id + '/cancel', { cancellationReason: 'Duplicate journal' }), params(id))
const release = (id: string) =>
  unreconcile(post('payment-reconciliation/unreconcile', { paymentEntryReferenceIds: [id] }))

async function runInOrder(
  parent: string,
  cancelFirst: boolean,
  competingWrite: () => Promise<Response>,
) {
  const cancelWrite = () => cancel(parent)
  return race(journalLock, cancelFirst ? cancelWrite : competingWrite, cancelFirst ? competingWrite : cancelWrite, {
    waiting: journalLock,
    verify: async () => {
      await expect(mockPool.query(
        'select id from journal_entries where tenant_id=$1 and id=$2 for no key update nowait',
        [fixture.a.tenantId, parent],
      )).rejects.toMatchObject({ code: '55P03' })
    },
  })
}

async function accountingFixture() {
  const { a, a1, cashier } = fixture
  const tenant = a.tenantId
  const [customer, receivable, cash, income, fiscal, bank, cardMode] = Array.from({ length: 7 }, randomUUID)
  await mockPool.query('insert into customers(id,tenant_id,name) values($1,$2,$3)', [customer, tenant, 'Journal customer'])
  await mockPool.query(
    "insert into chart_of_accounts(id,tenant_id,account_number,name,root_type,account_type) values " +
    "($2,$1,'1100','Receivable','asset','receivable'),($3,$1,'1000','Cash','asset','cash')," +
    "($4,$1,'4000','Income','income','income_account'),($5,$1,'1010','Card clearing','asset','bank')",
    [tenant, receivable, cash, income, bank],
  )
  await mockPool.query(
    "insert into fiscal_years(id,tenant_id,name,start_date,end_date) values($1,$2,'Open fiscal year',current_date-30,current_date+30)",
    [fiscal, tenant],
  )
  await mockPool.query(
    "insert into modes_of_payment(id,tenant_id,name,type,method_key,default_account_id,is_enabled) values($1,$2,'Card','bank','card',$3,true)",
    [cardMode, tenant, bank],
  )
  const { rows: [{ date: postingDate }] } = await mockPool.query<{ date: string }>('select current_date::text as date')
  await mockPool.query(
    'insert into accounting_settings(tenant_id,default_receivable_account_id,default_cash_account_id,default_income_account_id,current_fiscal_year_id) ' +
    'values($1,$2,$3,$4,$5) on conflict(tenant_id) do update set default_receivable_account_id=$2,' +
    'default_cash_account_id=$3,default_income_account_id=$4,current_fiscal_year_id=$5',
    [tenant, receivable, cash, income, fiscal],
  )

  async function postedGl(type: string, voucher: string, amount: string, debit: string, credit: string) {
    await mockPool.query(
      'insert into gl_entries(tenant_id,posting_date,fiscal_year_id,account_id,debit,credit,party_type,party_id,voucher_type,voucher_id) values ' +
      "($1,current_date,$2,$3,$4,0,case when $3::uuid=$5 then 'customer'::party_type end,case when $3::uuid=$5 then $6::uuid end,$7,$8)," +
      "($1,current_date,$2,$9,0,$4,case when $9::uuid=$5 then 'customer'::party_type end,case when $9::uuid=$5 then $6::uuid end,$7,$8)",
      [tenant, fiscal, debit, amount, receivable, customer, type, voucher, credit],
    )
  }

  async function journal(relation: 'source' | 'target') {
    const [parent, item] = Array.from({ length: 2 }, randomUUID)
    const isSource = relation === 'source'
    const debit = isSource ? cash : receivable
    const credit = isSource ? receivable : income
    await mockPool.query(
      "insert into journal_entries(id,tenant_id,entry_number,posting_date,total_debit,total_credit,status,created_by,submitted_by,submitted_at,fiscal_year_id) " +
      "values($1,$2,'JE-guard',current_date,10,10,'submitted',$3,$3,now(),$4)",
      [parent, tenant, cashier, fiscal],
    )
    await mockPool.query(
      "insert into journal_entry_items(tenant_id,id,journal_entry_id,account_id,party_type,party_id,debit,credit) values " +
      "($1,$2,$3,$4,'customer',$5,$6,$7),($1,gen_random_uuid(),$3,$8,null,null,$7,$6)",
      [tenant, item, parent, receivable, customer, isSource ? '0.000' : '10.000', isSource ? '10.000' : '0.000', isSource ? cash : income],
    )
    await postedGl('journal_entry', parent, '10.000', debit, credit)
    return { parent, item }
  }

  async function sale(amount: string) {
    const id = randomUUID()
    await mockPool.query(
      "insert into sales(id,tenant_id,branch_id,customer_id,invoice_no,subtotal,total,paid_amount,status,warehouse_id) " +
      "values($1,$2,$3,$4,$5,$6,$6,0,'pending',$7)",
      [id, tenant, a1.branchId, customer, 'INV-' + id.slice(0, 8), amount, a1.warehouseId],
    )
    await postedGl('sale', id, amount, receivable, income)
    return id
  }

  async function submittedReceipt(amount: string) {
    const id = randomUUID()
    await mockPool.query(
      'insert into payment_entries(id,tenant_id,entry_number,payment_type,party_type,party_id,posting_date,paid_amount,received_amount,' +
      'unallocated_amount,total_allocated_amount,status,created_by,submitted_by,submitted_at,paid_from_account_id,paid_to_account_id,mode_of_payment_id) ' +
      "values($1,$2,$3,'receive','customer',$4,current_date,$5,$5,$5,0,'submitted',$6,$6,now(),$7,$8,$9)",
      [id, tenant, 'PE-' + id.slice(0, 8), customer, amount, cashier, receivable, bank, cardMode],
    )
    await postedGl('payment_entry', id, amount, bank, receivable)
    return id
  }

  async function state() {
    const scoped = [tenant]
    return {
      journals: (await mockPool.query('select id,status from journal_entries where tenant_id=$1 order by id', scoped)).rows,
      sales: (await mockPool.query('select id,paid_amount,status from sales where tenant_id=$1 order by id', scoped)).rows,
      receipts: (await mockPool.query(
        'select id,status,unallocated_amount,total_allocated_amount from payment_entries where tenant_id=$1 order by id', scoped,
      )).rows,
      references: (await mockPool.query(
        'select id,payment_entry_id,source_je_item_id,reference_type,reference_id,allocated_amount ' +
        'from payment_entry_references where tenant_id=$1 order by allocated_amount,id', scoped,
      )).rows,
      ledger: (await mockPool.query(
        'select account_id,party_id,voucher_type,voucher_id,against_voucher_type,against_voucher_id,amount ' +
        'from payment_ledger where tenant_id=$1 order by amount desc,id', scoped,
      )).rows,
      gl: (await mockPool.query(
        'select account_id,party_id,voucher_id,voucher_type,against_voucher_id,against_voucher_type,debit,credit,remarks ' +
        'from gl_entries where tenant_id=$1 order by account_id,voucher_id,debit,credit,id', scoped,
      )).rows,
    }
  }

  return { accounting: { customer, receivable, bank, cardMode, postingDate }, journal, sale, submittedReceipt, state }
}


type State = Awaited<ReturnType<Awaited<ReturnType<typeof accountingFixture>>['state']>>
type Accounting = Awaited<ReturnType<typeof accountingFixture>>['accounting']

function expectJournalReversal(before: State, after: State, parent: string) {
  expect(after.journals).toEqual(before.journals.map(row =>
    row.id === parent ? { ...row, status: 'cancelled' } : row,
  ))
  expect(after.gl.filter(row => row.voucher_id !== parent)).toEqual(before.gl.filter(row => row.voucher_id !== parent))
  const original = before.gl.filter(row => row.voucher_id === parent)
  const journal = after.gl.filter(row => row.voucher_id === parent)
  expect(original).toHaveLength(2)
  expect(journal).toHaveLength(4)
  expect(journal).toEqual(expect.arrayContaining(original))
  for (const { debit, credit, ...line } of original) {
    expect(journal).toContainEqual({
      ...line,
      debit: credit,
      credit: debit,
      remarks: expect.stringMatching(/^Reversal:/),
    })
  }
}

function expectedLedger(
  f: Accounting, voucherType: 'journal_entry' | 'payment_entry', voucherId: string,
  referenceType: 'sale' | 'journal_entry', referenceId: string, amount: string,
) {
  return {
    account_id: f.receivable, party_id: f.customer, voucher_type: voucherType, voucher_id: voucherId,
    against_voucher_type: referenceType, against_voucher_id: referenceId, amount,
  }
}

type JournalAllocation = {
  referenceType: 'sale' | 'journal_entry'
  referenceId: string
  allocatedAmount: string
} & (
  | { sourceJeItemId: string; paymentEntryId?: never }
  | { paymentEntryId: string; sourceJeItemId?: never }
)

describeIf('Journal cancellation with active accounting allocations', () => {
  it.each([
    ['source', true], ['source', false], ['target', true], ['target', false],
  ] as const)('serializes reconciliation with the journal as %s, cancellation first %s', async (relation, cancelFirst) => {
    const f = await accountingFixture()
    const j = await f.journal(relation)
    const isSource = relation === 'source'
    const amounts = ['4.000', '6.000']
    const links = await Promise.all(amounts.map(async (amount): Promise<JournalAllocation> => ({
      referenceType: isSource ? 'sale' as const : 'journal_entry' as const,
      referenceId: isSource ? await f.sale(amount) : j.item,
      ...(isSource ? { sourceJeItemId: j.item } : { paymentEntryId: await f.submittedReceipt(amount) }),
      allocatedAmount: amount,
    })))
    const before = await f.state()
    const allocate = () => reconcile(post('payment-reconciliation/reconcile', {
      allocations: cancelFirst ? links.slice(0, 1) : links,
    }))
    const replies = await runInOrder(j.parent, cancelFirst, allocate)
    const after = await f.state()

    if (cancelFirst) {
      // A single reconciliation line pointing at an already-cancelled parent is an existing no-op.
      expect(replies.map(response => response.status)).toEqual([200, 200])
      expect(await replies[1].json()).toMatchObject({ reconciled: 0 })
      expectJournalReversal(before, after, j.parent)
      expect(after.references).toEqual(before.references)
      expect(after.ledger).toEqual(before.ledger)
      expect(after.sales).toEqual(before.sales)
      expect(after.receipts).toEqual(before.receipts)
      return
    }

    expect(replies.map(response => response.status)).toEqual([200, 409])
    expect(await replies[0].json()).toMatchObject({ reconciled: 2 })
    expect(await replies[1].json()).toMatchObject({ code: 'JOURNAL_HAS_ACCOUNTING_ALLOCATIONS' })
    expect(after.journals).toEqual(before.journals)
    expect(after.gl).toEqual(before.gl)
    expect(after.references).toEqual(links.map(link => ({
      id: expect.any(String),
      source_je_item_id: link.sourceJeItemId ?? null,
      payment_entry_id: link.paymentEntryId ?? null,
      reference_type: link.referenceType,
      reference_id: link.referenceId,
      allocated_amount: link.allocatedAmount,
    })))
    const ledger = links.map(link => expectedLedger(
      f.accounting, isSource ? 'journal_entry' : 'payment_entry', link.paymentEntryId ?? j.parent,
      link.referenceType, link.referenceId, '-' + link.allocatedAmount,
    ))
    expect(after.ledger).toEqual(ledger)
    if (isSource) {
      expect(after.sales).toHaveLength(2)
      for (const link of links)
        expect(after.sales).toContainEqual({ id: link.referenceId, status: 'completed', paid_amount: link.allocatedAmount })
    } else {
      expect(after.receipts).toHaveLength(2)
      for (const link of links)
        expect(after.receipts).toContainEqual({ id: link.paymentEntryId, status: 'submitted', unallocated_amount: '0.000', total_allocated_amount: link.allocatedAmount })
    }

    const firstRelease = await release(after.references[0].id)
    expect(firstRelease.status).toBe(200)
    expect(await firstRelease.json()).toMatchObject({ unreconciled: 1 })
    const partiallyReleased = await f.state()
    expect(partiallyReleased.references).toEqual(after.references.slice(1))
    expect(partiallyReleased.ledger).toEqual(ledger.slice(1))
    const refused = await cancel(j.parent)
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ code: 'JOURNAL_HAS_ACCOUNTING_ALLOCATIONS' })
    expect(await f.state()).toEqual(partiallyReleased)

    const lastRelease = await release(after.references[1].id)
    expect(lastRelease.status).toBe(200)
    expect(await lastRelease.json()).toMatchObject({ unreconciled: 1 })
    expect(await f.state()).toEqual(before)
    expect((await cancel(j.parent)).status).toBe(200)
    const cancelled = await f.state()
    expectJournalReversal(before, cancelled, j.parent)
    expect(cancelled.references).toEqual(before.references)
    expect(cancelled.ledger).toEqual(before.ledger)
    expect(cancelled.sales).toEqual(before.sales)
    expect(cancelled.receipts).toEqual(before.receipts)
  }, 60000)

  it.each([true, false])('serializes actual payment entry draft submission with target cancellation, cancellation first %s', async cancelFirst => {
    const f = await accountingFixture()
    const j = await f.journal('target')
    const { customer, receivable, bank, cardMode, postingDate } = f.accounting
    const creation = await createPayment(post('payment-entries', {
      paymentType: 'receive', postingDate, partyType: 'customer', partyId: customer,
      paidFromAccountId: receivable, paidToAccountId: bank, modeOfPaymentId: cardMode, paidAmount: '10.000', receivedAmount: '10.000',
      references: [{
        referenceType: 'journal_entry', referenceId: j.item, totalAmount: '10.000',
        outstandingAmount: '10.000', allocatedAmount: '10.000',
      }],
    }))
    const created = await creation.json() as { id: string; status: string }
    expect({ status: creation.status, body: created }).toMatchObject({ status: 201, body: { status: 'draft' } })
    const { id } = created
    const before = await f.state()
    expect(before.receipts).toEqual([{ id, status: 'draft', unallocated_amount: '0.000', total_allocated_amount: '10.000' }])
    expect(before.references).toEqual([{
      id: expect.any(String), payment_entry_id: id, source_je_item_id: null,
      reference_type: 'journal_entry', reference_id: j.item, allocated_amount: '10.000',
    }])
    expect(before.ledger).toHaveLength(0)
    expect(before.gl.filter(row => row.voucher_id === id)).toHaveLength(0)

    const replies = await runInOrder(j.parent, cancelFirst, () => submitPayment(
      post('payment-entries/' + id + '/submit'), params(id),
    ))
    const after = await f.state()
    expect(after.references).toEqual(before.references)
    if (cancelFirst) {
      expect(replies.map(response => response.status)).toEqual([200, 400])
      expect(await replies[1].json()).toMatchObject({ code: 'JOURNAL_TARGET_NOT_SUBMITTED' })
      expectJournalReversal(before, after, j.parent)
      expect(after.receipts).toEqual(before.receipts)
      expect(after.ledger).toEqual(before.ledger)
      return
    }

    expect(replies.map(response => response.status)).toEqual([200, 409])
    expect(await replies[1].json()).toMatchObject({ code: 'JOURNAL_HAS_ACCOUNTING_ALLOCATIONS' })
    expect(after.journals).toEqual(before.journals)
    expect(after.receipts).toEqual([{ id, status: 'submitted', unallocated_amount: '0.000', total_allocated_amount: '10.000' }])
    expect(after.ledger).toEqual([expectedLedger(f.accounting, 'payment_entry', id, 'journal_entry', j.item, '-10.000')])
    expect(after.gl.filter(row => row.voucher_id !== id)).toEqual(before.gl)
    const paymentGl = after.gl.filter(row => row.voucher_id === id)
    expect(paymentGl).toHaveLength(2)
    expect(paymentGl).toEqual(expect.arrayContaining([
      expect.objectContaining({ account_id: bank, voucher_type: 'payment_entry', debit: '10.000', credit: '0.000', against_voucher_id: null }),
      expect.objectContaining({
        account_id: receivable, party_id: customer, voucher_type: 'payment_entry', debit: '0.000', credit: '10.000',
        against_voucher_type: 'journal_entry', against_voucher_id: j.item,
      }),
    ]))
  }, 60000)
})

type DraftRaceFixture = Awaited<ReturnType<typeof accountingFixture>>
type JournalRaceTarget = Awaited<ReturnType<DraftRaceFixture['journal']>>

async function draftForJournal(f: DraftRaceFixture, target: JournalRaceTarget) {
  const { customer, receivable, bank, cardMode, postingDate } = f.accounting
  const created = await createPayment(post('payment-entries', {
    paymentType: 'receive', postingDate, partyType: 'customer', partyId: customer,
    paidFromAccountId: receivable, paidToAccountId: bank, modeOfPaymentId: cardMode,
    paidAmount: '10.000', receivedAmount: '10.000',
    references: [{
      referenceType: 'journal_entry', referenceId: target.item, totalAmount: '10.000',
      outstandingAmount: '10.000', allocatedAmount: '10.000',
    }],
  }))
  const body = await created.json() as { id: string; status: string }
  expect({ status: created.status, body }).toMatchObject({ status: 201, body: { status: 'draft', id: expect.any(String) } })
  return body.id
}

const submitJournalPayment = (id: string) => submitPayment(post('payment-entries/' + id + '/submit'), params(id))

async function nativeJournalSubmitRace(
  parent: string, leader: () => Promise<Response>, follower: () => Promise<Response>,
) {
  const { Pool } = await import('pg')
  const { localhostUrl } = await import('@/lib/db/test-support/offline-bootstrap')
  const { rows: [db] } = await mockPool.query<{ name: string }>('select current_database() as name')
  const url = localhostUrl(process.env.DATABASE_URL_TEST!)
  url.pathname = '/' + db.name
  const observer = new Pool({ connectionString: url.toString(), max: 1, statement_timeout: 5000 })
  let leaderPid: number | undefined
  let followerPid: number | undefined
  try {
    const replies = await race(journalLock, leader, follower, {
      waiting: journalLock,
      verify: async () => {
        const activity = await observer.query<{ pid: number; query: string }>(
          "select pid, query from pg_stat_activity where datname=current_database() and state='idle in transaction'",
        )
        const holders = activity.rows.filter(row => journalLock.test(row.query))
        expect(holders).toHaveLength(1)
        leaderPid = holders[0].pid
        await expect(observer.query(
          'select id from journal_entries where tenant_id=$1 and id=$2 for no key update nowait',
          [fixture.a.tenantId, parent],
        )).rejects.toMatchObject({ code: '55P03' })
      },
      observeFollower: (sql, pid) => {
        if (journalLock.test(sql)) followerPid = pid
      },
    })
    expect(leaderPid).toEqual(expect.any(Number))
    expect(followerPid).toEqual(expect.any(Number))
    expect(followerPid).not.toBe(leaderPid)
    const { rows: transactions } = await observer.query<{ pid: number; xact_start: Date | null; xid: string | null; state: string }>(
      'select pid,xact_start,backend_xid::text as xid,state from pg_stat_activity where datname=current_database() and pid=any($1::int[])',
      [[leaderPid, followerPid]],
    )
    expect(transactions).toHaveLength(2)
    for (const backend of transactions)
      expect(backend).toMatchObject({ xact_start: null, xid: null, state: 'idle' })
    return { replies, lock: { parent, leaderPid, followerPid, transactions } }
  } finally {
    await observer.end()
  }
}

async function liveJournalAllocation(item: string) {
  const { rows: [result] } = await mockPool.query<{ amount: string }>(
    "select coalesce(sum(ref.allocated_amount),0)::numeric(16,3)::text as amount " +
    'from payment_entry_references ref join payment_entries pe on pe.tenant_id=ref.tenant_id and pe.id=ref.payment_entry_id ' +
    "where ref.tenant_id=$1 and ref.reference_type='journal_entry' and ref.reference_id=$2 and pe.status='submitted'",
    [fixture.a.tenantId, item],
  )
  return result.amount
}

async function expectNativeJournalWinner(
  f: DraftRaceFixture,
  j: JournalRaceTarget,
  before: State,
  outcome: Awaited<ReturnType<typeof nativeJournalSubmitRace>>,
  winner: { id: string; kind: 'draft' | 'reconcile' },
  failedLeader = false,
) {
  const after = await f.state()
  const live = await liveJournalAllocation(j.item)
  const replies = await Promise.all(outcome.replies.map(async response => ({ status: response.status, body: await response.json() as object })))
  const winningReply = replies[failedLeader ? 1 : 0]
  const losingReply = replies[failedLeader ? 0 : 1]
  const rejected = failedLeader ? losingReply.status === 500 : losingReply.status >= 400 && losingReply.status < 500
  if (winningReply.status !== 200 || !rejected || live !== '10.000') {
    throw new Error('Journal allocation winner differs from the serialized financial oracle:\n' + JSON.stringify({
      replies, winner, lock: outcome.lock, live, before, after,
    }, null, 2))
  }
  expect(after.journals).toEqual(before.journals)
  expect(after.sales).toEqual(before.sales)
  const viaDraft = winner.kind === 'draft'
  expect(after.receipts).toEqual(before.receipts.map(row =>
    row.id === winner.id
      ? { ...row, status: 'submitted', unallocated_amount: '0.000', total_allocated_amount: '10.000' }
      : row,
  ))
  if (viaDraft) {
    expect(after.references).toEqual(before.references)
  } else {
    expect(after.references).toHaveLength(before.references.length + 1)
    expect(after.references).toEqual(expect.arrayContaining([
      ...before.references,
      { id: expect.any(String), payment_entry_id: winner.id, source_je_item_id: null,
        reference_type: 'journal_entry', reference_id: j.item, allocated_amount: '10.000' },
    ]))
  }
  expect(after.ledger).toEqual([
    ...before.ledger,
    expectedLedger(f.accounting, 'payment_entry', winner.id, 'journal_entry', j.item, '-10.000'),
  ])
  if (viaDraft) {
    expect(after.gl.filter(row => row.voucher_id !== winner.id)).toEqual(before.gl)
    const gl = after.gl.filter(row => row.voucher_id === winner.id)
    expect(gl).toHaveLength(2)
    expect(gl).toEqual(expect.arrayContaining([
      expect.objectContaining({
        account_id: f.accounting.bank, voucher_type: 'payment_entry',
        debit: '10.000', credit: '0.000', against_voucher_id: null,
      }),
      expect.objectContaining({
        account_id: f.accounting.receivable, party_id: f.accounting.customer, voucher_type: 'payment_entry',
        debit: '0.000', credit: '10.000', against_voucher_type: 'journal_entry', against_voucher_id: j.item,
      }),
    ]))
  } else {
    expect(after.gl).toEqual(before.gl)
  }
}

describeIf('Journal target live balance during draft submission', () => {
  it('submits only one of two actual drafts for the same journal balance', async () => {
    const f = await accountingFixture()
    const j = await f.journal('target')
    const first = await draftForJournal(f, j)
    const second = await draftForJournal(f, j)
    const before = await f.state()
    expect(await liveJournalAllocation(j.item)).toBe('0.000')
    expect(before.receipts).toHaveLength(2)
    expect(before.references).toHaveLength(2)
    const outcome = await nativeJournalSubmitRace(j.parent, () => submitJournalPayment(first), () => submitJournalPayment(second))
    await expectNativeJournalWinner(f, j, before, outcome, { id: first, kind: 'draft' })
  }, 60000)

  it.each([true, false])('serializes an actual draft with reconciliation, submit first %s', async submitFirst => {
    const f = await accountingFixture()
    const j = await f.journal('target')
    const draft = await draftForJournal(f, j)
    const receipt = await f.submittedReceipt('10.000')
    const before = await f.state()
    expect(await liveJournalAllocation(j.item)).toBe('0.000')
    const submit = () => submitJournalPayment(draft)
    const allocate = () => reconcile(post('payment-reconciliation/reconcile', { allocations: [{
      paymentEntryId: receipt, referenceType: 'journal_entry', referenceId: j.item, allocatedAmount: '10.000',
    }] }))
    const outcome = await nativeJournalSubmitRace(j.parent, submitFirst ? submit : allocate, submitFirst ? allocate : submit)
    await expectNativeJournalWinner(f, j, before, outcome,
      submitFirst ? { id: draft, kind: 'draft' } : { id: receipt, kind: 'reconcile' })
  }, 60000)

  it('rolls back GL and AR when the first draft fails after writing both, then lets the waiter post once', async () => {
    const f = await accountingFixture()
    const j = await f.journal('target')
    const first = await draftForJournal(f, j)
    const second = await draftForJournal(f, j)
    const before = await f.state()
    const { a } = fixture
    // A unique function and trigger live solely in this suite's disposable database.
    const name = 'journal_submit_rollback_' + randomUUID().replaceAll('-', '')
    const fault = 'journal submit rollback control'
    expect(first).toMatch(/^[a-f0-9-]{36}$/i)
    expect(a.tenantId).toMatch(/^[a-f0-9-]{36}$/i)
    await mockPool.query(
      'create function ' + name + '() returns trigger language plpgsql as $$ begin ' +
      'if (select count(*) from gl_entries where tenant_id=new.tenant_id and voucher_id=new.voucher_id) <> 2 then ' +
      "raise exception 'expected two staged GL rows before rollback' using errcode='P0002'; end if; " +
      "raise exception '" + fault + "' using errcode='P0001'; end; $$",
    )
    try {
      await mockPool.query(
        'create trigger ' + name + ' after insert on payment_ledger for each row when (new.tenant_id= ' +
        "'" + a.tenantId + "'::uuid and new.voucher_id='" + first + "'::uuid) execute function " + name + '()',
      )
      const interrupted = async () => {
        try {
          return await submitJournalPayment(first)
        } catch (error) {
          const pgError = error instanceof Error && error.cause instanceof Error ? error.cause : error
          expect(pgError).toMatchObject({ code: 'P0001', message: fault })
          // Represent the expected injected database failure for the generic race helper.
          return Response.json({ code: 'P0001' }, { status: 500 })
        }
      }
      const outcome = await nativeJournalSubmitRace(j.parent, interrupted, () => submitJournalPayment(second))
      await expectNativeJournalWinner(f, j, before, outcome, { id: second, kind: 'draft' }, true)
    } finally {
      await mockPool.query('drop trigger if exists ' + name + ' on payment_ledger')
      await mockPool.query('drop function ' + name + '()')
    }
  }, 60000)
})

type HistoricalTarget = 'purchase' | 'sale'

async function historicalJournalFixture(kind: HistoricalTarget) {
  const f = await accountingFixture()
  const { a, a1, cashier } = fixture
  const tenant = a.tenantId
  const { bank, postingDate } = f.accounting
  const query = (statement: string, params: unknown[]) => mockPool.query(statement, params)
  const { rows: [settings] } = await mockPool.query<{ fiscal: string }>(
    'select current_fiscal_year_id as fiscal from accounting_settings where tenant_id=$1', [tenant],
  )
  const { fiscal } = settings
  const purchase = kind === 'purchase'
  const partyType = purchase ? 'supplier' : 'customer'
  const party = purchase ? randomUUID() : f.accounting.customer
  const account = purchase ? randomUUID() : f.accounting.receivable
  let target: string
  if (purchase) {
    const expense = randomUUID()
    target = randomUUID()
    await query('insert into suppliers(id,tenant_id,name) values($1,$2,$3)', [party, tenant, 'Historical supplier'])
    await query(
      "insert into chart_of_accounts(id,tenant_id,account_number,name,root_type,account_type) values " +
      "($2,$1,'2100','Payable','liability','payable'),($3,$1,'5100','Expense','expense','expense_account')",
      [tenant, account, expense],
    )
    await query('update accounting_settings set default_payable_account_id=$2 where tenant_id=$1', [tenant, account])
    await query(
      "insert into purchases(id,tenant_id,branch_id,purchase_no,supplier_id,warehouse_id,subtotal,total,status,created_by) " +
      "values($1,$2,$3,'PO-HISTORICAL',$4,$5,10,10,'pending',$6)", [target, tenant, a1.branchId, party, a1.warehouseId, cashier],
    )
    await query(
      "insert into gl_entries(tenant_id,posting_date,fiscal_year_id,account_id,debit,credit,party_type,party_id,voucher_type,voucher_id) " +
      "values($1,$2,$3,$4,10,0,null,null,'purchase',$5),($1,$2,$3,$6,0,10,'supplier',$7,'purchase',$5)",
      [tenant, postingDate, fiscal, expense, target, account, party],
    )
  } else {
    target = await f.sale('10.000')
  }
  async function source() {
    const [parent, item] = Array.from({ length: 2 }, randomUUID)
    const debit = purchase ? '10.000' : '0.000'
    const credit = purchase ? '0.000' : '10.000'
    await query(
      "insert into journal_entries(id,tenant_id,entry_number,posting_date,total_debit,total_credit,status,created_by,submitted_by,submitted_at,fiscal_year_id) " +
      "values($1,$2,$3,$4,10,10,'submitted',$5,$5,now(),$6)",
      [parent, tenant, 'JE-HIST-' + parent.slice(0, 8), postingDate, cashier, fiscal],
    )
    await query(
      'insert into journal_entry_items(tenant_id,id,journal_entry_id,account_id,party_type,party_id,debit,credit) values ' +
      '($1,$2,$3,$4,$5,$6,$7,$8),($1,gen_random_uuid(),$3,$9,null,null,$8,$7)',
      [tenant, item, parent, account, partyType, party, debit, credit, bank],
    )
    await query(
      'insert into gl_entries(tenant_id,posting_date,fiscal_year_id,account_id,debit,credit,party_type,party_id,voucher_type,voucher_id) values ' +
      "($1,$2,$3,$4,$5,$6,$7,$8,'journal_entry',$9),($1,$2,$3,$10,$6,$5,null,null,'journal_entry',$9)",
      [tenant, postingDate, fiscal, account, debit, credit, partyType, party, parent, bank],
    )
    return { parent, item }
  }
  const initialSource = await source()
  const ledgerRow = (parent: string) => ({
    account_id: account, party_id: party, voucher_type: 'journal_entry', voucher_id: parent,
    against_voucher_type: kind, against_voucher_id: target, amount: '-10.000',
  })
  const allocateHistorical = (item: string) => reconcile(post('payment-reconciliation/reconcile', {
    allocations: [{ referenceType: kind, referenceId: target, sourceJeItemId: item, allocatedAmount: '10.000' }],
  }))
  const table = purchase ? 'purchases' : 'sales'
  const paid = purchase ? 'paid' : 'completed'
  async function snapshot() {
    const financial = await f.state()
    const { rows: [document] } = await mockPool.query<{ id: string; branch_id: string; status: string; paid_amount: string; due: string }>(
      'select id,branch_id,status,paid_amount::text,greatest(total-paid_amount,0)::numeric(14,3)::text as due ' +
      'from ' + table + ' where tenant_id=$1 and id=$2', [tenant, target],
    )
    const { rows: referenceAmounts } = await mockPool.query(
      'select id,total_amount::text,outstanding_amount::text,allocated_amount::text,reference_number,payment_schedule_id ' +
      'from payment_entry_references where tenant_id=$1 and reference_type=$2 and reference_id=$3 order by id', [tenant, kind, target],
    )
    const { rows: ledgerDetails } = await mockPool.query(
      'select id,account_type,party_type,posting_date::text,amount::text from payment_ledger ' +
      'where tenant_id=$1 and against_voucher_type=$2 and against_voucher_id=$3 order by id', [tenant, kind, target],
    )
    const { rows: [{ allocated: liveFundingAllocation }] } = await mockPool.query<{ allocated: string }>(
      'select coalesce(sum(r.allocated_amount),0)::numeric(16,3)::text as allocated ' +
      'from payment_entry_references r join journal_entry_items i on i.tenant_id=r.tenant_id and i.id=r.source_je_item_id ' +
      'join journal_entries j on j.tenant_id=i.tenant_id and j.id=i.journal_entry_id ' +
      "where r.tenant_id=$1 and r.source_je_item_id=$2 and j.status='submitted'", [tenant, initialSource.item],
    )
    return { ...financial, document, referenceAmounts, ledgerDetails, liveFundingAllocation }
  }
  function expectLingering(state: Awaited<ReturnType<typeof snapshot>>) {
    expect(state.document).toEqual({ id: target, branch_id: a1.branchId, status: paid, due: '0.000', paid_amount: '10.000' })
    expect(state.journals).toContainEqual({ id: initialSource.parent, status: 'cancelled' })
    expect(state.references).toEqual([{
      id: expect.any(String), payment_entry_id: null, source_je_item_id: initialSource.item,
      reference_type: kind, reference_id: target, allocated_amount: '10.000',
    }])
    expect(state.referenceAmounts).toEqual([{
      id: state.references[0].id, total_amount: '10.000', outstanding_amount: '10.000',
      allocated_amount: '10.000', reference_number: null, payment_schedule_id: null,
    }])
    expect(state.ledger).toEqual([ledgerRow(initialSource.parent)])
    expect(state.ledgerDetails).toEqual([{
      id: expect.any(String), account_type: purchase ? 'payable' : 'receivable',
      party_type: partyType, posting_date: postingDate, amount: '-10.000',
    }])
    expect(state.liveFundingAllocation).toBe('0.000')
    expect(state.gl.filter(row => row.voucher_id === initialSource.parent)).toHaveLength(4)
  }
  async function seedHistoricalState() {
    const beforeCancel = await snapshot()
    const cancelled = await cancel(initialSource.parent)
    expect({ status: cancelled.status, body: await cancelled.json() as object })
      .toMatchObject({ status: 200, body: { status: 'cancelled' } })
    const cancelledState = await snapshot()
    expectJournalReversal(beforeCancel, cancelledState, initialSource.parent)
    // Reproduce the prior-main handlers' lingering positive reference, target header and subledger.
    // The still-supported cancellation ran above and already posted the reversal.
    await query(
      'insert into payment_entry_references(tenant_id,source_je_item_id,reference_type,reference_id,total_amount,outstanding_amount,allocated_amount) ' +
      'values($1,$2,$3,$4,10,10,10)', [tenant, initialSource.item, kind, target],
    )
    await query(
      'insert into payment_ledger(tenant_id,posting_date,account_type,account_id,party_type,party_id,voucher_type,voucher_id,' +
      "against_voucher_type,against_voucher_id,amount) values($1,$2,$3,$4,$5,$6,'journal_entry',$7,$8,$9,-10)",
      [tenant, postingDate, purchase ? 'payable' : 'receivable', account, partyType, party, initialSource.parent, kind, target],
    )
    await query('update ' + table + ' set paid_amount=10,status=$3 where tenant_id=$1 and id=$2', [tenant, target, paid])
    const state = await snapshot()
    expectLingering(state)
    return state
  }
  return { initialSource, source, snapshot, allocateHistorical, expectLingering, seedHistoricalState, ledgerRow }
}

type HistoricalFixture = Awaited<ReturnType<typeof historicalJournalFixture>>
type HistoricalSnapshot = Awaited<ReturnType<HistoricalFixture['snapshot']>>

function expectHistoricalReleased(before: HistoricalSnapshot, after: HistoricalSnapshot) {
  expect(after.document).toEqual({ ...before.document, paid_amount: '0.000', due: '10.000', status: 'pending' })
  expect(after.references).toEqual([])
  expect(after.referenceAmounts).toEqual([])
  expect(after.ledger).toEqual([])
  expect(after.ledgerDetails).toEqual([])
  expect(after.liveFundingAllocation).toBe('0.000')
  expect(after.gl).toEqual(before.gl)
  expect(after.journals).toEqual(before.journals)
  expect(after.receipts).toEqual(before.receipts)
}

function assertHistoricalRelease(
  label: string, replies: Array<{ status: number; body: object }>, counts: number[],
  before: HistoricalSnapshot, after: HistoricalSnapshot, lock?: object,
) {
  try {
    expect(replies).toEqual(counts.map(unreconciled => ({
      status: 200, body: expect.objectContaining({ unreconciled }),
    })))
    expectHistoricalReleased(before, after)
  } catch (error) {
    throw new Error('Historical journal release oracle failed:\n' + JSON.stringify({
      label, expectedReleaseCounts: counts, lock, replies, before, after,
    }, null, 2), { cause: error })
  }
}

describeIf('R13 historical cancelled journal explicit release', () => {
  it.each(['purchase', 'sale'] as const)('releases a previously cancelled journal source against a %s once', async kind => {
    const f = await historicalJournalFixture(kind)
    const before = await f.seedHistoricalState()
    const id = before.references[0].id
    const answer = await release(id)
    const after = await f.snapshot()
    assertHistoricalRelease(kind, [{ status: answer.status, body: await answer.json() as object }], [1], before, after)

    const again = await release(id)
    expect({ status: again.status, body: await again.json() as object })
      .toMatchObject({ status: 200, body: { unreconciled: 0 } })
    expect(await f.snapshot()).toEqual(after)

    const replacement = await f.source()
    const ready = await f.snapshot()
    const posted = await f.allocateHistorical(replacement.item)
    expect({ status: posted.status, body: await posted.json() as object }).toMatchObject({ status: 200, body: { reconciled: 1 } })
    const final = await f.snapshot()
    expect(final.document).toEqual(before.document)
    expect(final.references).toEqual([{
      ...before.references[0], id: expect.any(String), source_je_item_id: replacement.item,
    }])
    expect(final.ledger).toEqual([f.ledgerRow(replacement.parent)])
    expect(final.journals).toEqual(ready.journals)
    expect(final.gl).toEqual(ready.gl)
  }, 60000)

  it('keeps draft and cancelled payment-entry references and permits lawful journal cancellation', async () => {
    const f = await accountingFixture()
    const target = await f.journal('target')
    const draft = await draftForJournal(f, target)
    const formerlySubmitted = await draftForJournal(f, target)
    expect((await submitJournalPayment(formerlySubmitted)).status).toBe(200)
    const { POST: cancelPayment } = await import('@/app/api/accounting/payment-entries/[id]/cancel/route')
    const cancelled = await cancelPayment(post('payment-entries/' + formerlySubmitted + '/cancel', {
      cancellationReason: 'Duplicate payment',
    }), params(formerlySubmitted))
    expect({ status: cancelled.status, body: await cancelled.json() as object })
      .toMatchObject({ status: 200, body: { status: 'cancelled' } })
    const before = await f.state()
    expect(before.receipts).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: draft, status: 'draft' }),
      expect.objectContaining({ id: formerlySubmitted, status: 'cancelled' }),
    ]))
    expect(before.references).toHaveLength(2)
    expect(before.ledger).toEqual([])
    for (const ref of before.references) {
      const answer = await release(ref.id)
      expect({ status: answer.status, body: await answer.json() as object })
        .toMatchObject({ status: 200, body: { unreconciled: 0 } })
    }
    expect(await f.state()).toEqual(before)
    const journalCancelled = await cancel(target.parent)
    expect({ status: journalCancelled.status, body: await journalCancelled.json() as object })
      .toMatchObject({ status: 200, body: { status: 'cancelled' } })
    const after = await f.state()
    expectJournalReversal(before, after, target.parent)
    expect({ ...after, journals: before.journals, gl: before.gl }).toEqual(before)
    expect((await cancel(target.parent)).status).toBe(400)
    expect(await f.state()).toEqual(after)
  }, 60000)

  it('serializes two explicit releases of the same historical journal funding', async () => {
    const f = await historicalJournalFixture('purchase')
    const before = await f.seedHistoricalState()
    const id = before.references[0].id
    const both = await nativeJournalSubmitRace(f.initialSource.parent, () => release(id), () => release(id))
    const after = await f.snapshot()
    const replies = await Promise.all(both.replies.map(async response => ({
      status: response.status, body: await response.json() as object,
    })))
    assertHistoricalRelease('concurrent purchase release', replies, [1, 0], before, after, both.lock)
  }, 60000)
})

type LegacyFollowupKind = 'partial' | 'void' | 'journal_entry'

async function legacyFollowup(kind: LegacyFollowupKind, priorMain: boolean) {
  const f = await accountingFixture()
  const tenant = fixture.a.tenantId
  const journal = kind === 'journal_entry'
  const type = journal ? 'journal_entry' : 'sale'
  const targetJournal = journal ? await f.journal('target') : null
  const target = targetJournal?.item ?? await f.sale('10.000')
  const source = await f.journal('source')
  const partial = kind === 'partial'
  const allocated = partial ? '4.000' : '10.000'
  const receipt = partial ? await f.submittedReceipt('6.000') : null
  const { receivable, customer, postingDate } = f.accounting
  if (receipt) {
    const answer = await reconcile(post('payment-reconciliation/reconcile', { allocations: [{
      paymentEntryId: receipt, referenceType: 'sale', referenceId: target, allocatedAmount: '6.000',
    }] }))
    expect({ status: answer.status, body: await answer.json() as object })
      .toMatchObject({ status: 200, body: { reconciled: 1 } })
  }
  if (priorMain) {
    const allocation = await reconcile(post('payment-reconciliation/reconcile', { allocations: [{
      sourceJeItemId: source.item, referenceType: type, referenceId: target, allocatedAmount: allocated,
    }] }))
    expect({ status: allocation.status, body: await allocation.json() as object })
      .toMatchObject({ status: 200, body: { reconciled: 1 } })
  }
  const prior = await f.state()
  const cancelled = await cancel(source.parent)
  expect({ status: cancelled.status, body: await cancelled.json() as object })
    .toMatchObject({ status: 200, body: { status: 'cancelled' } })
  expectJournalReversal(prior, await f.state(), source.parent)
  if (!priorMain) {
    // Prior main created the historical reference and ledger row before cancelling the source.
    await mockPool.query(
      'insert into payment_entry_references(tenant_id,source_je_item_id,reference_type,reference_id,total_amount,outstanding_amount,allocated_amount) ' +
      'values($1,$2,$3,$4,10,$5,$5)', [tenant, source.item, type, target, allocated],
    )
    await mockPool.query(
      'insert into payment_ledger(tenant_id,posting_date,account_type,account_id,party_type,party_id,voucher_type,voucher_id,' +
      "against_voucher_type,against_voucher_id,amount) values($1,$2,'receivable',$3,'customer',$4,'journal_entry',$5,$6,$7,$8)",
      [tenant, postingDate, receivable, customer, source.parent, type, target, '-' + allocated],
    )
    if (!journal) {
      await mockPool.query("update sales set status='completed',paid_amount=10 where tenant_id=$1 and id=$2", [tenant, target])
    }
  }
  if (kind === 'void') {
    const { PUT: voidSale } = await import('@/app/api/sales/[id]/route')
    const body = { voidReason: 'Duplicate historical sale' }
    const answer = await voidSale(new NextRequest(origin + '/api/sales/' + target, {
      method: 'PUT', headers: post('payment-reconciliation', body).headers, body: JSON.stringify(body),
    }), params(target))
    expect({ status: answer.status, body: await answer.json() as object })
      .toMatchObject({ status: 200, body: { id: target, status: 'void' } })
  }
  const before = await f.state()
  const reference = before.references.find(row => row.source_je_item_id === source.item)
  expect(reference).toEqual({
    id: expect.any(String), payment_entry_id: null, source_je_item_id: source.item,
    reference_type: type, reference_id: target, allocated_amount: allocated,
  })
  const { rows: details } = await mockPool.query(
    'select total_amount::text,outstanding_amount::text,allocated_amount::text from payment_entry_references ' +
    'where tenant_id=$1 and id=$2', [tenant, reference.id],
  )
  expect(details).toEqual([{ total_amount: '10.000', outstanding_amount: allocated, allocated_amount: allocated }])
  const retained = [{
    account_id: receivable, party_id: customer, voucher_type: 'journal_entry',
    voucher_id: source.parent, against_voucher_type: type, against_voucher_id: target, amount: '-' + allocated,
  }]
  if (receipt) {
    retained.push({
      account_id: receivable, party_id: customer, voucher_type: 'payment_entry',
      voucher_id: receipt, against_voucher_type: 'sale', against_voucher_id: target, amount: '-6.000',
    })
    expect(before.receipts).toEqual([{
      id: receipt, status: 'submitted', unallocated_amount: '0.000', total_allocated_amount: '6.000',
    }])
    expect(before.references).toContainEqual({
      id: expect.any(String), payment_entry_id: receipt, source_je_item_id: null,
      reference_type: 'sale', reference_id: target, allocated_amount: '6.000',
    })
  }
  expect(before.ledger).toEqual(retained)
  expect(before.sales).toEqual(journal ? [] : [{
    id: target, paid_amount: '10.000', status: kind === 'void' ? 'void' : 'completed',
  }])
  if (targetJournal) expect(before.journals).toContainEqual({ id: targetJournal.parent, status: 'submitted' })
  if (priorMain) {
    expect(before.references).toEqual(prior.references)
    expect(before.ledger).toEqual(prior.ledger)
    console.info('R13_PRIOR_MAIN_FOLLOWUP ' + JSON.stringify({ kind, source, target, targetJournal, receipt, prior, before }))
  }
  return { f, referenceId: reference.id as string, source, target, receipt, before }
}

describeIf('R13 legacy release follow-ups', () => {
  it.each(['partial', 'void', 'journal_entry'] as const)('releases the historical %s allocation only once', async kind => {
    const { f, referenceId, source, target, receipt, before } = await legacyFollowup(kind, false)
    const response = await release(referenceId)
    const after = await f.state()
    const replay = await release(referenceId)
    const replayState = await f.state()
    const replies = await Promise.all([response, replay].map(async reply => ({
      status: reply.status, body: await reply.json() as object,
    })))
    try {
      expect(replies).toEqual([1, 0].map(unreconciled => ({
        status: 200, body: expect.objectContaining({ unreconciled }),
      })))
      expect(after.references).toEqual(before.references.filter(row => row.id !== referenceId))
      expect(after.ledger).toEqual(before.ledger.filter(row => row.voucher_id !== source.parent))
      expect(after.receipts).toEqual(before.receipts)
      expect(after.journals).toEqual(before.journals)
      expect(after.gl).toEqual(before.gl)
      expect(after.sales).toEqual(kind === 'journal_entry' ? [] : [{
        id: target, paid_amount: receipt ? '6.000' : '0.000', status: kind === 'void' ? 'void' : 'partial',
      }])
      expect(replayState).toEqual(after)
    } catch (error) {
      throw new Error('Historical journal follow-up oracle failed:\n' + JSON.stringify({
        kind, replies, source, target, receipt, before, after, replayState,
      }, null, 2), { cause: error })
    }
  }, 60000)
})

type PendingSaleFixture = Awaited<ReturnType<typeof accountingFixture>>
type DraftSaleLine = { sale: string; amount: string }

async function r14Reply(response: Response) {
  return { status: response.status, body: await response.json() as object }
}

async function r14SplitSale(f: PendingSaleFixture) {
  const { POST: splitOrder } = await import('@/app/api/restaurant-orders/[id]/split/route')
  const { POST: issueSale } = await import('@/app/api/sales/route')
  const { a, a1, openings } = fixture
  const { customer, postingDate } = f.accounting
  const [order, table, item] = Array.from({ length: 3 }, randomUUID)
  const tenant = a.tenantId
  await mockPool.query('update items set track_stock=false where tenant_id=$1 and id=$2', [tenant, a1.line.itemId])
  await mockPool.query("insert into restaurant_tables(id,tenant_id,name) values($1,$2,'R14 split')", [table, tenant])
  await mockPool.query(
    'insert into restaurant_orders(id,tenant_id,branch_id,table_id,customer_id,order_no,status,order_type,subtotal,total,updated_at) ' +
    "values($1,$2,$3,$4,$5,'R14 split','open','dine_in',20,20,date_trunc('milliseconds',now()))",
    [order, tenant, a1.branchId, table, customer],
  )
  await mockPool.query("update restaurant_tables set current_order_id=$1,status='occupied' where id=$2", [order, table])
  await mockPool.query(
    'insert into restaurant_order_items(id,tenant_id,order_id,item_id,item_name,quantity,unit_price) values($1,$2,$3,$4,$5,4,5)',
    [item, tenant, order, a1.line.itemId, a1.line.itemName],
  )
  const { rows: [version] } = await mockPool.query<{ value: string }>(
    'select updated_at as value from restaurant_orders where tenant_id=$1 and id=$2', [tenant, order],
  )
  const request = (path: string, body: object) => new NextRequest(origin + '/api/' + path, {
    method: 'POST',
    headers: post('payment-entries').headers,
    body: JSON.stringify(body),
  })
  const split = (body: object) => splitOrder(request('restaurant-orders/' + order + '/split', body), params(order))
  const terms = { mode: 'equal', partCount: 2, expectedUpdatedAt: new Date(version.value).toISOString() }
  const preview = await split({ ...terms, action: 'preview' })
  const previewBody = await preview.json() as { previewDigest: string }
  expect({ status: preview.status, body: previewBody }).toMatchObject({
    status: 200, body: { previewDigest: expect.stringMatching(/^[a-f0-9]{64}$/) },
  })
  const bill = await split({ ...terms, action: 'confirm', previewDigest: previewBody.previewDigest })
  const billBody = await bill.json() as { updatedAt: string; split: { allocationDigest: string; parts: { id: string }[] } }
  expect({ status: bill.status, body: billBody }).toMatchObject({ status: 200, body: {
    updatedAt: expect.any(String), split: { allocationDigest: expect.any(String), parts: expect.any(Array) },
  } })
  const { allocationDigest, parts: [part] } = billBody.split
  const invoice = await issueSale(request('sales', {
    customerId: customer, restaurantOrderId: order, orderType: 'dine_in', expectedUpdatedAt: billBody.updatedAt,
    posOpeningEntryId: openings[0].id, warehouseId: a1.warehouseId, restaurantBillPartId: part.id,
    allocationDigest, paymentMethod: 'credit', subtotal: '10.000', total: '10.000', amountPaid: '0.000',
    cartItems: [{
      restaurantOrderItemId: item, itemId: a1.line.itemId, name: a1.line.itemName,
      quantityShare: { numerator: '2', denominator: '1' }, unitPrice: '5.000', total: '10.000',
    }],
  }))
  const issued = await invoice.json() as { id: string }
  expect({ status: invoice.status, body: issued }).toMatchObject({ status: 200, body: { id: expect.any(String) } })
  const sale = issued.id
  const key = randomUUID()
  const terminal = { terminalId: 'R14-fixture-terminal', businessDate: postingDate }
  return {
    sale, order, part: part.id, key,
    protect: () => split({
      action: 'protect_payment', operation: 'later_collection', attemptKey: key, saleId: sale,
      currency: 'KWD', allocationDigest, expectedOutstanding: '10.000', total: '4.000',
      posOpeningEntryId: openings[0].id, payments: [{ method: 'card', ...terminal, amount: '4.000' }],
    }),
    decline: () => split({
      action: 'record_terminal_evidence', attemptKey: key, expectedAttemptRevision: 1,
      legIndex: 0, ...terminal, reference: 'R14-no-charge', capturedAt: new Date().toISOString(),
      actualAmount: '0.000', outcome: 'declined', currency: 'KWD',
    }),
  }
}

async function r14Draft(f: PendingSaleFixture, lines: DraftSaleLine[]) {
  const { customer, receivable, bank, cardMode, postingDate } = f.accounting
  const amount = lines.length === 1 ? '4.000' : '8.000'
  const response = await createPayment(post('payment-entries', {
    paymentType: 'receive', partyType: 'customer', partyId: customer, postingDate,
    paidFromAccountId: receivable, paidToAccountId: bank, modeOfPaymentId: cardMode,
    paidAmount: amount, receivedAmount: amount,
    references: lines.map(({ sale, amount }) => ({
      referenceType: 'sale', referenceId: sale, totalAmount: '10.000', outstandingAmount: '10.000', allocatedAmount: amount,
    })),
  }))
  const body = await response.json() as { id: string; status: string }
  expect({ status: response.status, body }).toMatchObject({
    status: 201, body: { id: expect.any(String), status: 'draft' },
  })
  return body.id
}

function r14PublishedEvents() {
  const processor = globalThis.__broadcastProcessor
  if (!processor || !jest.isMockFunction(processor)) throw new Error('Missing local broadcast processor')
  return jest.mocked(processor).mock.calls.map(([event]) => event)
}

async function r14FinancialSnapshot(f: PendingSaleFixture) {
  const tenant = fixture.a.tenantId
  const account = await f.state()
  const { rows: sales } = await mockPool.query(
    'select id,branch_id,restaurant_bill_part_id,status,paid_amount::text,(total-paid_amount)::numeric(14,3)::text as due ' +
    'from sales where tenant_id=$1 order by id', [tenant],
  )
  const { rows: payments } = await mockPool.query('select * from payments where tenant_id=$1 order by id', [tenant])
  const { rows: documentFields } = await mockPool.query(
    'select id,status,submitted_at,submitted_by,paid_from_account_id,paid_to_account_id,paid_amount::text ' +
    'from payment_entries where tenant_id=$1 order by id', [tenant],
  )
  const { rows: referenceFields } = await mockPool.query(
    'select * from payment_entry_references where tenant_id=$1 order by id', [tenant],
  )
  const { rows: ledgerIds } = await mockPool.query(
    'select id,voucher_id,against_voucher_id from payment_ledger where tenant_id=$1 order by id', [tenant],
  )
  const { rows: glIds } = await mockPool.query(
    'select id,voucher_id from gl_entries where tenant_id=$1 order by id', [tenant],
  )
  const events = r14PublishedEvents()
    .filter(event => event.tenantId === tenant && ['payment-entry', 'sale', 'payment', 'gl-entry'].includes(event.entityType))
    .map(({ tenantId, entityType, action, id, branchIds }) => ({ tenantId, entityType, action, id, branchIds }))
  return { ...account, sales, payments, documentFields, referenceFields, ledgerIds, glIds, events }
}

type R14Snapshot = Awaited<ReturnType<typeof r14FinancialSnapshot>>
type R14Split = Awaited<ReturnType<typeof r14SplitSale>>

async function r14Attempt(split: R14Split) {
  const { rows: [state] } = await mockPool.query(
    'select pending_attempt_key,pending_attempt from restaurant_bill_parts where tenant_id=$1 and id=$2',
    [fixture.a.tenantId, split.part],
  )
  return state as { pending_attempt_key: string | null; pending_attempt: object | null }
}

async function r14ProtectionAudit(split: R14Split) {
  const { rows } = await mockPool.query<{ metadata: { attempt: object } }>(
    "select metadata from activity_logs where tenant_id=$1 and entity_id=$2 and metadata->>'attemptKey'=$3 " +
    'and metadata ? \'attempt\' order by id', [fixture.a.tenantId, split.order, split.key],
  )
  expect(rows).toHaveLength(1)
  return rows[0].metadata.attempt
}

function r14ExpectPending(split: R14Split, reply: Awaited<ReturnType<typeof r14Reply>>, attempt: Awaited<ReturnType<typeof r14Attempt>>) {
  expect(reply).toMatchObject({ status: 200, body: {
    attemptKey: split.key, attemptRevision: 1, state: 'pending', intentDigest: expect.any(String),
  } })
  expect(attempt).toMatchObject({
    pending_attempt_key: split.key, pending_attempt: {
      revision: 1, state: 'pending', results: {}, terms: {
        saleId: split.sale, expectedOutstanding: '10.000', total: '4.000', currency: 'KWD',
      },
    },
  })
}

function r14ExpectDraft(snapshot: R14Snapshot, id: string, sales: string[]) {
  expect(snapshot.documentFields).toEqual([expect.objectContaining({
    id, status: 'draft', submitted_at: null, submitted_by: null,
  })])
  expect(snapshot.referenceFields).toHaveLength(sales.length)
  for (const sale of sales) {
    expect(snapshot.sales).toContainEqual(expect.objectContaining({ id: sale, due: '10.000', paid_amount: '0.000' }))
    expect(snapshot.referenceFields).toContainEqual(expect.objectContaining({
      payment_entry_id: id, reference_id: sale, allocated_amount: '4.000',
    }))
  }
}

function r14ExpectRefused(
  reply: Awaited<ReturnType<typeof r14Reply>>, before: R14Snapshot, after: R14Snapshot,
  pendingBefore: Awaited<ReturnType<typeof r14Attempt>>, pendingAfter: Awaited<ReturnType<typeof r14Attempt>>,
  detail?: object,
) {
  try {
    expect(reply).toMatchObject({ status: 409, body: { code: 'PAYMENT_VERIFICATION_PENDING' } })
    expect(after).toEqual(before)
    expect(pendingAfter).toEqual(pendingBefore)
  } catch (error) {
    const expected = { status: 409, code: 'PAYMENT_VERIFICATION_PENDING' }
    throw new Error('R14 pending verification submit oracle failed:\n' + JSON.stringify({
      expected, reply, pendingBefore, pendingAfter, before, after, detail,
    }, null, 2), { cause: error })
  }
}

async function r14SubmitSaleLockRace(split: R14Split, id: string) {
  const { Pool } = await import('pg')
  const { localhostUrl } = await import('@/lib/db/test-support/offline-bootstrap')
  const { rows: [db] } = await mockPool.query<{ name: string }>('select current_database() as name')
  const url = localhostUrl(process.env.DATABASE_URL_TEST!)
  url.pathname = '/' + db.name
  const observer = new Pool({ connectionString: url.toString(), max: 1, statement_timeout: 5000 })
  const protectionWrite = /update "restaurant_bill_parts"/i
  const saleLock = /from "sales"[\s\S]*for (?:no key )?update\b/i
  const parentLock = /from "(?:restaurant_orders|restaurant_bill_parts|pos_opening_entries)"[\s\S]*for (?:no key |key )?(?:update|share)\b/i
  let leader: { pid: number; xid: string } | undefined
  let followerPid: number | undefined
  const executed: string[] = []
  try {
    const [protectedReply, submitCase] = await race(protectionWrite, split.protect, () => submitJournalPayment(id), {
      waiting: saleLock,
      verify: async () => {
        const { rows } = await observer.query<{ pid: number; xid: string; query: string }>(
          "select pid,backend_xid::text as xid,query from pg_stat_activity where datname=current_database() and state='idle in transaction'",
        )
        const holders = rows.filter(row => protectionWrite.test(row.query))
        expect(holders).toHaveLength(1)
        leader = holders[0]
        expect(leader.xid).toEqual(expect.any(String))
        await expect(observer.query('select id from sales where tenant_id=$1 and id=$2 for update nowait',
          [fixture.a.tenantId, split.sale])).rejects.toMatchObject({ code: '55P03' })
      },
      observeFollower: (sql, pid) => {
        if (saleLock.test(sql)) followerPid ??= pid
        executed.push(sql)
      },
    })
    expect(followerPid).toEqual(expect.any(Number))
    expect(followerPid).not.toBe(leader?.pid)
    const { rows: transactions } = await observer.query(
      'select pid,xact_start,backend_xid::text as xid,state from pg_stat_activity where datname=current_database() and pid=any($1::int[])',
      [[leader?.pid, followerPid]],
    )
    expect(transactions).toHaveLength(2)
    for (const backend of transactions) expect(backend).toMatchObject({ xact_start: null, xid: null, state: 'idle' })
    const lockedAt = executed.findIndex(sql => saleLock.test(sql))
    expect(lockedAt).toBeGreaterThanOrEqual(0)
    expect(executed.slice(lockedAt + 1).filter(sql => parentLock.test(sql))).toEqual([])
    return {
      protectedReply: await r14Reply(protectedReply), submitReply: await r14Reply(submitCase),
      lock: { sale: split.sale, leader: { pid: leader?.pid, xid: leader?.xid }, followerPid, transactions },
    }
  } finally {
    await observer.end()
  }
}

async function r14ExpectPostedOnce(f: PendingSaleFixture, sale: string, id: string, before: R14Snapshot) {
  const reply = await r14Reply(await submitJournalPayment(id))
  expect(reply).toMatchObject({ status: 200, body: { id, status: 'submitted' } })
  const after = await r14FinancialSnapshot(f)
  expect(after.sales).toContainEqual(expect.objectContaining({
    id: sale, paid_amount: '4.000', due: '6.000',
  }))
  expect(after.payments).toEqual(before.payments)
  expect(after.references).toEqual(before.references)
  expect(after.referenceFields).toEqual(before.referenceFields)
  expect(after.ledgerIds.filter(row => row.voucher_id !== id)).toEqual(before.ledgerIds)
  expect(after.ledger.filter(row => row.voucher_id === id)).toEqual([{
    account_id: f.accounting.receivable, party_id: f.accounting.customer, voucher_type: 'payment_entry',
    voucher_id: id, against_voucher_type: 'sale', against_voucher_id: sale, amount: '-4.000',
  }])
  expect(after.glIds.filter(row => row.voucher_id !== id)).toEqual(before.glIds)
  const gl = after.gl.filter(row => row.voucher_id === id)
  expect(gl).toHaveLength(2)
  expect(gl).toEqual(expect.arrayContaining([
    expect.objectContaining({ account_id: f.accounting.bank, debit: '4.000', credit: '0.000' }),
    expect.objectContaining({ account_id: f.accounting.receivable, debit: '0.000', credit: '4.000', against_voucher_id: sale }),
  ]))
  const postedEvents = after.events.slice(before.events.length)
  expect(postedEvents).toEqual(expect.arrayContaining([
    expect.objectContaining({ entityType: 'payment-entry', action: 'updated', id }),
    expect.objectContaining({ entityType: 'sale', action: 'updated', id: sale, branchIds: [fixture.a1.branchId] }),
  ]))
  expect(postedEvents.filter(event => event.entityType === 'gl-entry')).toEqual([
    expect.objectContaining({ entityType: 'gl-entry', action: 'created', id }),
  ])
  const published = r14PublishedEvents()
  expect(await r14Reply(await submitJournalPayment(id))).toMatchObject({ status: 400, body: {
    error: 'Only draft entries can be submitted',
  } })
  expect(await r14FinancialSnapshot(f)).toEqual(after)
  expect(r14PublishedEvents()).toEqual(published)
}

describeIf('R14 payment entry submit against split terminal protection', () => {
  let restoreObservation: (() => void) | undefined

  beforeEach(() => {
    r14PublishedEvents()
    const actual = jest.requireActual<typeof import('@/lib/websocket/broadcast')>('@/lib/websocket/broadcast')
    const { logAndBroadcast, broadcastChange } = jest.requireMock<jest.Mocked<
      Pick<typeof actual, 'logAndBroadcast' | 'broadcastChange'>
    >>('@/lib/websocket/broadcast')
    const activity = jest.requireActual<typeof import('@/lib/utils/activity-log')>('@/lib/utils/activity-log')
    const logActivity = jest.spyOn(activity, 'logActivity').mockResolvedValue(undefined)
    const previousLogAndBroadcast = logAndBroadcast.getMockImplementation()
    const previousBroadcastChange = broadcastChange.getMockImplementation()
    restoreObservation = () => {
      if (previousLogAndBroadcast) logAndBroadcast.mockImplementation(previousLogAndBroadcast)
      else logAndBroadcast.mockReset()
      if (previousBroadcastChange) broadcastChange.mockImplementation(previousBroadcastChange)
      else broadcastChange.mockReset()
      logActivity.mockRestore()
    }
    logAndBroadcast.mockImplementation(actual.logAndBroadcast)
    broadcastChange.mockImplementation(actual.broadcastChange)
  })

  afterEach(async () => {
    // Let fire-and-forget activity imports reach the stub before restoring it.
    await new Promise<void>(resolve => setImmediate(resolve))
    restoreObservation?.()
    restoreObservation = undefined
  })

  it.each([false, true])('refuses existing protection with sibling %s and rolls back the whole entry', async sibling => {
    const f = await accountingFixture()
    const split = await r14SplitSale(f)
    const other = sibling ? await f.sale('10.000') : undefined
    const sales = other ? [other, split.sale] : [split.sale]
    const id = await r14Draft(f, sales.map(sale => ({ sale, amount: '4.000' })))
    expect(await r14Attempt(split)).toEqual({ pending_attempt_key: null, pending_attempt: null })
    const protection = await r14Reply(await split.protect())
    const pending = await r14Attempt(split)
    r14ExpectPending(split, protection, pending)
    const before = await r14FinancialSnapshot(f)
    r14ExpectDraft(before, id, sales)
    const reply = await r14Reply(await submitJournalPayment(id))
    r14ExpectRefused(reply, before, await r14FinancialSnapshot(f), pending, await r14Attempt(split), {
      case: 'protection committed before submit', id, sale: split.sale, sibling: other,
    })
    if (!sibling) {
      expect(await r14Reply(await split.decline())).toMatchObject({ status: 200, body: { state: 'declined' } })
      expect(await r14Attempt(split)).toEqual({ pending_attempt_key: null, pending_attempt: null })
      await r14ExpectPostedOnce(f, split.sale, id, await r14FinancialSnapshot(f))
    }
  }, 60000)

  it('refuses protection committed while submit waits on the sale lock', async () => {
    const f = await accountingFixture()
    const split = await r14SplitSale(f)
    const id = await r14Draft(f, [{ sale: split.sale, amount: '4.000' }])
    expect(await r14Attempt(split)).toEqual({ pending_attempt_key: null, pending_attempt: null })
    const before = await r14FinancialSnapshot(f)
    r14ExpectDraft(before, id, [split.sale])
    const outcome = await r14SubmitSaleLockRace(split, id)
    const pendingAfter = await r14Attempt(split)
    r14ExpectPending(split, outcome.protectedReply, pendingAfter)
    const committed = { pending_attempt_key: split.key, pending_attempt: await r14ProtectionAudit(split) }
    r14ExpectRefused(outcome.submitReply, before, await r14FinancialSnapshot(f), committed, pendingAfter, outcome.lock)
  }, 60000)

  it('submits one four-dinar receipt after real no-charge terminal evidence clears protection', async () => {
    const f = await accountingFixture()
    const split = await r14SplitSale(f)
    const id = await r14Draft(f, [{ sale: split.sale, amount: '4.000' }])
    const protection = await r14Reply(await split.protect())
    r14ExpectPending(split, protection, await r14Attempt(split))
    expect(await r14Reply(await split.decline())).toMatchObject({ status: 200, body: { state: 'declined' } })
    expect(await r14Attempt(split)).toEqual({ pending_attempt_key: null, pending_attempt: null })
    const before = await r14FinancialSnapshot(f)
    r14ExpectDraft(before, id, [split.sale])
    await r14ExpectPostedOnce(f, split.sale, id, before)
  }, 60000)

  it('rolls back a later ledger failure on an ordinary sale then submits once', async () => {
    const f = await accountingFixture()
    const sale = await f.sale('10.000')
    const id = await r14Draft(f, [{ sale, amount: '4.000' }])
    const before = await r14FinancialSnapshot(f)
    const published = r14PublishedEvents()
    r14ExpectDraft(before, id, [sale])
    await mockPool.query("create function r14_fail_payment_ledger() returns trigger language plpgsql " +
      "as $$ begin raise exception 'R14 injected post-mutation ledger rollback' using errcode='P0001'; end; $$")
    try {
      await mockPool.query('create trigger r14_fail_payment_ledger after insert on payment_ledger ' +
        "for each row when (new.voucher_id = '" + id + "'::uuid) execute function r14_fail_payment_ledger()")
      await expect(submitJournalPayment(id)).rejects.toMatchObject({ cause: { code: 'P0001' } })
      expect(await r14FinancialSnapshot(f)).toEqual(before)
      expect(r14PublishedEvents()).toEqual(published)
    } finally {
      await mockPool.query('drop trigger if exists r14_fail_payment_ledger on payment_ledger')
      await mockPool.query('drop function r14_fail_payment_ledger()')
    }
    await r14ExpectPostedOnce(f, sale, id, before)
  }, 60000)
})
