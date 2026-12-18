import { createTranslator } from 'next-intl'
import ar from '../../../../messages/ar/sysControl.json'
import en from '../../../../messages/en/sysControl.json'
import { adminError, adminLabel, adminLabelOrText } from '../translations'

describe.each([
  ['en', en],
  ['ar', ar],
] as const)('admin translations (%s)', (locale, sysControl) => {
  const t = createTranslator({ locale, namespace: 'sysControl', messages: { sysControl } })

  it.each([
    ['admin_action', 'adminAction'],
    ['subscription_cancelled', 'subscriptionCancelled'],
    ['trial_expired', 'trialExpired'],
    ['subscription_expired', 'subscriptionExpired'],
    ['storage_full', 'storageFull'],
    ['setting', 'setting'],
    ['notification', 'notification'],
    ['system_email', 'systemEmail'],
    ['tenant_storage_cap', 'tenantStorageCap'],
    ['r2_storage', 'r2Storage'],
    ['subscription_plan', 'subscriptionPlan'],
    ['wont_fix', 'wonTFix'],
    ['past_due', 'pastDue'],
    ['Wallet top-up', 'walletTopUp'],
    ['Standard', 'standard'],
    ['VISA', 'visa'],
    ['myfatoorah', 'myfatoorah'],
  ] as const)('translates the stored value %s', (value, key) => {
    expect(adminLabel(t, value)).toBe(sysControl[key])
  })

  it.each(['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__', 'until_date', 'months_count', 'status_changed', 'company_count', 'storage_cap_for', 'label', 'no_such_label', '', null, undefined])(
    'uses the fallback for %s',
    (value) => {
      expect(adminLabel(t, value)).toBe(sysControl.unknown)
      expect(adminLabel(t, value, 'unavailable')).toBe(sysControl.unavailable)
    },
  )

  it('translates known stored codes for mixed label/text fields', () => {
    expect(adminLabelOrText(t, 'admin_action')).toBe(sysControl.adminAction)
    expect(adminLabelOrText(t, 'SUBSCRIPTION_CANCELLED')).toBe(sysControl.subscriptionCancelled)
    expect(adminLabelOrText(t, 'tenant_storage_cap')).toBe(sysControl.tenantStorageCap)
  })

  it.each(['Payment dispute pending review', '  سبب مخصص  ', '__proto__', 'constructor', 'toString', 'months_count'])(
    'preserves stored text %s exactly',
    (value) => {
      expect(adminLabelOrText(t, value)).toBe(value)
    },
  )

  it.each(['', null, undefined])('uses the translated fallback for empty text %s', (value) => {
    expect(adminLabelOrText(t, value)).toBe(sysControl.unknown)
    expect(adminLabelOrText(t, value, 'unavailable')).toBe(sysControl.unavailable)
  })

  it('translates explicit codes, legacy errors and connector reasons', () => {
    expect(adminError(t, { code: 'PLAN_CHANGED', error: 'raw' }, 'failedToLoadPlan')).toBe(sysControl.api_PLAN_CHANGED)
    expect(adminError(t, { error: 'Invalid query parameters' }, 'failedToLoadPlan')).toBe(sysControl.api_INVALID_PARAMS)
    expect(adminError(t, { error: 'Too many requests. Please try again later.' }, 'failedToLoadPlan')).toBe(sysControl.api_RATE_LIMITED)
    expect(adminError(t, { code: 'CONNECTOR_NOT_AVAILABLE', reason: 'app_url' }, 'failedToLoadPlan')).toBe(sysControl.api_connector_app_url)
    expect(adminError(t, { code: 'CONNECTOR_NOT_AVAILABLE', reason: 'constructor' }, 'failedToLoadPlan')).toBe(sysControl.api_CONNECTOR_NOT_AVAILABLE)
  })

  it.each(['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__', 'untilDate', 'unknown_code', 'connector_app_url'])(
    'uses a translated fallback for unknown code or legacy error %s',
    (value) => {
      expect(adminError(t, { code: value, error: 'Raw English' }, 'failedToLoadPlan')).toBe(sysControl.failedToLoadPlan)
      expect(adminError(t, { error: value }, 'failedToLoadPlan')).toBe(sysControl.failedToLoadPlan)
    },
  )

  it('handles missing and malformed error bodies', () => {
    expect(adminError(t, null, 'failedToLoadPlan')).toBe(sysControl.failedToLoadPlan)
    expect(adminError(t, { code: 123, error: {} }, 'failedToLoadPlan')).toBe(sysControl.failedToLoadPlan)
  })

  it('formats a send-to-all label with zero recipients', () => {
    expect(t('sendAllCount', { count: 0, number: '0' })).toBe(locale === 'ar'
      ? 'إرسال إلى جميع المستخدمين (0 مستخدم)'
      : 'Send to all users (0 users)')
  })
})

