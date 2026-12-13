import * as React from 'react'
import { act, render, screen } from '@testing-library/react'
import { IntlTestProvider, renderWithIntl } from '@/test-utils/intl'
import { FormattingClockProvider } from '@/components/i18n/FormattingClockProvider'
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
  Timeline,
  ActivityFeed,
  ActivityList,
  type TimelineItemData,
} from '@/components/ui/timeline'
import {
  Timeline as BarrelTimeline,
  ActivityFeed as BarrelActivityFeed,
  ActivityList as BarrelActivityList,
} from '@/components/ui'

const sampleItems: TimelineItemData[] = [
  {
    id: '1',
    type: 'created',
    title: 'Invoice created',
    description: 'Created from POS',
    user: { name: 'Ali' },
    timestamp: new Date(Date.now() - 60_000),
  },
  {
    id: '2',
    type: 'status_change',
    title: 'Status updated',
    timestamp: new Date(Date.now() - 30_000),
    metadata: { fromStatus: 'Draft', toStatus: 'Submitted' },
  },
  {
    id: '3',
    type: 'updated',
    title: 'Amount edited',
    timestamp: new Date(),
    metadata: { fieldName: 'Total', oldValue: '10.000', newValue: '12.500' },
  },
]

describe('Timeline, ActivityFeed, and ActivityList', () => {
  it('exports Timeline, ActivityFeed, and ActivityList identically from barrel', () => {
    expect(BarrelTimeline).toBe(Timeline)
    expect(BarrelActivityFeed).toBe(ActivityFeed)
    expect(BarrelActivityList).toBe(ActivityList)
  })

  it('renders empty state when items is empty', () => {
    renderWithIntl(<Timeline items={[]} emptyMessage="Nothing logged" />)
    expect(screen.getByText('Nothing logged')).toBeInTheDocument()
  })

  it('preserves caller order, omits connector on last item, and respects showLine={false}', () => {
    const { container, rerender } = renderWithIntl(<Timeline items={sampleItems} />)

    const items = screen.getAllByRole('listitem')
    expect(items).toHaveLength(3)
    expect(items[0]).toHaveTextContent('Invoice created')
    expect(items[1]).toHaveTextContent('Status updated')
    expect(items[2]).toHaveTextContent('Amount edited')
    expect(items[2]).toHaveTextContent('10.000 → 12.500')
    expect(items[2].querySelector('span.rtl\\:-scale-x-100')).toHaveTextContent('→')

    // Connectors appear between items only (2 connectors for 3 items, none on last item)
    expect(container.querySelectorAll('[data-slot="timeline-connector"]')).toHaveLength(2)
    expect(items[2].querySelector('[data-slot="timeline-connector"]')).toBeNull()

    rerender(<Timeline items={sampleItems} showLine={false} />)
    expect(container.querySelectorAll('[data-slot="timeline-connector"]')).toHaveLength(0)
  })

  it('truncates items to maxItems and displays Show N more button', () => {
    renderWithIntl(<Timeline items={sampleItems} maxItems={2} />)
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.queryByText('Amount edited')).toBeNull()
    expect(screen.getByRole('button', { name: 'Show 1 more' })).toBeInTheDocument()
  })

  it('trims comments, shows pending state while submitting, and resets after resolve', async () => {
    const user = userEvent.setup({ delay: null })
    let resolveComment!: () => void
    const onAddComment = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveComment = resolve
        }),
    )

    renderWithIntl(<ActivityFeed items={sampleItems} onAddComment={onAddComment} />)

    const input = screen.getByPlaceholderText('Add a comment...') as HTMLInputElement
    const submitBtn = screen.getByRole('button', { name: 'Post' })

    expect(submitBtn).toBeDisabled()

    await user.type(input, '   ')
    expect(submitBtn).toBeDisabled()

    await user.clear(input)
    await user.type(input, '  Customer called back  ')
    expect(submitBtn).toBeEnabled()

    await user.click(submitBtn)
    expect(onAddComment).toHaveBeenCalledTimes(1)
    expect(onAddComment).toHaveBeenCalledWith('Customer called back')
    expect(screen.getByRole('button', { name: 'Posting...' })).toBeDisabled()
    expect(input).toBeDisabled()

    await act(async () => {
      resolveComment()
    })

    expect(input.value).toBe('')
    expect(screen.getByRole('button', { name: 'Post' })).toBeDisabled()
  })

  it('caps ActivityList items and renders empty state', () => {
    const { rerender } = renderWithIntl(<ActivityList items={[]} />)
    expect(screen.getByText('No recent activity')).toBeInTheDocument()

    rerender(
      <ActivityList
        maxItems={1}
        items={[
          { id: 'a', action: 'logged in', user: 'Sara', timestamp: new Date() },
          { id: 'b', action: 'logged out', user: 'Omar', timestamp: new Date() },
        ]}
      />,
    )
    expect(screen.getByText('Sara')).toBeInTheDocument()
    expect(screen.queryByText('Omar')).toBeNull()
    expect(screen.getByRole('button', { name: 'View all activity' })).toBeInTheDocument()
  })
})

/**
 * Station 2.7 (2.7c, T029) — the relative time of the activity.
 *
 * Three minutes past, three minutes future, the moment that is now, a value
 * that cannot be read, one reference for the whole list and the language of
 * the screen — on the path of the timeline and on the path of the activity
 * list.
 */
describe('the relative time of the activity', () => {
  const CLOCK = new Date('2026-01-02T09:00:00Z')

  const relativeItems: TimelineItemData[] = [
    { id: 'p', type: 'created', title: 'Past', timestamp: '2026-01-02T08:57:00Z' },
    { id: 'f', type: 'created', title: 'Future', timestamp: '2026-01-02T09:03:00Z' },
    { id: 'n', type: 'created', title: 'Now', timestamp: '2026-01-02T09:00:00Z' },
    { id: 'x', type: 'created', title: 'Broken', timestamp: 'not-a-date' },
  ]

  function tree(locale: 'ar' | 'en' = 'en', items = relativeItems) {
    return (
      <IntlTestProvider locale={locale}>
        <FormattingClockProvider referenceTime={CLOCK}>
          <Timeline items={items} />
        </FormattingClockProvider>
      </IntlTestProvider>
    )
  }

  it('writes the past, the future, the moment that is now and the value that cannot be read', () => {
    render(tree())

    expect(screen.getByText('3 minutes ago')).toBeInTheDocument()
    expect(screen.getByText('in 3 minutes')).toBeInTheDocument()
    expect(screen.getByText('now')).toBeInTheDocument()
    expect(screen.getByText('-')).toBeInTheDocument()
  })

  it('writes the relative time in the language of the screen', () => {
    render(tree('ar'))

    expect(screen.getByText('قبل 3 دقائق')).toBeInTheDocument()
    expect(screen.getByText('خلال 3 دقائق')).toBeInTheDocument()
    expect(screen.queryByText('3 minutes ago')).not.toBeInTheDocument()
  })

  it('reads one reference for the whole list', () => {
    jest.useFakeTimers()
    try {
      jest.setSystemTime(CLOCK)
      const { rerender } = render(tree())
      expect(screen.getByText('3 minutes ago')).toBeInTheDocument()

      // The wall clock moves; the list keeps the reference of its rendering.
      jest.setSystemTime(new Date('2026-01-02T09:05:00Z'))
      rerender(tree())

      expect(screen.getByText('3 minutes ago')).toBeInTheDocument()
      expect(screen.queryByText('8 minutes ago')).not.toBeInTheDocument()
    } finally {
      jest.useRealTimers()
    }
  })

  it('uses the server clock initially and refreshes the reference for new items', () => {
    jest.useFakeTimers()
    try {
      jest.setSystemTime(new Date('2026-01-02T10:00:00Z'))
      const initialItems = [relativeItems[0]]
      const { rerender } = render(tree('en', initialItems))
      expect(screen.getByText('3 minutes ago')).toBeInTheDocument()

      rerender(tree('en', [...initialItems, {
        id: 'latest', type: 'created', title: 'Latest', timestamp: new Date(),
      }]))

      expect(screen.getByText('now')).toBeInTheDocument()
      expect(screen.getByText('1 hour ago')).toBeInTheDocument()
    } finally {
      jest.useRealTimers()
    }
  })

  it('keeps the machine-readable timestamp of the item', () => {
    render(tree())

    const time = screen.getByText('3 minutes ago').closest('time')
    expect(time?.getAttribute('datetime')).toBe('2026-01-02T08:57:00.000Z')
  })

  it('names no moment for a timestamp without a zone', () => {
    // Review round 2, P3-11: the shared layer refuses a text without a zone
    // (it is the wall time of an unknown place, not an instant), so the row
    // shows the placeholder. The attribute of `<time>` used to name the
    // moment the machine of the rendering read, which differs between the
    // server and the browser.
    render(
      <IntlTestProvider locale="en">
        <FormattingClockProvider referenceTime={CLOCK}>
          <Timeline
            items={[
              { id: 'c', type: 'created', title: 'Civil', timestamp: '2026-01-02T08:57:00' },
            ]}
          />
        </FormattingClockProvider>
      </IntlTestProvider>,
    )

    const time = screen.getByText('-').closest('time')
    expect(time?.getAttribute('datetime')).toBeNull()
  })

  it('writes the relative time of the activity list', () => {
    render(
      <IntlTestProvider locale="en">
        <FormattingClockProvider referenceTime={CLOCK}>
          <ActivityList
            items={[
              { id: 'a', action: 'logged in', user: 'Sara', timestamp: '2026-01-02T08:57:00Z' },
            ]}
          />
        </FormattingClockProvider>
      </IntlTestProvider>,
    )

    expect(screen.getByText('3 minutes ago')).toBeInTheDocument()
  })
})
