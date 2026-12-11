/**
 * The shift a cash sale needs (QA-015, fix round 8).
 *
 * The money of the drawer of a shift is the cash the customer handed over.
 * The helper that sums it added it instead, so a cash sale of 10.000 was
 * worth -10.000 and the rule of the shift never saw it.
 */

import { cashOfTenders } from '@/lib/pos/open-shift'

const KWD = 'KWD'

describe('the cash of the tenders of a sale', () => {
  it('adds the cash the customer handed over', () => {
    expect(
      cashOfTenders(
        [
          { method: 'cash', amount: '10.000' },
          { method: 'card', amount: '5.000' },
        ],
        KWD,
      ),
    ).toBe('10.000')
  })

  it('adds every cash tender of the sale', () => {
    expect(
      cashOfTenders(
        [
          { method: 'cash', amount: '4.000' },
          { method: 'cash', amount: '6.000' },
        ],
        KWD,
      ),
    ).toBe('10.000')
  })

  it('ignores the money that was not handed over', () => {
    expect(
      cashOfTenders(
        [
          { method: 'card', amount: '5.000' },
          { method: 'cash', amount: '-2.000' },
        ],
        KWD,
      ),
    ).toBe('0.000')
  })

  it('is zero when there is no tender at all', () => {
    expect(cashOfTenders(undefined, KWD)).toBe('0.000')
    expect(cashOfTenders([], KWD)).toBe('0.000')
  })
})
