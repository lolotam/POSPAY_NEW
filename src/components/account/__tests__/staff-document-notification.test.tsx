/**
 * Station 4.13, T050: the reminder of the staff file in the inbox of the
 * account.
 *
 * The inbox shows the words of the reminder and opens ONE approved
 * destination: the protected entry of the file of the company. A record that
 * carries another destination opens nothing.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { NotificationDropdown } from '../NotificationDropdown'

const push = jest.fn()

jest.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: (...args: unknown[]) => push(...args) }),
}))

jest.mock('@/hooks', () => ({
  useRealtimeData: () => {},
}))

jest.mock('@/hooks/useListReferenceTime', () => ({
  useListReferenceTime: () => new Date('2026-12-13T08:00:00.000Z'),
}))

jest.mock('../relative-time', () => ({
  useRelativeTime: () => () => 'now',
}))

const COMPANY = '11111111-1111-4111-8111-111111114630'
const SLUG = 'salon-a-4630'
const APPROVED_LINK = `/c/${SLUG}/login?destination=staff-documents&company=${COMPANY}`

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }
}

describe('the reminder of the staff file in the inbox (station 4.13, T050)', () => {
  let fetchMock: jest.Mock

  function openDropdown(notifications: Array<Record<string, unknown>>) {
    fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('/api/account/notifications/count')) {
        return jsonResponse({ unreadCount: notifications.length })
      }
      if (url.startsWith('/api/account/notifications')) {
        return jsonResponse({ notifications, unreadCount: notifications.length })
      }
      return jsonResponse({ success: true })
    })
    global.fetch = fetchMock as unknown as typeof fetch

    render(<NotificationDropdown />)
    fireEvent.click(screen.getByLabelText('notifications.title'))
  }

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('opens the approved destination of a reminder of the staff file', async () => {
    openDropdown([
      {
        id: 'notification-1',
        type: 'staff_document_expiry',
        title: 'A document of the staff file is about to expire',
        message: 'A document of the staff file expires inside a window of 7 days.',
        link: APPROVED_LINK,
        isRead: false,
        createdAt: '2026-12-13T08:00:00.000Z',
      },
    ])

    const item = await screen.findByText('A document of the staff file is about to expire')
    fireEvent.click(item)

    await waitFor(() => expect(push).toHaveBeenCalledWith(APPROVED_LINK))
  })

  it('refuses a destination that is not the approved one', async () => {
    openDropdown([
      {
        id: 'notification-2',
        type: 'staff_document_expiry',
        title: 'A document of the staff file is about to expire',
        message: 'A document of the staff file expires inside a window of 7 days.',
        link: '/c/salon-a-4630/hr/staff-documents?documentId=doc-1',
        isRead: false,
        createdAt: '2026-12-13T08:00:00.000Z',
      },
    ])

    const item = await screen.findByText('A document of the staff file is about to expire')
    fireEvent.click(item)

    await waitFor(() => expect(push).not.toHaveBeenCalled())
  })

  it('leaves the notifications of the other types as they are', async () => {
    openDropdown([
      {
        id: 'notification-3',
        type: 'billing',
        title: 'A payment of the company',
        message: 'The payment was received.',
        link: '/account/billing',
        isRead: false,
        createdAt: '2026-12-13T08:00:00.000Z',
      },
    ])

    const item = await screen.findByText('A payment of the company')
    fireEvent.click(item)

    await waitFor(() => expect(push).toHaveBeenCalledWith('/account/billing'))
  })
})
