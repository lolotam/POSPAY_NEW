'use client'

import { useTranslations } from 'next-intl'
import { ChatConversation } from '@/lib/stores/chat-store'
import { Users, Search } from 'lucide-react'
import { useState, useMemo } from 'react'
import { Input } from '@/components/ui/input'
import { useFormatting } from '@/hooks/useFormatting'
import { useListReferenceTime } from '@/hooks/useListReferenceTime'

function getInitials(name: string | null) {
  if (!name) return '?'
  return name.split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2)
}

// User-picked group avatar data colours, not theme tokens. fg keeps the icon readable on each.
export const GROUP_COLORS = [
  { value: 'blue', label: 'Blue', hex: '#3b82f6', fg: '#ffffff' },
  { value: 'green', label: 'Green', hex: '#22c55e', fg: '#111827' },
  { value: 'purple', label: 'Purple', hex: '#a855f7', fg: '#ffffff' },
  { value: 'orange', label: 'Orange', hex: '#f97316', fg: '#111827' },
  { value: 'pink', label: 'Pink', hex: '#ec4899', fg: '#ffffff' },
  { value: 'teal', label: 'Teal', hex: '#14b8a6', fg: '#111827' },
  { value: 'red', label: 'Red', hex: '#ef4444', fg: '#ffffff' },
  { value: 'indigo', label: 'Indigo', hex: '#6366f1', fg: '#ffffff' },
] as const

export const GROUP_COLOR_HEX: Record<string, string> = Object.fromEntries(
  GROUP_COLORS.map(c => [c.value, c.hex])
)

export const GROUP_COLOR_FG: Record<string, string> = Object.fromEntries(
  GROUP_COLORS.map(c => [c.value, c.fg])
)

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
  // The formatting of the screen: every conversation of the list is
  // measured from the clock of the screen, so the list never shows two
  // different distances.
  const t = useTranslations('layout.staffChat')
  const formatting = useFormatting()
  const referenceTime = useListReferenceTime(conversations)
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
    <div className="flex flex-col flex-1 min-h-0 h-full">
      {showSearch && (
        <div className="px-3 py-2 border-b border-pp-border">
          <div className="relative">
            <Search className="absolute start-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-pp-fg-muted pointer-events-none" />
            <Input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={t('search')}
              aria-label={t('search')}
              className="ps-8"
            />
          </div>
        </div>
      )}
      <div className="flex-1 overflow-y-auto">
        {filtered.length === 0 ? (
          <div className="text-center py-8 text-pp-fg-muted text-sm">
            {t(search ? 'noMatches' : 'empty')}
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
                type="button"
                onClick={() => onSelect(convo.id)}
                className={`w-full min-h-[44px] xl:min-h-0 flex items-start gap-3 px-3 py-2.5 text-start transition-colors ${
                  isActive
                    ? 'bg-pp-info-soft'
                    : 'hover:bg-pp-surface-2'
                }`}
              >
                {/* Avatar */}
                <div
                  className={`shrink-0 w-10 h-10 rounded-full flex items-center justify-center text-sm font-medium ${
                    convo.type === 'group'
                      ? ''
                      : 'bg-pp-surface-3 text-pp-fg'
                  }`}
                  style={
                    convo.type === 'group'
                      ? { backgroundColor: GROUP_COLOR_HEX[convo.avatarColor || 'blue'] || GROUP_COLOR_HEX.blue, color: GROUP_COLOR_FG[convo.avatarColor || 'blue'] || GROUP_COLOR_FG.blue }
                      : undefined
                  }
                >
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
                      {convo.lastMessageAt
                        ? formatting.formatRelativeTime(
                            convo.lastMessageAt,
                            referenceTime,
                          )
                        : ''}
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
                          : t('noMessages')
                        }
                      </p>
                      {convo.unreadCount > 0 && (
                        <span className="ms-2 shrink-0 inline-flex items-center justify-center w-5 h-5 text-[10px] font-bold text-pp-primary-fg bg-pp-primary rounded-full">
                          {convo.unreadCount > 9 ? `${formatting.formatCount(9)}+` : formatting.formatCount(convo.unreadCount)}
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
