'use client'

import { useTranslations } from 'next-intl'
import { useState, useEffect } from 'react'
import { X, Loader2, MessageCircle, Users, Search } from 'lucide-react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { GROUP_COLORS } from './ConversationList'

// The staff directory answers the id, the name and the role only.
interface StaffUser {
  id: string
  name: string
  role: string
}

interface NewChatModalProps {
  isOpen: boolean
  onClose: () => void
  onCreated: (conversationId: string) => void
  currentUserId: string
}

export function NewChatModal({ isOpen, onClose, onCreated, currentUserId }: NewChatModalProps) {
  const t = useTranslations('layout')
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
      const res = await fetch('/api/users/directory')
      if (res.ok) {
        const data = await res.json()
        const list = (Array.isArray(data) ? data : []) as StaffUser[]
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
    return u.name.toLowerCase().includes(q)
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
    if (!isOpen) return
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
        setError(err.error || t('newChatModal.failed'))
      }
    } catch {
      setError(t('newChatModal.failed'))
    } finally {
      setCreating(false)
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={t('newChatModal.title')}
      size="sm"
      closeOnBackdrop={true}
      footer={
        <div>
          {error && (
            <p className="text-sm text-pp-danger mb-2">{error}</p>
          )}
          <Button
            type="button"
            onClick={() => { if (isOpen) handleCreate() }}
            disabled={!isOpen || creating || selectedUsers.length === 0 || (type === 'group' && !groupName.trim())}
            className="w-full h-auto min-h-[44px] xl:min-h-0 gap-2"
          >
            {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
            {type === 'direct' ? t('newChatModal.start') : t('newChatModal.create')}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        {/* Type toggle */}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => { setType('direct'); setSelectedUsers([]) }}
            className={`flex-1 min-h-[44px] xl:min-h-0 flex items-center justify-center gap-1.5 py-2 text-sm font-medium rounded transition-colors ${
              type === 'direct'
                ? 'bg-pp-info-soft text-pp-primary'
                : 'text-pp-fg-muted hover:bg-pp-surface-2'
            }`}
          >
            <MessageCircle className="w-4 h-4" /> {t('newChatModal.direct')}
          </button>
          <button
            type="button"
            onClick={() => { setType('group'); setSelectedUsers([]) }}
            className={`flex-1 min-h-[44px] xl:min-h-0 flex items-center justify-center gap-1.5 py-2 text-sm font-medium rounded transition-colors ${
              type === 'group'
                ? 'bg-pp-info-soft text-pp-primary'
                : 'text-pp-fg-muted hover:bg-pp-surface-2'
            }`}
          >
            <Users className="w-4 h-4" /> {t('newChatModal.group')}
          </button>
        </div>

        {/* Group name + color */}
        {type === 'group' && (
          <div className="space-y-2">
            <Input
              type="text"
              value={groupName}
              onChange={e => setGroupName(e.target.value)}
              placeholder={t('newChatModal.groupName')}
            />
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-pp-fg-muted me-1">{t('newChatModal.color')}</span>
              {GROUP_COLORS.map(c => (
                <button
                  key={c.value}
                  type="button"
                  onClick={() => setGroupColor(c.value)}
                  aria-label={t(`newChatModal.colors.${c.value}`)}
                  className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 flex items-center justify-center rounded-full"
                >
                  <span
                    className={`w-6 h-6 rounded-full ${groupColor === c.value ? 'ring-2 ring-offset-2 ring-pp-ring' : ''}`}
                    style={{ backgroundColor: c.hex }}
                  />
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Selected users */}
        {selectedUsers.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {selectedUsers.map(u => (
              <span key={u.id} className="inline-flex items-center gap-1 ps-2 pe-1 py-0.5 bg-pp-info-soft text-pp-primary text-xs rounded-full">
                {u.name}
                <button
                  type="button"
                  onClick={() => toggleUser(u)}
                  aria-label={t('newChatModal.remove', { name: u.name })}
                  className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center hover:text-pp-info"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        {/* Search */}
        <div className="relative">
          <Search className="absolute start-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-pp-fg-muted pointer-events-none" />
          <Input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder={t('newChatModal.search')}
            className="ps-8"
          />
        </div>

        {/* User list */}
        <div className="overflow-y-auto space-y-0.5 max-h-60">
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
                  type="button"
                  onClick={() => toggleUser(user)}
                  className={`w-full min-h-[44px] xl:min-h-0 flex items-center gap-3 px-3 py-2 rounded transition-colors ${
                    isSelected
                      ? 'bg-pp-info-soft'
                      : 'hover:bg-pp-surface-2'
                  }`}
                >
                  <div className="w-8 h-8 rounded-full bg-pp-surface-3 flex items-center justify-center text-xs font-medium text-pp-fg-soft shrink-0">
                    {(user.name || '?')[0].toUpperCase()}
                  </div>
                  <div className="flex-1 text-start min-w-0">
                    <p className="text-sm font-medium text-pp-fg truncate">
                      {user.name}
                    </p>
                    <p className="text-xs text-pp-fg-muted capitalize">{user.role}</p>
                  </div>
                  {isSelected && (
                    <div className="w-5 h-5 rounded-full bg-pp-primary flex items-center justify-center shrink-0">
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
      </div>
    </Modal>
  )
}
