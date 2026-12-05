'use client'

import { ChatConversation } from '@/lib/stores/chat-store'
import { Users, Search } from 'lucide-react'
import { useState, useMemo } from 'react'

function formatRelativeTime(date: string | null) {
  if (!date) return ''
  const d = new Date(date)
  const now = new Date()
  const diff = now.getTime() - d.getTime()
  if (diff < 60000) return 'now'
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m`
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h`
  if (diff < 604800000) return `${Math.floor(diff / 86400000)}d`
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

function getInitials(name: string | null) {
  if (!name) return '?'
  return name.split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2)
}

const GROUP_COLORS: Record<string, string> = {
  blue: 'bg-pp-primary',
  green: 'bg-pp-success',
  purple: 'bg-pp-accent',
  orange: 'bg-pp-warning',
  pink: 'bg-pp-accent',
  teal: 'bg-pp-info',
  red: 'bg-pp-danger',
  indigo: 'bg-pp-primary',
}

interface ConversationListProps {
  conversations: ChatConversation[]
  activeId: string | null
  currentUserId: string
  onSelect: (id: string) => void
  compact?: boolean
  showSearch?: boolean
}

export function ConversationList({
  conversations,
  activeId,
  currentUserId,
  onSelect,
  compact = false,
  showSearch = true,
}: ConversationListProps) {
  const [search, setSearch] = useState('')

  const filtered = useMemo(() => {
    if (!search.trim()) return conversations
    const q = search.toLowerCase()
    return conversations.filter(c =>
      c.name?.toLowerCase().includes(q) ||
      c.lastMessagePreview?.toLowerCase().includes(q) ||
      c.participants.some(p => p.name?.toLowerCase().includes(q))
    )
  }, [conversations, search])

  return (
    <div className="flex flex-col h-full">
      {showSearch && (
        <div className="px-3 py-2 border-b border-pp-border">
          <div className="relative">
            <Search className="absolute start-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-pp-fg-muted" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search chats..."
              className="w-full ps-8 pe-3 py-1.5 text-sm border border-pp-border rounded focus:ring-1 focus:ring-pp-ring focus:border-transparent"
            />
          </div>
        </div>
      )}
      <div className="flex-1 overflow-y-auto">
        {filtered.length === 0 ? (
          <div className="text-center py-8 text-pp-fg-muted text-sm">
            {search ? 'No chats found' : 'No conversations yet'}
          </div>
        ) : (
          filtered.map(convo => {
            const isActive = convo.id === activeId
            const otherParticipant = convo.type === 'direct'
              ? convo.participants.find(p => p.userId !== currentUserId)
              : null

            return (
              <button
                key={convo.id}
                onClick={() => onSelect(convo.id)}
                className={`w-full flex items-start gap-3 px-3 py-2.5 text-start transition-colors ${
                  isActive
                    ? 'bg-pp-info-soft'
                    : 'hover:bg-pp-surface-2'
                }`}
              >
                {/* Avatar */}
                <div className={`shrink-0 w-10 h-10 rounded-full flex items-center justify-center text-pp-primary-fg text-sm font-medium ${
                  convo.type === 'group'
                    ? (GROUP_COLORS[convo.avatarColor || 'blue'] || 'bg-pp-primary')
                    : 'bg-pp-border-strong'
                }`}>
                  {convo.type === 'group'
                    ? <Users className="w-5 h-5" />
                    : getInitials(otherParticipant?.name || convo.name)
                  }
                </div>

                {/* Content */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between">
                    <span className={`text-sm truncate ${
                      convo.unreadCount > 0
                        ? 'font-semibold text-pp-fg'
                        : 'font-medium text-pp-fg-soft'
                    }`}>
                      {convo.name}
                    </span>
                    <span className="text-[11px] text-pp-fg-muted shrink-0 ms-2">
                      {formatRelativeTime(convo.lastMessageAt)}
                    </span>
                  </div>
                  {!compact && (
                    <div className="flex items-center justify-between mt-0.5">
                      <p className={`text-xs truncate ${
                        convo.unreadCount > 0
                          ? 'text-pp-fg-soft'
                          : 'text-pp-fg-muted'
                      }`}>
                        {convo.lastMessagePreview
                          ? `${convo.lastMessageSenderName ? convo.lastMessageSenderName.split(' ')[0] + ': ' : ''}${convo.lastMessagePreview}`
                          : 'No messages yet'
                        }
                      </p>
                      {convo.unreadCount > 0 && (
                        <span className="ms-2 shrink-0 inline-flex items-center justify-center w-5 h-5 text-[10px] font-bold text-pp-primary-fg bg-pp-primary rounded-full">
                          {convo.unreadCount > 9 ? '9+' : convo.unreadCount}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </button>
            )
          })
        )}
      </div>
    </div>
  )
}
