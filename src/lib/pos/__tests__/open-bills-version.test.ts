/**
 * The version of the list of the open bills (B8, fix round 4).
 *
 * The version travels with the confirmation of an approver, so it has to be
 * short enough for the schema of the close (500 bills at most) and it has to
 * say that the amount and the status of every bill are the ones that were
 * read.
 */

import { createHash } from 'node:crypto'
import { openBillsVersion } from '@/lib/pos/open-bills-version'
import { sha256Hex } from '@/lib/utils/sha256'
import { closePosShiftSchema } from '@/lib/validation/schemas/pos'

describe('sha256Hex', () => {
  it('is the SHA-256 of the text, as the node module computes it', () => {
    const texts = [
      '',
      'abc',
      'bill-1|4.750|open',
      'a'.repeat(1000),
      'مرحبا بالعالم',
    ]
    for (const text of texts) {
      expect(sha256Hex(text)).toBe(createHash('sha256').update(text, 'utf8').digest('hex'))
    }
  })
})

describe('openBillsVersion', () => {
  const bill = (index: number) => ({
    id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    total: `${index}.000`,
    status: 'open',
  })

  it('is a fixed length hash of the list, whatever the number of bills', () => {
    const one = openBillsVersion([bill(1)])
    const many = openBillsVersion(Array.from({ length: 500 }, (_, index) => bill(index + 1)))

    expect(one).toMatch(/^[0-9a-f]{64}$/)
    expect(many).toMatch(/^[0-9a-f]{64}$/)
    expect(one).toHaveLength(64)
    expect(many).toHaveLength(64)
  })

  it('is the hash of the sorted list, so the order of the bills does not matter', () => {
    const bills = [bill(3), bill(1), bill(2)]
    const canonical = bills
      .map((entry) => `${entry.id}|${entry.total}|${entry.status ?? ''}`)
      .sort()
      .join('\n')

    expect(openBillsVersion(bills)).toBe(createHash('sha256').update(canonical, 'utf8').digest('hex'))
    expect(openBillsVersion(bills)).toBe(openBillsVersion([...bills].reverse()))
  })

  it('changes when the amount or the status of a bill changes', () => {
    const base = openBillsVersion([bill(1)])
    expect(openBillsVersion([{ ...bill(1), total: '2.000' }])).not.toBe(base)
    expect(openBillsVersion([{ ...bill(1), status: 'paid' }])).not.toBe(base)
  })

  it('fits the schema of the close with 500 bills', () => {
    const bills = Array.from({ length: 500 }, (_, index) => bill(index + 1))
    const parsed = closePosShiftSchema.safeParse({
      actualAmounts: [{ paymentMethod: 'cash', amount: '10.000' }],
      openBillsConfirmation: {
        shiftId: '11111111-1111-4111-8111-111111111111',
        billIds: bills.map((entry) => entry.id),
        listVersion: openBillsVersion(bills),
      },
    })

    expect(parsed.success).toBe(true)
  })
})
