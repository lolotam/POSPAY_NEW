import { screen } from '@testing-library/react'
import { mount, reply, branch } from '../test-support'
import Page from '@/app/c/[slug]/attendance/page'
import ar from '../../../../messages/ar/staff.json'
import en from '../../../../messages/en/staff.json'

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({ tenantId: 'shop', tenantSlug: 'acme', userId: 'actor' }),
  useCompanyOptional: () => null,
}))

test('the clock-in button has a 44px minimum target even with a compact root font', async () => {
  global.fetch = jest.fn().mockResolvedValue(reply({
    status: 'clocked_out', eligibleBranches: [branch], allowedActions: ['clock_in'],
  }))
  mount(<Page />, 'ar')
  expect(await screen.findByRole('button', { name: ar.attendance.clock_in }))
    .toHaveClass('min-h-[44px]', 'min-w-[44px]')
})

test.each(['ar', 'en'] as const)('a missing profile shows only permitted attendance links in %s', async locale => {
  const t = (locale === 'ar' ? ar : en).attendance
  for (const flags of [{ settings: true, management: true }, { settings: true, management: false },
    { settings: false, management: false }]) {
    global.fetch = jest.fn().mockResolvedValueOnce(reply({ code: 'ATTENDANCE_INELIGIBLE' }, 403))
      .mockResolvedValueOnce(reply({ personal: false, ...flags }))
    const view = mount(<Page />, locale)
    expect(await screen.findByRole('alert')).toHaveTextContent(t.profileRequired)
    expect(fetch).toHaveBeenLastCalledWith('/api/my/attendance/navigation', { cache: 'no-store' })
    const links = [
      ...(flags.settings ? [[t.policyTitle, 'settings']] : []),
      ...(flags.management ? [[t.roster.manage, 'roster'], [t.results.manage, 'results']] : []),
    ]
    expect(screen.queryAllByRole('link')).toHaveLength(links.length)
    for (const [name, path] of links) {
      expect(screen.getByRole('link', { name })).toHaveAttribute('href', '/c/acme/attendance/' + path)
    }
    view.unmount()
  }
})

test.each([
  ['SCOPE_UNAVAILABLE', undefined],
  ['ATTENDANCE_INELIGIBLE', reply({}, 403)],
  ['ATTENDANCE_INELIGIBLE', reply({ personal: true, settings: true, management: true })],
] as const)('keeps the generic denial for %s without a confirmed profile issue', async (code, navigation) => {
  global.fetch = jest.fn().mockResolvedValueOnce(reply({ code }, 403)).mockResolvedValueOnce(navigation)
  mount(<Page />)
  expect(await screen.findByRole('alert')).toHaveTextContent(en.attendance.access)
  expect(screen.queryByRole('link')).toBeNull()
  expect(fetch).toHaveBeenCalledTimes(navigation ? 2 : 1)
})

test.each(['ar', 'en'] as const)('loading, empty, assistance and saved local evidence in %s', async locale => {
  const t = (locale === 'ar' ? ar : en).attendance
  for (const status of ['assistance_required', 'clocked_in', 'clocked_out']) {
    const open = status === 'clocked_in'
    global.fetch = jest.fn().mockResolvedValue(reply({ status, eligibleBranches: [], allowedActions: [],
      latestAction: open ? { branchName: branch.name, branchCode: branch.code, branchNameAr: branch.nameAr,
        action: 'clock_in', localDate: '2026-12-11', localTime: '23:17:00.000', timeZone: 'Pacific/Auckland' } : null }))
    const view = mount(<Page />, locale)
    expect(screen.getByText(t.loading)).toBeTruthy()
    await screen.findByText(open ? t.clocked_in : status === 'clocked_out' ? t.empty : t.assistance)
    if (open) expect(screen.getByText(/Pacific\/Auckland/).textContent).toContain('17')
    expect(screen.queryByRole('button', { name: t.clock_in })).toBeNull()
    view.unmount()
  }
})
