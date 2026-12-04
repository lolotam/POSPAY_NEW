/** @jest-environment node */

import { getSalesContact, hasSalesContact } from '@/components/landing/i18n/sales'

describe('getSalesContact', () => {
  const originalPhone = process.env.NEXT_PUBLIC_SALES_PHONE
  const originalWhatsapp = process.env.NEXT_PUBLIC_SALES_WHATSAPP

  beforeEach(() => {
    delete process.env.NEXT_PUBLIC_SALES_PHONE
    delete process.env.NEXT_PUBLIC_SALES_WHATSAPP
  })

  afterEach(() => {
    if (originalPhone === undefined) {
      delete process.env.NEXT_PUBLIC_SALES_PHONE
    } else {
      process.env.NEXT_PUBLIC_SALES_PHONE = originalPhone
    }

    if (originalWhatsapp === undefined) {
      delete process.env.NEXT_PUBLIC_SALES_WHATSAPP
    } else {
      process.env.NEXT_PUBLIC_SALES_WHATSAPP = originalWhatsapp
    }
  })

  it('returns both fields as null when both env vars are unset', () => {
    const contact = getSalesContact()
    expect(contact).toEqual({ phone: null, whatsappHref: null })
    expect(hasSalesContact(contact)).toBe(false)
  })

  it('returns a valid +965 phone number and builds a wa.me link without +', () => {
    process.env.NEXT_PUBLIC_SALES_PHONE = '+96590001234'
    process.env.NEXT_PUBLIC_SALES_WHATSAPP = '+96590005678'

    const contact = getSalesContact()
    expect(contact).toEqual({
      phone: '+96590001234',
      whatsappHref: 'https://wa.me/96590005678',
    })
    expect(hasSalesContact(contact)).toBe(true)
  })

  it('trims surrounding whitespace on valid numbers and accepts digits without +', () => {
    process.env.NEXT_PUBLIC_SALES_PHONE = '  +96590001234  '
    process.env.NEXT_PUBLIC_SALES_WHATSAPP = '  96590005678  '

    expect(getSalesContact()).toEqual({
      phone: '+96590001234',
      whatsappHref: 'https://wa.me/96590005678',
    })
  })

  it.each([
    [''],
    ['   '],
    ['+965abc1234'],
    ['call-sales'],
    ['<script>alert(1)</script>'],
    ['javascript:alert(1)'],
    ['+96590001234?text=hi'],
    ['965 9000 1234'],
    ['++96590001234'],
    ['+'],
  ])('rejects invalid phone or WhatsApp value %p as null', (invalidValue) => {
    process.env.NEXT_PUBLIC_SALES_PHONE = invalidValue
    process.env.NEXT_PUBLIC_SALES_WHATSAPP = invalidValue

    const contact = getSalesContact()
    expect(contact).toEqual({ phone: null, whatsappHref: null })
    expect(hasSalesContact(contact)).toBe(false)
  })

  it('reports hasSalesContact true when only one channel is valid', () => {
    process.env.NEXT_PUBLIC_SALES_PHONE = '+96590001234'
    expect(hasSalesContact(getSalesContact())).toBe(true)

    delete process.env.NEXT_PUBLIC_SALES_PHONE
    process.env.NEXT_PUBLIC_SALES_WHATSAPP = '+96590005678'
    expect(hasSalesContact(getSalesContact())).toBe(true)
  })
})
