'use client'

import { useState, useRef, useEffect, useCallback, useMemo } from 'react'
import { useTranslations, useLocale } from 'next-intl'
import { Sparkles, X, Send, Loader2, Bot, User } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { setupButtonClass, setupStyles, SETUP_LOCALE_HEADER } from './setupUi'

interface AIAssistantPanelProps {
  companySlug: string
  /** The stable id of the step the wizard is on. */
  stepId: string
  context: {
    businessType?: string
    country?: string
    countryName?: string
    currency?: string
    companyName?: string
  }
}

interface Message {
  role: 'user' | 'assistant'
  text: string
}

export function AIAssistantPanel({ companySlug, stepId, context }: AIAssistantPanelProps) {
  const t = useTranslations('onboarding')
  const locale = useLocale()
  const [isOpen, setIsOpen] = useState(false)
  const [messages, setMessages] = useState<Message[]>([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [])

  useEffect(() => {
    scrollToBottom()
  }, [messages, scrollToBottom])

  useEffect(() => {
    if (isOpen) {
      inputRef.current?.focus()
    }
  }, [isOpen])

  /**
   * The questions the assistant proposes for the step the wizard is on.
   *
   * The step is named by its stable id, so the questions do not change with
   * the language of the screen.
   */
  const suggestions = useMemo<string[]>(() => {
    switch (stepId) {
      case 'business':
        return t.raw('ai.assistant.suggestions.business')
      case 'categories':
        return t.raw('ai.assistant.suggestions.categories')
      case 'warehouses':
        return t.raw('ai.assistant.suggestions.warehouses')
      case 'accounting':
        return t.raw('ai.assistant.suggestions.accounting')
      case 'pos':
        return t.raw('ai.assistant.suggestions.pos')
      case 'users':
        return t.raw('ai.assistant.suggestions.users')
      case 'review':
        return t.raw('ai.assistant.suggestions.review')
      default:
        return []
    }
  }, [stepId, t])

  const sendMessage = async (text: string) => {
    if (!text.trim() || loading) return

    const userMessage: Message = { role: 'user', text: text.trim() }
    setMessages((prev) => [...prev, userMessage])
    setInput('')
    setLoading(true)

    try {
      const res = await fetch(`/api/c/${companySlug}/setup/ai-suggest`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [SETUP_LOCALE_HEADER]: locale,
        },
        body: JSON.stringify({
          question: text.trim(),
          context,
        }),
      })

      if (!res.ok) {
        throw new Error('Request failed')
      }

      const data = await res.json()
      const assistantMessage: Message = {
        role: 'assistant',
        text: data.response || data.answer || data.suggestion || t('ai.assistant.noResponse'),
      }
      setMessages((prev) => [...prev, assistantMessage])
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: t('ai.assistant.unavailable'),
        },
      ])
    } finally {
      setLoading(false)
    }
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    sendMessage(input)
  }

  const handleSuggestionClick = (suggestion: string) => {
    sendMessage(suggestion)
  }

  return (
    <>
      {/* Toggle Button */}
      {!isOpen && (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          className="fixed bottom-6 end-6 z-50 min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-2.5 bg-pp-primary text-pp-primary-fg rounded-full shadow-pp-lg hover:bg-pp-primary-hover transition-all"
        >
          <Sparkles size={18} />
          <span className="text-sm font-medium">{t('aiAssistantPanel.toggleLabel')}</span>
        </button>
      )}

      {/* Backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-[var(--pp-overlay)] z-40"
          onClick={() => setIsOpen(false)}
        />
      )}

      {/* Panel */}
      {isOpen && (
        <div
          role="dialog"
          aria-label={t('ai.assistant.title')}
          className="fixed end-0 top-0 bottom-0 w-full max-w-[360px] bg-pp-surface border-s border-pp-border shadow-pp-lg z-50 flex flex-col"
        >
          {/* Header */}
          <div className="px-4 py-3 border-b border-pp-border flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles size={18} className="text-pp-primary" />
              <h3 className="font-semibold text-pp-fg text-sm">
                {t('ai.assistant.title')}
              </h3>
            </div>
            <Button
              type="button"
              data-variant="ghost"
              pendingAnnouncement=""
              onClick={() => setIsOpen(false)}
              aria-label={t('ai.assistant.close')}
              className={setupButtonClass('ghost', 'icon', 'h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 text-pp-fg-muted')}
            >
              <X size={18} />
            </Button>
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {messages.length === 0 && (
              <div className="flex items-start gap-2">
                <div className="w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 bg-pp-surface-2">
                  <Bot size={14} className="text-pp-fg-muted" />
                </div>
                <div className="me-auto max-w-[80%] px-3 py-2 bg-pp-surface-2 text-pp-fg rounded rounded-es-none text-sm">
                  <p className="whitespace-pre-wrap">{t('ai.assistant.greeting')}</p>
                </div>
              </div>
            )}

            {messages.map((msg, index) => (
              <div
                key={index}
                className={`flex items-start gap-2 ${
                  msg.role === 'user' ? 'flex-row-reverse' : 'flex-row'
                }`}
              >
                <div
                  className={`w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 ${
                    msg.role === 'user'
                      ? 'bg-pp-info-soft'
                      : 'bg-pp-surface-2'
                  }`}
                >
                  {msg.role === 'user' ? (
                    <User size={14} className="text-pp-primary" />
                  ) : (
                    <Bot size={14} className="text-pp-fg-muted" />
                  )}
                </div>
                <div
                  className={
                    msg.role === 'user'
                      ? 'ms-auto max-w-[80%] px-3 py-2 bg-pp-primary text-pp-primary-fg rounded rounded-ee-none text-sm'
                      : 'me-auto max-w-[80%] px-3 py-2 bg-pp-surface-2 text-pp-fg rounded rounded-es-none text-sm'
                  }
                >
                  <p className="whitespace-pre-wrap">{msg.text}</p>
                </div>
              </div>
            ))}

            {loading && (
              <div className="flex items-start gap-2">
                <div className="w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 bg-pp-surface-2">
                  <Bot size={14} className="text-pp-fg-muted" />
                </div>
                <div className="me-auto max-w-[80%] px-3 py-2 bg-pp-surface-2 rounded rounded-es-none text-sm">
                  <div className="flex items-center gap-1">
                    <Loader2 size={14} className="animate-spin text-pp-fg-muted" />
                    <span className="text-pp-fg-muted text-xs">{t('ai.assistant.thinking')}</span>
                  </div>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Quick Suggestions */}
          {suggestions.length > 0 && messages.length <= 2 && (
            <div className="flex flex-wrap gap-2 px-4 py-2 border-t border-pp-border">
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => handleSuggestionClick(suggestion)}
                  disabled={loading}
                  className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-xs font-medium text-pp-primary border border-pp-primary rounded-full hover:bg-pp-info-soft transition-colors disabled:opacity-50"
                >
                  {suggestion}
                </button>
              ))}
            </div>
          )}

          {/* Input Area */}
          <form
            onSubmit={handleSubmit}
            className="px-4 py-3 border-t border-pp-border flex gap-2"
          >
            <Input
              ref={inputRef}
              type="text"
              value={input}
              onValueChange={(value) => setInput(value)}
              placeholder={t('ai.assistant.placeholder')}
              disabled={loading}
              className={`${setupStyles.input} flex-1`}
            />
            <Button
              type="submit"
              data-variant="primary"
              pendingAnnouncement=""
              disabled={!input.trim() || loading}
              aria-label={t('ai.assistant.send')}
              className={setupButtonClass('primary', 'icon', 'h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 shrink-0')}
            >
              <Send size={18} />
            </Button>
          </form>
        </div>
      )}
    </>
  )
}
