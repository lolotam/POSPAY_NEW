/**
 * Station layaway-cash (R10, source selection): a reconciliation line carries
 * exactly one source. A line with both source ids and a line with neither are
 * refused for the whole batch, before any allocation.
 */

import { paymentReconciliationReconcileSchema } from '../schemas/accounting'

const TARGET = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa21'
const ENTRY = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa22'
const JE_ITEM = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa23'

const line = {
  referenceType: 'sale',
  referenceId: TARGET,
  allocatedAmount: '1.000',
}

describe('paymentReconciliationReconcileSchema', () => {
  it('accepts a line that names the payment entry only', () => {
    const parsed = paymentReconciliationReconcileSchema.safeParse({
      allocations: [{ ...line, paymentEntryId: ENTRY }],
    })
    expect(parsed.success).toBe(true)
  })

  it('accepts a line that names the journal item only', () => {
    const parsed = paymentReconciliationReconcileSchema.safeParse({
      allocations: [{ ...line, sourceJeItemId: JE_ITEM }],
    })
    expect(parsed.success).toBe(true)
  })

  it('refuses a line that names both sources', () => {
    const parsed = paymentReconciliationReconcileSchema.safeParse({
      allocations: [{ ...line, paymentEntryId: ENTRY, sourceJeItemId: JE_ITEM }],
    })
    expect(parsed.success).toBe(false)
  })

  it('refuses a line that names no source', () => {
    const parsed = paymentReconciliationReconcileSchema.safeParse({
      allocations: [line],
    })
    expect(parsed.success).toBe(false)
  })

  it('refuses the whole batch when one line of a mixed batch is invalid', () => {
    const parsed = paymentReconciliationReconcileSchema.safeParse({
      allocations: [
        { ...line, paymentEntryId: ENTRY },
        { ...line, paymentEntryId: ENTRY, sourceJeItemId: JE_ITEM },
      ],
    })
    expect(parsed.success).toBe(false)
  })
})
