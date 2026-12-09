import * as React from 'react'
import { act, fireEvent, screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  global.CSS = {
    ...(global.CSS || {}),
    supports: () => false,
  } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      writable: true,
      value: () => [],
    })
  }
})

jest.mock('next-auth/react', () => ({
  useSession: jest.fn(() => ({ data: null, status: 'unauthenticated' })),
}))

import {
  SectionCard,
  Field,
  FieldGrid,
  InfoCard,
  StatCard,
  EmptyState,
} from '@/components/ui/section-card'
import {
  SectionCard as BarrelSectionCard,
  Field as BarrelField,
  FieldGrid as BarrelFieldGrid,
  InfoCard as BarrelInfoCard,
  StatCard as BarrelStatCard,
  EmptyState as BarrelEmptyState,
} from '@/components/ui'

describe('SectionCard and card primitives', () => {
  it('exports all six components identically from direct and barrel entry points', () => {
    expect(BarrelSectionCard).toBe(SectionCard)
    expect(BarrelField).toBe(Field)
    expect(BarrelFieldGrid).toBe(FieldGrid)
    expect(BarrelInfoCard).toBe(InfoCard)
    expect(BarrelStatCard).toBe(StatCard)
    expect(BarrelEmptyState).toBe(EmptyState)
  })

  it('keeps defaultCollapsed hiding children even when collapsible is false', () => {
    renderWithIntl(
      <SectionCard title="Static Hidden" collapsible={false} defaultCollapsed>
        <p>Hidden Body</p>
      </SectionCard>,
    )

    expect(screen.getByRole('heading', { name: 'Static Hidden' })).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByText('Hidden Body')).toBeNull()
  })

  it('toggles disclosure via CollapsibleTrigger and unmounts collapsed children', async () => {
    const user = userEvent.setup()
    renderWithIntl(
      <SectionCard title="Details" collapsible defaultCollapsed>
        <p>Collapsible Body</p>
      </SectionCard>,
    )

    const trigger = screen.getByRole('button', { name: /Details/i })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Collapsible Body')).toBeNull()

    await user.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Collapsible Body')).toBeInTheDocument()

    await user.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Collapsible Body')).toBeNull()
  })

  it('keeps header actions outside the disclosure trigger and prevents action bubbling', async () => {
    const user = userEvent.setup()
    const onAction = jest.fn()

    renderWithIntl(
      <SectionCard
        title="Customer Info"
        collapsible
        defaultCollapsed={false}
        actions={
          <button type="button" onClick={onAction}>
            Edit
          </button>
        }
      >
        <p>Customer Content</p>
      </SectionCard>,
    )

    const trigger = screen.getByRole('button', { name: /Customer Info/i })
    const actionBtn = screen.getByRole('button', { name: 'Edit' })

    expect(trigger.contains(actionBtn)).toBe(false)
    expect(screen.getByText('Customer Content')).toBeInTheDocument()

    await user.click(actionBtn)
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Customer Content')).toBeInTheDocument()
  })

  it('supports noPadding and class slots', () => {
    const { container } = renderWithIntl(
      <SectionCard
        title="No Pad"
        noPadding
        className="card-slot"
        headerClassName="hdr-slot"
        contentClassName="body-slot"
      >
        <span>Inside</span>
      </SectionCard>,
    )
    expect(container.firstElementChild).toHaveClass('card-slot')
    expect(container.querySelector('.hdr-slot')).toBeInTheDocument()
    const body = container.querySelector('.body-slot')
    expect(body).toBeInTheDocument()
    expect(body).not.toHaveClass('p-3')
  })

  it('renders Field links, button clicks, empty dash, and copy feedback', async () => {
    jest.useFakeTimers()
    const onFieldClick = jest.fn()
    const writeText = jest.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    renderWithIntl(
      <FieldGrid columns={3}>
        <Field label="Empty" />
        <Field label="Site" value="pospay" href="https://example.com" />
        <Field label="Action" value="Open" onClick={onFieldClick} />
        <Field label="Code" value="INV-001" copyable />
      </FieldGrid>,
    )

    expect(screen.getByText('-')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'pospay' })).toHaveAttribute('href', 'https://example.com')

    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(onFieldClick).toHaveBeenCalledTimes(1)

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy to clipboard' }))
    })
    expect(writeText).toHaveBeenCalledWith('INV-001')

    act(() => {
      jest.advanceTimersByTime(2000)
    })
    jest.useRealTimers()
  })

  it('builds the value and copy controls on ui-sdk buttons and keeps the 44px targets', () => {
    const { container } = renderWithIntl(
      <FieldGrid>
        <Field label="Action" value="Open" onClick={() => {}} />
        <Field label="Code" value="INV-001" copyable />
      </FieldGrid>,
    )

    const buttons = container.querySelectorAll('[data-slot="button"]')
    expect(buttons).toHaveLength(2)
    expect(buttons[0]).toHaveTextContent('Open')
    expect(buttons[1]).toHaveAttribute('aria-label', 'Copy to clipboard')

    expect(buttons[1].className).toContain('min-h-[44px]')
    expect(buttons[1].className).toContain('min-w-[44px]')
    expect(buttons[1].className).toContain('xl:min-h-0')
    expect(buttons[1].className).toContain('xl:min-w-0')
  })

  it('renders InfoCard, StatCard, and EmptyState with pp semantic classes', () => {
    renderWithIntl(
      <div>
        <InfoCard title="Revenue" value="$100" trend={{ value: 12, label: 'MoM' }} />
        <StatCard label="Returns" value={3} change={{ value: 5, type: 'decrease' }} />
        <EmptyState title="Nothing here" description="Try adding items" />
      </div>,
    )

    expect(screen.getByText('12% MoM')).toHaveClass('text-pp-success')
    expect(screen.getByText('-5%')).toHaveClass('text-pp-danger')
    expect(screen.getByText('Nothing here')).toBeInTheDocument()
    expect(screen.getByText('Try adding items')).toBeInTheDocument()
  })
})
