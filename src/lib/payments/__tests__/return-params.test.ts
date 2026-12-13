import { parseReturnParams, parseReturnUrlText } from '../return-params'

describe('the parameters of a return url', () => {
  it('reads the order and the parameters of a normal url', () => {
    const params = parseReturnParams('orderRef=PP-1234&track_id=TRACK-1&result=CAPTURED')

    expect(params.orderRef).toBe('PP-1234')
    expect(params.get('track_id')).toBe('TRACK-1')
    expect(params.get('result')).toBe('CAPTURED')
    expect(params.get('payment_id')).toBeNull()
  })

  it('reads the order of a url that glues its parameters to the reference', () => {
    // The url UPayments sends the customer back with: the parameters are
    // glued to the reference of the order with a question mark instead of
    // being joined to the query with an ampersand.
    const url = new URL(
      'http://localhost/api/billing/return?orderRef=PP-XXXX?payment_id=SESSION123&result=CAPTURED&post_date=20261212',
    )

    const params = parseReturnParams(url.searchParams)

    expect(params.orderRef).toBe('PP-XXXX')
    expect(params.get('payment_id')).toBe('SESSION123')
    expect(params.get('result')).toBe('CAPTURED')
    expect(params.get('post_date')).toBe('20261212')
  })

  it('reads no order when the url carries none', () => {
    const params = parseReturnParams('track_id=TRACK-1')

    expect(params.orderRef).toBeNull()
    // The other parameters are still read: they name the attempt only.
    expect(params.get('track_id')).toBe('TRACK-1')
  })

  it('reads no order when the url carries an empty one', () => {
    expect(parseReturnParams('orderRef=').orderRef).toBeNull()
    expect(parseReturnParams('orderRef=?payment_id=SESSION123').orderRef).toBeNull()
  })

  it('lets a parameter of the query win over a glued pair of the same name', () => {
    const params = parseReturnParams(
      'orderRef=PP-1234?payment_id=GLUED&payment_id=FROM-QUERY',
    )

    expect(params.orderRef).toBe('PP-1234')
    expect(params.get('payment_id')).toBe('FROM-QUERY')
  })

  it('reads an empty value as no value at all', () => {
    const params = parseReturnParams('orderRef=PP-1234&track_id=&trackId=%20%20')

    expect(params.get('track_id')).toBeNull()
    expect(params.get('trackId')).toBeNull()
    expect(params.get('unknown')).toBeNull()
  })

  it('decodes the pairs it reads', () => {
    const params = parseReturnParams('orderRef=PP-1234?payment_id=SESSION%20123&post_date=2026-12-12')

    expect(params.get('payment_id')).toBe('SESSION 123')
    expect(params.get('post_date')).toBe('2026-12-12')
  })

  it('keeps a glued pair whose name carries no value', () => {
    const params = parseReturnParams('orderRef=PP-1234?payment_id')

    expect(params.orderRef).toBe('PP-1234')
    expect(params.get('payment_id')).toBeNull()
  })

  it('reads the pairs glued to the last parameter of the url', () => {
    // The url UPayments sends the customer back with when the payment was
    // cancelled or failed: the stray question mark sits inside the value of
    // the last parameter of the query, not inside the reference of the order.
    const url = new URL(
      'http://localhost/api/billing/return?orderRef=PP-XXXX&status=cancelled?payment_id=SESSION456',
    )

    const params = parseReturnParams(url.searchParams)

    expect(params.orderRef).toBe('PP-XXXX')
    expect(params.get('status')).toBe('cancelled')
    expect(params.get('payment_id')).toBe('SESSION456')
  })

  it('reads the pairs glued to a parameter that is not the first one', () => {
    const params = parseReturnParams('orderRef=PP-1234&result=CAPTURED?payment_id=SESSION789&post_date=20261212')

    expect(params.orderRef).toBe('PP-1234')
    expect(params.get('result')).toBe('CAPTURED')
    expect(params.get('payment_id')).toBe('SESSION789')
    expect(params.get('post_date')).toBe('20261212')
  })

  it('reads a whole return url a person handed over', () => {
    const success = parseReturnUrlText(
      'https://app.example.com/api/billing/return?orderRef=PP-XXXX?payment_id=SESSION123&result=CAPTURED&post_date=20261212',
    )
    expect(success.orderRef).toBe('PP-XXXX')
    expect(success.get('payment_id')).toBe('SESSION123')
    expect(success.get('result')).toBe('CAPTURED')

    const cancelled = parseReturnUrlText(
      'https://app.example.com/api/billing/return?orderRef=PP-XXXX&status=cancelled?payment_id=SESSION456',
    )
    expect(cancelled.orderRef).toBe('PP-XXXX')
    expect(cancelled.get('status')).toBe('cancelled')
    expect(cancelled.get('payment_id')).toBe('SESSION456')
  })

  it('reads the query of a return url of a tenant link', () => {
    // The tenant link lands on /pay/<orderRef>?payment_id=...&result=...: the
    // query is well formed, and the reference of the order is in the path.
    const params = parseReturnUrlText('/pay/S-11111111-abcdefgh?payment_id=SESSION123&result=CAPTURED')

    expect(params.orderRef).toBeNull()
    expect(params.get('payment_id')).toBe('SESSION123')
    expect(params.get('result')).toBe('CAPTURED')
  })

  it('accepts the query of a request as it is', () => {
    const params = parseReturnParams(new URLSearchParams('orderRef=PP-1234&trackId=TRACK-1'))

    expect(params.orderRef).toBe('PP-1234')
    expect(params.get('trackId')).toBe('TRACK-1')
  })
})
