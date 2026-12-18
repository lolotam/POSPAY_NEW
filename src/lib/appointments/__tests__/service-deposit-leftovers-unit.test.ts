/** @jest-environment node */
import { depositLeftovers } from '@/lib/appointments/deposits/liability'
import { depositExcessChoices } from '@/lib/appointments/deposits/excess-choices'

const allowed = ['cash', 'credit', 'bank_transfer', 'wamd'] as const

it('keeps the entire online receipt when the bill is zero', () => {
  const receipt = { spendable: BigInt(1000), event: { method: 'online' } }

  expect(depositLeftovers([receipt], BigInt(0))).toEqual([
    { source: receipt, amount: BigInt(1000) },
  ])
  expect(depositExcessChoices({
    sources: [{ method: 'online', spendable: '1.000' }],
    applied: '0.000', currency: 'KWD', payoutAllowed: true, allowed,
  })).toEqual(allowed)
})

it('keeps the second receipt when the bill exactly consumes the first', () => {
  const first = { spendable: BigInt(1000), event: { method: 'cash' } }
  const second = { spendable: BigInt(1000), event: { method: 'online' } }

  expect(depositLeftovers([first, second], BigInt(1000))).toEqual([
    { source: second, amount: BigInt(1000) },
  ])
  expect(depositExcessChoices({
    sources: [{ method: 'cash', spendable: '1.000' }, { method: 'online', spendable: '1.000' }],
    applied: '1.000', currency: 'KWD', payoutAllowed: true, allowed,
  })).toEqual(allowed)
})
