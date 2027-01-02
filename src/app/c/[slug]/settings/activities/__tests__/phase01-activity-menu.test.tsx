import { useState } from 'react'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { getModuleSidebar } from '@/lib/navigation/module-sidebar'
import ActivitiesPage from '../page'

const mockRefresh = jest.fn()
const mockError = jest.fn()
const mockSuccess = jest.fn()
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }))
jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next-auth/react', () => ({ useSession: () => ({ status: 'authenticated', data: { user: { role: 'owner' } } }) }))
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => ({ loading: false, scope: { mode: 'company' } }) }))
jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: jest.fn() }))
jest.mock('@/components/ui/toast', () => ({ toast: { success: () => mockSuccess(), error: () => mockError() } }))

const originalFetch = globalThis.fetch
const company: CompanyContext = {
  tenantId: 'company-01', tenantSlug: 'company-01', tenantName: 'Synthetic salon', businessType: 'salon',
  role: 'owner', isOwner: true, currency: 'KWD', dateFormat: 'DD/MM/YYYY', timeFormat: '24h',
}

afterEach(() => {
  globalThis.fetch = originalFetch
  jest.resetAllMocks()
})

type Reply = 'confirmed' | 'refused' | 'other activity' | 'unreadable'

function renderActivities(reply: Reply, initial: string) {
  const target = initial === 'salon' ? 'retail' : 'salon'
  let saved = initial
  const activities = () => [initial, target].map(type => ({
    id: type, tenantId: company.tenantId, name: `Site ${type}`, businessType: type, isActive: true, isDefault: type === saved,
  }))
  const writes: unknown[] = []
  globalThis.fetch = jest.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (url === '/api/activities' && !init?.method) {
      const rows = activities()
      return { ok: true, json: async () => rows } as Response
    }
    if (url !== `/api/activities/${target}` || init?.method !== 'PATCH') throw Error('Unexpected request')
    writes.push(JSON.parse(String(init.body)))
    if (reply === 'refused') return { ok: false, status: 409, json: async () => ({ error: 'Activity change refused' }) } as Response
    if (reply === 'other activity') return { ok: true, status: 200, json: async () => activities()[0] } as Response
    if (reply === 'unreadable') return { ok: true, status: 200, json: async () => JSON.parse('{') } as Response
    saved = target
    return { ok: true, status: 200, json: async () => activities()[1] } as Response
  })

  function CompanyLayout() {
    const [businessType, setType] = useState(initial)
    mockRefresh.mockImplementation(() => setType(saved))
    const sections = getModuleSidebar('settings', businessType, 'owner', undefined, { mode: 'company' })
    return (
      <CompanyContextProvider value={{ ...company, businessType }}>
        <nav aria-label="Company settings">
          {sections.flatMap(section => section.items).map(({ label, href }) => <a key={href} href={href}>{label}</a>)}
        </nav>
        <ActivitiesPage />
      </CompanyContextProvider>
    )
  }
  renderWithIntl(<CompanyLayout />)
  const nav = within(screen.getByRole('navigation', { name: 'Company settings' }))
  function expectMenu(type: string) {
    const salon = type === 'salon'
    expect(nav.queryByRole('link', { name: salon ? 'Commissions' : 'Commission Plans' })).toBeNull()
    expect(nav.getByRole('link', { name: salon ? 'Commission Plans' : 'Commissions' })).toBeVisible()
    expect(nav.getByRole('link', { name: 'Staff' })).toBeVisible()
  }
  return { target, expectMenu, writes }
}

it.each<[Reply, string]>([
  ['confirmed', 'salon'], ['confirmed', 'retail'], ['refused', 'salon'],
  ['other activity', 'salon'], ['unreadable', 'salon'],
])('keeps the menu consistent with the saved default activity: %s from %s', async (reply, initial) => {
  const accepted = reply === 'confirmed'
  const user = userEvent.setup()
  const { target, expectMenu, writes } = renderActivities(reply, initial)
  const row = await screen.findByRole('row', { name: new RegExp(`Site ${target}`) })
  expectMenu(initial)
  await user.click(within(row).getByRole('button', { name: 'Make Default' }))
  const expected = accepted ? target : initial
  const current = await screen.findByRole('row', { name: new RegExp(`Site ${expected}`) })
  expect(await within(current).findByText('Default')).toBeVisible()
  expect(writes).toEqual([{ makeDefault: true }])
  expectMenu(expected)
  expect(mockSuccess).toHaveBeenCalledTimes(accepted ? 1 : 0)
  expect(mockError).toHaveBeenCalledTimes(accepted ? 0 : 1)
  expect(mockRefresh).toHaveBeenCalledTimes(accepted ? 1 : 0)
})
