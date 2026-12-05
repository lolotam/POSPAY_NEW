'use client'

import { useState, useRef, useEffect, useCallback } from 'react'
import { Sparkles, X, Send, Loader2, Bot, User } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface AIAssistantPanelProps {
  companySlug: string
  currentStep: string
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

const stepSuggestions: Record<string, string[]> = {
  Profile: [
    'What tax rate should I use?',
    'When does my fiscal year start?',
  ],
  Configure: [
    'Suggest categories for my business',
  ],
  Warehouses: [
    'How should I name my warehouses?',
  ],
  Accounting: [
    'What cost centers do I need?',
  ],
  Employees: [
    'What employee roles do I need?',
    'What payroll cycle should I use?',
  ],
  Commissions: [
    'What commission rate is standard?',
    'Should I enable commissions for all sales?',
  ],
  Loyalty: [
    'What loyalty program features should I include?',
  ],
  Notifications: [
    'Which notification providers should I use?',
  ],
  Documents: [
    'What should my invoice prefix be?',
  ],
  POS: [
    'Which payment methods should I enable?',
  ],
  Team: [
    'What roles should I assign to my team?',
  ],
}

export function AIAssistantPanel({ companySlug, currentStep, context }: AIAssistantPanelProps) {
  const [isOpen, setIsOpen] = useState(false)
  const [messages, setMessages] = useState<Message[]>([
    {
      role: 'assistant',
      text: "Hi! I'm your setup assistant. Ask me anything about configuring your business.",
    },
  ])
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

  const suggestions = stepSuggestions[currentStep] || []

  const sendMessage = async (text: string) => {
    if (!text.trim() || loading) return

    const userMessage: Message = { role: 'user', text: text.trim() }
    setMessages((prev) => [...prev, userMessage])
    setInput('')
    setLoading(true)

    try {
      const res = await fetch(`/api/c/${companySlug}/setup/ai-suggest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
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
        text: data.response || data.answer || data.suggestion || 'I could not generate a response. Please try again.',
      }
      setMessages((prev) => [...prev, assistantMessage])
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: 'AI not available right now. Please try again later or continue with the setup.',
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
          <span className="text-sm font-medium">AI</span>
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
        <div className="fixed end-0 top-0 bottom-0 w-full max-w-[360px] bg-pp-surface border-s border-pp-border shadow-pp-lg z-50 flex flex-col">
          {/* Header */}
          <div className="px-4 py-3 border-b border-pp-border flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles size={18} className="text-pp-primary" />
              <h3 className="font-semibold text-pp-fg text-sm">
                AI Setup Assistant
              </h3>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setIsOpen(false)}
              aria-label="Close AI assistant"
              className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 text-pp-fg-muted"
            >
              <X size={18} />
            </Button>
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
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
                    <span className="text-pp-fg-muted text-xs">Thinking...</span>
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
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask a question..."
              disabled={loading}
              className="flex-1"
            />
            <Button
              type="submit"
              size="icon"
              disabled={!input.trim() || loading}
              aria-label="Send message"
              className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 shrink-0"
            >
              <Send size={18} />
            </Button>
          </form>
        </div>
      )}
    </>
  )
}
