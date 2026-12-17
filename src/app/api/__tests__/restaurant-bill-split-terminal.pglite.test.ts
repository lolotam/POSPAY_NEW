/** @jest-environment node */
import { freshSplitScenario } from '@/lib/db/test-support/split-scenario'
import { authWithCompany } from '@/lib/auth'
import { postPosShiftVarianceToGL } from '@/lib/accounting/auto-post'

// PGlite shares one connection. Background audits can commit the next
// request's transaction before it creates its savepoint.
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))

it('keeps an approved terminal payment protected for manager resolution after a stock refusal', async () => {
  const { f, rows, singleProduct, confirm, split, sale } = await freshSplitScenario()
  await singleProduct(f.serialized)
  const { body } = await confirm(undefined, 2)
  const attemptKey = crypto.randomUUID()
  const payment = { method: 'knet', amount: body.total }
  const terminal = { terminalId: 'TERM-STOCK', businessDate: '2026-12-16' }
  const protection = await split({
    action: 'protect_payment', operation: 'pos_settlement', attemptKey,
    restaurantBillPartId: body.restaurantBillPartId, expectedUpdatedAt: body.expectedUpdatedAt,
    posOpeningEntryId: body.posOpeningEntryId, allocationDigest: body.allocationDigest,
    allocatedTotal: body.total, currency: 'KWD', total: body.total,
    payments: [{ ...payment, ...terminal }],
  })
  expect(protection.status).toBe(200)
  const capturedAt = '2026-12-16T10:00:00Z'
  const receipt = { ...terminal, legIndex: 0, currency: 'KWD', reference: 'STOCK-APPROVED' }
  const evidence = await split({
    action: 'record_terminal_evidence', attemptKey, ...receipt,
    expectedAttemptRevision: (await protection.json()).attemptRevision,
    actualAmount: body.total, outcome: 'approved', capturedAt,
  })
  expect(evidence.status).toBe(200)
  const approved = await evidence.json()
  expect(approved.state).toBe('approved')

  const [hold] = await rows(
    `insert into held_sales (tenant_id, branch_id, warehouse_id, hold_number, cart_items)
     values ($1, $2, $3, 'TERM-STOCK', $4) returning id`,
    [f.a.tenantId, f.a1.branchId, body.warehouseId, JSON.stringify([{ itemId: f.serialized.id, quantity: 1 }])],
  )
  const auth = authWithCompany as jest.Mock
  const cashier = await authWithCompany()
  try {
    const readAttempt = () => rows(
      'select pending_attempt_key, pending_attempt from restaurant_bill_parts where id=$1', [body.restaurantBillPartId],
    )
    const protectedAttempt = await readAttempt()
    expect(protectedAttempt).toMatchObject([{
      pending_attempt_key: attemptKey,
      pending_attempt: { state: 'approved', results: { 0: { reference: receipt.reference, actualAmount: body.total } } },
    }])
    const payments = () => rows('select id from payments order by id')
    const before = await payments()
    const refused = await sale({
      ...body, paymentMethod: undefined, amountPaid: undefined, attemptKey,
      expectedUpdatedAt: approved.updatedAt, intentDigest: approved.intentDigest,
      payments: [{ ...payment, reference: receipt.reference }],
    }, attemptKey)
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ code: 'SPLIT_SERIAL_UNAVAILABLE' })
    expect(await readAttempt()).toEqual(protectedAttempt)
    expect(await payments()).toEqual(before)
    expect(await rows('select id from sales where restaurant_bill_part_id=$1', [body.restaurantBillPartId])).toEqual([])

    auth.mockResolvedValue({ user: { ...cashier!.user, id: f.colleague } })
    const decision = await split({
      action: 'resolve_terminal_payment', decision: 'verified_compensated', attemptKey,
      decisionId: crypto.randomUUID(), expectedAttemptRevision: approved.attemptRevision,
      reason: 'Stock unavailable after terminal approval', evidenceReference: 'Terminal reversal receipt',
      cashReceived: '0', cashReturned: '0',
      terminalResults: [{
        ...receipt, ...payment, result: 'approved',
        compensation: { kind: 'reversal', reference: 'STOCK-REVERSED', originalReference: receipt.reference,
          amount: body.total, currency: 'KWD', status: 'confirmed', completedAt: '2026-12-16T10:01:00Z' },
      }],
    })
    expect(decision.status).toBe(200)
    expect(await decision.json()).toMatchObject({ state: 'compensated' })
    expect(await readAttempt()).toEqual([{ pending_attempt_key: null, pending_attempt: null }])
    expect(await payments()).toEqual(before)
  } finally {
    auth.mockResolvedValue(cashier)
    await rows('delete from held_sales where id=$1', [hold.id])
  }
}, 120000)

it('retains mixed cash protection after all cards decline until the manager records restitution', async () => {
  const { f, rows, confirm, split } = await freshSplitScenario()
  const { body } = await confirm(f.unlimited.id, 2)
  const { subMoney } = await import('@/lib/money')
  const attemptKey = crypto.randomUUID()
  const terminal = { terminalId: 'TERM-MIXED', businessDate: '2026-12-16' }
  const cash = '0.001'
  const card = { method: 'knet', amount: subMoney(body.total, '0.002', 'KWD'), ...terminal }
  const secondCard = { method: 'card', amount: '0.001', ...terminal }
  const protection = await split({
    action: 'protect_payment', operation: 'pos_settlement', attemptKey,
    restaurantBillPartId: body.restaurantBillPartId, expectedUpdatedAt: body.expectedUpdatedAt,
    posOpeningEntryId: body.posOpeningEntryId, allocationDigest: body.allocationDigest,
    allocatedTotal: body.total, total: body.total, currency: 'KWD',
    payments: [{ method: 'cash', amount: cash }, card, secondCard],
  })
  expect(protection.status).toBe(200)
  const prepared = await protection.json()
  const evidence = { legIndex: 1, ...terminal, currency: 'KWD', reference: '000054' }
  const secondEvidence = { ...evidence, legIndex: 2, reference: '000055' }
  const command = {
    action: 'record_terminal_evidence', attemptKey, expectedAttemptRevision: prepared.attemptRevision,
    ...evidence, actualAmount: '0', outcome: 'declined', capturedAt: '2026-12-16T10:00:00Z',
  }
  const invalidCode = await split({ ...command, approvalCode: 'A/B' })
  expect(invalidCode.status).toBe(400)
  expect(await invalidCode.json()).toMatchObject({ code: 'INVALID_APPROVAL_CODE' })
  const first = await split(command)
  expect(first.status).toBe(200)
  const firstEvidence = await first.json()
  expect(firstEvidence.state).toBe('pending')
  const decline = await split({ ...command, ...secondEvidence, expectedAttemptRevision: firstEvidence.attemptRevision })
  expect(decline.status).toBe(200)
  const pending = await decline.json()
  expect(pending).toMatchObject({ state: 'review' })
  const readProtection = () => rows('select pending_attempt_key from restaurant_bill_parts where id=$1',
    [body.restaurantBillPartId])
  expect(await readProtection()).toEqual([{ pending_attempt_key: attemptKey }])
  expect(await rows('select id from sales where restaurant_bill_part_id=$1', [body.restaurantBillPartId])).toEqual([])

  const auth = authWithCompany as jest.Mock
  const cashier = await authWithCompany()
  auth.mockResolvedValue({ user: { ...cashier!.user, id: f.colleague } })
  try {
    const decision = {
      action: 'resolve_terminal_payment', attemptKey, expectedAttemptRevision: pending.attemptRevision,
      reason: 'Cash received and returned', evidenceReference: 'Drawer reconciliation',
      terminalResults: [
        { ...evidence, amount: '0', method: 'knet', result: 'declined' },
        { ...secondEvidence, amount: '0', method: 'card', result: 'declined' },
      ],
    }
    const missingCash = await split({ ...decision, decisionId: crypto.randomUUID(), decision: 'verified_declined' }, crypto.randomUUID())
    expect(missingCash.ok).toBe(false)
    expect(await readProtection()).toEqual([{ pending_attempt_key: attemptKey }])
    const compensated = await split({
      ...decision, decisionId: crypto.randomUUID(), decision: 'verified_compensated',
      cashReceived: cash, cashReturned: cash,
    }, crypto.randomUUID())
    expect(compensated.status).toBe(200)
    expect(await compensated.json()).toMatchObject({ state: 'compensated' })
    expect(await readProtection()).toEqual([{ pending_attempt_key: null }])
  } finally {
    auth.mockResolvedValue(cashier)
  }
}, 120000)

it.each(['checkout', 'collection'])('rejects the same terminal receipt on a second part at %s', async route => {
  const { f, rows, confirm, sale, partBody, split, collect } = await freshSplitScenario()
  const { body, saved } = await confirm(f.unlimited.id, 2)
  const terminal = { terminalId: 'TERM-' + route, businessDate: '2026-12-16' }
  const reference = '000052'

  async function finalize(part: typeof body, saleId?: string) {
    const attemptKey = crypto.randomUUID()
    const payment = { method: 'knet', amount: part.total }
    const target = saleId
      ? { operation: 'later_collection', saleId, expectedOutstanding: part.total }
      : { operation: 'pos_settlement', restaurantBillPartId: part.restaurantBillPartId,
          expectedUpdatedAt: part.expectedUpdatedAt, allocatedTotal: part.total }
    const protection = await split({ action: 'protect_payment', ...target, attemptKey,
      posOpeningEntryId: part.posOpeningEntryId, allocationDigest: part.allocationDigest,
      currency: 'KWD', total: part.total, payments: [{ ...payment, ...terminal }] })
    expect(protection.status).toBe(200)
    const evidence = await split({ action: 'record_terminal_evidence', attemptKey, legIndex: 0,
      ...terminal, expectedAttemptRevision: (await protection.json()).attemptRevision,
      reference, actualAmount: part.total, currency: 'KWD', outcome: 'approved',
      capturedAt: '2026-12-16T10:00:00Z' })
    expect(evidence.status).toBe(200)
    const { intentDigest, updatedAt } = await evidence.json()
    if (saleId) return collect(saleId, part.total, attemptKey, part.total,
      { method: payment.method, reference, attemptKey, intentDigest })
    return sale({ ...part, paymentMethod: undefined, amountPaid: undefined, attemptKey,
      intentDigest, expectedUpdatedAt: updatedAt, payments: [{ ...payment, reference }] }, attemptKey)
  }

  const first = await finalize(body)
  expect(first.status).toBe(200)
  const second = partBody(saved.split.parts[1], (await first.json()).updatedAt, body.allocationDigest, f.unlimited.id)
  let saleId: string | undefined
  if (route === 'collection') {
    const invoice = await sale({ ...second, paymentMethod: 'credit', amountPaid: '0.000' })
    expect(invoice.status).toBe(200)
    saleId = (await invoice.json()).id
    expect(saleId).toBeTruthy()
    expect(await rows('select id from payments where sale_id=$1', [saleId])).toEqual([])
  }
  const duplicate = await finalize(second, saleId)
  expect(duplicate.status).toBe(409)
  const code = 'SPLIT_TERMINAL_REFERENCE_USED'
  expect(await duplicate.json()).toMatchObject({ code, issue: { code } })
  expect(await rows('select reference from payments where terminal_id=$1', [terminal.terminalId]))
    .toEqual([{ reference }])
}, 120000)

it.each(['first response', 'idempotent replay'])('reports the final split invoice on checkout %s', async path => {
  const { f, rows, confirm, sale, partBody } = await freshSplitScenario()
  const { body, saved } = await confirm(f.unlimited.id, 2)
  const first = await sale(body)
  expect(first.status).toBe(200)
  const { updatedAt } = await first.json()
  const last = partBody(saved.split.parts[1], updatedAt, body.allocationDigest, f.unlimited.id)
  const key = crypto.randomUUID()
  const settlement = await sale(last, key)
  expect(settlement.status).toBe(200)
  const [invoice] = await rows('select id from sales where restaurant_bill_part_id=$1 and not is_return',
    [last.restaurantBillPartId])
  const response = path === 'idempotent replay' ? await sale(last, key) : settlement
  expect(response.status).toBe(200)
  if (path === 'idempotent replay') expect(response.headers.get('Idempotent-Replay')).toBe('true')
  expect(await response.json()).toMatchObject({ id: invoice.id, unsettledPartCount: 0 })
}, 120000)

it.each(['manager decision', 'manager replay', 'cashier recovery'])('reports the final split invoice on %s', async path => {
  const { f, rows, confirm, sale, partBody, split } = await freshSplitScenario()
  await rows('update accounting_settings set auto_post_sales=false where tenant_id=$1', [f.a.tenantId])
  const { body, saved } = await confirm(f.unlimited.id, 2)
  const first = await sale(body)
  expect(first.status).toBe(200)
  const { updatedAt } = await first.json()
  const last = partBody(saved.split.parts[1], updatedAt, body.allocationDigest, f.unlimited.id)
  const attemptKey = crypto.randomUUID()
  const payment = { method: 'knet', amount: last.total }
  const leg = { ...payment, terminalId: `TERM-FINAL-${attemptKey}`, businessDate: '2026-12-16' }
  const protection = await split({ action: 'protect_payment', operation: 'pos_settlement', attemptKey,
    restaurantBillPartId: last.restaurantBillPartId, expectedUpdatedAt: last.expectedUpdatedAt,
    posOpeningEntryId: last.posOpeningEntryId, allocationDigest: last.allocationDigest,
    allocatedTotal: last.total, currency: 'KWD', total: last.total, payments: [leg] })
  expect(protection.status).toBe(200)
  const prepared = await protection.json()
  const reference = '000053'

  const auth = authWithCompany as jest.Mock
  const cashier = await authWithCompany()
  const decisionKey = crypto.randomUUID()
  const decision = { action: 'resolve_terminal_payment', decision: 'verified_approved',
    attemptKey, decisionId: crypto.randomUUID(), expectedAttemptRevision: prepared.attemptRevision,
    reason: 'Verified by manager', evidenceReference: 'Z report',
    terminalResults: [{ ...leg, legIndex: 0, currency: 'KWD', reference, result: 'approved' }] }
  auth.mockResolvedValue({ user: { ...cashier!.user, id: f.colleague } })
  let response: Awaited<ReturnType<typeof split>>
  try {
    const settlement = await split(decision, decisionKey)
    expect(settlement.status).toBe(200)
    response = path === 'manager replay' ? await split(decision, decisionKey) : settlement
  } finally {
    auth.mockResolvedValue(cashier)
  }

  if (path === 'cashier recovery') {
    response = await sale({ ...last, paymentMethod: undefined, amountPaid: undefined,
      attemptKey, intentDigest: prepared.intentDigest, expectedUpdatedAt: prepared.updatedAt,
      payments: [{ ...payment, reference }] }, attemptKey)
  }
  const [invoice] = await rows('select id from sales where restaurant_bill_part_id=$1 and not is_return',
    [last.restaurantBillPartId])
  expect(response.status).toBe(200)
  const result = await response.json()
  expect(result).toMatchObject({ id: invoice.id, unsettledPartCount: 0 })
  if (path !== 'manager decision') expect(result).toMatchObject({ state: 'applied', attemptKey })
}, 120000)

it('returns the split settlement contract for later collection and its saved replay', async () => {
  const { f, confirm, sale, collect, partBody } = await freshSplitScenario()
  const { body, saved } = await confirm(f.unlimited.id, 2)
  const issuance = await sale({ ...body, paymentMethod: 'credit', amountPaid: '0.000' })
  expect(issuance.status).toBe(200)
  const { id, updatedAt } = await issuance.json()
  const key = crypto.randomUUID()
  const collection = await collect(id, body.total, key, body.total)
  expect(collection.status).toBe(200)
  const result = await collection.json()
  expect(result).toMatchObject({ id, unsettledPartCount: 1 })

  const last = partBody(saved.split.parts[1], updatedAt, body.allocationDigest, f.unlimited.id)
  const lastIssuance = await sale({ ...last, paymentMethod: 'credit', amountPaid: '0.000' })
  expect(lastIssuance.status).toBe(200)
  const finalInvoice = await lastIssuance.json()
  const finalKey = crypto.randomUUID()
  const finalCollection = await collect(finalInvoice.id, last.total, finalKey, last.total)
  expect(finalCollection.status).toBe(200)
  const finalResult = await finalCollection.json()
  expect(finalResult).toMatchObject({ id: finalInvoice.id, unsettledPartCount: 0 })

  const finalReplay = await collect(finalInvoice.id, last.total, finalKey, last.total)
  expect(finalReplay.headers.get('Idempotent-Replay')).toBe('true')
  expect(await finalReplay.json()).toEqual(finalResult)

  const replay = await collect(id, body.total, key, body.total)
  expect(replay.headers.get('Idempotent-Replay')).toBe('true')
  expect(await replay.json()).toEqual(result)
}, 120000)

it('recovers a mixed tender after close using only the cash retained after change', async () => {
  const { f, db, rows, singleProduct, confirm, split } = await freshSplitScenario()
  const { tenantId } = f.a
  const openingId = f.openings[0].id
  await rows('update accounting_settings set auto_post_sales=true where tenant_id=$1', [tenantId])
  await singleProduct(f.shared)
  const { body } = await confirm(undefined, 2)
  expect(body.total).toBe('5.000')
  const attemptKey = crypto.randomUUID()
  const card = { method: 'card', amount: '2.000', terminalId: 'TERM-LATE', businessDate: '2026-12-16' }
  const protection = await split({ action: 'protect_payment', operation: 'pos_settlement', attemptKey,
    restaurantBillPartId: body.restaurantBillPartId, expectedUpdatedAt: body.expectedUpdatedAt,
    posOpeningEntryId: openingId, allocationDigest: body.allocationDigest, allocatedTotal: body.total,
    currency: 'KWD', total: body.total, payments: [card, { method: 'cash', amount: '5.000' }] })
  expect(protection.status).toBe(200)
  const { attemptRevision } = await protection.json()

  // Seed the historical closing because normal shift close blocks protected attempts.
  const closingEntryId = crypto.randomUUID()
  await rows(`insert into pos_closing_entries
    (id, tenant_id, branch_id, opening_entry_id, entry_number, pos_profile_id, user_id, opening_time, status, submitted_at)
    select $1, tenant_id, branch_id, id, 'LATE-MIXED', pos_profile_id, user_id, opening_time, 'submitted', now()
    from pos_opening_entries where id=$2`, [closingEntryId, openingId])
  await rows(`insert into pos_closing_reconciliation
    (tenant_id, closing_entry_id, payment_method, opening_amount, expected_amount, actual_amount)
    values ($1, $2, 'cash', 20.000, 20.000, 23.000)`, [tenantId, closingEntryId])
  await postPosShiftVarianceToGL(db, tenantId, { closingEntryId,
    postingDate: new Date().toISOString().slice(0, 10), totalVariance: 3 })
  await rows("update pos_opening_entries set status='closed' where id=$1", [openingId])

  const decision = { action: 'resolve_terminal_payment', decision: 'verified_approved', attemptKey,
    expectedAttemptRevision: attemptRevision, reason: 'Verified by manager', evidenceReference: 'Drawer count and card receipt',
    cashReceivedSeparately: '0.000', terminalResults: [{ ...card, legIndex: 0, currency: 'KWD',
      reference: '000054', result: 'approved' }] }
  const auth = authWithCompany as jest.Mock
  const cashier = await authWithCompany()
  auth.mockResolvedValue({ user: { ...cashier!.user, id: f.colleague } })
  try {
    const rejected = await split({ ...decision, decisionId: crypto.randomUUID(), cashAlreadyCounted: '5.000' })
    expect(rejected.status).toBe(409)
    expect(await rejected.json()).toMatchObject({ error: 'SPLIT_CASH_EVIDENCE' })
    expect(await rows('select pending_attempt_key from restaurant_bill_parts where id=$1', [body.restaurantBillPartId]))
      .toEqual([{ pending_attempt_key: attemptKey }])

    const settled = await split({ ...decision, decisionId: crypto.randomUUID(), cashAlreadyCounted: '3.000' })
    expect(settled.status).toBe(200)
    const { id } = await settled.json()
    expect(await rows('select total, change_amount, pos_opening_entry_id from sales where id=$1', [id]))
      .toEqual([{ total: '5.000', change_amount: '2.000', pos_opening_entry_id: openingId }])
    expect(await rows('select pending_attempt_key from restaurant_bill_parts where id=$1', [body.restaurantBillPartId]))
      .toEqual([{ pending_attempt_key: null }])
  } finally {
    auth.mockResolvedValue(cashier)
  }
}, 120000)
