/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { pg, login } from '@/lib/appointments/booking/test-support/service-booking'
import { authWithCompany } from '@/lib/auth'
import { reserveFixture } from '@/lib/appointments/booking/test-support/fixtures'
import { seedCollectedDeposit, seedDepositCompany } from '@/lib/appointments/test-support/service-deposit'
import { compareMoneyExact, sumMoney } from '@/lib/money'
import { GET as getPosDailySummary } from '../pos-daily-summary/route'
import { GET as getServiceAppointmentAttention } from '../service-appointments/attention/route'

const DAY = '2099-05-05'
const AT = '2099-05-05 09:00:00+00'
const OTHER_DAY = '2099-05-06'
const OTHER_AT = '2099-05-06 09:00:00+00'

type Provider = 'tap' | 'myfatoorah' | 'upayments'
type DepositCompany = Awaited<ReturnType<typeof seedDepositCompany>>
type ProviderReceiptRow = {
  branchId: string
  branch: string | null
  provider: Provider
  currency: string
  amount: string
}
type ProviderCountRow = {
  branchId: string | null
  branch: string | null
  provider: string
  count: number
}
type ProviderItemRow = {
  kind: 'pending' | 'review'
  branchId: string | null
  branch: string | null
  provider: string
  reference: string | null
  occurredAt: string
  amount: string | null
  currency: string
}
type ProviderItemMeta = {
  pending: { count: number; truncated: boolean }
  review: { count: number; truncated: boolean }
}
type DepositMovementRow = {
  id: string
  kind: string
  method: string | null
  amount: string
  currency: string
  occurredAt: string
  collectedBy: string | null
  earnedBy: string | null
  reference: string | null
}
type DepositRefundDueRow = {
  branchId: string
  branch: string | null
  currency: string
  amount: string
}
type DailySummaryBody = {
  date: string
  depositReceipts: { method: string | null; currency: string; amount: string | null }[]
  depositRefunds: { method: string | null; currency: string; amount: string | null }[]
  depositProviderReviews: ProviderCountRow[]
  depositProviderPending: ProviderCountRow[]
  depositProviderReceipts: ProviderReceiptRow[]
  depositProviderItems: ProviderItemRow[]
  depositProviderItemMeta: ProviderItemMeta
  depositNetByMethod: { method: string | null; currency: string; amount: string }[]
  depositNetTotals: { currency: string; amount: string }[]
  depositMovements: DepositMovementRow[]
  depositRefundsDue: DepositRefundDueRow[]
}

function summaryRequest(date: string, branchId: string) {
  return new NextRequest(`http://localhost/api/pos-daily-summary?date=${date}&branchId=${branchId}`, {
    method: 'GET',
  })
}

function expectRowsUnordered<T>(actual: T[], expected: T[]) {
  expect(actual).toHaveLength(expected.length)
  expect(actual).toEqual(expect.arrayContaining(expected))
}

async function seedScopedOperator(company: DepositCompany, branchId: string) {
  const scopedActor = randomUUID()
  await pg.query(
    `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role, access_mode)
     VALUES ($1,$2,$3,'fixture','Scoped Operator','manager','scoped')`,
    [scopedActor, company.tenantId, scopedActor + '@example.test'],
  )
  await pg.query(
    'INSERT INTO user_scopes (tenant_id, user_id, branch_id) VALUES ($1,$2,$3)',
    [company.tenantId, scopedActor, branchId],
  )
  return scopedActor
}

async function seedOnlineDeposit(company: DepositCompany, options: {
  day: string
  occurredAt: string
  branchId: string
  appointmentBranchId?: string
  provider: Provider
  amount: string
  currency?: string
  refundBankTransferAmount?: string
  refundCashAmount?: string
  refundBranchId?: string
  refundOccurredAt?: string
}) {
  const currency = options.currency ?? 'KWD'
  const appointmentBranch = options.branchId
  const appointmentId = await reserveFixture(pg.query.bind(pg), company, {
    day: options.day,
    branch: appointmentBranch,
    staff: appointmentBranch === company.west ? company.otherStaff : company.staff,
  })
  const depositId = randomUUID()
  const gatewayId = randomUUID()
  const collectId = randomUUID()

  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposits (id, tenant_id, appointment_id, customer_id, quote_lines,
      quoted_total, agreed_amount, currency, state, created_by)
      VALUES ($1,$2,$3,$4,'[]',10,$5,$6,'awaiting',$7)`,
    [depositId, company.tenantId, appointmentId, company.customer, options.amount, currency, company.actor])
    await tx.query(`INSERT INTO gateway_transactions (id, tenant_id, owner_scope, provider, connection_id,
      order_ref, amount, currency, status, period_months, deposit_id, deposit_branch_id, deposit_expires_at,
      provider_transaction_id, succeeded_at)
      VALUES ($1::uuid,$2,'tenant',$3,'fixture',$1::uuid::text,$4,$8,'success',NULL,$5,$6,
        now()+interval '15 minutes',$1::uuid::text,$7::timestamptz)`,
    [gatewayId, company.tenantId, options.provider, options.amount, depositId, options.branchId,
      options.occurredAt, currency])
    await tx.query(`INSERT INTO service_deposit_events (id, tenant_id, deposit_id, sequence, operation_id,
      kind, amount, currency, branch_id, actor_kind, method, gateway_transaction_id, posting_state, occurred_at)
      VALUES ($1,$2,$3,1,gen_random_uuid(),'collect',$4,$8,$5,'gateway','online',$6,'disabled',$7::timestamptz)`,
    [collectId, company.tenantId, depositId, options.amount, options.branchId, gatewayId,
      options.occurredAt, currency])
    await tx.query("UPDATE service_deposits SET collected=$3, collecting_branch_id=$2, state='held' WHERE id=$1",
      [depositId, options.branchId, options.amount])

    if (options.appointmentBranchId && options.appointmentBranchId !== options.branchId) {
      await tx.query('UPDATE service_appointments SET branch_id=$2 WHERE tenant_id=$1 AND id=$3',
        [company.tenantId, options.appointmentBranchId, appointmentId])
      await tx.query(`INSERT INTO service_deposit_events (tenant_id, deposit_id, sequence, operation_id,
        kind, amount, currency, branch_id, from_branch_id, to_branch_id, actor_id, actor_kind, posting_state, occurred_at)
        VALUES ($1,$2,2,gen_random_uuid(),'move',0,$7,$4,$3,$4,$5,'staff','not_applicable',$6::timestamptz)`,
      [company.tenantId, depositId, options.branchId, options.appointmentBranchId,
        company.actor, options.occurredAt, currency])
    }

    if (options.refundBankTransferAmount) {
      const refundId = randomUUID()
      const refundBranch = options.refundBranchId ?? options.branchId
      const refundAt = options.refundOccurredAt ?? options.occurredAt
      const seq = options.appointmentBranchId && options.appointmentBranchId !== options.branchId ? 3 : 2
      await tx.query(`INSERT INTO service_deposit_refunds (id, tenant_id, deposit_id, operation_id, purpose,
        amount, currency, branch_id, requested_by, reason, state)
        VALUES ($1,$2,$3,$4,'cancel',$5,$8,$6,$7,'Paid back','due')`,
      [refundId, company.tenantId, depositId, randomUUID(), options.refundBankTransferAmount,
        refundBranch, company.actor, currency])
      await tx.query(`INSERT INTO service_deposit_events (tenant_id, deposit_id, sequence, operation_id, kind,
        amount, currency, branch_id, actor_id, actor_kind, method, tender_account_id, transfer_reference,
        posting_state, occurred_at, refund_id, source_event_id)
        VALUES ($1,$2,$10,gen_random_uuid(),'refund',$3,$11,$4,$5,'staff','bank_transfer',$6,$12,
          'disabled',$7::timestamptz,$8,$9)`,
      [company.tenantId, depositId, options.refundBankTransferAmount, refundBranch, company.actor,
        company.bank, refundAt, refundId, collectId, seq, currency, 'paid-back-' + refundId.slice(0, 8)])
      await tx.query(
        `UPDATE service_deposits SET refunded=$2, state=CASE WHEN collected=$2 THEN 'settled' ELSE 'held' END WHERE id=$1`,
        [depositId, options.refundBankTransferAmount],
      )
    }

    if (options.refundCashAmount) {
      const refundId = randomUUID()
      const refundBranch = options.refundBranchId ?? options.branchId
      const refundAt = options.refundOccurredAt ?? options.occurredAt
      const openingId = refundBranch === company.west ? company.otherRegister.openingId : company.register.openingId
      const seq = options.appointmentBranchId && options.appointmentBranchId !== options.branchId ? 3 : 2
      await tx.query(`INSERT INTO service_deposit_refunds (id, tenant_id, deposit_id, operation_id, purpose,
        amount, currency, branch_id, requested_by, reason, state)
        VALUES ($1,$2,$3,$4,'cancel',$5,$8,$6,$7,'Cash payout','due')`,
      [refundId, company.tenantId, depositId, randomUUID(), options.refundCashAmount,
        refundBranch, company.actor, currency])
      await tx.query(`INSERT INTO service_deposit_events (tenant_id, deposit_id, sequence, operation_id, kind,
        amount, currency, branch_id, actor_id, actor_kind, method, pos_opening_entry_id, reference,
        posting_state, occurred_at, refund_id, source_event_id)
        VALUES ($1,$2,$10,gen_random_uuid(),'refund',$3,$11,$4,$5,'staff','cash',$6,$12,
          'disabled',$7::timestamptz,$8,$9)`,
      [company.tenantId, depositId, options.refundCashAmount, refundBranch, company.actor,
        openingId, refundAt, refundId, collectId, seq, currency, 'cash-payout-' + refundId.slice(0, 8)])
      await tx.query(
        `UPDATE service_deposits SET refunded=$2, state=CASE WHEN collected=$2 THEN 'settled' ELSE 'held' END WHERE id=$1`,
        [depositId, options.refundCashAmount],
      )
    }
  })

  return { depositId, gatewayId, collectId, appointmentId }
}

async function seedGatewayAttempt(company: DepositCompany, options: {
  id?: string
  day: string
  branchId: string
  provider: Provider
  amount: string
  currency?: string
  status: 'pending' | 'needs_review' | 'success' | 'cancelled'
  createdAt?: string
  expiresAt?: string
  closedAt?: string | null
  closeReason?: string | null
  succeededAt?: string | null
  providerTransactionId?: string | null
  reviewRequired?: boolean
  reviewReason?: string | null
  reviewFlaggedAt?: string | null
  orderRef?: string
  paymentUrl?: string | null
}) {
  const appointmentId = await reserveFixture(pg.query.bind(pg), company, {
    day: options.day,
    branch: options.branchId,
    staff: options.branchId === company.west ? company.otherStaff : company.staff,
  })
  const depositId = randomUUID()
  const gatewayId = options.id ?? randomUUID()
  const currency = options.currency ?? 'KWD'
  const createdAt = options.createdAt ?? '2099-05-05T08:00:00.000Z'
  const expiresAt = options.expiresAt ?? '2099-05-20T00:00:00.000Z'
  const reviewRequired = options.reviewRequired ?? options.status === 'needs_review'
  const reviewReason = options.reviewReason ?? (reviewRequired ? 'amount_mismatch' : null)
  const orderRef = options.orderRef ?? gatewayId
  const providerTxId = options.status === 'success'
    ? (options.providerTransactionId ?? 'prov-' + gatewayId)
    : (options.providerTransactionId ?? null)

  await pg.transaction(async tx => {
    await tx.query(`INSERT INTO service_deposits (id, tenant_id, appointment_id, customer_id, quote_lines,
      quoted_total, agreed_amount, currency, state, created_by)
      VALUES ($1,$2,$3,$4,'[]',10,$5,$6,'link_pending',$7)`,
    [depositId, company.tenantId, appointmentId, company.customer, options.amount, currency, company.actor])
    await tx.query(`INSERT INTO gateway_transactions (id, tenant_id, owner_scope, provider, connection_id,
      order_ref, amount, currency, status, period_months, deposit_id, deposit_branch_id,
      created_at, deposit_expires_at, deposit_closed_at, deposit_close_reason,
      provider_transaction_id, succeeded_at, review_required, review_reason, review_flagged_at, payment_url)
      VALUES ($1::uuid,$2,'tenant',$3,'fixture',$4,$5,$6,$7,NULL,$8,$9,
        $10::timestamptz,$11::timestamptz,$12::timestamptz,$13,
        $14,$15::timestamptz,$16,$17,$18::timestamptz,$19)`,
    [gatewayId, company.tenantId, options.provider, orderRef, options.amount, currency, options.status,
      depositId, options.branchId, createdAt, expiresAt, options.closedAt ?? null, options.closeReason ?? null,
      providerTxId, options.succeededAt ?? null, reviewRequired, reviewReason,
      options.reviewFlaggedAt ?? null, options.paymentUrl ?? null])
  })

  return { depositId, gatewayId, appointmentId }
}

async function seedSaleGatewayTransaction(company: DepositCompany, options: {
  branchId: string
  provider: Provider
  amount: string
  succeededAt: string
}) {
  const saleId = randomUUID()
  const gatewayId = randomUUID()

  await pg.query(`INSERT INTO sales (id, tenant_id, branch_id, customer_id, invoice_no, subtotal, total,
    paid_amount, status) VALUES ($1,$2,$3,$4,'S-gw-1',$5,$5,$5,'completed')`,
  [saleId, company.tenantId, options.branchId, company.customer, options.amount])
  await pg.query(`INSERT INTO gateway_transactions (id, tenant_id, owner_scope, provider, connection_id,
    order_ref, amount, currency, status, sale_id, provider_transaction_id, succeeded_at)
    VALUES ($1::uuid,$2,'tenant',$3,'fixture',$1::uuid::text,$4,'KWD','success',$5,$1::uuid::text,$6::timestamptz)`,
  [gatewayId, company.tenantId, options.provider, options.amount, saleId, options.succeededAt])
}

it('enforces auth/managePOS denials and returns empty deposit arrays when no activity exists', async () => {
  const company = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })

  jest.mocked(authWithCompany).mockResolvedValueOnce(null)
  expect((await getPosDailySummary(summaryRequest(DAY, 'all'))).status).toBe(401)

  jest.mocked(authWithCompany).mockResolvedValueOnce({
    user: { id: company.actor, tenantId: company.tenantId, tenantSlug: company.tenantId, role: 'report_user' },
  } as Awaited<ReturnType<typeof authWithCompany>>)
  expect((await getPosDailySummary(summaryRequest(DAY, 'all'))).status).toBe(403)

  login(company, company.actor)
  const emptyRes = await getPosDailySummary(summaryRequest('2099-01-15', 'all'))
  expect(emptyRes.status).toBe(200)
  const emptyBody = await emptyRes.json() as DailySummaryBody
  expect(emptyBody.date).toBe('2099-01-15')
  expect(emptyBody.depositReceipts).toEqual([])
  expect(emptyBody.depositRefunds).toEqual([])
  expect(emptyBody.depositProviderReviews).toEqual([])
  expect(emptyBody.depositProviderPending).toEqual([])
  expect(emptyBody.depositProviderReceipts).toEqual([])
  expect(emptyBody.depositProviderItems).toEqual([])
  expect(emptyBody.depositProviderItemMeta).toEqual({
    pending: { count: 0, truncated: false },
    review: { count: 0, truncated: false },
  })
  expect(emptyBody.depositNetByMethod).toEqual([])
  expect(emptyBody.depositNetTotals).toEqual([])
  expect(emptyBody.depositMovements).toEqual([])
  expect(emptyBody.depositRefundsDue).toEqual([])
}, 60000)

it('reconciles gross online depositProviderReceipts (7.615 East / 1.009 West / 8.624 all) with East->West transfer attribution (FR-024/SC-007)', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const b = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })

  // East receipts on DAY (refund on tap #1 must not reduce gross provider receipts).
  await seedOnlineDeposit(a, {
    day: '2099-05-01', occurredAt: AT, branchId: a.east, provider: 'tap', amount: '1.101',
    refundBankTransferAmount: '1.101',
  })
  // East->West booking transfer: receipt MUST stay attributed to East (collectingBranchId).
  await seedOnlineDeposit(a, {
    day: '2099-05-02', occurredAt: '2099-05-05 10:00:00+00', branchId: a.east, appointmentBranchId: a.west,
    provider: 'tap', amount: '2.202',
  })
  await seedOnlineDeposit(a, {
    day: '2099-05-03', occurredAt: '2099-05-05 11:00:00+00', branchId: a.east, provider: 'myfatoorah', amount: '0.304',
  })
  await seedOnlineDeposit(a, {
    day: '2099-05-04', occurredAt: '2099-05-05 12:00:00+00', branchId: a.east, provider: 'upayments', amount: '4.008',
  })

  // West receipt on DAY.
  await seedOnlineDeposit(a, {
    day: '2099-05-05', occurredAt: '2099-05-05 13:00:00+00', branchId: a.west, provider: 'tap', amount: '1.009',
  })

  // Excluded rows: other day, uncollected attempt, review-only gateway row, sale gateway payment, foreign tenant.
  await seedOnlineDeposit(a, {
    day: OTHER_DAY, occurredAt: OTHER_AT, branchId: a.east, provider: 'upayments', amount: '9.005',
  })
  await seedGatewayAttempt(a, {
    day: '2099-05-07', branchId: a.east, provider: 'tap', amount: '5.000', status: 'pending',
    createdAt: '2099-05-05T08:00:00.000Z',
  })
  await seedGatewayAttempt(a, {
    day: '2099-05-08', branchId: a.east, provider: 'myfatoorah', amount: '6.000', status: 'needs_review',
    createdAt: '2099-05-05T08:30:00.000Z', reviewFlaggedAt: '2099-05-05T09:00:00.000Z',
  })
  await seedSaleGatewayTransaction(a, {
    branchId: a.east, provider: 'upayments', amount: '7.000', succeededAt: AT,
  })
  await seedOnlineDeposit(b, {
    day: '2099-05-01', occurredAt: '2099-05-05 09:30:00+00', branchId: b.east, provider: 'tap', amount: '8.006',
  })

  const expectedEastRows: ProviderReceiptRow[] = [
    { branchId: a.east, branch: 'East', provider: 'tap', currency: 'KWD', amount: '3.303' },
    { branchId: a.east, branch: 'East', provider: 'myfatoorah', currency: 'KWD', amount: '0.304' },
    { branchId: a.east, branch: 'East', provider: 'upayments', currency: 'KWD', amount: '4.008' },
  ]
  const expectedWestRows: ProviderReceiptRow[] = [
    { branchId: a.west, branch: 'West', provider: 'tap', currency: 'KWD', amount: '1.009' },
  ]
  const expectedAllRows: ProviderReceiptRow[] = [...expectedEastRows, ...expectedWestRows]
  const expectedEastTotal = sumMoney(expectedEastRows.map(row => row.amount), 'KWD')
  const expectedAllTotal = sumMoney(expectedAllRows.map(row => row.amount), 'KWD')
  expect(expectedEastTotal).toBe('7.615')
  expect(expectedAllTotal).toBe('8.624')

  login(a, a.actor)
  const allRes = await getPosDailySummary(summaryRequest(DAY, 'all'))
  expect(allRes.status).toBe(200)
  const allBody = await allRes.json() as DailySummaryBody

  expectRowsUnordered(allBody.depositProviderReceipts, expectedAllRows)
  expect(allBody.depositReceipts.filter(row => row.method === 'online')).toEqual([
    { method: 'online', currency: 'KWD', amount: '8.624' },
  ])
  expect(sumMoney(allBody.depositProviderReceipts.map(row => row.amount), 'KWD')).toBe('8.624')
  expect(allBody.depositRefunds).toEqual([
    { method: 'bank_transfer', currency: 'KWD', amount: '1.101' },
  ])
  expect(allBody.depositProviderPending).toEqual([
    { branchId: a.east, branch: 'East', provider: 'tap', count: 1 },
  ])
  expect(allBody.depositProviderReviews).toEqual([
    { branchId: a.east, branch: 'East', provider: 'myfatoorah', count: 1 },
  ])

  const eastRes = await getPosDailySummary(summaryRequest(DAY, a.east))
  expect(eastRes.status).toBe(200)
  const eastBody = await eastRes.json() as DailySummaryBody
  expectRowsUnordered(eastBody.depositProviderReceipts, expectedEastRows)
  expect(eastBody.depositReceipts.filter(row => row.method === 'online')).toEqual([
    { method: 'online', currency: 'KWD', amount: '7.615' },
  ])
  expect(sumMoney(eastBody.depositProviderReceipts.map(row => row.amount), 'KWD')).toBe('7.615')

  const westRes = await getPosDailySummary(summaryRequest(DAY, a.west))
  expect(westRes.status).toBe(200)
  const westBody = await westRes.json() as DailySummaryBody
  expectRowsUnordered(westBody.depositProviderReceipts, expectedWestRows)
  expect(westBody.depositProviderPending).toEqual([])
  expect(westBody.depositProviderReviews).toEqual([])

  // Scoped operator restricted to East must not see West receipts even on branchId=all.
  const scopedActor = await seedScopedOperator(a, a.east)
  login(a, scopedActor)
  const scopedAllRes = await getPosDailySummary(summaryRequest(DAY, 'all'))
  expect(scopedAllRes.status).toBe(200)
  const scopedAllBody = await scopedAllRes.json() as DailySummaryBody
  expectRowsUnordered(scopedAllBody.depositProviderReceipts, expectedEastRows)
  expect(scopedAllBody.depositReceipts.filter(row => row.method === 'online')).toEqual([
    { method: 'online', currency: 'KWD', amount: '7.615' },
  ])

  expect((await getPosDailySummary(summaryRequest(DAY, a.west))).status).toBe(403)
}, 60000)

it('keeps gross 2.000 unchanged after 1.500 confirmed cash payout and reports -1.500 cash net, 0.500 total net, without mixing currencies', async () => {
  const company = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  await seedOnlineDeposit(company, {
    day: '2099-05-01', occurredAt: AT, branchId: company.east, provider: 'tap', amount: '2.000',
    refundCashAmount: '1.500',
  })
  // Separate currency row must never be merged into KWD totals.
  await seedOnlineDeposit(company, {
    day: '2099-05-02', occurredAt: '2099-05-05 10:00:00+00', branchId: company.east, provider: 'myfatoorah',
    amount: '3.000', currency: 'SAR',
  })

  login(company, company.actor)
  const res = await getPosDailySummary(summaryRequest(DAY, company.east))
  expect(res.status).toBe(200)
  const body = await res.json() as DailySummaryBody

  expectRowsUnordered(body.depositProviderReceipts, [
    { branchId: company.east, branch: 'East', provider: 'tap', currency: 'KWD', amount: '2.000' },
    { branchId: company.east, branch: 'East', provider: 'myfatoorah', currency: 'SAR', amount: '3.000' },
  ])
  expectRowsUnordered(body.depositReceipts, [
    { method: 'online', currency: 'KWD', amount: '2.000' },
    { method: 'online', currency: 'SAR', amount: '3.000' },
  ])
  expect(body.depositRefunds).toEqual([
    { method: 'cash', currency: 'KWD', amount: '1.500' },
  ])
  expectRowsUnordered(body.depositNetByMethod, [
    { method: 'online', currency: 'KWD', amount: '2.000' },
    { method: 'cash', currency: 'KWD', amount: '-1.500' },
    { method: 'online', currency: 'SAR', amount: '3.000' },
  ])
  const kwdTotal = body.depositNetTotals.find(row => row.currency === 'KWD')
  const sarTotal = body.depositNetTotals.find(row => row.currency === 'SAR')
  expect(body.depositNetTotals).toHaveLength(2)
  expect(kwdTotal).toEqual({ currency: 'KWD', amount: '0.500' })
  expect(sarTotal).toBeDefined()
  expect(compareMoneyExact(sarTotal!.amount, '3.00')).toBe(0)
}, 60000)

it('uses each collecting branch IANA business-day window for single-branch and multi-branch aggregate requests', async () => {
  const company = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const targetDay = '2099-05-10'
  // Tenant is UTC; East is Asia/Kuwait (UTC+3), West is Asia/Dubai (UTC+4).
  await pg.query("UPDATE tenants SET timezone = 'UTC' WHERE id = $1", [company.tenantId])
  await pg.query("UPDATE branches SET timezone = 'Asia/Kuwait' WHERE tenant_id = $1 AND id = $2", [company.tenantId, company.east])
  await pg.query("UPDATE branches SET timezone = 'Asia/Dubai' WHERE tenant_id = $1 AND id = $2", [company.tenantId, company.west])

  // East (Asia/Kuwait): 2099-05-10 is [2099-05-09T21:00:00.000Z, 2099-05-10T21:00:00.000Z)
  await seedOnlineDeposit(company, {
    day: '2099-05-01', occurredAt: '2099-05-09T20:59:59.999Z', branchId: company.east, provider: 'tap', amount: '9.001',
  })
  await seedOnlineDeposit(company, {
    day: '2099-05-02', occurredAt: '2099-05-09T21:00:00.000Z', branchId: company.east, provider: 'tap', amount: '1.101',
  })
  await seedOnlineDeposit(company, {
    day: '2099-05-03', occurredAt: '2099-05-10T20:59:59.999Z', branchId: company.east, provider: 'tap', amount: '0.202',
  })
  await seedOnlineDeposit(company, {
    day: '2099-05-04', occurredAt: '2099-05-10T21:00:00.000Z', branchId: company.east, provider: 'tap', amount: '8.002',
  })
  // Moved East->West at 2099-05-09T20:30:00Z (May 9 in Kuwait, May 10 in Dubai): must follow East's zone!
  await seedOnlineDeposit(company, {
    day: '2099-05-05', occurredAt: '2099-05-09T20:30:00.000Z',
    branchId: company.east, appointmentBranchId: company.west, provider: 'myfatoorah', amount: '5.555',
  })

  // West (Asia/Dubai): 2099-05-10 is [2099-05-09T20:00:00.000Z, 2099-05-10T20:00:00.000Z)
  await seedOnlineDeposit(company, {
    day: '2099-05-06', occurredAt: '2099-05-09T19:59:59.999Z', branchId: company.west, provider: 'tap', amount: '7.003',
  })
  await seedOnlineDeposit(company, {
    day: '2099-05-07', occurredAt: '2099-05-09T20:00:00.000Z', branchId: company.west, provider: 'tap', amount: '2.005',
  })
  await seedOnlineDeposit(company, {
    day: '2099-05-08', occurredAt: '2099-05-10T19:59:59.999Z', branchId: company.west, provider: 'tap', amount: '0.404',
  })
  await seedOnlineDeposit(company, {
    day: '2099-05-09', occurredAt: '2099-05-10T20:00:00.000Z', branchId: company.west, provider: 'tap', amount: '6.004',
  })

  login(company, company.actor)

  const eastBody = await (await getPosDailySummary(summaryRequest(targetDay, company.east))).json() as DailySummaryBody
  expect(eastBody.depositProviderReceipts).toEqual([
    { branchId: company.east, branch: 'East', provider: 'tap', currency: 'KWD', amount: '1.303' },
  ])

  const westBody = await (await getPosDailySummary(summaryRequest(targetDay, company.west))).json() as DailySummaryBody
  expect(westBody.depositProviderReceipts).toEqual([
    { branchId: company.west, branch: 'West', provider: 'tap', currency: 'KWD', amount: '2.409' },
  ])

  const allBody = await (await getPosDailySummary(summaryRequest(targetDay, 'all'))).json() as DailySummaryBody
  expectRowsUnordered(allBody.depositProviderReceipts, [
    { branchId: company.east, branch: 'East', provider: 'tap', currency: 'KWD', amount: '1.303' },
    { branchId: company.west, branch: 'West', provider: 'tap', currency: 'KWD', amount: '2.409' },
  ])
  expect(sumMoney(allBody.depositProviderReceipts.map(row => row.amount), 'KWD')).toBe('3.712')

  // Confirm the moved East->West receipt appears on May 9 (East's local day), never May 10.
  const may9East = await (await getPosDailySummary(summaryRequest('2099-05-09', company.east))).json() as DailySummaryBody
  expect(may9East.depositProviderReceipts).toEqual(expect.arrayContaining([
    { branchId: company.east, branch: 'East', provider: 'myfatoorah', currency: 'KWD', amount: '5.555' },
  ]))
}, 60000)

it('enforces mutually exclusive pending vs review at branchCutoff (B3)', async () => {
  const company = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  await pg.query("UPDATE branches SET timezone = 'Asia/Kuwait' WHERE tenant_id = $1 AND id = $2", [company.tenantId, company.east])

  // Flagged strictly before May 10 Kuwait cutoff (2099-05-10T21:00:00.000Z), after May 9 cutoff (2099-05-09T21:00:00.000Z).
  await seedGatewayAttempt(company, {
    day: '2099-05-01', branchId: company.east, provider: 'tap', amount: '2.100',
    status: 'pending', reviewRequired: true, reviewReason: 'manual_flag',
    createdAt: '2099-05-09T10:00:00.000Z',
    expiresAt: '2099-05-15T00:00:00.000Z',
    reviewFlaggedAt: '2099-05-10T12:00:00.000Z',
    orderRef: 'raw-order-flagged-1111',
  })
  // Exact boundary: reviewFlaggedAt === May 10 Kuwait cutoff -> stays in pending on May 10, moves to review on May 11.
  await seedGatewayAttempt(company, {
    day: '2099-05-02', branchId: company.east, provider: 'myfatoorah', amount: '3.200',
    status: 'pending', reviewRequired: true, reviewReason: 'manual_flag_boundary',
    createdAt: '2099-05-09T11:00:00.000Z',
    expiresAt: '2099-05-15T00:00:00.000Z',
    reviewFlaggedAt: '2099-05-10T21:00:00.000Z',
    orderRef: 'raw-order-boundary-2222',
  })

  login(company, company.actor)

  const may9 = await (await getPosDailySummary(summaryRequest('2099-05-09', company.east))).json() as DailySummaryBody
  expect(may9.depositProviderReviews).toEqual([])
  expectRowsUnordered(may9.depositProviderPending, [
    { branchId: company.east, branch: 'East', provider: 'tap', count: 1 },
    { branchId: company.east, branch: 'East', provider: 'myfatoorah', count: 1 },
  ])
  expect(may9.depositProviderItemMeta).toEqual({
    pending: { count: 2, truncated: false },
    review: { count: 0, truncated: false },
  })
  expect(may9.depositProviderItems.filter(row => row.kind === 'pending')).toHaveLength(2)
  expect(may9.depositProviderItems.filter(row => row.kind === 'review')).toHaveLength(0)

  const may10 = await (await getPosDailySummary(summaryRequest('2099-05-10', company.east))).json() as DailySummaryBody
  expect(may10.depositProviderPending).toEqual([
    { branchId: company.east, branch: 'East', provider: 'myfatoorah', count: 1 },
  ])
  expect(may10.depositProviderReviews).toEqual([
    { branchId: company.east, branch: 'East', provider: 'tap', count: 1 },
  ])
  expect(may10.depositProviderItemMeta).toEqual({
    pending: { count: 1, truncated: false },
    review: { count: 1, truncated: false },
  })
  expect(may10.depositProviderItems).toHaveLength(2)
  expect(may10.depositProviderItems.find(row => row.provider === 'tap')?.kind).toBe('review')
  expect(may10.depositProviderItems.find(row => row.provider === 'myfatoorah')?.kind).toBe('pending')

  const may11 = await (await getPosDailySummary(summaryRequest('2099-05-11', company.east))).json() as DailySummaryBody
  expect(may11.depositProviderPending).toEqual([])
  expectRowsUnordered(may11.depositProviderReviews, [
    { branchId: company.east, branch: 'East', provider: 'tap', count: 1 },
    { branchId: company.east, branch: 'East', provider: 'myfatoorah', count: 1 },
  ])
  expect(may11.depositProviderItemMeta).toEqual({
    pending: { count: 0, truncated: false },
    review: { count: 2, truncated: false },
  })
}, 60000)

it('reconstructs historical pending and review state at branchCutoff with pre- and post-cutoff resolutions (C3)', async () => {
  const company = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  await pg.query("UPDATE branches SET timezone = 'Asia/Kuwait' WHERE tenant_id = $1 AND id = $2", [company.tenantId, company.east])

  // May 10 Kuwait cutoff = 2099-05-10T21:00:00.000Z.
  // 1. Unresolved prior-day pending -> visible at May 10 and May 12.
  await seedGatewayAttempt(company, {
    day: '2099-05-01', branchId: company.east, provider: 'tap', amount: '1.001',
    status: 'pending', createdAt: '2099-05-08T08:00:00.000Z', expiresAt: '2099-05-20T00:00:00.000Z',
    orderRef: 'hist-pending-0001',
  })
  // 2. Prior-day review (no reviewResolvedAt column) -> stays visible at May 10 and May 12 even after expiry.
  await seedGatewayAttempt(company, {
    day: '2099-05-02', branchId: company.east, provider: 'upayments', amount: '1.002',
    status: 'needs_review', createdAt: '2099-05-08T08:00:00.000Z', expiresAt: '2099-05-09T00:00:00.000Z',
    reviewRequired: true, reviewFlaggedAt: '2099-05-08T10:00:00.000Z', orderRef: 'hist-review-0002',
  })
  // 3. Succeeded AT/AFTER cutoff -> visible as pending at May 10, absent at May 11.
  await seedGatewayAttempt(company, {
    day: '2099-05-03', branchId: company.east, provider: 'tap', amount: '1.003',
    status: 'success', createdAt: '2099-05-10T08:00:00.000Z', expiresAt: '2099-05-12T00:00:00.000Z',
    succeededAt: '2099-05-10T21:00:00.000Z', providerTransactionId: 'hist-succ-after-0003', orderRef: 'hist-succ-after-0003',
  })
  // 4. Succeeded BEFORE cutoff -> excluded at May 10.
  await seedGatewayAttempt(company, {
    day: '2099-05-04', branchId: company.east, provider: 'tap', amount: '1.004',
    status: 'success', createdAt: '2099-05-10T08:00:00.000Z', expiresAt: '2099-05-12T00:00:00.000Z',
    succeededAt: '2099-05-10T20:59:59.999Z', providerTransactionId: 'hist-succ-before-0004', orderRef: 'hist-succ-before-0004',
  })
  // 5. Closed AT/AFTER cutoff -> visible as pending at May 10, absent at May 11.
  await seedGatewayAttempt(company, {
    day: '2099-05-05', branchId: company.east, provider: 'tap', amount: '1.005',
    status: 'cancelled', createdAt: '2099-05-10T08:00:00.000Z', expiresAt: '2099-05-12T00:00:00.000Z',
    closedAt: '2099-05-10T21:00:00.000Z', closeReason: 'counter_collection', orderRef: 'hist-close-after-0005',
  })
  // 6. Closed BEFORE cutoff -> excluded at May 10.
  await seedGatewayAttempt(company, {
    day: '2099-05-06', branchId: company.east, provider: 'tap', amount: '1.006',
    status: 'cancelled', createdAt: '2099-05-10T08:00:00.000Z', expiresAt: '2099-05-12T00:00:00.000Z',
    closedAt: '2099-05-10T20:59:59.999Z', closeReason: 'counter_collection', orderRef: 'hist-close-before-0006',
  })
  // 7. Expired AT cutoff -> excluded at May 10 (strict depositExpiresAt > branchCutoff).
  await seedGatewayAttempt(company, {
    day: '2099-05-07', branchId: company.east, provider: 'tap', amount: '1.007',
    status: 'pending', createdAt: '2099-05-10T08:00:00.000Z', expiresAt: '2099-05-10T21:00:00.000Z',
    orderRef: 'hist-exp-at-0007',
  })
  // 8. Expired 1ms AFTER cutoff -> visible as pending at May 10, absent at May 11.
  await seedGatewayAttempt(company, {
    day: '2099-05-08', branchId: company.east, provider: 'tap', amount: '1.008',
    status: 'pending', createdAt: '2099-05-10T08:00:00.000Z', expiresAt: '2099-05-10T21:00:00.001Z',
    orderRef: 'hist-exp-after-0008',
  })
  // 9. Created AT cutoff -> excluded at May 10 (strict createdAt < branchCutoff).
  await seedGatewayAttempt(company, {
    day: '2099-05-09', branchId: company.east, provider: 'tap', amount: '1.009',
    status: 'pending', createdAt: '2099-05-10T21:00:00.000Z', expiresAt: '2099-05-15T00:00:00.000Z',
    orderRef: 'hist-created-at-0009',
  })

  login(company, company.actor)

  const may10 = await (await getPosDailySummary(summaryRequest('2099-05-10', company.east))).json() as DailySummaryBody
  expect(may10.depositProviderPending).toEqual([
    { branchId: company.east, branch: 'East', provider: 'tap', count: 4 },
  ])
  expect(may10.depositProviderReviews).toEqual([
    { branchId: company.east, branch: 'East', provider: 'upayments', count: 1 },
  ])
  expect(may10.depositProviderItemMeta).toEqual({
    pending: { count: 4, truncated: false },
    review: { count: 1, truncated: false },
  })
  expect(may10.depositProviderItems.filter(row => row.kind === 'pending').map(row => row.reference).sort()).toEqual([
    '••••0001', '••••0003', '••••0005', '••••0008',
  ])
  expect(may10.depositProviderItems.filter(row => row.kind === 'review').map(row => row.reference)).toEqual([
    '••••0002',
  ])

  const may12 = await (await getPosDailySummary(summaryRequest('2099-05-12', company.east))).json() as DailySummaryBody
  expect(may12.depositProviderPending).toEqual([
    { branchId: company.east, branch: 'East', provider: 'tap', count: 2 },
  ])
  expect(may12.depositProviderReviews).toEqual([
    { branchId: company.east, branch: 'East', provider: 'upayments', count: 1 },
  ])
  expect(may12.depositProviderItems.filter(row => row.kind === 'pending').map(row => row.reference).sort()).toEqual([
    '••••0001', '••••0009',
  ])
  expect(may12.depositProviderItems.filter(row => row.kind === 'review').map(row => row.reference)).toEqual([
    '••••0002',
  ])
}, 60000)

it.each([
  { label: '101 pending / 2 review', pendingCount: 101, reviewCount: 2, pendingTruncated: true, reviewTruncated: false },
  { label: '2 pending / 101 review', pendingCount: 2, reviewCount: 101, pendingTruncated: false, reviewTruncated: true },
])('caps depositProviderItems at latest 100 per subset across both branches with independent meta, ascending tie insertion order, decoupled reviewFlaggedAt, and masked refs ($label)', async ({
  pendingCount, reviewCount, pendingTruncated, reviewTruncated,
}) => {
  const company = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const baseMs = Date.parse('2099-05-05T08:00:00.000Z')
  const tieAt = '2099-05-05T15:00:00.000Z'
  const runTag = randomUUID().slice(0, 8)
  const [pendingLowId, pendingHighId] = [randomUUID(), randomUUID()].sort()
  const [reviewLowId, reviewHighId] = [randomUUID(), randomUUID()].sort()

  for (let i = 0; i < pendingCount; i++) {
    // Insert tied rows in ascending id order (lowId inserted FIRST, highId SECOND) so heap order cannot mask ORDER BY created_at DESC, id DESC.
    const isLow = i === pendingCount - 2
    const isHigh = i === pendingCount - 1
    const suffix = isHigh ? '9999' : isLow ? '9998' : String(1000 + i).slice(-4)
    const day = new Date(Date.UTC(2099, 5, 1 + i)).toISOString().slice(0, 10)
    const branchId = i % 2 === 0 ? company.east : company.west
    await seedGatewayAttempt(company, {
      id: isHigh ? pendingHighId : isLow ? pendingLowId : undefined,
      day, branchId, provider: 'tap', amount: '1.000', status: 'pending',
      createdAt: isLow || isHigh ? tieAt : new Date(baseMs + i * 1000).toISOString(),
      expiresAt: '2099-05-20T00:00:00.000Z',
      orderRef: `raw-secret-${runTag}-pending-${suffix}`,
      paymentUrl: 'https://pay.example.test/secret/checkout?token=abc',
    })
  }
  for (let i = 0; i < reviewCount; i++) {
    // Insert tied review rows in ascending id order (lowId FIRST, highId SECOND) AND set createdAt opposite to reviewFlaggedAt.
    const isLow = i === reviewCount - 2
    const isHigh = i === reviewCount - 1
    const suffix = isHigh ? '8889' : isLow ? '8888' : String(5000 + i).slice(-4)
    const day = new Date(Date.UTC(2099, 10, 1 + i)).toISOString().slice(0, 10)
    const branchId = i % 2 === 0 ? company.east : company.west
    const createdAt = isHigh
      ? new Date(baseMs - 10_000).toISOString()
      : isLow
        ? new Date(baseMs + 500_000).toISOString()
        : new Date(baseMs + (reviewCount - i) * 1000).toISOString()
    await seedGatewayAttempt(company, {
      id: isHigh ? reviewHighId : isLow ? reviewLowId : undefined,
      day, branchId, provider: 'myfatoorah', amount: '2.000', status: 'needs_review',
      createdAt,
      reviewFlaggedAt: isLow || isHigh ? tieAt : new Date(baseMs + i * 1000).toISOString(),
      expiresAt: '2099-05-20T00:00:00.000Z',
      orderRef: `raw-secret-${runTag}-review-${suffix}`,
      providerTransactionId: `raw-prov-${runTag}-review-${suffix}`,
      paymentUrl: 'https://pay.example.test/secret/review?token=xyz',
    })
  }

  login(company, company.actor)
  const res = await getPosDailySummary(summaryRequest(DAY, 'all'))
  expect(res.status).toBe(200)
  const raw = await res.text()
  expect(raw).not.toContain('https://')
  expect(raw).not.toContain('raw-secret')
  expect(raw).not.toContain('raw-prov-')
  expect(raw).not.toContain('token=abc')
  expect(raw).not.toContain('token=xyz')

  const body = JSON.parse(raw) as DailySummaryBody
  const pendingRows = body.depositProviderItems.filter(row => row.kind === 'pending')
  const reviewRows = body.depositProviderItems.filter(row => row.kind === 'review')

  expectRowsUnordered(body.depositProviderPending, [
    { branchId: company.east, branch: 'East', provider: 'tap', count: Math.ceil(pendingCount / 2) },
    { branchId: company.west, branch: 'West', provider: 'tap', count: Math.floor(pendingCount / 2) },
  ])
  expect(body.depositProviderPending.reduce((sum, row) => sum + row.count, 0)).toBe(pendingCount)
  expectRowsUnordered(body.depositProviderReviews, [
    { branchId: company.east, branch: 'East', provider: 'myfatoorah', count: Math.ceil(reviewCount / 2) },
    { branchId: company.west, branch: 'West', provider: 'myfatoorah', count: Math.floor(reviewCount / 2) },
  ])
  expect(body.depositProviderReviews.reduce((sum, row) => sum + row.count, 0)).toBe(reviewCount)
  expect(body.depositProviderItemMeta).toEqual({
    pending: { count: pendingCount, truncated: pendingTruncated },
    review: { count: reviewCount, truncated: reviewTruncated },
  })
  expect(pendingRows).toHaveLength(Math.min(pendingCount, 100))
  expect(reviewRows).toHaveLength(Math.min(reviewCount, 100))

  // Every visible reference is strictly masked as ••••XXXX or null.
  for (const row of body.depositProviderItems) {
    expect(row.reference === null || /^••••.{0,4}$/.test(row.reference)).toBe(true)
  }

  // Deterministic tie-breaking across ascending insertion order (lowId inserted first, highId second).
  expect(pendingRows[0].reference).toBe('••••9999')
  expect(pendingRows[1].reference).toBe('••••9998')
  expect(reviewRows[0].reference).toBe('••••8889')
  expect(reviewRows[1].reference).toBe('••••8888')

  if (pendingCount === 101) {
    expect(pendingRows.some(row => row.reference === '••••1000')).toBe(false)
  }
  if (reviewCount === 101) {
    // Oldest reviewFlaggedAt item (5000, despite having the newest non-tied createdAt) is dropped.
    expect(reviewRows.some(row => row.reference === '••••5000')).toBe(false)
  }
}, 120000)

it('isolates all deposit fields for an East-scoped operator on branchId=all and trims whitespace before masking', async () => {
  const company = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })

  // East rows: receipt 2.000, cash refund 0.750, due refund 0.850, pending with trailing whitespace, review with blank refs.
  const eastDeposit = await seedOnlineDeposit(company, {
    day: '2099-05-01', occurredAt: AT, branchId: company.east, provider: 'tap', amount: '2.000',
    refundCashAmount: '0.750',
  })
  await seedGatewayAttempt(company, {
    day: '2099-05-02', branchId: company.east, provider: 'tap', amount: '1.100', status: 'pending',
    createdAt: '2099-05-05T08:00:00.000Z',
    providerTransactionId: 'xyz99  ',
    orderRef: 'fallback-should-not-win',
  })
  await seedGatewayAttempt(company, {
    day: '2099-05-03', branchId: company.east, provider: 'myfatoorah', amount: '1.200', status: 'needs_review',
    createdAt: '2099-05-05T08:30:00.000Z',
    reviewFlaggedAt: '2099-05-05T09:00:00.000Z',
    providerTransactionId: null,
    orderRef: '   ',
  })

  // West rows: receipt 5.000, cash refund 1.250, due refund 1.750, distinctive pending and review attempts.
  const westDeposit = await seedOnlineDeposit(company, {
    day: '2099-05-04', occurredAt: AT, branchId: company.west, provider: 'upayments', amount: '5.000',
    refundCashAmount: '1.250',
  })
  await pg.transaction(async tx => {
    await tx.query(
      `INSERT INTO service_deposit_refunds (id, tenant_id, deposit_id, operation_id, purpose,
        amount, currency, branch_id, requested_by, reason, state, created_at)
       VALUES ($1,$2,$3,$4,'cancel','0.850','KWD',$5,$6,'East due refund','due',$7::timestamptz)`,
      [randomUUID(), company.tenantId, eastDeposit.depositId, randomUUID(), company.east, company.actor, AT],
    )
    await tx.query(
      "UPDATE service_deposits SET state='refund_due' WHERE tenant_id=$1 AND id=$2",
      [company.tenantId, eastDeposit.depositId],
    )
    await tx.query(
      `INSERT INTO service_deposit_refunds (id, tenant_id, deposit_id, operation_id, purpose,
        amount, currency, branch_id, requested_by, reason, state, created_at)
       VALUES ($1,$2,$3,$4,'cancel','1.750','KWD',$5,$6,'West due refund','due',$7::timestamptz)`,
      [randomUUID(), company.tenantId, westDeposit.depositId, randomUUID(), company.west, company.actor, AT],
    )
    await tx.query(
      "UPDATE service_deposits SET state='refund_due' WHERE tenant_id=$1 AND id=$2",
      [company.tenantId, westDeposit.depositId],
    )
  })
  await seedGatewayAttempt(company, {
    day: '2099-05-05', branchId: company.west, provider: 'upayments', amount: '3.000', status: 'pending',
    createdAt: '2099-05-05T09:30:00.000Z',
    orderRef: 'west-only-pend-8881',
  })
  await seedGatewayAttempt(company, {
    day: '2099-05-06', branchId: company.west, provider: 'tap', amount: '4.000', status: 'needs_review',
    createdAt: '2099-05-05T10:00:00.000Z',
    reviewFlaggedAt: '2099-05-05T11:00:00.000Z',
    providerTransactionId: 'west-only-rev-8882',
  })

  // Company-level operator sees both East and West (proves West fixtures are in window).
  login(company, company.actor)
  const companyBody = await (await getPosDailySummary(summaryRequest(DAY, 'all'))).json() as DailySummaryBody
  expect(companyBody.depositProviderItemMeta).toEqual({
    pending: { count: 2, truncated: false },
    review: { count: 2, truncated: false },
  })
  expect(companyBody.depositRefunds).toEqual([{ method: 'cash', currency: 'KWD', amount: '2.000' }])
  expectRowsUnordered(companyBody.depositRefundsDue, [
    { branchId: company.east, branch: 'East', currency: 'KWD', amount: '0.850' },
    { branchId: company.west, branch: 'West', currency: 'KWD', amount: '1.750' },
  ])
  expect(companyBody.depositMovements).toHaveLength(4)

  // East-scoped operator requesting branchId=all sees ONLY East across every deposit field.
  const scopedActor = await seedScopedOperator(company, company.east)
  login(company, scopedActor)
  const res = await getPosDailySummary(summaryRequest(DAY, 'all'))
  expect(res.status).toBe(200)
  const raw = await res.text()
  expect(raw).not.toContain('••••8881')
  expect(raw).not.toContain('••••8882')
  expect(raw).not.toContain('xyz99')
  expect(raw).not.toContain('fallback-should-not-win')
  expect(raw).not.toContain('1.750')
  expect(raw).not.toContain('5.000')

  const body = JSON.parse(raw) as DailySummaryBody
  expect(body.depositProviderReceipts).toEqual([
    { branchId: company.east, branch: 'East', provider: 'tap', currency: 'KWD', amount: '2.000' },
  ])
  expect(body.depositReceipts).toEqual([
    { method: 'online', currency: 'KWD', amount: '2.000' },
  ])
  expect(body.depositRefunds).toEqual([
    { method: 'cash', currency: 'KWD', amount: '0.750' },
  ])
  expect(body.depositRefundsDue).toEqual([
    { branchId: company.east, branch: 'East', currency: 'KWD', amount: '0.850' },
  ])
  expect(body.depositMovements).toHaveLength(2)
  expect(body.depositMovements.every(row => row.collectedBy === 'East')).toBe(true)
  expectRowsUnordered(
    body.depositMovements.map(({ kind, method, amount, currency, collectedBy }) => ({
      kind, method, amount, currency, collectedBy,
    })),
    [
      { kind: 'collect', method: 'online', amount: '2.000', currency: 'KWD', collectedBy: 'East' },
      { kind: 'refund', method: 'cash', amount: '0.750', currency: 'KWD', collectedBy: 'East' },
    ],
  )
  expectRowsUnordered(body.depositNetByMethod, [
    { method: 'online', currency: 'KWD', amount: '2.000' },
    { method: 'cash', currency: 'KWD', amount: '-0.750' },
  ])
  expect(body.depositNetTotals).toEqual([
    { currency: 'KWD', amount: '1.250' },
  ])
  expect(body.depositProviderPending).toEqual([
    { branchId: company.east, branch: 'East', provider: 'tap', count: 1 },
  ])
  expect(body.depositProviderReviews).toEqual([
    { branchId: company.east, branch: 'East', provider: 'myfatoorah', count: 1 },
  ])
  expect(body.depositProviderItemMeta).toEqual({
    pending: { count: 1, truncated: false },
    review: { count: 1, truncated: false },
  })
  expect(body.depositProviderItems).toHaveLength(2)
  expect(body.depositProviderItems.every(row => row.branchId === company.east)).toBe(true)
  expect(body.depositProviderItems.find(row => row.kind === 'pending')?.reference).toBe('••••yz99')
  expect(body.depositProviderItems.find(row => row.kind === 'review')?.reference).toBeNull()

  expect((await getPosDailySummary(summaryRequest(DAY, company.west))).status).toBe(403)
}, 60000)

it('isolates /api/service-appointments/attention strictly by tenant', async () => {
  const a = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })
  const b = await seedDepositCompany(pg.query.bind(pg), { country: 'KW', currency: 'KWD', autoPost: false })

  const overdueId = await reserveFixture(pg.query.bind(pg), a, { day: '2020-01-01', status: 'confirmed' })
  const noShowId = await reserveFixture(pg.query.bind(pg), a, { day: '2020-01-02', status: 'no_show' })
  await pg.transaction(async tx => {
    await seedCollectedDeposit(tx, {
      tenantId: a.tenantId, appointmentId: overdueId, customerId: a.customer,
      actorId: a.actor, branchId: a.east, currency: 'KWD', openingId: a.register.openingId,
    })
    const noShowDepositId = await seedCollectedDeposit(tx, {
      tenantId: a.tenantId, appointmentId: noShowId, customerId: a.customer,
      actorId: a.actor, branchId: a.east, currency: 'KWD', openingId: a.register.openingId,
    })
    await tx.query("UPDATE service_deposits SET state = 'decision_due' WHERE tenant_id = $1 AND id = $2",
      [a.tenantId, noShowDepositId])
  })

  // Tenant a's authorized operator sees both tenant a rows.
  login(a, a.actor)
  const resA = await getServiceAppointmentAttention(new NextRequest('http://localhost/api/service-appointments/attention'))
  expect(resA.status).toBe(200)
  const bodyA = await resA.json() as { count: number; rows: Array<{ id: string }> }
  expect(bodyA.count).toBe(1)
  expect(bodyA.rows.map(row => row.id).sort()).toEqual([overdueId, noShowId].sort())

  // Tenant b's authorized operator NEVER sees tenant a's rows.
  login(b, b.actor)
  const resB = await getServiceAppointmentAttention(new NextRequest('http://localhost/api/service-appointments/attention'))
  expect(resB.status).toBe(200)
  const bodyB = await resB.json() as { count: number; rows: Array<{ id: string }> }
  expect(bodyB).toEqual({ count: 0, rows: [] })
}, 60000)
