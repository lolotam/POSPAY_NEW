import {
  customerFieldRequiredMessage,
  isCustomerEmail,
  missingCustomerFields,
  requiredCustomerFields,
} from '../customer-requirements'
import { GatewayError, isProviderRejection, PROVIDER_REJECTED_CODE } from '../types'

/**
 * QA-059: the fields of the customer a provider requires at a checkout.
 *
 * The table is read from the contract of each provider, so a field that is
 * added here without the contract saying so is a field that would refuse a
 * link the provider would have accepted.
 */

describe('the fields of the customer a provider requires', () => {
  it('requires the name and the email for Tap', () => {
    // https://developers.tap.company/reference/create-a-charge: the customer
    // object is required and it requires first_name and email.
    expect(requiredCustomerFields('tap')).toEqual(['name', 'email'])
  })

  it('requires nothing of the customer for UPayments', () => {
    // https://developers.upayments.com/reference/addcharge: the customer object
    // is optional and every field of it is optional.
    expect(requiredCustomerFields('upayments')).toEqual([])
  })

  it('requires only the name for MyFatoorah', () => {
    // https://docs.myfatoorah.com/docs/send-payment: CustomerName is required,
    // CustomerEmail is required only for a notification by email.
    expect(requiredCustomerFields('myfatoorah')).toEqual(['name'])
  })

  it('names the fields the customer does not fill', () => {
    expect(missingCustomerFields('tap', { name: 'Walk-in', email: '' })).toEqual(['email'])
    expect(missingCustomerFields('tap', { name: 'Walk-in', email: '   ' })).toEqual(['email'])
    expect(missingCustomerFields('tap', null)).toEqual(['name', 'email'])
    expect(missingCustomerFields('tap', { name: 'Walk-in', email: 'a@example.com' })).toEqual([])
  })

  it('requires nothing of a customer without an email when the provider is UPayments', () => {
    expect(missingCustomerFields('upayments', { name: '', email: '' })).toEqual([])
  })

  it('says what to add, in both languages of the product', () => {
    expect(customerFieldRequiredMessage('tap', 'email')).toEqual({
      en: "Add the customer's email to send a Tap payment link",
      ar: 'أضف البريد الإلكتروني للعميل لإرسال رابط دفع Tap',
    })
    expect(customerFieldRequiredMessage('upayments', 'email')).toEqual({
      en: "Add the customer's email to send a UPayments payment link",
      ar: 'أضف البريد الإلكتروني للعميل لإرسال رابط دفع UPayments',
    })
    expect(customerFieldRequiredMessage('tap', 'name')).toEqual({
      en: "Add the customer's name to send a Tap payment link",
      ar: 'أضف اسم العميل لإرسال رابط دفع Tap',
    })
  })

  it('accepts an address and refuses a text that is not one', () => {
    expect(isCustomerEmail('customer@example.com')).toBe(true)
    expect(isCustomerEmail('  customer@example.com  ')).toBe(true)
    expect(isCustomerEmail('customer@example')).toBe(false)
    expect(isCustomerEmail('customer example.com')).toBe(false)
    expect(isCustomerEmail('')).toBe(false)
    expect(isCustomerEmail('a@'.repeat(200) + 'example.com')).toBe(false)
  })
})

describe('a call the provider refused', () => {
  it('is a rejection when the connector says the provider refused', () => {
    expect(
      isProviderRejection(new GatewayError('refused the request', undefined, PROVIDER_REJECTED_CODE)),
    ).toBe(true)
  })

  it('is not a rejection because of the status alone', () => {
    // The status of the answer says nothing: a provider that answers 400
    // with a code that names a fault of its own integration (the secret key
    // and the environment of the account do not match) has not refused the
    // request. The connector decides, with the provider, the operation and
    // the code of the answer.
    expect(isProviderRejection(new GatewayError('answered with status 400', 400))).toBe(false)
    expect(isProviderRejection(new GatewayError('answered with status 422', 422))).toBe(false)
  })

  it('is not a rejection when the call never arrived', () => {
    expect(isProviderRejection(new GatewayError('could not be reached'))).toBe(false)
    expect(isProviderRejection(new GatewayError('answered with status 500', 500))).toBe(false)
    expect(isProviderRejection(new Error('socket hang up'))).toBe(false)
  })
})
