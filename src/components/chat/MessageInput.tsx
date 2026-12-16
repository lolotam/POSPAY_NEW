'use client'

import { useTranslations } from 'next-intl'
import { useState, useRef, useEffect } from 'react'
import { Send, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'

interface MessageInputProps {
  onSend: (content: string) => Promise<void>
  disabled?: boolean
  placeholder?: string
}

export function MessageInput({ onSend, disabled = false, placeholder }: MessageInputProps) {
  const t = useTranslations('layout')
  const [content, setContent] = useState('')
  const [sending, setSending] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  // Auto-resize textarea
  useEffect(() => {
    const textarea = textareaRef.current
    if (textarea) {
      textarea.style.height = 'auto'
      textarea.style.height = Math.min(textarea.scrollHeight, 120) + 'px'
    }
  }, [content])

  const handleSend = async () => {
    const trimmed = content.trim()
    if (!trimmed || sending || disabled) return

    setSending(true)
    try {
      await onSend(trimmed)
      setContent('')
    } finally {
      setSending(false)
      textareaRef.current?.focus()
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  return (
    <div className="flex items-end gap-2 px-3 py-2 border-t border-pp-border bg-pp-surface shrink-0">
      <textarea
        ref={textareaRef}
        value={content}
        onChange={e => setContent(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder ?? t('messageInput.placeholder')}
        disabled={disabled}
        rows={1}
        className="flex-1 px-3 py-2 text-[16px] md:text-sm min-h-[44px] xl:min-h-0 bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted border border-pp-border-strong rounded-md focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-ring resize-none disabled:opacity-50"
      />
      <Button
        type="button"
        size="icon"
        onClick={handleSend}
        disabled={sending || !content.trim() || disabled}
        aria-label={t('chatHub.sendMessage')}
        className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 shrink-0"
      >
        {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
      </Button>
    </div>
  )
}
