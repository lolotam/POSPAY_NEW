import { parseMyfatoorahEvent } from '../myfatoorah'
import { parseTapEvent } from '../tap'

// The kind of an event is the neutral name of this layer: the pipeline branches
// on it and never on the name a provider gives its own events.

function myfatoorahPayload(code: number): unknown {
  return {
    Event: { Code: code, Name: 'AN_EVENT' },
    Data: {
      Invoice: { Id: '7323798', ExternalIdentifier: 'PP-ORDER-1' },
    },
  }
}

describe('the kind of an event', () => {
  it('names the events of MyFatoorah in the neutral names of this layer', () => {
    expect(parseMyfatoorahEvent(JSON.stringify(myfatoorahPayload(1)))?.kind).toBe('payment')
    expect(parseMyfatoorahEvent(JSON.stringify(myfatoorahPayload(2)))?.kind).toBe('refund')
    expect(parseMyfatoorahEvent(JSON.stringify(myfatoorahPayload(6)))?.kind).toBe('dispute')
  })

  it('names an event of MyFatoorah that carries no payment of ours unknown', () => {
    const balance = parseMyfatoorahEvent(JSON.stringify(myfatoorahPayload(3)))
    expect(balance?.kind).toBe('unknown')
    expect(balance?.handled).toBe(false)
  })

  it('names the objects of Tap in the neutral names of this layer', () => {
    const charge = parseTapEvent(
      JSON.stringify({ id: 'chg_1', object: 'charge', reference: { order: 'PP-ORDER-1' } }),
    )
    expect(charge?.kind).toBe('payment')
    expect(charge?.handled).toBe(true)

    const refund = parseTapEvent(
      JSON.stringify({ id: 'rfd_1', object: 'refund', reference: { order: 'PP-ORDER-1' } }),
    )
    expect(refund?.kind).toBe('refund')
    expect(refund?.handled).toBe(true)

    const other = parseTapEvent(
      JSON.stringify({ id: 'x_1', object: 'transfer', reference: { order: 'PP-ORDER-1' } }),
    )
    expect(other?.kind).toBe('unknown')
    expect(other?.handled).toBe(false)
  })
})
