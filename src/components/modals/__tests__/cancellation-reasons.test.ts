import { builtinReasonKey } from '@/components/modals/cancellation-reasons'

/**
 * QA #226: a stored built-in reason is translated on display; with the set of
 * a kind of document, only the reasons that kind offers are known.
 */
describe('builtinReasonKey', () => {
  it('finds the caption of a reason of the stock transfer set', () => {
    expect(builtinReasonKey('Wrong warehouse', 'stock_transfer')).toBe('cancellation.builtin.wrongWarehouse')
  })

  it('does not translate a reason of another set inside a stock transfer', () => {
    expect(builtinReasonKey('Customer no-show', 'stock_transfer')).toBeNull()
  })

  it('keeps a reason someone typed as its own text', () => {
    expect(builtinReasonKey('Truck broke down', 'stock_transfer')).toBeNull()
  })

  it('searches every built-in reason when no set is given', () => {
    expect(builtinReasonKey('Customer no-show')).toBe('cancellation.builtin.customerNoShow')
  })
})
