/** @jest-environment node */

import { isBusinessTypeForbiddenTenantPath } from '../tenant-business-type-paths'

const SLUG = 'acme'

const ALL_BUSINESS_TYPES = [
  'salon',
  'auto_service',
  'dealership',
  'retail',
  'restaurant',
  'supermarket',
  null,
  undefined,
  '',
] as const

const AUTO_APPOINTMENT_ALLOWED_TYPES = new Set<string>(['auto_service', 'dealership'])

describe('isBusinessTypeForbiddenTenantPath', () => {
  it.each([
    '/c/acme/appointments',
    '/c/acme/settings/commissions',
    '/c/acme/my/commissions',
  ])('forbids exact prefix %s for salon', pathname => {
    expect(isBusinessTypeForbiddenTenantPath(pathname, SLUG, 'salon')).toBe(true)
  })

  it.each([
    '/c/acme/appointments/apt-123',
    '/c/acme/appointments/apt-123/edit',
    '/c/acme/settings/commissions/payouts',
    '/c/acme/my/commissions/history',
  ])('forbids nested subpath %s for salon', pathname => {
    expect(isBusinessTypeForbiddenTenantPath(pathname, SLUG, 'salon')).toBe(true)
  })

  it.each([
    '/c/acme/appointments/',
    '/c/acme/settings/commissions/',
    '/c/acme/my/commissions/',
  ])('forbids trailing-slash path %s for salon', pathname => {
    expect(isBusinessTypeForbiddenTenantPath(pathname, SLUG, 'salon')).toBe(true)
  })

  it.each([
    '/c/acme//appointments',
    '/c//acme/settings//commissions',
    '/c/acme//my//commissions',
  ])('normalizes double slashes in %s for salon', pathname => {
    expect(isBusinessTypeForbiddenTenantPath(pathname, SLUG, 'salon')).toBe(true)
  })

  it.each([
    '/c/acme/appointments?tab=cal',
    '/c/acme/settings/commissions#rates',
    '/c/acme/my/commissions?period=2026-12#summary',
  ])('ignores query strings and hashes in %s for salon', pathname => {
    expect(isBusinessTypeForbiddenTenantPath(pathname, SLUG, 'salon')).toBe(true)
  })

  it('decodes percent-encoded segments without letting %2F split segments', () => {
    expect(isBusinessTypeForbiddenTenantPath('/c/acme/%61ppointments', SLUG, 'salon')).toBe(true)
    expect(isBusinessTypeForbiddenTenantPath('/c/acme/settings/%63ommissions', SLUG, 'salon')).toBe(true)
    expect(isBusinessTypeForbiddenTenantPath('/c/acme/settings%2Fcommissions', SLUG, 'salon')).toBe(false)
    expect(isBusinessTypeForbiddenTenantPath('/c/acme/my%2Fcommissions', SLUG, 'salon')).toBe(false)
  })

  it('returns false without throwing on malformed percent encoding', () => {
    expect(() => isBusinessTypeForbiddenTenantPath('/c/acme/%E0%A4%A', SLUG, 'salon')).not.toThrow()
    expect(isBusinessTypeForbiddenTenantPath('/c/acme/%E0%A4%A', SLUG, 'salon')).toBe(false)
  })

  it.each([
    '/c/acme/service-appointments',
    '/c/acme/appointments-foo',
    '/c/acme/settings/commission-plans',
    '/c/acme/settings/commission-service-overrides',
    '/c/acme/settings/salon-statements',
    '/c/acme/dashboard',
    '/c/acme/my/attendance',
    '/c/acme/my/leave',
  ])('allows sibling route %s for salon', pathname => {
    expect(isBusinessTypeForbiddenTenantPath(pathname, SLUG, 'salon')).toBe(false)
  })

  it.each([
    '/c/other/appointments',
    '/c/acme-two/appointments',
    '/appointments',
    '/%61ppointments',
  ])('ignores slug-mismatched or unprefixed path %s', pathname => {
    expect(isBusinessTypeForbiddenTenantPath(pathname, SLUG, 'salon')).toBe(false)
  })

  it('returns false when pathname or slug is empty', () => {
    expect(isBusinessTypeForbiddenTenantPath('', SLUG, 'salon')).toBe(false)
    expect(isBusinessTypeForbiddenTenantPath('/c/acme/appointments', '', 'salon')).toBe(false)
    expect(isBusinessTypeForbiddenTenantPath('', '', 'salon')).toBe(false)
  })

  it.each(ALL_BUSINESS_TYPES)('enforces /appointments matrix for businessType=%p', businessType => {
    const expectedForbidden = !AUTO_APPOINTMENT_ALLOWED_TYPES.has(businessType ?? '')

    expect(isBusinessTypeForbiddenTenantPath('/c/acme/appointments', SLUG, businessType)).toBe(expectedForbidden)
    expect(isBusinessTypeForbiddenTenantPath('/c/acme/appointments/apt-123', SLUG, businessType)).toBe(expectedForbidden)
  })

  it.each(ALL_BUSINESS_TYPES)('enforces commission route matrix for businessType=%p', businessType => {
    const expectedForbidden = businessType === 'salon'

    expect(isBusinessTypeForbiddenTenantPath('/c/acme/settings/commissions', SLUG, businessType)).toBe(expectedForbidden)
    expect(isBusinessTypeForbiddenTenantPath('/c/acme/settings/commissions/payouts', SLUG, businessType)).toBe(expectedForbidden)
    expect(isBusinessTypeForbiddenTenantPath('/c/acme/my/commissions', SLUG, businessType)).toBe(expectedForbidden)
    expect(isBusinessTypeForbiddenTenantPath('/c/acme/my/commissions/history', SLUG, businessType)).toBe(expectedForbidden)
  })
})

describe('DEF-ACCESS-001 workshop path guard', () => {
  const workshopRoutes = [
    ['/c/acme/work-orders', 'wo-123'],
    ['/c/acme/vehicles', 'veh-123'],
    ['/c/acme/service-types', 'st-1'],
    ['/c/acme/insurance-estimates', 'est-1'],
    ['/c/acme/insurance-companies', 'co-1'],
    ['/c/acme/auto-service', 'sub'],
    ['/c/acme/settings/vehicle-types', 'vt-1'],
    ['/c/acme/settings/inspection-templates', 'it-1'],
    ['/c/acme/settings/labor-guides', 'lg-1'],
  ]

  it.each([
    ...workshopRoutes.flatMap(([prefix, id]) => [prefix, `${prefix}/${id}`]),
    '/c/acme/work-orders/',
    '/c/acme//work-orders',
    '/c/acme/work-orders?tab=open',
    '/c/acme/work-orders#details',
    '/c/acme/%77ork-orders',
  ])('forbids salon workshop path %s', pathname => {
    expect(isBusinessTypeForbiddenTenantPath(pathname, SLUG, 'salon')).toBe(true)
  })

  describe.each(ALL_BUSINESS_TYPES.filter(type => type !== 'salon'))('businessType=%p', businessType => {
    it.each(workshopRoutes)('allows workshop path %s', pathname => {
      expect(isBusinessTypeForbiddenTenantPath(pathname, SLUG, businessType)).toBe(false)
    })
  })

  it.each([
    '/c/acme/service-appointments',
    '/c/acme/settings/commission-plans',
    '/c/acme/settings/commission-service-overrides',
    '/c/acme/settings/salon-statements',
    '/c/acme/dashboard',
    '/c/acme/work-orders-extra',
    '/c/acme/settings/vehicle-types-extra',
    '/c/acme/settings%2Fvehicle-types',
  ])('allows salon path %s', pathname => {
    expect(isBusinessTypeForbiddenTenantPath(pathname, SLUG, 'salon')).toBe(false)
  })
})
