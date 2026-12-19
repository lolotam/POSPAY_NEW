/** @jest-environment node */
import fs from 'node:fs'
import path from 'node:path'

/**
 * The order of the locks of the return of an invoice that a deposit funded
 * (Carbon FINAL round 3, finding 5).
 *
 *   The return   POST /api/sales with `returnAgainst`: it locks the invoice
 *                of the return (slot 6) and only then the customer of the
 *                return (slot 8). It used to reach the row of the deposit at
 *                the very END of the transaction, without the key of the
 *                deposit and without the version of the row it wrote.
 *
 *   The payout   the staff turn the money of the deposit into a refund: it
 *                takes the key of the deposit (slot 3) and then the row of
 *                the deposit, and only then the customer.
 *
 * The two paths used to meet on the two rows in the opposite order: the
 * payout held the row of the deposit and asked for the customer, the return
 * held the customer and asked for the row of the deposit (40P01).
 *
 * The test reads the sources of the two paths, the way the test of the
 * billing paths reads them (src/lib/billing/__tests__/lock-order.test.ts):
 * a lock the test cannot see says nothing about the order of the locks.
 */

/** The comments of a source, so a word in a comment is never read as a lock. */
function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
}

const ROUTE = path.join(process.cwd(), 'src/app/api/sales/route.ts')
const RETURN = path.join(process.cwd(), 'src/lib/appointments/deposits/return.ts')

it('takes the deposit of the returned invoice before the invoice and the customer', () => {
  const source = withoutComments(fs.readFileSync(ROUTE, 'utf8'))

  // The key of the deposit (slot 3) and the row of the deposit.
  const depositKey = source.indexOf('lockAppointmentDeposit(')
  const depositRow = source.indexOf("eq(serviceDeposits.saleId, returnAgainst))).for('update')")
  // The invoice of the return (slot 6) and the customer of the return (slot 8).
  const invoice = source.indexOf('eq(sales.id, returnAgainst)')
  const customer = source.lastIndexOf('await lockCustomerRow()')

  // The path has to take the locks at all: a path whose locks the test cannot
  // see says nothing about the order.
  expect(depositKey).toBeGreaterThan(-1)
  expect(depositRow).toBeGreaterThan(-1)
  expect(invoice).toBeGreaterThan(-1)
  expect(customer).toBeGreaterThan(-1)

  // The key of the deposit comes first, then the row of the deposit, then the
  // invoice of the return, then the customer of the return.
  expect(depositKey).toBeLessThan(depositRow)
  expect(depositRow).toBeLessThan(invoice)
  expect(invoice).toBeLessThan(customer)
})

it('writes the row of the deposit with the version it was read with', () => {
  const source = withoutComments(fs.readFileSync(RETURN, 'utf8'))
  // A return that meets a concurrent change of the deposit never writes over
  // it: the version of the row is part of the write.
  expect(source).toContain('eq(serviceDeposits.version, deposit.version)')
  expect(source).toContain("throw new Error('DEPOSIT_CHANGED')")
})
