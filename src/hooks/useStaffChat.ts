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
import {
  invalidateSharedRead,
  sharedRead,
  type SharedReadResult,
} from '@/lib/client/shared-read'
import { useMyScope } from './useMyScope'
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
 * The count of a conversation that was raised on the screen is kept only
 * while the read is older than the raise: a read that started after the
 * message arrived carries the count of the server, and the server is the
 * authority (the person may have read the conversation in another tab, and
 * the count of the screen may not stay higher than the count of the server
 * forever).
 */
function mergeConversations(
  incoming: ChatConversation[],
  previous: ChatConversation[],
  readStartedAt: number,
): ChatConversation[] {
  if (previous.length === 0) return incoming
  return incoming.map((conversation) => {
    const before = previous.find((item) => item.id === conversation.id)
    if (!before) return conversation
    // The count on the screen was not raised here: the server is the only
    // source of it.
    const raisedAt = before.localUnreadAt
    if (raisedAt === undefined) return conversation
    // The read started after the message arrived: the server knows the count.
    if (readStartedAt >= raisedAt) return conversation
    // The raise is newer than the read: the answer of the server may not know
    // of it yet, so the count of the screen stays.
    const unreadCount = Math.max(conversation.unreadCount ?? 0, before.unreadCount ?? 0)
    return { ...conversation, unreadCount, localUnreadAt: raisedAt }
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
   * The scope of the person: a refresh of the list that was cancelled by a
   * change of the scope is asked once more when the new scope is known.
   */
  const { scope } = useMyScope({ userId: currentUserId, tenantId })
  const scopeRef = useRef(scope)
  useEffect(() => { scopeRef.current = scope }, [scope])
  /**
   * True while the surface is mounted.
   *
   * A read that was cancelled by a change of the scope is asked once more
   * when the new scope is known: a surface that is gone may not start
   * that read.
   */
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  /** True while a refresh of the list waits for the new scope. */
  const waitingForScopeRef = useRef(false)
  /**
   * The reads of the messages that hold the loading of the store, per
   * conversation.
   *
   * The flag belongs to the conversation on the screen: a read of another
   * conversation may not leave it on, and a read that was skipped may not
   * leave it on either.
   */
  const pendingMessagesRef = useRef(new Map<string, number>())
  /**
   * The refreshes of the messages of a conversation that were asked for and
   * did not answer yet.
   *
   * A listener stays in the map while a refresh of it waits, so the cleanup
   * of the surface finds the window of a second event of the same
   * conversation and no read starts after the surface is gone.
   */
  const pendingMessageRefreshesRef = useRef(new Map<string, number>())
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

  /**
   * Reads the list of the conversations of the person and writes it in the
   * store.
   *
   * The answer of a read that was superseded is not written: the list on the
   * screen stays the one of the read that is still the current one.
   */
  const readConversations = useCallback(async (
    context?: RealtimeRefreshContext,
  ): Promise<SharedReadResult<{ data?: ChatConversation[] }>> => {
    const identity = [currentUserId, tenantId ?? ''].join('::')
    const result = await sharedRead<{ data?: ChatConversation[] }>(
      { userId: currentUserId, tenantId },
      '/api/chat/conversations',
      { fresh: context?.fresh ?? true, since: context?.since },
    )
    // The session changed while the read was on its way: the answer belongs
    // to the other person and may not be shown.
    if (identityRef.current !== identity) return result
    if (result.ok && result.data) {
      const previous = useChatStore.getState().conversations
      useChatStore.getState().setConversations(
        mergeConversations(result.data.data || [], previous, result.startedAt),
      )
    }
    return result
  }, [currentUserId, tenantId])

  /**
   * Fetches the conversations list. Every read but the one of the mount
   * wants the list as it is now: a conversation may have been created since.
   *
   * A read that was cancelled by a change of the scope is asked once more
   * when the new scope is known: the list of the person under the new scope
   * may not be the list of the old one.
   */
  const fetchConversations = useCallback(async (context?: RealtimeRefreshContext) => {
    const result = await readConversations(context)
    if (result.ok || result.superseded !== 'context') return
    // The surface is gone: the read that follows the change of the scope
    // may not start any more.
    if (!mountedRef.current) return
    if (scopeRef.current) {
      // The new scope is known: the list is read again at once.
      void readConversations({ source: 'manual', fresh: true, since: Date.now() })
      return
    }
    // The new scope is not known yet: the refresh waits for it.
    waitingForScopeRef.current = true
  }, [readConversations])

  // A refresh of the list that was cancelled by a change of the scope is
  // asked once more as soon as the new scope is known.
  useEffect(() => {
    if (!waitingForScopeRef.current) return
    // The new scope is not known yet: the refresh waits for it.
    if (!scope) return
    waitingForScopeRef.current = false
    void fetchConversations({ source: 'manual', fresh: true, since: Date.now() })
  }, [scope, fetchConversations])

  /**
   * Gives the loading of the store back.
   *
   * The flag belongs to the conversation on the screen: a read of another
   * conversation, and a read that was skipped because the person opened
   * another one, may not leave it on.
   */
  const releaseMessagesLoading = useCallback((conversationId: string, held: boolean) => {
    if (!held) return
    const pending = pendingMessagesRef.current
    const left = (pending.get(conversationId) ?? 1) - 1
    if (left > 0) {
      pending.set(conversationId, left)
      return
    }
    pending.delete(conversationId)
    const activeId = useChatStore.getState().activeConversationId
    const activePending = activeId ? pending.get(activeId) ?? 0 : 0
    if (activePending === 0) storeRef.current.setMessagesLoading(false)
  }, [])

  // Fetch messages for active conversation
  const fetchMessages = useCallback(async (
    conversationId: string,
    before?: string,
    context?: RealtimeRefreshContext,
  ) => {
    const identity = [currentUserId, tenantId ?? ''].join('::')
    // The read holds the loading of the messages only while the conversation
    // is the one on the screen.
    const holdsLoading = useChatStore.getState().activeConversationId === conversationId
    if (holdsLoading) {
      const pending = pendingMessagesRef.current
      pending.set(conversationId, (pending.get(conversationId) ?? 0) + 1)
      storeRef.current.setMessagesLoading(true)
    }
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
      releaseMessagesLoading(conversationId, holdsLoading)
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
    // The read is over: the loading of the store follows the conversation on
    // the screen, even when the answer was skipped.
    releaseMessagesLoading(conversationId, holdsLoading)
    return result.ok && isActive ? result.data : null
  }, [currentUserId, tenantId, releaseMessagesLoading])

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
            // The refresh that was asked for is over. The listener of a
            // conversation is not kept after its last refresh: the next event
            // of the conversation asks for a new one, so the map does not grow
            // with every conversation of the session. A refresh that is still
            // waiting keeps the listener, so the cleanup of the surface finds
            // its window and no read starts after the surface is gone.
            const pending = pendingMessageRefreshesRef.current
            const left = (pending.get(conversationId) ?? 1) - 1
            if (left > 0) {
              pending.set(conversationId, left)
              return
            }
            pending.delete(conversationId)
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
        // The refresh is counted before it is asked for: the window of a
        // second event keeps the listener, so the cleanup of the surface
        // finds it.
        const pending = pendingMessageRefreshesRef.current
        pending.set(
          data.conversationId,
          (pending.get(data.conversationId) ?? 0) + 1,
        )
        scheduleRealtimeRefresh(
          messagesKey(data.conversationId),
          messageListener(data.conversationId),
          Date.now(),
          // The conversations of the person stay readable under a
          // narrowed scope, so the refresh is asked once more and not
          // dropped.
          { requiresCompanyScope: false },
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
        scheduleRealtimeRefresh(CONVERSATIONS_KEY, conversationsListener, Date.now(), {
          // The conversations of the person stay readable under a
          // narrowed scope, so the refresh is asked once more and not
          // dropped.
          requiresCompanyScope: false,
        })
      }
    } else if (event.action === 'updated') {
      // Conversation updated (participants changed, etc.)
      scheduleRealtimeRefresh(CONVERSATIONS_KEY, conversationsListener, Date.now(), {
        // The conversations of the person stay readable under a
        // narrowed scope, so the refresh is asked once more and not
        // dropped.
        requiresCompanyScope: false,
      })
    }
  }, [conversationsListener, currentUserId, messageListener])

  useDataChange('staff-chat', handleChatEvent, [handleChatEvent])

  // A surface that is gone does not read anything any more.
  useEffect(() => {
    const messageListeners = messageListenersRef.current
    const pendingRefreshes = pendingMessageRefreshesRef.current
    const pendingMessages = pendingMessagesRef.current
    return () => {
      cancelRealtimeRefresh(CONVERSATIONS_KEY, conversationsListener)
      // Every window of the messages is closed: the window of a second event
      // of a conversation is closed too, because the listener of a
      // conversation is kept while a refresh of it waits.
      for (const [conversationId, listener] of messageListeners) {
        cancelRealtimeRefresh(messagesKey(conversationId), listener)
      }
      messageListeners.clear()
      pendingRefreshes.clear()
      pendingMessages.clear()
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
