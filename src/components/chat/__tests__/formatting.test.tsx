/**
 * Station 2.7 (T067): the times of the chat and of the account.
 *
 * The chat reads its moments through the shared layer: the distance to a
 * moment is measured from one instant for the whole list, the day of a
 * message is the day it falls on in the effective zone, and the words are
 * the words of the language of the screen.
 */

import * as React from 'react'
import { render, screen, within } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { IntlTestProvider, renderWithIntl } from '@/test-utils/intl'
import { ConversationList } from '@/components/chat/ConversationList'
import { MessageList } from '@/components/chat/MessageList'
import type { ChatConversation, ChatMessage } from '@/lib/stores/chat-store'

const NOW = new Date('2024-01-15T12:00:00Z')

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
