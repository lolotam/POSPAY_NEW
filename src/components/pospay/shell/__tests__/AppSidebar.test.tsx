import { fireEvent, render, screen } from '@testing-library/react'
import { FileText, Home, Package, Settings } from 'lucide-react'
import { AppSidebar, type AppSidebarProps, type NavSection } from '@/components/pospay/shell/AppSidebar'

const sections: NavSection[] = [
  {
    id: 'main',
    title: 'Main',
    items: [
      { href: '/dashboard', label: 'Dashboard', icon: Home },
      {
        href: '/catalog',
        label: 'Catalog',
        icon: Package,
        children: [
          { href: '/catalog/items', label: 'Items', icon: FileText },
        ],
      },
    ],
  },
  {
    id: 'system',
    title: 'System',
    items: [
      { href: '/settings', label: 'Settings', icon: Settings },
    ],
  },
]

function renderSidebar(overrides: Partial<AppSidebarProps> = {}) {
  const props: AppSidebarProps = {
    title: 'PosPay',
    sections,
    activeHref: '/dashboard',
    collapsed: false,
    onCollapsedChange: jest.fn(),
    newSaleLabel: 'New Sale',
    collapseLabel: 'Collapse sidebar',
    ...overrides,
  }
  return { ...render(<AppSidebar {...props} />), props }
}

describe('AppSidebar', () => {
  it('renders section titles and item labels', () => {
    renderSidebar()

    expect(screen.getByRole('button', { name: 'Main' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'System' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Dashboard' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Catalog' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Settings' })).toBeInTheDocument()
  })

  it('sets aria-current="page" only on the link matching activeHref', () => {
    renderSidebar({ activeHref: '/settings' })

    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current')
    expect(screen.getByRole('link', { name: 'Items' })).not.toHaveAttribute('aria-current')
  })

  it('renders child links for an item with children', () => {
    renderSidebar()

    expect(screen.getByRole('link', { name: 'Items' })).toBeInTheDocument()
  })

  it('calls onNavigate with href and prevents default navigation on link click', () => {
    const onNavigate = jest.fn()
    renderSidebar({ onNavigate })

    const link = screen.getByRole('link', { name: 'Settings' })
    const notPrevented = fireEvent.click(link)

    expect(onNavigate).toHaveBeenCalledTimes(1)
    expect(onNavigate).toHaveBeenCalledWith('/settings')
    expect(notPrevented).toBe(false)
  })

  it('calls onCollapsedChange(true) when the collapse button is clicked', () => {
    const onCollapsedChange = jest.fn()
    renderSidebar({ onCollapsedChange })

    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(onCollapsedChange).toHaveBeenCalledTimes(1)
    expect(onCollapsedChange).toHaveBeenCalledWith(true)
  })

  it('marks the aside as inert when collapsed is true', () => {
    renderSidebar({ collapsed: true })

    const aside = screen.getByRole('complementary', { hidden: true })
    expect(aside).toHaveAttribute('inert')
  })
})
