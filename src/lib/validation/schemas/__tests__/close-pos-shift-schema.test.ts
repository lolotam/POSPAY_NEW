import { closePosShiftSchema } from '../pos'

/**
 * B8 (MEDIUM-4): the body the close modal sends is accepted by the schema the
 * route really uses. A note that was not typed is left out; a client that sends
 * null instead is accepted as well.
 */
describe('closePosShiftSchema', () => {
  const amounts = [{ paymentMethod: 'cash', amount: 0 }]

  it('accepts a close with no note at all', () => {
    expect(closePosShiftSchema.safeParse({ actualAmounts: amounts }).success).toBe(true)
  })

  it('accepts a close that sends a null note', () => {
    expect(closePosShiftSchema.safeParse({ actualAmounts: amounts, notes: null }).success).toBe(true)
  })

  it('accepts the confirmation of the open table bills of the shift', () => {
    const parsed = closePosShiftSchema.safeParse({
      actualAmounts: amounts,
      openBillsConfirmation: {
        shiftId: '55555555-5555-4555-8555-555555555501',
        billIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01'],
      },
    })
    expect(parsed.success).toBe(true)
  })

  it('refuses a confirmation that names no shift', () => {
    expect(closePosShiftSchema.safeParse({
      actualAmounts: amounts,
      openBillsConfirmation: { billIds: [] },
    }).success).toBe(false)
  })

  it('refuses a close with no counted amount', () => {
    expect(closePosShiftSchema.safeParse({ actualAmounts: [] }).success).toBe(false)
  })
})
