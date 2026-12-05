/** @jest-environment node */

import { navLabelKey } from '../nav-label'

describe('navLabelKey', () => {
  it.each([
    ['Dashboard', 'dashboard'],
    ['Barcode & Labels', 'barcodeAndLabels'],
    ['Trade-In Valuations', 'tradeInValuations'],
    ['HR', 'hr'],
    ['AI Intelligence', 'aiIntelligence'],
  ])('%s -> %s', (english, key) => {
    expect(navLabelKey(english)).toBe(key)
  })
})
