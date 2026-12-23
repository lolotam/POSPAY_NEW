import {
  SERVICE_CHARGE_ORIGINAL_POSTING_MISSING,
  SERVICE_CHARGE_OVERRIDE_KEYS,
  SERVICE_CHARGE_SETTINGS_ALLOWED_KEYS,
  isServiceChargeAccountingMarker,
  isServiceChargeRefusal,
  normalizeRemovalReason,
  offlineServiceRemoveBody,
  parseOfflineServiceRemoveBody,
  parseOnlineServiceRemovalInput,
  parseServiceChargeSettingsInput,
  serviceChargeUpdateSchema,
} from '../service-charge'
import { preparedBody } from '../offline-pos'
import { SERVICE_CHARGE_REFUSAL_CODES, SERVICE_CHARGE_REFUSAL_STATUS } from '@/lib/pos/refusal'

describe('service charge settings input', () => {
  it('accepts the exact boundaries of the rate', () => {
    expect(parseServiceChargeSettingsInput({ enabled: true, percentage: '0.01', expectedRevision: '0' }))
      .toEqual({ ok: true, value: { enabled: true, rateBps: 1, percentage: '0.01', expectedRevision: '0' } })
    expect(parseServiceChargeSettingsInput({ enabled: true, percentage: '100', expectedRevision: 7 }))
      .toEqual({ ok: true, value: { enabled: true, rateBps: 10000, percentage: '100.00', expectedRevision: '7' } })
  })

  it('accepts disabling with or without the old percentage', () => {
    expect(parseServiceChargeSettingsInput({ enabled: false, expectedRevision: '2' }))
      .toEqual({ ok: true, value: { enabled: false, rateBps: null, percentage: null, expectedRevision: '2' } })
    expect(parseServiceChargeSettingsInput({ enabled: false, percentage: '15', expectedRevision: '2' }))
      .toEqual({ ok: true, value: { enabled: false, rateBps: null, percentage: null, expectedRevision: '2' } })
  })

  it.each(['0', '0.00', '100.01', '-5', '12.345', '10,5', ''])('refuses rate %p', (percentage) => {
    const parsed = parseServiceChargeSettingsInput({ enabled: true, percentage, expectedRevision: '1' })
    expect(parsed).toMatchObject({ ok: false, code: 'SERVICE_CHARGE_RATE_INVALID', status: 400 })
  })

  it('requires a percentage when enabling', () => {
    expect(parseServiceChargeSettingsInput({ enabled: true, expectedRevision: '1' }))
      .toMatchObject({ ok: false, code: 'SERVICE_CHARGE_RATE_INVALID' })
  })

  it('keeps allowed settings out of prohibited overrides', () => {
    for (const key of SERVICE_CHARGE_SETTINGS_ALLOWED_KEYS) {
      expect(SERVICE_CHARGE_OVERRIDE_KEYS).not.toContain(key)
    }
  })

  it.each([...SERVICE_CHARGE_OVERRIDE_KEYS])('refuses the prohibited override key %s', (key) => {
    expect(parseServiceChargeSettingsInput({ enabled: true, percentage: '10', expectedRevision: '1', [key]: 'x' }))
      .toMatchObject({ ok: false, code: 'SERVICE_CHARGE_OVERRIDE_FORBIDDEN' })
  })

  it('refuses unknown keys and malformed revisions', () => {
    expect(parseServiceChargeSettingsInput({ enabled: false, expectedRevision: '1', extra: true }))
      .toMatchObject({ ok: false, status: 400 })
    expect(parseServiceChargeSettingsInput({ enabled: false, expectedRevision: '-1' }))
      .toMatchObject({ ok: false, status: 400 })
    expect(parseServiceChargeSettingsInput({ enabled: false, expectedRevision: '01' }))
      .toMatchObject({ ok: false, status: 400 })
    expect(parseServiceChargeSettingsInput(null)).toMatchObject({ ok: false, status: 400 })
  })

  it('keeps the strict zod schema aligned with the parser', () => {
    expect(serviceChargeUpdateSchema.safeParse({ enabled: true, percentage: '12.50', expectedRevision: '1' }).success).toBe(true)
    expect(serviceChargeUpdateSchema.safeParse({ enabled: true, percentage: '12.50', expectedRevision: '1', serviceAmount: '1.000' }).success).toBe(false)
  })
})

describe('removal reason boundaries', () => {
  it('trims and accepts 1..500 characters', () => {
    expect(normalizeRemovalReason('  customer asked  ')).toEqual({ ok: true, value: 'customer asked' })
    expect(normalizeRemovalReason('a'.repeat(500))).toEqual({ ok: true, value: 'a'.repeat(500) })
  })

  it('refuses missing, blank and over-long reasons', () => {
    expect(normalizeRemovalReason(undefined)).toMatchObject({ ok: false, code: 'SERVICE_CHARGE_REASON_REQUIRED', status: 400 })
    expect(normalizeRemovalReason('   ')).toMatchObject({ ok: false, code: 'SERVICE_CHARGE_REASON_REQUIRED' })
    expect(normalizeRemovalReason(12)).toMatchObject({ ok: false, code: 'SERVICE_CHARGE_REASON_INVALID' })
    expect(normalizeRemovalReason('a'.repeat(501))).toMatchObject({ ok: false, code: 'SERVICE_CHARGE_REASON_INVALID' })
  })
})

describe('online and offline command shapes', () => {
  const expectedUpdatedAt = '2026-12-12T15:10:30.000Z'
  const offline = {
    reason: 'Customer disputed the charge',
    removedAmount: '1.250',
    currency: 'KWD',
    serviceBase: '10.000',
    serviceRateBps: 1250,
    policyRevision: '3',
    beforeTotal: '12.500',
    afterTotal: '11.250',
    localRevision: 4,
    billEvidenceDigest: 'a'.repeat(64),
  }

  it('accepts only expectedUpdatedAt and reason online', () => {
    expect(parseOnlineServiceRemovalInput({ expectedUpdatedAt, reason: '  comp  ' }))
      .toEqual({ ok: true, value: { expectedUpdatedAt, reason: 'comp' } })
    expect(parseOnlineServiceRemovalInput({ expectedUpdatedAt, reason: 'comp', serviceAmount: '0.000' }))
      .toMatchObject({ ok: false, code: 'SERVICE_CHARGE_OVERRIDE_FORBIDDEN', status: 403 })
    expect(parseOnlineServiceRemovalInput({ expectedUpdatedAt: 'not a date', reason: 'comp' }))
      .toMatchObject({ ok: false, status: 400 })
  })

  it('accepts the immutable offline removal body and refuses amount evidence tampering', () => {
    expect(parseOfflineServiceRemoveBody(offline)).toEqual({ ok: true, value: offline })
    expect(offlineServiceRemoveBody.safeParse({ ...offline, amount: '1.250' }).success).toBe(false)
    expect(offlineServiceRemoveBody.safeParse({ ...offline, removedAmount: '-1.000' }).success).toBe(false)
    expect(offlineServiceRemoveBody.safeParse({ ...offline, serviceRateBps: 0 }).success).toBe(false)
    expect(offlineServiceRemoveBody.safeParse({ ...offline, billEvidenceDigest: 'short' }).success).toBe(false)
    expect(parseOfflineServiceRemoveBody({ ...offline, reason: ' ' }))
      .toMatchObject({ ok: false, code: 'SERVICE_CHARGE_REASON_REQUIRED' })
    expect(parseOfflineServiceRemoveBody({ ...offline, localRevision: -1 }))
      .toMatchObject({ ok: false, code: 'SERVICE_CHARGE_OFFLINE_UNAVAILABLE', status: 409 })
  })

  it('accepts service.remove in the prepared operation union', () => {
    expect(preparedBody.safeParse({ operation: 'service.remove', body: offline }).success).toBe(true)
    expect(preparedBody.safeParse({ operation: 'service.remove', body: { ...offline, removedAmount: '1.250', extra: 1 } }).success).toBe(false)
  })
})

describe('stable refusal codes and accounting markers', () => {
  it('maps every refusal code to its stable HTTP status', () => {
    for (const code of SERVICE_CHARGE_REFUSAL_CODES) {
      expect(SERVICE_CHARGE_REFUSAL_STATUS[code]).toBeGreaterThanOrEqual(400)
      expect(isServiceChargeRefusal(code)).toBe(true)
    }
    expect(isServiceChargeRefusal('SOMETHING_ELSE')).toBe(false)
    expect(isServiceChargeRefusal(null)).toBe(false)
  })

  it('keeps the accounting marker separate from refusals', () => {
    expect(isServiceChargeAccountingMarker(SERVICE_CHARGE_ORIGINAL_POSTING_MISSING)).toBe(true)
    expect(isServiceChargeRefusal(SERVICE_CHARGE_ORIGINAL_POSTING_MISSING)).toBe(false)
    expect(SERVICE_CHARGE_ORIGINAL_POSTING_MISSING).toBe('SERVICE_CHARGE_ORIGINAL_POSTING_MISSING')
    expect(isServiceChargeAccountingMarker('SERVICE_CHARGE_RATE_INVALID')).toBe(false)
  })
})
