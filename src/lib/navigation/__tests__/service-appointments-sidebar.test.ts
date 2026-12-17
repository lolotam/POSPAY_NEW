/** @jest-environment node */
import { MODULE_TABS, getModuleFromPathname, getModuleSidebar, getModuleTabHref, isModuleTabVisible } from '../module-sidebar'

const selling = MODULE_TABS.find(tab => tab.key === 'selling')!
const scope = { mode: 'scoped', canOpenServiceAppointments: true } as const
const all = () => true
const entries = (business: string, visible: boolean, enabled = all) =>
  getModuleSidebar('selling', business, 'manager', enabled, { ...scope, canOpenServiceAppointments: visible }, all)
    .flatMap(section => section.items)

it.each(['salon', 'retail', 'restaurant', 'auto_service', 'supermarket', 'dealership'])('shows the independently authorised booking link for %s', business => {
  expect(entries(business, true).map(item => item.href)).toContain('/service-appointments')
  expect(entries(business, false).map(item => item.href)).not.toContain('/service-appointments')
  expect(entries(business, true, () => false)).toEqual([])
})

it('routes clean and prefixed URLs to Selling while preserving its landing and the legacy vehicle page', () => {
  expect(selling.permission).toBeUndefined()
  expect(isModuleTabVisible(selling, 'salon', 'manager', all, scope, all)).toBe(true)
  expect(getModuleTabHref(selling, 'salon', 'manager', all, scope, all)).toBe('/customers')
  expect(getModuleTabHref(selling, 'salon', 'manager', all, { mode: 'company' }, all)).toBe('/selling')
  expect(getModuleFromPathname('/service-appointments', 'salon')).toBe('selling')
  expect(getModuleFromPathname('/c/shop/service-appointments', 'salon')).toBe('selling')
  expect(entries('salon', true).map(item => item.href)).not.toContain('/appointments')
})

it('honours the effective grant for a delegated cashier and an explicit deny for a manager', () => {
  const visible = (role: 'cashier' | 'manager', held: boolean) => getModuleSidebar('selling', 'salon', role, all, scope,
    permission => permission === 'manageServiceAppointments' && held).flatMap(section => section.items)
  expect(visible('cashier', true)).toContainEqual(expect.objectContaining({ href: '/service-appointments' }))
  expect(visible('manager', false)).not.toContainEqual(expect.objectContaining({ href: '/service-appointments' }))
})
