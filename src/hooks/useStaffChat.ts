'use client'

import { useCallback, useEffect, useRef } from 'react'
import { useChatStore, ChatMessage, ChatConversation } from '@/lib/stores/chat-store'
import { useWebSocket, useDataChange } from './useWebSocket'
import { useSession } from 'next-auth/react'
import {
  cancelRealtimeRefresh,
  scheduleRealtimeRefresh,
  type RealtimeRefreshListener,
} from '@/lib/client/realtime-refresh'
import { invalidateSharedRead, sharedRead } from '@/lib/client/shared-read'
import type { RealtimeRefreshContext } from './useRealtimeData'
import type { DataChangeEvent } from '@/lib/websocket/events'

/** The key the conversations of the person are gathered under. */
const CONVERSATIONS_KEY = 'staff-chat:conversations'

/** The key the messages of one conversation are gathered under. */
function messagesKey(conversationId: string): string {
  return ['staff-chat', 'messages', conversationId].join(':')
}

/**
 * Merges the list of the server with the list on the screen.
 *
 * A message that arrived while the list was read is counted locally, and the
 * answer of the server may not know of it yet: the count of a conversation
 * never goes down because of a read that started before the message arrived.
 */
function mergeConversations(
  incoming: ChatConversation[],
  previous: ChatConversation[],
): ChatConversation[] {
  if (previous.length === 0) return incoming
  return incoming.map((conversation) => {
    const before = previous.find((item) => item.id === conversation.id)
    if (!before) return conversation
    const unreadCount = Math.max(conversation.unreadCount ?? 0, before.unreadCount ?? 0)
    return unreadCount === conversation.unreadCount ? conversation : { ...conversation, unreadCount }
  })
}

export function useStaffChat() {
  const store = useChatStore()
  const { status } = useWebSocket()
  const { data: session } = useSession()
  const currentUserId = session?.user?.id || ''
  const tenantId = session?.user?.tenantId ?? null
  const pollIntervalRef = useRef<NodeJS.Timeout | null>(null)
  const failCountRef = useRef(0)
  const storeRef = useRef(store)
  /**
   * The person and the company of the session. A read that was started for
   * another one may not write its answer in the store.
   */
  const identityRef = useRef('')
  useEffect(() => {
    storeRef.current = store
    // The identity of the session as it is now: a read that was started for
    // another one may not write its answer in the store.
    identityRef.current = [currentUserId, tenantId ?? ''].join('::')
  })

  // Fetch conversations list. Every read but the one of the mount wants the
  // list as it is now: a conversation may have been created since.
  const fetchConversations = useCallback(async (context?: RealtimeRefreshContext) => {
    const identity = [currentUserId, tenantId ?? ''].join('::')
    const result = await sharedRead<{ data?: ChatConversation[] }>(
      { userId: currentUserId, tenantId },
      '/api/chat/conversations',
      { fresh: context?.fresh ?? true, since: context?.since },
    )
    // The session changed while the read was on its way: the answer belongs
    // to the other person and may not be shown.
    if (identityRef.current !== identity) return
    if (!result.ok || !result.data) return
    const previous = useChatStore.getState().conversations
    useChatStore.getState().setConversations(mergeConversations(result.data.data || [], previous))
  }, [currentUserId, tenantId])

  // Fetch messages for active conversation
  const fetchMessages = useCallback(async (
    conversationId: string,
    before?: string,
    context?: RealtimeRefreshContext,
  ) => {
    const identity = [currentUserId, tenantId ?? ''].join('::')
    storeRef.current.setMessagesLoading(true)
    const params = new URLSearchParams({ limit: '50' })
    if (before) params.set('before', before)
    const result = await sharedRead<{ messages?: ChatMessage[]; hasMore: boolean }>(
      { userId: currentUserId, tenantId },
      `/api/chat/conversations/${conversationId}/messages?${params}`,
      { fresh: context?.fresh ?? true, since: context?.since },
    )
    // The session changed while the read was on its way: the answer belongs
    // to the other person and may not be shown.
    if (identityRef.current !== identity) {
      // The loading of the old session may not stay on the screen.
      storeRef.current.setMessagesLoading(false)
      return null
    }
    // The person opened another conversation while the read was on its way:
    // the answer belongs to the conversation that was read, and the messages
    // of the conversation on the screen may not be replaced by them.
    const isActive = useChatStore.getState().activeConversationId === conversationId
    if (result.ok && result.data && isActive) {
      if (before) {
        storeRef.current.prependMessages(result.data.messages || [])
      } else {
        storeRef.current.setMessages(result.data.messages || [])
      }
    }
    if (isActive) storeRef.current.setMessagesLoading(false)
    return result.ok && isActive ? result.data : null
  }, [currentUserId, tenantId])

  // Send message
  const sendMessage = useCallback(async (conversationId: string, content: string): Promise<ChatMessage | null> => {
    try {
      const res = await fetch(`/api/chat/conversations/${conversationId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
      })
      if (res.ok) {
        const msg = await res.json()
        storeRef.current.addMessage(msg)
        storeRef.current.updateConversationPreview(
          conversationId,
          content.slice(0, 100),
          msg.senderName,
          msg.createdAt
        )
        return msg
      }
    } catch {
      // silent fail
    }
    return null
  }, [])

  // Mark conversation as read
  const markAsRead = useCallback(async (conversationId: string) => {
    storeRef.current.markConversationRead(conversationId)
    try {
      await fetch(`/api/chat/conversations/${conversationId}/read`, { method: 'POST' })
    } catch {
      // silent fail
    }
  }, [])

  // Fetch unread count with backoff on failure
  const fetchUnreadCount = useCallback(async () => {
    try {
      const res = await fetch('/api/chat/unread')
      if (res.ok) {
        const data = await res.json()
        storeRef.current.setTotalUnreadCount(data.unreadCount || 0)
        failCountRef.current = 0
      } else {
        failCountRef.current++
      }
    } catch {
      failCountRef.current++
    }
  }, [])

  // Create conversation
  const createConversation = useCallback(async (
    type: 'direct' | 'group',
    participantIds: string[],
    name?: string,
    description?: string,
    avatarColor?: string
  ) => {
    try {
      const res = await fetch('/api/chat/conversations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, participantIds, name, description, avatarColor }),
      })
      if (res.ok) {
        const data = await res.json()
        // The list changed: the answer that was read before may not be served.
        invalidateSharedRead('/api/chat/conversations')
        await fetchConversations({ source: 'manual', fresh: true, since: Date.now() })
        return data
      }
    } catch {
      // silent fail
    }
    return null
  }, [fetchConversations])

  // The listeners of the coalescer: one for the conversations, one for the
  // messages of every conversation.
  const conversationsListener = useCallback<RealtimeRefreshListener>(({ fresh, since }) => {
    void fetchConversations({ source: 'event', fresh, since })
  }, [fetchConversations])

  const messageListenersRef = useRef(new Map<string, RealtimeRefreshListener>())

  const messageListener = useCallback((conversationId: string): RealtimeRefreshListener => {
    const listeners = messageListenersRef.current
    let listener = listeners.get(conversationId)
    if (!listener) {
      listener = ({ fresh, since }) => {
        void fetchMessages(conversationId, undefined, { source: 'event', fresh, since })
          .finally(() => {
            // The listener of a conversation is not kept after its read: the
            // next event of the conversation asks for a new one, so the map
            // does not grow with every conversation of the session.
            if (listeners.get(conversationId) === listener) listeners.delete(conversationId)
          })
      }
      listeners.set(conversationId, listener)
    }
    return listener
  }, [fetchMessages])

  // Listen for real-time chat events via WebSocket
  const handleChatEvent = useCallback((event: DataChangeEvent) => {
    const s = storeRef.current
    const data = event.data as { conversationId?: string; senderId?: string; senderName?: string; preview?: string; type?: string } | undefined

    // Ignore events from self (we already update local state on send)
    if (data?.senderId === currentUserId) return

    if (event.action === 'created' && data?.conversationId) {
      // New message received - refresh messages if viewing this conversation.
      // The messages of one conversation are read once for a burst of events.
      if (s.activeConversationId === data.conversationId) {
        scheduleRealtimeRefresh(
          messagesKey(data.conversationId),
          messageListener(data.conversationId),
          Date.now(),
        )
      }

      // Update conversation preview and unread count
      if (data.preview && data.senderName) {
        s.updateConversationPreview(
          data.conversationId,
          data.preview,
          data.senderName,
          new Date().toISOString()
        )
      }

      // Increment unread if not viewing this conversation. Every message
      // counts, even when the reads are gathered.
      if (s.activeConversationId !== data.conversationId || !s.widgetOpen) {
        s.incrementUnread(data.conversationId)
      }

      // If it's a new conversation we don't have, refresh the list
      if (data.type === 'new-conversation') {
        scheduleRealtimeRefresh(CONVERSATIONS_KEY, conversationsListener, Date.now())
      }
    } else if (event.action === 'updated') {
      // Conversation updated (participants changed, etc.)
      scheduleRealtimeRefresh(CONVERSATIONS_KEY, conversationsListener, Date.now())
    }
  }, [conversationsListener, currentUserId, messageListener])

  useDataChange('staff-chat', handleChatEvent, [handleChatEvent])

  // A surface that is gone does not read anything any more.
  useEffect(() => {
    const messageListeners = messageListenersRef.current
    return () => {
      cancelRealtimeRefresh(CONVERSATIONS_KEY, conversationsListener)
      for (const [conversationId, listener] of messageListeners) {
        cancelRealtimeRefresh(messagesKey(conversationId), listener)
      }
      messageListeners.clear()
    }
  }, [conversationsListener])

  // Poll unread count with exponential backoff on failure
  useEffect(() => {
    let cancelled = false

    const schedulePoll = () => {
      if (cancelled) return
      // Back off: 30s, 60s, 120s, max 5min on consecutive failures
      const delay = Math.min(30000 * Math.pow(2, failCountRef.current), 300000)
      pollIntervalRef.current = setTimeout(() => {
        if (cancelled || document.hidden) {
          schedulePoll()
          return
        }
        fetchUnreadCount().then(schedulePoll)
      }, delay)
    }

    fetchUnreadCount().then(schedulePoll)

    // Resume polling when tab becomes visible again
    const handleVisibility = () => {
      if (!document.hidden && failCountRef.current === 0) {
        fetchUnreadCount()
      }
    }
    document.addEventListener('visibilitychange', handleVisibility)

    return () => {
      cancelled = true
      if (pollIntervalRef.current) clearTimeout(pollIntervalRef.current)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [fetchUnreadCount])

  // Initial fetch of conversations. The mount may be served from the short
  // cache: the list was read a moment ago.
  useEffect(() => {
    fetchConversations({ source: 'mount', fresh: false })
  }, [fetchConversations])

  return {
    ...store,
    fetchConversations,
    fetchMessages,
    sendMessage,
    markAsRead,
    fetchUnreadCount,
    createConversation,
    isConnected: status === 'connected',
  }
}
