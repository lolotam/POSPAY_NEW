/** @jest-environment node */

import { withTenant } from '@/lib/db'
import { auditSaleCalculation } from '../calculation-auditor'

const mockInsertAlert = jest.fn(() => ({ returning: async () => [{ id: 'alert-1' }] }))

jest.mock('@/lib/db', () => ({
  withTenant: jest.fn((_tenant, callback) => callback({
    insert: () => ({ values: mockInsertAlert }),
  })),
}))
jest.mock('@/lib/db/schema', () => ({ aiAlerts: {} }))
jest.mock('@/lib/websocket/broadcast', () => ({ broadcastChange: jest.fn() }))
jest.mock('@/lib/utils/tenant-currency', () => ({ getTenantCurrency: async () => 'KWD' }))

const sale = {
  id: 'sale-1',
  invoiceNo: 'INV-1',
  tenantId: 'tenant-1',
  subtotal: 10,
  discountAmount: 1,
  taxAmount: 0.45,
  totalAmount: 9.45,
  items: [{ itemName: 'Meal', quantity: 2, unitPrice: 5, discount: 0, total: 10 }],
}

async function audit(data: Parameters<typeof auditSaleCalculation>[0]) {
  auditSaleCalculation(data)
  await jest.mocked(withTenant).mock.results[0].value
}

beforeEach(() => {
  jest.clearAllMocks()
})

it('does not raise an alert for a correct delivery total', async () => {
  await audit({ ...sale, deliveryFee: '2.125', totalAmount: 11.575 })

  expect(mockInsertAlert).not.toHaveBeenCalled()
})

it('raises a calculation mismatch alert for an incorrect delivery total', async () => {
  await audit({ ...sale, deliveryFee: '2.125' })

  expect(mockInsertAlert).toHaveBeenCalledTimes(1)
  expect(mockInsertAlert).toHaveBeenCalledWith(expect.objectContaining({
    title: 'Calculation mismatch in INV-1',
    metadata: {
      discrepancies: [{ field: 'Grand total', expected: 11.575, actual: 9.45, difference: 2.125 }],
    },
  }))
})

it('does not raise an alert for a correct non-delivery total without a fee field', async () => {
  await audit(sale)

  expect(mockInsertAlert).not.toHaveBeenCalled()
})
