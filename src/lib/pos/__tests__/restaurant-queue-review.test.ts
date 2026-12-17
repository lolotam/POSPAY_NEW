import { adoptSplitReview, type ConfirmedBill } from '@/lib/pos/restaurant-queue'

const initial: ConfirmedBill = { id: 'bill-1', items: [], updatedAt: '2026-12-05T08:00:00.000Z' }
const confirmed = { ...initial, updatedAt: '2026-12-05T08:00:00.001Z', splitMode: 'equal' }
const nextVersion = '2026-12-05T08:00:00.002Z'

it.each([
  ['undo', null],
  ['replace', 'item'],
] as const)('does not require review after confirm then %s', (_action, splitMode) => {
  const afterConfirm = adoptSplitReview(undefined, initial, confirmed)
  expect(afterConfirm).toEqual({ bill: confirmed, latest: confirmed.updatedAt })

  const adopted = { ...confirmed, updatedAt: nextVersion, splitMode }
  expect(adoptSplitReview(afterConfirm, confirmed, adopted)).toEqual({ bill: adopted, latest: adopted.updatedAt })
})

it('carries a newer server version forward to the adopted bill for review', () => {
  const latest = '2026-12-05T08:00:00.003Z'
  const adopted = { ...confirmed, updatedAt: nextVersion, splitMode: null }
  expect(adoptSplitReview({ bill: confirmed, latest }, confirmed, adopted)).toEqual({ bill: adopted, latest })
})

it('resolves an existing review when the split adopts the reviewed version', () => {
  const adopted = { ...confirmed, updatedAt: nextVersion, splitMode: null }
  const latest = '2026-12-05T11:00:00.002+03:00'
  expect(adoptSplitReview({ bill: confirmed, latest }, confirmed, adopted))
    .toEqual({ bill: adopted, latest: adopted.updatedAt })
})
