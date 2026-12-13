/**
 * Station 2.7 (T067): the times of the chat and of the account.
 *
 * The chat reads its moments through the shared layer: the distance to a
 * moment is measured from one instant for the whole list, the day of a
 * message is the day it falls on in the effective zone, and the words are
 * the words of the language of the screen.
 */

import * as React from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { IntlTestProvider, renderWithIntl } from '@/test-utils/intl'
import { ConversationList } from '@/components/chat/ConversationList'
import { MessageList } from '@/components/chat/MessageList'
import type { ChatConversation, ChatMessage } from '@/lib/stores/chat-store'
import AdminMessagesPage from '@/app/sys-control/(protected)/messages/MessagesClient'
import AccountMessagesPage from '@/app/account/messages/page'
import AccountConversationPage from '@/app/account/messages/[conversationId]/page'

const mockUseRealtimeData = jest.fn()
jest.mock('@/hooks', () => ({
  useRealtimeData: (...args: unknown[]) => mockUseRealtimeData(...args),
}))
jest.mock('next/navigation', () => ({
  useParams: () => ({ conversationId: 'thread-1' }),
  useRouter: () => ({ push: jest.fn() }),
}))

const NOW = new Date('2024-01-15T12:00:00Z')
const originalFetch = global.fetch

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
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
})

describe('the chat through the shared formatting layer', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    jest.setSystemTime(NOW)
  })

  afterEach(() => {
    jest.useRealTimers()
    global.fetch = originalFetch
    mockUseRealtimeData.mockClear()
  })

  it('uses a fresh clock for new staff conversation data', () => {
    const conversation = {
      id: 'c1', type: 'direct', name: 'Ali', participants: [{ userId: 'u2', name: 'Ali' }],
      lastMessageAt: '2024-01-15T11:55:00Z', unreadCount: 0,
    } as ChatConversation
    const props = { activeId: null, currentUserId: 'u1', onSelect: jest.fn() }
    const { rerender } = renderWithIntl(<ConversationList {...props} conversations={[conversation]} />)
    expect(screen.getByText('5 minutes ago')).toBeVisible()

    jest.setSystemTime(new Date('2024-01-15T12:02:00Z'))
    rerender(<ConversationList {...props} conversations={[{ ...conversation, lastMessageAt: new Date().toISOString() }]} />)
    expect(screen.getByText('now')).toBeVisible()
  })

  it('moves the previous day separator to Yesterday on a refresh after Kuwait midnight', () => {
    jest.setSystemTime(new Date('2024-01-14T20:58:00Z'))
    const previous = {
      id: 'm1', senderId: 'u2', senderName: 'Ali', content: 'before midnight',
      createdAt: new Date().toISOString(), messageType: 'text',
    } as ChatMessage
    const { rerender } = renderWithIntl(<MessageList messages={[previous]} currentUserId="u1" />)
    expect(screen.getByText('Today')).toBeVisible()

    jest.setSystemTime(new Date('2024-01-14T21:02:00Z'))
    const current = { ...previous, id: 'm2', content: 'after midnight', createdAt: new Date().toISOString() }
    rerender(<MessageList messages={[previous, current]} currentUserId="u1" />)
    expect(screen.getByText('Yesterday')).toBeVisible()
    expect(screen.getByText('Today')).toBeVisible()
  })

  it('uses the polling time for newly loaded admin conversations', async () => {
    const conversation = {
      id: 'thread-1', subject: 'Support thread', status: 'open', priority: 'normal',
      createdAt: NOW.toISOString(), account: { id: 'a1', email: 'ali@example.test' },
    }
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ data: [{ ...conversation, lastMessageAt: new Date().toISOString() }] }),
    } as Response))
    await act(async () => { renderWithIntl(<AdminMessagesPage />) })
    expect(screen.getByText('now')).toBeVisible()

    await act(async () => { await jest.advanceTimersByTimeAsync(120_000) })
    expect(screen.getByText('now')).toBeVisible()
  })

  it('updates the account conversation age after changing the filter', async () => {
    const conversation = {
      id: 'thread-1', subject: 'Support thread', status: 'open', priority: 'normal', createdAt: NOW.toISOString(),
    }
    global.fetch = jest.fn(async () => ({
      ok: true, json: async () => ({ data: [{ ...conversation }] }),
    } as Response))
    await act(async () => { renderWithIntl(<AccountMessagesPage />) })
    expect(screen.getByText('Just now')).toBeVisible()

    jest.setSystemTime(new Date('2024-01-15T12:02:00Z'))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Open' })) })
    expect(screen.getByText('2m ago')).toBeVisible()
  })

  it('updates the age-based timestamp in the account thread after a realtime reload', async () => {
    const conversation = {
      id: 'thread-1', subject: 'Support thread', status: 'open', priority: 'normal', createdAt: NOW.toISOString(),
    }
    const message = {
      id: 'm1', senderType: 'admin', senderName: 'Ali', content: 'Hello',
      createdAt: '2024-01-14T12:01:00Z', isSystemMessage: false,
    }
    global.fetch = jest.fn(async () => ({
      ok: true, json: async () => ({ conversation, messages: [{ ...message }] }),
    } as Response))
    renderWithIntl(<AccountConversationPage />)
    const reload = mockUseRealtimeData.mock.lastCall?.[0]
    await act(reload)
    expect(screen.getByText('3:01 PM')).toBeVisible()

    jest.setSystemTime(new Date('2024-01-15T12:02:00Z'))
    await act(reload)
    expect(screen.getByText(/^Sun.*3:01 PM$/)).toBeVisible()
  })

  it('names the distance to a conversation in the language of the screen', () => {
    const conversations = [
      {
        id: 'c1',
        type: 'direct',
        name: 'Ali',
        participants: [{ userId: 'u2', name: 'Ali' }],
        lastMessageAt: '2024-01-15T11:55:00Z',
        lastMessagePreview: 'hello',
        unreadCount: 0,
      },
    ] as unknown as ChatConversation[]

    renderWithIntl(
      <ConversationList
        conversations={conversations}
        activeId={null}
        currentUserId="u1"
        onSelect={jest.fn()}
      />,
      { locale: 'ar' },
    )

    // The distance is measured from the clock of the screen, and it is
    // written in the words of the language.
    expect(screen.getByText('قبل 5 دقائق')).toBeInTheDocument()
  })

  it('separates the messages of today and of yesterday in the language of the screen', () => {
    const messages = [
      {
        id: 'm1',
        senderId: 'u2',
        senderName: 'Ali',
        content: 'hello',
        createdAt: '2024-01-15T09:00:00Z',
        messageType: 'text',
        isDeleted: false,
        isEdited: false,
      },
      {
        id: 'm2',
        senderId: 'u2',
        senderName: 'Ali',
        content: 'yesterday',
        createdAt: '2024-01-14T09:00:00Z',
        messageType: 'text',
        isDeleted: false,
        isEdited: false,
      },
    ] as unknown as ChatMessage[]

    renderWithIntl(<MessageList messages={messages} currentUserId="u1" />, { locale: 'ar' })

    expect(screen.getByText('اليوم')).toBeInTheDocument()
    expect(screen.getByText('أمس')).toBeInTheDocument()
  })

  it('reads the day of a message in the effective zone and not in the zone of the runtime', () => {
    // 21:30 of the day before in UTC is 00:30 of the day of the clock in
    // Kuwait: the message belongs to today.
    const messages = [
      {
        id: 'm1',
        senderId: 'u2',
        senderName: 'Ali',
        content: 'late',
        createdAt: '2024-01-14T21:30:00Z',
        messageType: 'text',
        isDeleted: false,
        isEdited: false,
      },
    ] as unknown as ChatMessage[]

    renderWithIntl(<MessageList messages={messages} currentUserId="u1" />, { locale: 'ar' })

    expect(screen.getByText('اليوم')).toBeInTheDocument()
    expect(screen.queryByText('أمس')).toBeNull()
  })

  it('names an older message with the day it falls on', () => {
    const messages = [
      {
        id: 'm1',
        senderId: 'u2',
        senderName: 'Ali',
        content: 'old',
        createdAt: '2023-12-14T09:00:00Z',
        messageType: 'text',
        isDeleted: false,
        isEdited: false,
      },
    ] as unknown as ChatMessage[]

    renderWithIntl(<MessageList messages={messages} currentUserId="u1" />, { locale: 'ar' })

    // The day of an older message is the long day of the language of the
    // screen.
    expect(screen.getByText('14 ديسمبر 2023')).toBeInTheDocument()
  })

  it('separates two messages across Kuwait midnight even on the same UTC date', () => {
    const sameDeviceDay = jest.spyOn(Date.prototype, 'toDateString').mockReturnValue('Sun Jan 14 2024')
    try {
      const messages = ['20:59', '21:01'].map((time, index) => ({
        id: String(index),
        senderId: 'u2',
        senderName: 'Ali',
        content: time,
        createdAt: `2024-01-14T${time}:00Z`,
        messageType: 'text',
      })) as ChatMessage[]

      const tree = <IntlTestProvider><MessageList messages={messages} currentUserId="u1" /></IntlTestProvider>
      const container = document.createElement('div')
      container.innerHTML = renderToString(tree)
      document.body.appendChild(container)
      expect(within(container).getByText('Yesterday')).toBeInTheDocument()
      expect(within(container).getByText('Today')).toBeInTheDocument()

      sameDeviceDay.mockImplementation(function (this: Date) {
        return this.getUTCHours() < 21 ? 'Sun Jan 14 2024' : 'Mon Jan 15 2024'
      })
      const onRecoverableError = jest.fn()
      render(tree, { container, hydrate: true, onRecoverableError })
      expect(screen.getByText('Yesterday')).toBeInTheDocument()
      expect(screen.getByText('Today')).toBeInTheDocument()
      expect(onRecoverableError).not.toHaveBeenCalled()
    } finally {
      sameDeviceDay.mockRestore()
    }
  })
})
