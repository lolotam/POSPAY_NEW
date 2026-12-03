import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Home, Settings, Users } from 'lucide-react'
import { Badge, type BadgeTone } from '@/components/pospay/Badge'
import { PageTabs, type PageTabItem } from '@/components/pospay/PageTabs'
import { StatCard } from '@/components/pospay/StatCard'

describe('Badge', () => {
  it('renders its children', () => {
    render(<Badge>Paid</Badge>)
    expect(screen.getByText('Paid')).toBeInTheDocument()
  })

  it.each<[BadgeTone, string]>([
    ['neutral', 'bg-pp-surface-2'],
    ['accent', 'bg-pp-accent-soft'],
    ['success', 'bg-pp-success-soft'],
    ['warning', 'bg-pp-warning-soft'],
    ['danger', 'bg-pp-danger-soft'],
    ['info', 'bg-pp-info-soft'],
  ])('applies the background class for tone %s', (tone, expectedBgClass) => {
    render(<Badge tone={tone}>Status</Badge>)
    expect(screen.getByText('Status')).toHaveClass(expectedBgClass)
  })

  it('renders the dot element when dot is true', () => {
    render(<Badge dot>Online</Badge>)
    const badge = screen.getByText('Online')
    expect(badge.querySelector('[aria-hidden="true"]')).toBeInTheDocument()
  })

  it('omits the dot element when dot is omitted', () => {
    render(<Badge>Offline</Badge>)
    const badge = screen.getByText('Offline')
    expect(badge.querySelector('[aria-hidden="true"]')).toBeNull()
  })
})

describe('StatCard', () => {
  it('renders label, value, and delta text', () => {
    render(
      <StatCard
        label="Daily Sales"
        value="1,250 KWD"
        delta={{ value: '+14%', direction: 'up' }}
      />,
    )

    expect(screen.getByText('Daily Sales')).toBeInTheDocument()
    expect(screen.getByText('1,250 KWD')).toBeInTheDocument()
    expect(screen.getByText('+14%')).toBeInTheDocument()
  })
})

describe('PageTabs', () => {
  const tabs: PageTabItem[] = [
    { value: 'overview', label: 'Overview', icon: Home },
    { value: 'team', label: 'Team', icon: Users },
    { value: 'settings', label: 'Settings', icon: Settings },
  ]

  it('renders one tab per item with its label', () => {
    render(<PageTabs tabs={tabs} ariaLabel="Page sections" value="overview" />)

    const renderedTabs = screen.getAllByRole('tab')
    expect(renderedTabs).toHaveLength(3)
    expect(screen.getByRole('tab', { name: 'Overview' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Team' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Settings' })).toBeInTheDocument()
  })

  it('marks the tab matching the current value as selected', () => {
    render(<PageTabs tabs={tabs} ariaLabel="Page sections" value="team" />)

    expect(screen.getByRole('tab', { name: 'Team' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'false')
    expect(screen.getByRole('tab', { name: 'Settings' })).toHaveAttribute('aria-selected', 'false')
  })

  it('calls onValueChange with the clicked tab value', async () => {
    const user = userEvent.setup()
    const onValueChange = jest.fn()

    render(
      <PageTabs
        tabs={tabs}
        ariaLabel="Page sections"
        value="overview"
        onValueChange={onValueChange}
      />,
    )

    await user.click(screen.getByRole('tab', { name: 'Settings' }))
    expect(onValueChange).toHaveBeenCalledTimes(1)
    expect(onValueChange).toHaveBeenCalledWith('settings')
  })
})
