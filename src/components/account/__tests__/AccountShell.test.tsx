import { screen, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { AccountShell } from '../AccountShell'

const mockUsePathname = jest.fn<string, []>()

jest.mock('next/navigation', () => ({
  usePathname: () => mockUsePathname(),
  useRouter: () => ({ refresh: jest.fn() }),
}))
jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { name: 'Sara', email: 'sara@example.com' } } }),
  signOut: jest.fn(),
}))
jest.mock('@/components/account/MessageDropdown', () => ({ MessageDropdown: () => <span /> }))
jest.mock('@/components/account/NotificationDropdown', () => ({ NotificationDropdown: () => <span /> }))
jest.mock('@/components/ui/theme-toggle', () => ({ ThemeToggle: () => <span /> }))
jest.mock('@/components/i18n/LanguageSwitch', () => ({ LanguageSwitch: () => <span /> }))

function setDesktop() {
  window.matchMedia = jest.fn((query: string) => ({
    matches: query.includes('768px') || query.includes('1280px'),
    media: query,
    onchange: null,
    addListener: jest.fn(),
    removeListener: jest.fn(),
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    dispatchEvent: () => true,
  })) as unknown as typeof window.matchMedia
}

describe('AccountShell', () => {
  beforeAll(() => {
    Element.prototype.getAnimations = () => []
  })
  beforeEach(() => {
    setDesktop()
    global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ balance: 12, currency: 'KWD' }) })) as unknown as typeof fetch
  })

  it('shows the rows of the account group on the shared sidebar and marks the active one', () => {
    mockUsePathname.mockReturnValue('/account/billing')
    renderWithIntl(<AccountShell><div data-testid="page" /></AccountShell>)
    const sidebar = screen.getAllByRole('link', { name: 'Billing' })[0]
    expect(sidebar).toBeInTheDocument()
    expect(sidebar).toHaveAttribute('aria-current', 'page')
    expect(screen.getAllByRole('link', { name: 'Sites' }).length).toBeGreaterThan(0)
    expect(screen.queryByRole('link', { name: 'Messages' })).not.toBeInTheDocument()
  })

  it('switches to the support rows on a support page', () => {
    mockUsePathname.mockReturnValue('/account/messages')
    renderWithIntl(<AccountShell><div /></AccountShell>)
    expect(screen.getAllByRole('link', { name: 'Messages' }).length).toBeGreaterThan(0)
    expect(screen.queryByRole('link', { name: 'Billing' })).not.toBeInTheDocument()
  })

  it('lets the page use the full width (no centred max-width wrapper)', () => {
    mockUsePathname.mockReturnValue('/account')
    renderWithIntl(<AccountShell><div data-testid="page" /></AccountShell>)
    const page = screen.getByTestId('page')
    const ancestors: string[] = []
    for (let node = page.parentElement; node; node = node.parentElement) ancestors.push(node.className)
    expect(ancestors.join(' ')).not.toMatch(/max-w-6xl|mx-auto/)
  })

  it('keeps the wallet balance one click from the top bar', async () => {
    mockUsePathname.mockReturnValue('/account')
    renderWithIntl(<AccountShell><div /></AccountShell>)
    const bar = screen.getByRole('banner')
    expect(await within(bar).findByRole('link', { name: /wallet balance/i })).toHaveAttribute('href', '/account/wallet')
  })
})
