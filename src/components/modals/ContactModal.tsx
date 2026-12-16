'use client'

import { useTranslations } from 'next-intl'
import { useState, useRef } from 'react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Textarea } from '@ui-sdk/react/textarea'
import { Phone, MessageSquare, Send, Loader2 } from 'lucide-react'
import { CONTACT_EMAILS, CONTACT_PHONE, CONTACT_WHATSAPP_HREF, toTelHref } from '@/lib/config/contact'

interface ContactModalProps {
  isOpen: boolean
  onClose: () => void
}

export function ContactModal({ isOpen, onClose }: ContactModalProps) {
  const t = useTranslations('common')
  const [form, setForm] = useState({ name: '', email: '', phone: '', message: '' })
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  function handleChange(e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) {
    setForm(prev => ({ ...prev, [e.target.name]: e.target.value }))
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSending(true)

    // MVP: open mailto link
    const subject = encodeURIComponent(t('contactModal.emailSubject'))
    const body = encodeURIComponent(
      t('contactModal.emailBody', { name: form.name, email: form.email, phone: form.phone, message: form.message })
    )
    window.open(`mailto:${CONTACT_EMAILS.hello}?subject=${subject}&body=${body}`, '_blank')

    setSending(false)
    setSent(true)
    timeoutRef.current = setTimeout(() => {
      setSent(false)
      setForm({ name: '', email: '', phone: '', message: '' })
      onClose()
    }, 2000)
  }

  function handleClose() {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current)
      timeoutRef.current = null
    }
    setForm({ name: '', email: '', phone: '', message: '' })
    setSent(false)
    onClose()
  }

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title={t('contactModal.title')} size="md" closeOnBackdrop>
      <div className="space-y-6">
        {/* Subtitle */}
        <p className="text-pp-fg-muted">
          {t('contactModal.intro')}
        </p>

        {/* Contact Options: shown only when a phone number is configured */}
        {CONTACT_PHONE && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Button
              render={<a href={`tel:${toTelHref(CONTACT_PHONE)}`} />}
              className="w-full h-auto flex items-center gap-3 p-4 rounded-pp-md border border-pp-border bg-pp-surface text-pp-fg text-sm font-normal justify-start whitespace-normal no-underline hover:bg-pp-surface-2 transition-colors"
            >
              <div className="w-10 h-10 rounded-pp-sm bg-pp-info-soft flex items-center justify-center flex-shrink-0">
                <Phone className="w-5 h-5 text-pp-primary" />
              </div>
              <div>
                <p className="text-sm font-medium text-pp-fg">{t('contactModal.callUs')}</p>
                <p className="text-xs text-pp-fg-muted">{CONTACT_PHONE}</p>
              </div>
            </Button>

            {CONTACT_WHATSAPP_HREF && (
              <Button
                render={<a href={CONTACT_WHATSAPP_HREF} target="_blank" rel="noopener noreferrer" />}
                className="w-full h-auto flex items-center gap-3 p-4 rounded-pp-md border border-pp-border bg-pp-surface text-pp-fg text-sm font-normal justify-start whitespace-normal no-underline hover:bg-pp-surface-2 transition-colors"
              >
                <div className="w-10 h-10 rounded-pp-sm bg-pp-success-soft flex items-center justify-center flex-shrink-0">
                  <MessageSquare className="w-5 h-5 text-pp-success" />
                </div>
                <div>
                  <p className="text-sm font-medium text-pp-fg">WhatsApp</p>
                  <p className="text-xs text-pp-fg-muted">{t('contactModal.chat')}</p>
                </div>
              </Button>
            )}
          </div>
        )}

        {/* Divider */}
        <div className="relative">
          <div className="absolute inset-0 flex items-center">
            <div className="w-full border-t border-pp-border" />
          </div>
          <div className="relative flex justify-center">
            <span className="bg-pp-surface px-3 text-xs text-pp-fg-muted uppercase tracking-wider">
              {t('contactModal.messagePrompt')}
            </span>
          </div>
        </div>

        {/* Contact Form */}
        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <Input
              type="text"
              name="name"
              placeholder={t('contactModal.name')}
              required
              value={form.name}
              onChange={handleChange}
              className="w-full h-auto px-3 py-2 text-sm rounded-pp-sm border border-pp-border bg-pp-surface text-pp-fg placeholder-pp-fg-muted focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-transparent"
            />
          </div>
          <div>
            <Input
              type="email"
              name="email"
              placeholder={t('contactModal.email')}
              required
              value={form.email}
              onChange={handleChange}
              className="w-full h-auto px-3 py-2 text-sm rounded-pp-sm border border-pp-border bg-pp-surface text-pp-fg placeholder-pp-fg-muted focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-transparent"
            />
          </div>
          <div>
            <Input
              type="tel"
              name="phone"
              placeholder={t('contactModal.phone')}
              value={form.phone}
              onChange={handleChange}
              className="w-full h-auto px-3 py-2 text-sm rounded-pp-sm border border-pp-border bg-pp-surface text-pp-fg placeholder-pp-fg-muted focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-transparent"
            />
          </div>
          <div>
            <Textarea
              name="message"
              placeholder={t('contactModal.message')}
              rows={3}
              required
              value={form.message}
              onChange={handleChange}
              className="w-full h-auto px-3 py-2 text-sm rounded-pp-sm border border-pp-border bg-pp-surface text-pp-fg placeholder-pp-fg-muted focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-transparent resize-none"
            />
          </div>
          <Button
            type="submit"
            disabled={sending || sent}
            className="w-full h-auto flex items-center justify-center gap-2 px-4 py-2.5 border-0 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded-pp-sm hover:bg-pp-primary-hover disabled:opacity-50 transition-colors"
          >
            {sent ? (
              t('contactModal.sent')
            ) : sending ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                {t('contactModal.sending')}
              </>
            ) : (
              <>
                <Send className="w-4 h-4" />
                {t('contactModal.send')}
              </>
            )}
          </Button>
        </form>
      </div>
    </Modal>
  )
}
