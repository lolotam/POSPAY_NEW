import { buildReceivedItems } from '../received-items'

describe('buildReceivedItems (the body of the receipt of a stock transfer)', () => {
  it('sends one entry per line, keyed by the id of the line, as numbers', () => {
    expect(buildReceivedItems({ 'line-1': '5', 'line-2': '0', 'line-3': '2.5' })).toEqual({
      ok: true,
      receivedItems: [
        { transferItemId: 'line-1', receivedQuantity: 5 },
        { transferItemId: 'line-2', receivedQuantity: 0 },
        { transferItemId: 'line-3', receivedQuantity: 2.5 },
      ],
    })
  })

  it.each([[''], ['   '], ['abc'], ['-1'], ['1e999']])(
    'refuses the quantity %p and names its line, so nothing is sent',
    (raw) => {
      expect(buildReceivedItems({ 'line-1': '3', 'line-2': raw })).toEqual({
        ok: false,
        transferItemId: 'line-2',
      })
    },
  )
})
