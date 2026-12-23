/** @jest-environment node */
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('@/components/ui/modal', () => ({ Modal: () => null }))
jest.mock('@/components/ui/form-elements', () => ({
  FormInput: () => null,
  FormSelect: () => null,
  FormTextarea: () => null,
  FormLabel: () => null,
}))
jest.mock('@/components/ui/toast', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))
jest.mock('lucide-react', () => new Proxy({}, { get: () => () => null }))
jest.mock('@/components/providers/CompanyContextProvider', () => ({ useCompanyOptional: () => null }))

import { buildCustomerPayload, type CustomerFormPayloadInput } from '@/components/modals/CustomerFormModal'
import { protectedPolicyFields } from '../policy'

const FORBIDDEN_KEYS = ['creditLimit', 'credit_limit', 'blockStatus', 'displayReason', 'policyVersion'] as const

const EXPECTED_KEYS = [
  'addressLine1',
  'addressLine2',
  'alternatePhone',
  'billingAddressLine1',
  'billingAddressLine2',
  'billingCity',
  'billingCountry',
  'billingPostalCode',
  'billingState',
  'birthday',
  'businessType',
  'city',
  'companyName',
  'country',
  'customerType',
  'defaultPaymentMethod',
  'driverLicenseNumber',
  'email',
  'firstName',
  'lastName',
  'marketingOptIn',
  'mobilePhone',
  'name',
  'notes',
  'paymentTerms',
  'paymentTermsTemplateId',
  'phone',
  'postalCode',
  'referralSource',
  'specialInstructions',
  'state',
  'taxExempt',
  'taxId',
  'useSameBillingAddress',
]

function baseInput(overrides: Partial<CustomerFormPayloadInput> = {}): CustomerFormPayloadInput {
  return {
    firstName: 'Ada',
    lastName: 'Lovelace',
    companyName: 'Analytical Ltd',
    email: 'ada@example.test',
    phone: '99900011',
    mobilePhone: '',
    alternatePhone: '',
    addressLine1: '1 Main St',
    addressLine2: '',
    city: 'Kuwait City',
    state: '',
    postalCode: '',
    country: 'KW',
    useSameBillingAddress: true,
    billingAddressLine1: '',
    billingAddressLine2: '',
    billingCity: '',
    billingState: '',
    billingPostalCode: '',
    billingCountry: '',
    taxId: '',
    taxExempt: false,
    businessType: 'individual',
    paymentTerms: '',
    defaultPaymentMethod: '',
    customerType: 'retail',
    referralSource: '',
    marketingOptIn: false,
    birthday: '',
    notes: '',
    specialInstructions: '',
    driverLicenseNumber: '',
    paymentTermsTemplateId: '',
    ...overrides,
  }
}

describe('CustomerFormModal buildCustomerPayload', () => {
  it('strips poisoned policy fields on create-like and edit-like inputs and keeps exact allow-listed keys', () => {
    const poisonedCreate = {
      ...baseInput(),
      creditLimit: '500.000',
      credit_limit: '500.000',
      blockStatus: 'full',
      displayReason: 'payment_review',
      policyVersion: '99',
    } as unknown as CustomerFormPayloadInput

    const poisonedEdit = {
      ...baseInput({ birthday: '1990-05-01', paymentTermsTemplateId: '11111111-1111-4111-8111-111111111111' }),
      name: 'Poisoned Name',
      creditLimit: 0,
      credit_limit: null,
      blockStatus: 'credit_only',
      displayReason: 'contact_management',
      policyVersion: '4',
    } as unknown as CustomerFormPayloadInput

    const createPayload = buildCustomerPayload(poisonedCreate, 'Plain Customer')
    const editPayload = buildCustomerPayload(poisonedEdit, 'Explicit Override')

    for (const payload of [createPayload, editPayload]) {
      expect(protectedPolicyFields(payload)).toBe(false)
      for (const key of FORBIDDEN_KEYS) {
        expect(key in payload).toBe(false)
        expect(Object.hasOwn(payload, key)).toBe(false)
      }
      expect(Object.keys(payload).sort()).toEqual(EXPECTED_KEYS)
    }

    expect(createPayload.birthday).toBeNull()
    expect(createPayload.paymentTermsTemplateId).toBeNull()
    expect(createPayload.name).toBe('Plain Customer')

    expect(editPayload.birthday).toBe('1990-05-01')
    expect(editPayload.paymentTermsTemplateId).toBe('11111111-1111-4111-8111-111111111111')
    expect(editPayload.name).toBe('Explicit Override')
  })
})
