/** @jest-environment node */

import { setupSeedDefaults } from '@/lib/setup/create-seed-data'

describe('the initial values of a new company', () => {
  it('writes the letter head, the print templates and the footer in Arabic by default', () => {
    const defaults = setupSeedDefaults()

    expect(defaults.letterHeadName).toBe('افتراضي')
    expect(defaults.templatePrefix).toBe('افتراضي')
    expect(defaults.footerThankYou).toBe('شكرًا لتعاملكم معنا')
    expect(defaults.documentTypeName('sales_invoice', 'Sales Invoice')).toBe('فاتورة بيع')
  })

  it('writes them in English when the setup screen was in English', () => {
    const defaults = setupSeedDefaults('en')

    expect(defaults.letterHeadName).toBe('Default')
    expect(defaults.templatePrefix).toBe('Default')
    expect(defaults.footerThankYou).toBe('Thank you for your business')
    expect(defaults.documentTypeName('sales_invoice', 'Sales Invoice')).toBe('Sales Invoice')
  })

  it('keeps the name of a document type it does not know', () => {
    expect(setupSeedDefaults('ar').documentTypeName('unknown_type', 'Unknown Type')).toBe('Unknown Type')
    expect(setupSeedDefaults('en').documentTypeName('unknown_type', 'Unknown Type')).toBe('Unknown Type')
  })
})
