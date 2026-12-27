'use client'

import { useState, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Label } from '@ui-sdk/react/label'
import { Textarea } from '@ui-sdk/react/textarea'
import {
  HelpCircle,
  MessageSquare,
  Book,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  Mail,
  Phone,
  Search,
  FileText,
  Video,
  Zap,
  CheckCircle,
  Loader2,
  Send
} from 'lucide-react'
import {
  CONTACT_EMAILS,
  CONTACT_PHONE,
  resolveContactPhone,
  toTelHref
} from '@/lib/config/contact'

interface FAQItem {
  question: string
  answer: string
}

export default function SupportPage() {
  const t = useTranslations('account')
  const [searchQuery, setSearchQuery] = useState('')
  const [expandedFAQ, setExpandedFAQ] = useState<number | null>(null)
  const [ticketForm, setTicketForm] = useState({
    subject: '',
    category: 'general',
    priority: 'normal',
    message: '',
  })
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [contactEmail, setContactEmail] = useState<string>(CONTACT_EMAILS.hello)
  const [savedPhone, setSavedPhone] = useState('')
  const [contactHours, setContactHours] = useState(() => t('support.contact.hoursDefault'))
  // The environment comes first; the phone the administrator saved is the
  // fallback, and without either of them the phone card stays hidden.
  const contactPhone = resolveContactPhone(CONTACT_PHONE, savedPhone)

  // The questions, the answers and the resource cards are copy of the app, so
  // they live in the messages of the account namespace.
  const faqs: FAQItem[] = [
    {
      question: t('support.faq.items.addSite.question'),
      answer: t('support.faq.items.addSite.answer'),
    },
    {
      question: t('support.faq.items.billingMultipleSites.question'),
      answer: t('support.faq.items.billingMultipleSites.answer'),
    },
    {
      question: t('support.faq.items.inviteTeam.question'),
      answer: t('support.faq.items.inviteTeam.answer'),
    },
    {
      question: t('support.faq.items.payForCompany.question'),
      answer: t('support.faq.items.payForCompany.answer'),
    },
    {
      question: t('support.faq.items.paymentMethods.question'),
      answer: t('support.faq.items.paymentMethods.answer'),
    },
    {
      question: t('support.faq.items.dataSecurity.question'),
      answer: t('support.faq.items.dataSecurity.answer'),
    },
  ]

  const resources = [
    {
      icon: Book,
      color: 'bg-pp-info-soft text-pp-info',
      title: t('support.resources.items.documentation.title'),
      description: t('support.resources.items.documentation.description'),
    },
    {
      icon: Video,
      color: 'bg-pp-accent-soft text-pp-accent-soft-fg',
      title: t('support.resources.items.videoTutorials.title'),
      description: t('support.resources.items.videoTutorials.description'),
    },
    {
      icon: FileText,
      color: 'bg-pp-warning-soft text-pp-warning',
      title: t('support.resources.items.apiReference.title'),
      description: t('support.resources.items.apiReference.description'),
    },
    {
      icon: Zap,
      color: 'bg-pp-success-soft text-pp-success',
      title: t('support.resources.items.releaseNotes.title'),
      description: t('support.resources.items.releaseNotes.description'),
    },
  ]

  useEffect(() => {
    fetch('/api/public/settings')
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (data?.contactInfo) {
          if (data.contactInfo.email) setContactEmail(data.contactInfo.email)
          if (data.contactInfo.phone) setSavedPhone(data.contactInfo.phone)
          if (data.contactInfo.businessHours) setContactHours(data.contactInfo.businessHours)
        }
      })
      .catch(() => {})
  }, [])

  const filteredFAQs = faqs.filter(
    (faq) =>
      faq.question.toLowerCase().includes(searchQuery.toLowerCase()) ||
      faq.answer.toLowerCase().includes(searchQuery.toLowerCase())
  )

  const handleSubmitTicket = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitting(true)

    // Simulate API call
    await new Promise((resolve) => setTimeout(resolve, 1500))

    setSubmitting(false)
    setSubmitted(true)
    setTicketForm({ subject: '', category: 'general', priority: 'normal', message: '' })

    setTimeout(() => setSubmitted(false), 5000)
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-start gap-3">
        <span className="account-icon-box account-icon-box-accent"><HelpCircle className="size-5" /></span>
        <div>
          <h1 className="text-pp-2xl font-semibold tracking-tight text-pp-fg">{t('support.title')}</h1>
          <p className="mt-1 text-pp-sm text-pp-fg-muted">{t('support.subtitle')}</p>
        </div>
      </div>

      {/* Search */}
      <div className="relative max-w-xl">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-pp-fg-muted" />
        <Input
          type="text"
          value={searchQuery}
          onValueChange={setSearchQuery}
          aria-label={t('support.searchPlaceholder')}
          placeholder={t('support.searchPlaceholder')}
          className="account-input ps-10"
        />
      </div>

      {/* Quick Contact */}
      <div className="grid gap-3 md:grid-cols-3">
        <div className="rounded-pp-lg border border-pp-border bg-pp-surface p-4 shadow-pp-xs">
          <div className="flex items-start gap-4">
            <div className="account-icon-box">
              <Mail className="size-5" />
            </div>
            <div>
              <h2 className="font-semibold text-pp-fg">{t('support.contact.emailTitle')}</h2>
              <p className="mt-1 text-pp-sm text-pp-fg-soft wrap-anywhere"><bdi dir="ltr">{contactEmail}</bdi></p>
              <p className="mt-2 text-pp-xs text-pp-fg-muted">{t('support.contact.emailHint')}</p>
            </div>
          </div>
        </div>
        <div className="rounded-pp-lg border border-pp-border bg-pp-surface p-4 shadow-pp-xs">
          <div className="flex items-start gap-4">
            <div className="account-icon-box">
              <MessageSquare className="size-5" />
            </div>
            <div>
              <h2 className="font-semibold text-pp-fg">{t('support.contact.chatTitle')}</h2>
              <p className="mt-1 text-pp-sm text-pp-fg-soft">{t('support.contact.chatHint')}</p>
              <p className="mt-2 text-pp-xs text-pp-fg-muted wrap-anywhere">{contactHours}</p>
            </div>
          </div>
        </div>
        {contactPhone && (
          <div className="rounded-pp-lg border border-pp-border bg-pp-surface p-4 shadow-pp-xs">
            <div className="flex items-start gap-4">
              <div className="account-icon-box">
                <Phone className="size-5" />
              </div>
              <div>
                <h2 className="font-semibold text-pp-fg">{t('support.contact.phoneTitle')}</h2>
                <p className="mt-1 text-pp-sm text-pp-fg-soft wrap-anywhere">
                  <a href={`tel:${toTelHref(contactPhone)}`} className="inline-flex min-h-[44px] items-center hover:underline xl:min-h-0">
                    <bdi dir="ltr">{contactPhone}</bdi>
                  </a>
                </p>
                <p className="mt-2 text-pp-xs text-pp-fg-muted">{t('support.contact.phoneHint')}</p>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* FAQs */}
        <div className="min-w-0 rounded-pp-lg border border-pp-border bg-pp-surface shadow-pp-xs">
          <div className="account-card-header justify-start">
            <div className="account-icon-box account-icon-box-accent">
              <HelpCircle className="size-5" />
            </div>
            <div>
              <h2 className="text-pp-lg font-semibold">{t('support.faq.title')}</h2>
              <p className="text-pp-sm text-pp-fg-muted">
                {t('support.faq.resultsCount', { count: filteredFAQs.length, countText: String(filteredFAQs.length) })}
              </p>
            </div>
          </div>
          {filteredFAQs.length === 0 ? (
            <div className="p-8 text-center text-pp-fg-muted">
              <HelpCircle className="mx-auto mb-3 size-8 text-pp-fg-muted" />
              <p>{t('support.faq.emptyTitle')}</p>
              <p className="text-sm mt-1">{t('support.faq.emptyHint')}</p>
            </div>
          ) : (
            <div className="account-ledger-list overflow-clip rounded-b-pp-lg">
              {filteredFAQs.map((faq, index) => (
                <div key={index}>
                  <Button
                    onClick={() => setExpandedFAQ(expandedFAQ === index ? null : index)}
                    aria-expanded={expandedFAQ === index}
                    data-variant="ghost"
                    className="flex h-auto w-full min-h-[44px] items-center justify-between gap-3 px-4 py-2 text-start whitespace-normal focus-visible:-outline-offset-2 sm:px-5"
                  >
                    <span className="font-medium text-pp-fg">{faq.question}</span>
                    <div className={`w-8 h-8 rounded flex items-center justify-center flex-shrink-0 transition-colors ${
                      expandedFAQ === index ? 'bg-pp-accent-soft text-pp-accent-soft-fg' : 'bg-pp-surface-2 text-pp-fg-muted'
                    }`}>
                      {expandedFAQ === index ? (
                        <ChevronUp className="w-5 h-5" />
                      ) : (
                        <ChevronDown className="w-5 h-5" />
                      )}
                    </div>
                  </Button>
                  {expandedFAQ === index && (
                    <div className="bg-pp-surface-2 px-4 pb-4 text-pp-sm text-pp-fg-soft sm:px-5">
                      <p className="pt-2">{faq.answer}</p>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Submit Ticket */}
        <div className="min-w-0 rounded-pp-lg border border-pp-border bg-pp-surface shadow-pp-xs">
          <div className="account-card-header justify-start">
            <div className="account-icon-box">
              <MessageSquare className="size-5" />
            </div>
            <div>
              <h2 className="text-pp-lg font-semibold">{t('support.ticket.title')}</h2>
              <p className="text-pp-sm text-pp-fg-muted">{t('support.ticket.subtitle')}</p>
            </div>
          </div>
          <div className="p-4 sm:p-5">
            {submitted ? (
              <div className="text-center py-8">
                <div className="account-icon-box mb-3 bg-pp-success-soft text-pp-success">
                  <CheckCircle className="size-5" />
                </div>
                <h3 className="text-pp-lg font-semibold">{t('support.ticket.submittedTitle')}</h3>
                <p className="mt-2 text-pp-sm text-pp-fg-muted">
                  {t('support.ticket.submittedHint')}
                </p>
              </div>
            ) : (
              <form onSubmit={handleSubmitTicket} className="space-y-4">
                <div>
                  <Label htmlFor="support-subject" className="mb-2 block text-pp-sm font-medium">
                    {t('messages.conversation.subject')}
                  </Label>
                  <Input
                    id="support-subject"
                    type="text"
                    value={ticketForm.subject}
                    onValueChange={(subject) => setTicketForm({ ...ticketForm, subject })}
                    required
                    placeholder={t('support.ticket.subjectPlaceholder')}
                    className="account-input"
                  />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="min-w-0">
                    <Label htmlFor="support-category" className="mb-2 block text-pp-sm font-medium">
                      {t('messages.conversation.category')}
                    </Label>
                    <select
                      id="support-category"
                      value={ticketForm.category}
                      onChange={(e) => setTicketForm({ ...ticketForm, category: e.target.value })}
                      className="account-input"
                    >
                      <option value="general">{t('messages.conversation.categories.general')}</option>
                      <option value="billing">{t('messages.conversation.categories.billing')}</option>
                      <option value="technical">{t('messages.conversation.categories.technical')}</option>
                      <option value="account">{t('messages.conversation.categories.account')}</option>
                    </select>
                  </div>
                  <div className="min-w-0">
                    <Label htmlFor="support-priority" className="mb-2 block text-pp-sm font-medium">
                      {t('messages.conversation.priority')}
                    </Label>
                    <select
                      id="support-priority"
                      value={ticketForm.priority}
                      onChange={(e) => setTicketForm({ ...ticketForm, priority: e.target.value })}
                      className="account-input"
                    >
                      <option value="low">{t('messages.conversation.priorities.low')}</option>
                      <option value="normal">{t('messages.conversation.priorities.normal')}</option>
                      <option value="high">{t('messages.conversation.priorities.high')}</option>
                      <option value="urgent">{t('messages.conversation.priorities.urgent')}</option>
                    </select>
                  </div>
                </div>
                <div>
                  <Label htmlFor="support-message" className="mb-2 block text-pp-sm font-medium">
                    {t('messages.conversation.message')}
                  </Label>
                  <Textarea
                    id="support-message"
                    value={ticketForm.message}
                    onValueChange={(message) => setTicketForm({ ...ticketForm, message })}
                    required
                    rows={4}
                    placeholder={t('support.ticket.messagePlaceholder')}
                    className="account-input resize-none"
                  />
                </div>
                <Button
                  type="submit"
                  disabled={submitting}
                  data-variant="primary"
                  className="h-auto w-full min-h-[44px] xl:min-h-[36px]"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      {t('support.ticket.submitting')}
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4" />
                      {t('support.ticket.submit')}
                    </>
                  )}
                </Button>
              </form>
            )}
          </div>
        </div>
      </div>

      {/* Resources */}
      <div className="rounded-pp-lg border border-pp-border bg-pp-surface shadow-pp-xs">
        <div className="account-card-header justify-start">
          <div className="account-icon-box">
            <Book className="size-5" />
          </div>
          <div>
            <h2 className="text-pp-lg font-semibold">{t('support.resources.title')}</h2>
            <p className="text-pp-sm text-pp-fg-muted">{t('support.resources.subtitle')}</p>
          </div>
        </div>
        <div className="p-4 sm:p-5">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {resources.map((resource) => (
              <a
                key={resource.title}
                href="#"
                className="account-card-link min-h-[44px] rounded-pp-md border border-pp-border p-4 hover:border-pp-border-strong hover:bg-pp-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pp-ring"
              >
                <div className={`account-icon-box mb-2 ${resource.color}`}>
                  <resource.icon className="size-5" />
                </div>
                <div className="flex items-center gap-2">
                  <h3 className="font-semibold text-pp-fg">{resource.title}</h3>
                  <ExternalLink className="size-4 shrink-0 text-pp-fg-muted rtl:-scale-x-100" />
                </div>
                <p className="mt-1 text-pp-sm text-pp-fg-muted">{resource.description}</p>
              </a>
            ))}
          </div>
        </div>
      </div>

      {/* Status Banner */}
      <div className="flex flex-wrap items-center gap-3 rounded-pp-lg border border-pp-border bg-pp-success-soft p-4">
        <div className="relative">
          <div className="size-3 rounded-full bg-pp-success"></div>
          <div className="absolute inset-0 size-3 rounded-full bg-pp-success opacity-75 motion-safe:animate-ping"></div>
        </div>
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-pp-success">{t('support.status.allOperational')}</p>
          <p className="text-pp-sm text-pp-fg-soft">
            {t('support.status.lastUpdated', { time: t('common.time.justNow') })}
          </p>
        </div>
        <a
          href="#"
          className="inline-flex min-h-[44px] items-center gap-2 px-2 text-pp-sm font-medium text-pp-success xl:min-h-[36px]"
        >
          {t('support.status.pageLink')}
          <ExternalLink className="w-4 h-4 rtl:-scale-x-100" />
        </a>
      </div>
    </div>
  )
}
