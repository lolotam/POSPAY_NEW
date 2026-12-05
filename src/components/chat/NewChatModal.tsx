'use client'

import { useState, useEffect } from 'react'
import { X, Loader2, MessageCircle, Users, Search } from 'lucide-react'

interface StaffUser {
  id: string
  fullName: string | null
  email: string
  role: string
}

const GROUP_COLORS = [
  { value: 'blue', label: 'Blue', class: 'bg-pp-primary' },
  { value: 'green', label: 'Green', class: 'bg-pp-success' },
  { value: 'purple', label: 'Purple', class: 'bg-pp-accent' },
  { value: 'orange', label: 'Orange', class: 'bg-pp-warning' },
  { value: 'pink', label: 'Pink', class: 'bg-pp-accent' },
  { value: 'teal', label: 'Teal', class: 'bg-pp-info' },
  { value: 'red', label: 'Red', class: 'bg-pp-danger' },
  { value: 'indigo', label: 'Indigo', class: 'bg-pp-primary' },
]

interface NewChatModalProps {
  isOpen: boolean
  onClose: () => void
  onCreated: (conversationId: string) => void
  currentUserId: string
}

export function NewChatModal({ isOpen, onClose, onCreated, currentUserId }: NewChatModalProps) {
  const [type, setType] = useState<'direct' | 'group'>('direct')
  const [staffUsers, setStaffUsers] = useState<StaffUser[]>([])
  const [search, setSearch] = useState('')
  const [selectedUsers, setSelectedUsers] = useState<StaffUser[]>([])
  const [groupName, setGroupName] = useState('')
  const [groupColor, setGroupColor] = useState('blue')
  const [creating, setCreating] = useState(false)
  const [loadingUsers, setLoadingUsers] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!isOpen) return
    setType('direct')
    setSearch('')
    setSelectedUsers([])
    setGroupName('')
    setGroupColor('blue')
    fetchStaff()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen])

  const fetchStaff = async () => {
    setLoadingUsers(true)
    try {
      const res = await fetch('/api/users?all=true')
      if (res.ok) {
        const data = await res.json()
        const list = (Array.isArray(data) ? data : data.data || []) as StaffUser[]
        setStaffUsers(list.filter((u: StaffUser) => u.id !== currentUserId))
      }
    } catch {
      // silent
    } finally {
      setLoadingUsers(false)
    }
  }

  const filteredUsers = staffUsers.filter(u => {
    if (!search.trim()) return true
    const q = search.toLowerCase()
    return (u.fullName?.toLowerCase().includes(q) || u.email.toLowerCase().includes(q))
  })

  const toggleUser = (user: StaffUser) => {
    if (type === 'direct') {
      setSelectedUsers([user])
    } else {
      setSelectedUsers(prev =>
        prev.find(u => u.id === user.id)
          ? prev.filter(u => u.id !== user.id)
          : [...prev, user]
      )
    }
  }

  const handleCreate = async () => {
    if (selectedUsers.length === 0) return
    if (type === 'group' && !groupName.trim()) return

    setCreating(true)
    setError('')
    try {
      const res = await fetch('/api/chat/conversations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type,
          participantIds: selectedUsers.map(u => u.id),
          name: type === 'group' ? groupName.trim() : undefined,
          avatarColor: type === 'group' ? groupColor : undefined,
        }),
      })
      if (res.ok) {
        const data = await res.json()
        onCreated(data.conversationId)
        onClose()
      } else {
        const err = await res.json().catch(() => ({}))
        setError(err.error || 'Failed to create conversation')
      }
    } catch {
      setError('Failed to create conversation')
    } finally {
      setCreating(false)
    }
  }

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 bg-[var(--pp-overlay)] flex items-center justify-center z-[60]" onClick={onClose}>
      <div className="bg-pp-surface rounded-md w-full max-w-md mx-4 max-h-[80dvh] flex flex-col" onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-pp-border">
          <h3 className="font-semibold text-pp-fg">New Chat</h3>
          <button onClick={onClose} className="p-1.5 hover:bg-pp-surface-2 rounded">
            <X className="w-4 h-4 text-pp-fg-muted" />
          </button>
        </div>

        {/* Type toggle */}
        <div className="flex px-4 pt-3 gap-2">
          <button
            onClick={() => { setType('direct'); setSelectedUsers([]) }}
            className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-sm font-medium rounded transition-colors ${
              type === 'direct'
                ? 'bg-pp-info-soft text-pp-primary'
                : 'text-pp-fg-muted hover:bg-pp-surface-2'
            }`}
          >
            <MessageCircle className="w-4 h-4" /> Direct Message
          </button>
          <button
            onClick={() => { setType('group'); setSelectedUsers([]) }}
            className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-sm font-medium rounded transition-colors ${
              type === 'group'
                ? 'bg-pp-info-soft text-pp-primary'
                : 'text-pp-fg-muted hover:bg-pp-surface-2'
            }`}
          >
            <Users className="w-4 h-4" /> Group Chat
          </button>
        </div>

        {/* Group name + color */}
        {type === 'group' && (
          <div className="px-4 pt-3 space-y-2">
            <input
              type="text"
              value={groupName}
              onChange={e => setGroupName(e.target.value)}
              placeholder="Group name..."
              className="w-full px-3 py-2 text-sm border border-pp-border rounded focus:ring-1 focus:ring-pp-ring"
            />
            <div className="flex items-center gap-2">
              <span className="text-xs text-pp-fg-muted">Color:</span>
              {GROUP_COLORS.map(c => (
                <button
                  key={c.value}
                  onClick={() => setGroupColor(c.value)}
                  className={`w-6 h-6 rounded-full ${c.class} ${groupColor === c.value ? 'ring-2 ring-offset-2 ring-pp-ring' : ''}`}
                />
              ))}
            </div>
          </div>
        )}

        {/* Selected users */}
        {selectedUsers.length > 0 && (
          <div className="px-4 pt-2 flex flex-wrap gap-1">
            {selectedUsers.map(u => (
              <span key={u.id} className="inline-flex items-center gap-1 px-2 py-0.5 bg-pp-info-soft text-pp-primary text-xs rounded-full">
                {u.fullName || u.email}
                <button onClick={() => toggleUser(u)} className="hover:text-pp-info">
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        {/* Search */}
        <div className="px-4 pt-3">
          <div className="relative">
            <Search className="absolute start-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-pp-fg-muted" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search staff..."
              className="w-full ps-8 pe-3 py-2 text-sm border border-pp-border rounded focus:ring-1 focus:ring-pp-ring"
            />
          </div>
        </div>

        {/* User list */}
        <div className="flex-1 overflow-y-auto px-4 py-2 space-y-0.5 min-h-0 max-h-60">
          {loadingUsers ? (
            <div className="flex items-center justify-center py-6">
              <Loader2 className="w-5 h-5 animate-spin text-pp-fg-muted" />
            </div>
          ) : (
            filteredUsers.map(user => {
              const isSelected = selectedUsers.some(u => u.id === user.id)
              return (
                <button
                  key={user.id}
                  onClick={() => toggleUser(user)}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded transition-colors ${
                    isSelected
                      ? 'bg-pp-info-soft'
                      : 'hover:bg-pp-surface-2'
                  }`}
                >
                  <div className="w-8 h-8 rounded-full bg-pp-surface-3 flex items-center justify-center text-xs font-medium text-pp-fg-soft">
                    {(user.fullName || user.email)[0].toUpperCase()}
                  </div>
                  <div className="flex-1 text-start min-w-0">
                    <p className="text-sm font-medium text-pp-fg truncate">
                      {user.fullName || user.email}
                    </p>
                    <p className="text-xs text-pp-fg-muted capitalize">{user.role}</p>
                  </div>
                  {isSelected && (
                    <div className="w-5 h-5 rounded-full bg-pp-primary flex items-center justify-center">
                      <svg className="w-3 h-3 text-pp-primary-fg" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                      </svg>
                    </div>
                  )}
                </button>
              )
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-pp-border">
          {error && (
            <p className="text-sm text-pp-danger mb-2">{error}</p>
          )}
          <button
            onClick={handleCreate}
            disabled={creating || selectedUsers.length === 0 || (type === 'group' && !groupName.trim())}
            className="w-full py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
          >
            {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
            {type === 'direct' ? 'Start Conversation' : 'Create Group'}
          </button>
        </div>
      </div>
    </div>
  )
}
