import { screen } from '@testing-library/react'
import { mount, reply, branch } from '../test-support'
import Page from '@/app/c/[slug]/attendance/page'
import ar from '../../../../messages/ar/staff.json'
import en from '../../../../messages/en/staff.json'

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
