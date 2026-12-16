/** @jest-environment node */
import { freshSplitScenario } from '@/lib/db/test-support/split-scenario'
import { authWithCompany } from '@/lib/auth'

// PGlite shares one connection. Background audits can commit the next
// request's transaction before it creates its savepoint.
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))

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
