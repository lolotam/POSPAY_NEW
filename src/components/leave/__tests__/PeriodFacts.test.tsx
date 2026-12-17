import { screen, fireEvent } from '@testing-library/react'
import { branch, mount, reply, assertTouchTargets } from '../../attendance/test-support'
import { PeriodFacts } from '../PeriodFacts'
jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompanyOptional: () => ({ dateFormat: 'YYYY-MM-DD', timezone: 'Asia/Kuwait' }),
}))
test.each(['ar', 'en'] as const)('local dates, tenant zone, unavailable vs zero, stale page cleared %s', async locale => {
  const report = {
    asOf: '2026-12-31T23:30:00Z', aggregateZone: 'Asia/Kuwait', nextCursor: 'signed',
    totals: { units: 1, possibleAbsences: 0, approvedMinutes: 0, workedMinutes: 0, scheduledMinutes: 0 },
    rows: [{
      id: 'one', workingDate: '2026-12-31', zone: 'America/Toronto', branchId: branch.id,
      disposition: 'covered', provisional: true, units: 1, scheduledMinutes: null, workedMinutes: 0, approvedMinutes: 0,
      overtimeStatus: 'covered', visits: [], leave: { paid: true, state: 'approved' }
    }], unresolved: []
  }
  global.fetch = jest.fn().mockResolvedValueOnce(reply(report)).mockResolvedValueOnce(reply({ code: 'PERIOD_CHANGED' }, 409))
  mount(<PeriodFacts employees={[{ id: 'e', fullName: 'Noor' }]} branches={[branch]} />, locale)
  await screen.findByText(/America\/Toronto/)
  expect(document.body.textContent).toContain('Asia/Kuwait')
  expect(document.body.textContent).toContain('2026-12-31')
  expect(screen.getAllByText('—').length).toBeGreaterThan(0)
  expect(screen.getAllByText('0').length).toBeGreaterThan(0)
  assertTouchTargets()
  fireEvent.click(screen.getByRole('button', { name: locale === 'ar' ? 'الصفحة التالية' : 'Next page' }))
  await screen.findByRole('alert')
  expect(screen.queryByText(/Toronto/)).toBeNull()
  expect(fetch).toHaveBeenLastCalledWith(expect.stringContaining('cursor=signed'), expect.anything())
})
