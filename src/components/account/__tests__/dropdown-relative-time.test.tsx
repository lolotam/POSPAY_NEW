import { act, fireEvent, render, screen } from '@testing-library/react'
import { FormattingClockProvider } from '@/components/i18n/FormattingClockProvider'
import { IntlTestProvider } from '@/test-utils/intl'
import { MessageDropdown } from '../MessageDropdown'
import { NotificationDropdown } from '../NotificationDropdown'

jest.mock('@/hooks', () => ({ useRealtimeData: jest.fn() }))

const SCREEN_TIME = new Date('2026-01-10T09:00:00Z')
const REOPEN_TIME = new Date('2026-01-10T10:00:00Z')
const ITEM_TIME = '2026-01-10T08:59:00Z'
const originalFetch = globalThis.fetch

beforeEach(() => {
  // The popup engine reads performance entries; fake only the clock.
  jest.useFakeTimers({ doNotFake: ['performance'] }).setSystemTime(SCREEN_TIME)
})

afterEach(() => {
  globalThis.fetch = originalFetch
  jest.useRealTimers()
})

it.each([
  {
    name: 'Notifications',
    Dropdown: NotificationDropdown,
    endpoint: '/api/account/notifications?limit=10',
    data: {
      notifications: ['First', 'Second'].map((title) => ({
        id: title,
        title,
        type: 'info',
        message: 'Account update',
        isRead: true,
        createdAt: ITEM_TIME,
      })),
      unreadCount: 0,
    },
  },
  {
    name: 'Messages',
    Dropdown: MessageDropdown,
    endpoint: '/api/account/messages/recent',
    data: {
      conversations: ['First', 'Second'].map((subject) => ({
        id: subject,
        subject,
        status: 'open',
        lastMessageAt: ITEM_TIME,
        lastMessagePreview: null,
        unreadByAccount: false,
      })),
    },
  },
])('refreshes the relative time for every row after reopening $name', async ({ name, Dropdown, endpoint, data }) => {
  const responseBody = JSON.stringify(data)
  const fetchMock = jest.fn(async () => ({
    ok: true,
    json: async () => JSON.parse(responseBody),
  }))
  globalThis.fetch = fetchMock as unknown as typeof fetch

  render(
    <IntlTestProvider>
      <FormattingClockProvider referenceTime={SCREEN_TIME}>
        <Dropdown />
      </FormattingClockProvider>
    </IntlTestProvider>,
  )

  const toggle = screen.getByRole('button', { name })
  await act(async () => {
    fireEvent.click(toggle)
  })
  expect(screen.getAllByText('1m ago')).toHaveLength(2)

  fireEvent.click(toggle)
  jest.setSystemTime(REOPEN_TIME)
  await act(async () => {
    fireEvent.click(toggle)
  })

  expect(fetchMock.mock.calls).toEqual([[endpoint], [endpoint]])
  expect(screen.queryAllByText('1h ago')).toHaveLength(2)
  expect(screen.queryAllByText('1m ago')).toHaveLength(0)
})
