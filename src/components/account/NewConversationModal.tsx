'use client'

import { useState } from 'react'
import { X, Loader2, Send } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'

interface NewConversationModalProps {
  isOpen: boolean
  onClose: () => void
  onCreated: () => void
}

/** The categories and the priorities the server understands. */
const CATEGORY_CODES = ['general', 'billing', 'technical', 'account'] as const
const PRIORITY_CODES = ['low', 'normal', 'high', 'urgent'] as const

export function NewConversationModal({ isOpen, onClose, onCreated }: NewConversationModalProps) {
  const router = useRouter()
  const t = useTranslations('account')
  const tCommon = useTranslations('common')
  const tUi = useTranslations('ui')
  const [subject, setSubject] = useState('')
  const [category, setCategory] = useState('general')
  const [priority, setPriority] = useState('normal')
  const [message, setMessage] = useState('')
  const [sending, setSending] = useState(false)

  // The caption of a code, or the code itself when it is unknown.
  const categoryLabels: Partial<Record<string, string>> = {
    general: t('messages.conversation.categories.general'),
    billing: t('messages.conversation.categories.billing'),
    technical: t('messages.conversation.categories.technical'),
    account: t('messages.conversation.categories.account'),
  }
  const priorityLabels: Partial<Record<string, string>> = {
    low: t('messages.conversation.priorities.low'),
    normal: t('messages.conversation.priorities.normal'),
    high: t('messages.conversation.priorities.high'),
    urgent: t('messages.conversation.priorities.urgent'),
  }

  if (!isOpen) return null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!subject.trim() || !message.trim()) return

    setSending(true)
    try {
      const res = await fetch('/api/account/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subject, category, priority, message }),
      })

      if (res.ok) {
        const data = await res.json()
        setSubject('')
        setCategory('general')
        setPriority('normal')
        setMessage('')
        onCreated()
        router.push(`/account/messages/${data.conversation.id}`)
      } else {
        const err = await res.json()
        alert(err.error || t('messages.conversation.sendFailed'))
      }
    } catch {
      alert(t('messages.conversation.sendFailed'))
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-black/50 dark:bg-black/70 flex items-center justify-center z-50" onClick={onClose}>
      <div
        className="bg-white dark:bg-gray-800 rounded-md p-6 max-w-lg w-full mx-4 max-h-[90dvh] overflow-y-auto"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-6">
          <h3 className="font-semibold text-gray-900 dark:text-white text-lg">{t('messages.conversation.title')}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={tUi('dialog.closeDialog')}
            className="flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-2 hover:bg-gray-100 dark:hover:bg-gray-700 rounded"
          >
            <X className="w-5 h-5 text-gray-500 dark:text-gray-400" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{t('messages.conversation.subject')}</label>
            <input
              type="text"
              value={subject}
              onChange={e => setSubject(e.target.value)}
              placeholder={t('messages.conversation.subjectPlaceholder')}
              required
              className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded dark:bg-gray-700 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{t('messages.conversation.category')}</label>
              <select
                value={category}
                onChange={e => setCategory(e.target.value)}
                className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded dark:bg-gray-700 dark:text-white"
              >
                {CATEGORY_CODES.map((code) => (
                  <option key={code} value={code}>{categoryLabels[code] ?? code}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{t('messages.conversation.priority')}</label>
              <select
                value={priority}
                onChange={e => setPriority(e.target.value)}
                className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded dark:bg-gray-700 dark:text-white"
              >
                {PRIORITY_CODES.map((code) => (
                  <option key={code} value={code}>{priorityLabels[code] ?? code}</option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{t('messages.conversation.message')}</label>
            <textarea
              value={message}
              onChange={e => setMessage(e.target.value)}
              rows={4}
              placeholder={t('messages.conversation.messagePlaceholder')}
              required
              className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded dark:bg-gray-700 dark:text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            />
          </div>

          <div className="flex gap-3 pt-2">
            <button
              type="submit"
              disabled={sending || !subject.trim() || !message.trim()}
              className="flex-1 flex items-center justify-center gap-2 min-h-[44px] xl:min-h-0 px-4 py-2.5 bg-gray-900 dark:bg-white text-white dark:text-gray-900 rounded hover:bg-gray-800 dark:hover:bg-gray-100 disabled:opacity-50 font-medium"
            >
              {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4 rtl:-scale-x-100" />}
              {t('messages.conversation.send')}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] xl:min-h-0 px-4 py-2.5 text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded hover:bg-gray-50 dark:hover:bg-gray-700"
            >
              {tCommon('cancel')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
