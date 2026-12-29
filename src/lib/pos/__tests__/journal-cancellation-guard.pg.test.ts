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
