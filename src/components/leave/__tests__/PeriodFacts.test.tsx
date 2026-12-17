import { screen, fireEvent, within } from '@testing-library/react'
import { branch, mount, reply, assertTouchTargets } from '../../attendance/test-support'
import { PeriodFacts } from '../PeriodFacts'
jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompanyOptional: () => ({ dateFormat: 'YYYY-MM-DD', timezone: 'Asia/Kuwait' }),
}))

test('clearing a date during the first request hides the period loading indicator', () => {
  global.fetch = jest.fn(() => new Promise<Response>(() => {}))
  mount(<PeriodFacts employees={[{ id: 'e', fullName: 'Noor' }]} branches={[branch]} />)
  expect(screen.getByText('Loading period…')).toBeVisible()
  const [month] = within(screen.getByRole('group', { name: 'Start date' })).getAllByRole('spinbutton')
  fireEvent.keyDown(month, { key: 'Delete' })
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(screen.queryByText('Loading period…')).not.toBeInTheDocument()
})

test.each(['employee', 'branch'])('changing the %s with a partial date discards the previous report', async scope => {
  global.fetch = jest.fn().mockResolvedValue(reply({
    asOf: '2026-12-31T23:30:00Z', aggregateZone: 'Asia/Riyadh', rows: [], unresolved: [],
    totals: { units: 0, possibleAbsences: 0, approvedMinutes: 0, workedMinutes: 0, scheduledMinutes: 0 },
  }))
  mount(<PeriodFacts employees={[{ id: 'a', fullName: 'Noor' }, { id: 'b', fullName: 'Kim' }]} branches={[branch]} />)
  const report = await screen.findByText(/Asia\/Riyadh/)
  const [month] = within(screen.getByRole('group', { name: 'Start date' })).getAllByRole('spinbutton')
  fireEvent.keyDown(month, { key: 'Delete' })
  expect(report).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: scope === 'employee' ? 'Kim' : /Shop/ }))
  expect(report).not.toBeInTheDocument()
  expect(fetch).toHaveBeenCalledTimes(1)
})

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
  const requests = jest.fn(async (url: Parameters<typeof fetch>[0]) => String(url).includes('cursor=signed')
    ? reply({ code: 'PERIOD_CHANGED' }, 409) : reply(report))
  global.fetch = requests
  mount(<PeriodFacts employees={[{ id: 'e', fullName: 'Noor' }]} branches={[branch]} />, locale)
  await screen.findByText(/America\/Toronto/)
  expect(document.body.textContent).toContain('Asia/Kuwait')
  expect(document.body.textContent).toContain('2026-12-31')
  expect(screen.getAllByText('—').length).toBeGreaterThan(0)
  expect(screen.getAllByText('0').length).toBeGreaterThan(0)
  assertTouchTargets()
  if (locale === 'en') {
    const [month] = within(screen.getByRole('group', { name: 'Start date' })).getAllByRole('spinbutton')
    const original = new URL(String(requests.mock.calls[0][0]), 'http://localhost').searchParams.get('from')!
    fireEvent.keyDown(month, { key: 'Delete' })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(screen.getByText(/America\/Toronto/)).toBeVisible()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    const [year, monthPart, day] = original.split('-')
    fireEvent.paste(month, { clipboardData: { getData: () => [monthPart, day, year].join('/') } })
    await screen.findByText(/America\/Toronto/)
    expect(fetch).toHaveBeenCalledTimes(2)
  }
  fireEvent.click(screen.getByRole('button', { name: locale === 'ar' ? 'الصفحة التالية' : 'Next page' }))
  await screen.findByRole('alert')
  expect(screen.queryByText(/Toronto/)).toBeNull()
  expect(fetch).toHaveBeenLastCalledWith(expect.stringContaining('cursor=signed'), expect.anything())
})
