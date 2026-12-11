'use client'

import { useState, useEffect } from 'react'
import { useTranslations } from 'next-intl'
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
      color: 'bg-blue-100 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400',
      title: t('support.resources.items.documentation.title'),
      description: t('support.resources.items.documentation.description'),
    },
    {
      icon: Video,
      color: 'bg-purple-100 dark:bg-purple-900/30 text-purple-600 dark:text-purple-400',
      title: t('support.resources.items.videoTutorials.title'),
      description: t('support.resources.items.videoTutorials.description'),
    },
    {
      icon: FileText,
      color: 'bg-amber-100 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400',
      title: t('support.resources.items.apiReference.title'),
      description: t('support.resources.items.apiReference.description'),
    },
    {
      icon: Zap,
      color: 'bg-green-100 dark:bg-green-900/30 text-green-600 dark:text-green-400',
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
    <div className="space-y-8">
      {/* Header */}
      <div className="text-center">
        <div className="inline-flex items-center justify-center w-16 h-16 bg-gradient-to-br from-blue-500 to-purple-600 rounded-2xl mb-4">
          <HelpCircle className="w-8 h-8 text-white" />
        </div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('support.title')}</h1>
        <p className="text-gray-500 dark:text-gray-400 mt-2">{t('support.subtitle')}</p>
      </div>

      {/* Search */}
      <div className="relative max-w-xl mx-auto">
        <Search className="absolute start-5 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400 dark:text-gray-500" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={t('support.searchPlaceholder')}
          className="w-full ps-14 pe-5 py-4 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl text-lg dark:text-white focus:outline-none focus:ring-2 focus:ring-gray-900 dark:focus:ring-gray-400 focus:border-transparent shadow-sm"
        />
      </div>

      {/* Quick Contact */}
      <div className="grid md:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-6 hover:shadow-lg hover:border-gray-300 dark:hover:border-gray-600 transition-all">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 bg-blue-100 dark:bg-blue-900/30 rounded-md flex items-center justify-center flex-shrink-0">
              <Mail className="w-6 h-6 text-blue-600 dark:text-blue-400" />
            </div>
            <div>
              <h3 className="font-semibold text-gray-900 dark:text-white">{t('support.contact.emailTitle')}</h3>
              <p className="text-sm text-gray-600 dark:text-gray-400 mt-1"><bdi dir="ltr">{contactEmail}</bdi></p>
              <p className="text-xs text-gray-400 dark:text-gray-500 mt-2">{t('support.contact.emailHint')}</p>
            </div>
          </div>
        </div>
        <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-6 hover:shadow-lg hover:border-gray-300 dark:hover:border-gray-600 transition-all">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 bg-green-100 dark:bg-green-900/30 rounded-md flex items-center justify-center flex-shrink-0">
              <MessageSquare className="w-6 h-6 text-green-600 dark:text-green-400" />
            </div>
            <div>
              <h3 className="font-semibold text-gray-900 dark:text-white">{t('support.contact.chatTitle')}</h3>
              <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">{t('support.contact.chatHint')}</p>
              <p className="text-xs text-gray-400 dark:text-gray-500 mt-2">{contactHours}</p>
            </div>
          </div>
        </div>
        {contactPhone && (
          <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-6 hover:shadow-lg hover:border-gray-300 dark:hover:border-gray-600 transition-all">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 bg-purple-100 dark:bg-purple-900/30 rounded-md flex items-center justify-center flex-shrink-0">
                <Phone className="w-6 h-6 text-purple-600 dark:text-purple-400" />
              </div>
              <div>
                <h3 className="font-semibold text-gray-900 dark:text-white">{t('support.contact.phoneTitle')}</h3>
                <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
                  <a href={`tel:${toTelHref(contactPhone)}`} className="hover:underline">
                    <bdi dir="ltr">{contactPhone}</bdi>
                  </a>
                </p>
                <p className="text-xs text-gray-400 dark:text-gray-500 mt-2">{t('support.contact.phoneHint')}</p>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="grid lg:grid-cols-2 gap-8">
        {/* FAQs */}
        <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center gap-3">
            <div className="w-10 h-10 bg-amber-100 dark:bg-amber-900/30 rounded-md flex items-center justify-center">
              <HelpCircle className="w-5 h-5 text-amber-600 dark:text-amber-400" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{t('support.faq.title')}</h2>
              <p className="text-sm text-gray-500 dark:text-gray-400">
                {t('support.faq.resultsCount', { count: filteredFAQs.length, countText: String(filteredFAQs.length) })}
              </p>
            </div>
          </div>
          {filteredFAQs.length === 0 ? (
            <div className="p-8 text-center text-gray-500 dark:text-gray-400">
              <HelpCircle className="w-12 h-12 text-gray-200 dark:text-gray-600 mx-auto mb-3" />
              <p>{t('support.faq.emptyTitle')}</p>
              <p className="text-sm mt-1">{t('support.faq.emptyHint')}</p>
            </div>
          ) : (
            <div className="divide-y divide-gray-100 dark:divide-gray-700">
              {filteredFAQs.map((faq, index) => (
                <div key={index}>
                  <button
                    onClick={() => setExpandedFAQ(expandedFAQ === index ? null : index)}
                    aria-expanded={expandedFAQ === index}
                    className="w-full px-6 py-4 flex items-center justify-between gap-4 text-start hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
                  >
                    <span className="font-medium text-gray-900 dark:text-white pe-4">{faq.question}</span>
                    <div className={`w-8 h-8 rounded flex items-center justify-center flex-shrink-0 transition-colors ${
                      expandedFAQ === index ? 'bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900' : 'bg-gray-100 dark:bg-gray-700 text-gray-400'
                    }`}>
                      {expandedFAQ === index ? (
                        <ChevronUp className="w-5 h-5" />
                      ) : (
                        <ChevronDown className="w-5 h-5" />
                      )}
                    </div>
                  </button>
                  {expandedFAQ === index && (
                    <div className="px-6 pb-4 text-gray-600 dark:text-gray-400 bg-gray-50 dark:bg-gray-700">
                      <p className="pt-2">{faq.answer}</p>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Submit Ticket */}
        <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center gap-3">
            <div className="w-10 h-10 bg-blue-100 dark:bg-blue-900/30 rounded-md flex items-center justify-center">
              <MessageSquare className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{t('support.ticket.title')}</h2>
              <p className="text-sm text-gray-500 dark:text-gray-400">{t('support.ticket.subtitle')}</p>
            </div>
          </div>
          <div className="p-6">
            {submitted ? (
              <div className="text-center py-8">
                <div className="w-16 h-16 bg-green-100 dark:bg-green-900/30 rounded-2xl flex items-center justify-center mx-auto mb-4">
                  <CheckCircle className="w-8 h-8 text-green-600 dark:text-green-400" />
                </div>
                <h3 className="font-semibold text-gray-900 dark:text-white text-lg">{t('support.ticket.submittedTitle')}</h3>
                <p className="text-sm text-gray-500 dark:text-gray-400 mt-2">
                  {t('support.ticket.submittedHint')}
                </p>
              </div>
            ) : (
              <form onSubmit={handleSubmitTicket} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    {t('messages.conversation.subject')}
                  </label>
                  <input
                    type="text"
                    value={ticketForm.subject}
                    onChange={(e) => setTicketForm({ ...ticketForm, subject: e.target.value })}
                    required
                    placeholder={t('support.ticket.subjectPlaceholder')}
                    className="w-full px-4 py-3 min-h-[44px] border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-md focus:outline-none focus:ring-2 focus:ring-gray-900 dark:focus:ring-gray-400"
                  />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                      {t('messages.conversation.category')}
                    </label>
                    <select
                      value={ticketForm.category}
                      onChange={(e) => setTicketForm({ ...ticketForm, category: e.target.value })}
                      className="w-full px-4 py-3 min-h-[44px] border border-gray-200 dark:border-gray-600 rounded-md focus:outline-none focus:ring-2 focus:ring-gray-900 dark:focus:ring-gray-400 bg-white dark:bg-gray-700 dark:text-white"
                    >
                      <option value="general">{t('messages.conversation.categories.general')}</option>
                      <option value="billing">{t('messages.conversation.categories.billing')}</option>
                      <option value="technical">{t('messages.conversation.categories.technical')}</option>
                      <option value="account">{t('messages.conversation.categories.account')}</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                      {t('messages.conversation.priority')}
                    </label>
                    <select
                      value={ticketForm.priority}
                      onChange={(e) => setTicketForm({ ...ticketForm, priority: e.target.value })}
                      className="w-full px-4 py-3 min-h-[44px] border border-gray-200 dark:border-gray-600 rounded-md focus:outline-none focus:ring-2 focus:ring-gray-900 dark:focus:ring-gray-400 bg-white dark:bg-gray-700 dark:text-white"
                    >
                      <option value="low">{t('messages.conversation.priorities.low')}</option>
                      <option value="normal">{t('messages.conversation.priorities.normal')}</option>
                      <option value="high">{t('messages.conversation.priorities.high')}</option>
                      <option value="urgent">{t('messages.conversation.priorities.urgent')}</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    {t('messages.conversation.message')}
                  </label>
                  <textarea
                    value={ticketForm.message}
                    onChange={(e) => setTicketForm({ ...ticketForm, message: e.target.value })}
                    required
                    rows={4}
                    placeholder={t('support.ticket.messagePlaceholder')}
                    className="w-full px-4 py-3 min-h-[44px] border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-md focus:outline-none focus:ring-2 focus:ring-gray-900 dark:focus:ring-gray-400 resize-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full inline-flex items-center justify-center gap-2 px-6 py-3 min-h-[44px] bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 rounded-md hover:bg-gray-800 dark:hover:bg-gray-200 disabled:opacity-50 transition-colors font-medium"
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
                </button>
              </form>
            )}
          </div>
        </div>
      </div>

      {/* Resources */}
      <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center gap-3">
          <div className="w-10 h-10 bg-purple-100 dark:bg-purple-900/30 rounded-md flex items-center justify-center">
            <Book className="w-5 h-5 text-purple-600 dark:text-purple-400" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{t('support.resources.title')}</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('support.resources.subtitle')}</p>
          </div>
        </div>
        <div className="p-6">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {resources.map((resource) => (
              <a
                key={resource.title}
                href="#"
                className="group p-5 min-h-[44px] rounded-md border border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600 hover:shadow-lg transition-all"
              >
                <div className={`w-12 h-12 rounded-md flex items-center justify-center mb-4 ${resource.color}`}>
                  <resource.icon className="w-6 h-6" />
                </div>
                <div className="flex items-center gap-2">
                  <h3 className="font-semibold text-gray-900 dark:text-white group-hover:text-gray-700 dark:group-hover:text-gray-300">{resource.title}</h3>
                  <ExternalLink className="w-4 h-4 text-gray-400 group-hover:text-gray-600 dark:group-hover:text-gray-300 rtl:-scale-x-100" />
                </div>
                <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">{resource.description}</p>
              </a>
            ))}
          </div>
        </div>
      </div>

      {/* Status Banner */}
      <div className="bg-gradient-to-r from-green-50 to-emerald-50 dark:from-green-900/30 dark:to-emerald-900/30 border border-green-200 dark:border-green-800 rounded-2xl p-5 flex items-center gap-4">
        <div className="relative">
          <div className="w-4 h-4 bg-green-500 rounded-full"></div>
          <div className="absolute inset-0 w-4 h-4 bg-green-500 rounded-full animate-ping opacity-75"></div>
        </div>
        <div className="flex-1">
          <p className="font-semibold text-green-900 dark:text-green-300">{t('support.status.allOperational')}</p>
          <p className="text-sm text-green-700 dark:text-green-400">
            {t('support.status.lastUpdated', { time: t('common.time.justNow') })}
          </p>
        </div>
        <a
          href="#"
          className="inline-flex items-center gap-2 px-4 py-2 min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 text-sm font-medium text-green-700 dark:text-green-400 hover:text-green-900 dark:hover:text-green-300 hover:bg-green-100 dark:hover:bg-green-900/40 rounded-md transition-colors"
        >
          {t('support.status.pageLink')}
          <ExternalLink className="w-4 h-4 rtl:-scale-x-100" />
        </a>
      </div>
    </div>
  )
}
