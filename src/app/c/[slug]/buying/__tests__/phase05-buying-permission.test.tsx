import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { getDefaultWorkspace } from '@/lib/workspace/defaults'
import BuyingWorkspacePage from '../page'

let mockRole: 'purchase_manager' | 'cashier'
jest.mock('next/navigation', () => ({ useParams: () => ({ slug: 'phase05' }) }))
jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'phase05-test', tenantId: 'company', tenantSlug: 'phase05', role: mockRole, businessType: 'salon' } }, status: 'authenticated' }),
}))
jest.mock('@/hooks', () => ({ useRealtimeData: jest.fn(), useModuleAccess: () => ({ isModuleEnabled: () => true }) }))
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => ({ scope: { mode: 'company' }, loading: false }) }))

const originalFetch = global.fetch
beforeEach(() => {
  const defaults = getDefaultWorkspace('buying', 'salon')!
  const blocks = defaults.blocks.flatMap(block => block.type === 'shortcut' ? [{
    ...block, data: { shortcuts: block.data.shortcuts.map(link => ({ ...link, href: `/c/phase05${link.href}` })) },
  }] : [])
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ config: { ...defaults, blocks } }) } as Response))
})
afterEach(() => { global.fetch = originalFetch })

it('S117 shows tenant-relative supplier and invoice shortcuts to a purchase manager', async () => {
  mockRole = 'purchase_manager'
  renderWithIntl(<BuyingWorkspacePage />)
  expect(await screen.findByRole('link', { name: 'Suppliers' })).toHaveAttribute('href', '/c/phase05/suppliers')
  expect(screen.getByRole('link', { name: 'Purchase Invoices' })).toHaveAttribute('href', '/c/phase05/purchases')
})

it('S117 does not offer a company-scoped cashier shortcuts that require managePurchases', async () => {
  mockRole = 'cashier'
  renderWithIntl(<BuyingWorkspacePage />)
  await screen.findByRole('heading', { name: 'Buying' })
  expect(screen.queryByRole('link', { name: 'Suppliers' })).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Purchase Invoices' })).not.toBeInTheDocument()
})
