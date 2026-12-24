import { deliveryExceptionRequestSchema } from '@/lib/validation/schemas/restaurant-delivery'
import { applyDeliveryException, evaluateDeliveryQuotation, type EvaluateDeliveryQuotationInput } from '../delivery/decision'
import type { DeliveryDayHours, DeliveryExceptionType } from '../delivery/types'

const day: DeliveryDayHours = { mode: 'periods', periods: [{ open: '10:00', close: '23:00' }] }
const area = {
  id: 'salmiya', nameAr: 'السالمية', nameEn: 'Salmiya', isActive: true,
  normalizedNameAr: 'السالمية', normalizedNameEn: 'salmiya',
  fee: '0.750', minimumOrder: '3.000', freeDeliveryFrom: '8.000',
}
const contact = { address: 'Block 2', phone: '00123456' }
const outside = { destination: { ...contact, areaName: 'Jahra' } }
const cutoff = { now: '2026-12-20T19:45Z' }
const closed = { now: '2026-12-20T20:10Z' }
const below = { eligibleAmount: '2.500' }
type Changes = Partial<EvaluateDeliveryQuotationInput>

function quote(changes: Changes) {
  return evaluateDeliveryQuotation({
    tenantId: 'A', branchId: 'A1', orderId: 'order', currency: 'KWD', eligibleAmount: '6.000',
    policy: { isActive: true, revision: 3, weeklyHours: {
      sunday: day, monday: day, tuesday: day, wednesday: day, thursday: day, friday: day, saturday: day,
    } },
    areas: [area], destination: { ...contact, areaId: area.id },
    timeZone: 'Asia/Kuwait', now: '2026-12-20T12:00Z', ...changes,
  })
}

function grant(changes: Changes, types: DeliveryExceptionType[], newFee?: string) {
  return applyDeliveryException(quote(changes), { types, reason: 'Service recovery', newFee })
}

it.each<[Changes, DeliveryExceptionType[], string | undefined, string]>([
  [outside, ['OUT_OF_ZONE'], '1.500', '7.500'],
  [outside, ['OUT_OF_ZONE'], '0', '6.000'],
  [cutoff, ['AFTER_CUTOFF'], undefined, '6.750'],
  [closed, ['AFTER_CLOSING'], undefined, '6.750'],
  [{}, ['FEE_CHANGE'], '0.250', '6.250'],
  [{}, ['FEE_CHANGE'], '0', '6.000'],
  [below, ['MINIMUM_NOT_MET'], undefined, '3.250'],
  [below, ['MINIMUM_NOT_MET', 'FEE_CHANGE'], '0.250', '2.750'],
  [{ ...closed, ...outside }, ['OUT_OF_ZONE', 'AFTER_CLOSING'], '1.500', '7.500'],
  [{ ...cutoff, ...below }, ['AFTER_CUTOFF', 'MINIMUM_NOT_MET', 'FEE_CHANGE'], '0', '2.500'],
  [{ ...closed, eligibleAmount: '8.000' }, ['AFTER_CLOSING'], undefined, '8.000'],
  [{ totalBeforeDelivery: '6.300' }, ['FEE_CHANGE'], '0.250', '6.550'],
])('prices %j with %j', (changes, types, fee, amountDue) => {
  const ordinary = quote(changes)
  const result = grant(changes, types, fee)
  expect(result).toMatchObject({ outcome: 'ELIGIBLE', code: null, amountDue,
    exceptions: [{ types, previousFee: ordinary.ordinaryFee }] })
  expect(result.quoteFingerprint).toBe(ordinary.quoteFingerprint)
  expect(JSON.stringify(result)).not.toContain('Service recovery')
  expect(quote(changes)).toEqual(ordinary)
})

it.each<[Changes, DeliveryExceptionType[], string | undefined, string]>([
  [below, ['FEE_CHANGE'], '0.250', 'DELIVERY_MINIMUM_NOT_MET'],
  [{ ...cutoff, ...below }, ['MINIMUM_NOT_MET'], undefined, 'DELIVERY_PREP_CUTOFF'],
  [{ ...closed, ...below }, ['AFTER_CLOSING'], undefined, 'DELIVERY_MINIMUM_NOT_MET'],
  [{ ...closed, ...outside }, ['AFTER_CLOSING'], undefined, 'DELIVERY_OUT_OF_ZONE'],
  [{ ...closed, ...outside }, ['OUT_OF_ZONE'], '1', 'DELIVERY_BRANCH_CLOSED'],
  [cutoff, ['AFTER_CLOSING'], undefined, 'DELIVERY_OVERRIDE_INVALID'],
  [{}, ['MINIMUM_NOT_MET'], undefined, 'DELIVERY_OVERRIDE_INVALID'],
  [{}, ['OUT_OF_ZONE'], '1', 'DELIVERY_OVERRIDE_INVALID'],
  [outside, ['OUT_OF_ZONE', 'FEE_CHANGE'], '1', 'DELIVERY_OVERRIDE_INVALID'],
  [{ policy: null }, ['FEE_CHANGE'], '1', 'DELIVERY_OVERRIDE_INVALID'],
  [{ timeZone: null }, ['AFTER_CLOSING'], undefined, 'DELIVERY_AVAILABILITY_UNAVAILABLE'],
  [{ destination: { areaName: 'Jahra' } }, ['OUT_OF_ZONE'], '1', 'DELIVERY_ADDRESS_REQUIRED'],
  [{ destination: { ...contact, areaId: 'foreign' } }, ['OUT_OF_ZONE'], '1', 'DELIVERY_OUT_OF_ZONE'],
  [{ areas: [area, { ...area, id: 'other' }], destination: { ...contact, areaName: 'Salmiya' } },
    ['OUT_OF_ZONE'], '1', 'DELIVERY_ZONE_AMBIGUOUS'],
])('preserves outstanding rules for %j with %j', (changes, types, fee, code) => {
  expect(grant(changes, types, fee)).toMatchObject({
    outcome: 'REJECTED', code, deliveryFee: null, amountDue: null, exceptions: [],
  })
})

it.each([
  { reason: undefined }, { reason: '   ' }, { reason: 'x'.repeat(501) },
  { newFee: '-1' }, { newFee: '0.0001' }, { newFee: undefined },
  { types: ['FEE_CHANGE', 'FEE_CHANGE'] }, { types: ['MINIMUM_NOT_MET'] },
])('rejects malformed grant %j', change => {
  expect(deliveryExceptionRequestSchema('KWD').safeParse({
    types: ['FEE_CHANGE'], newFee: '0.250', reason: 'Service recovery', ...change,
  }).success).toBe(false)
})
