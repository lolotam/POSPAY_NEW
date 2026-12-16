/** @jest-environment node */
import { freshSplitScenario } from '@/lib/db/test-support/split-scenario'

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
