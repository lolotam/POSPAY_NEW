'use client'
import { adminError } from '@/app/sys-control/translations'
import { useFormatting } from '@/hooks/useFormatting'

import { useTranslations } from 'next-intl'
import { useState, useEffect, useCallback } from 'react'
import {
  Bell,
  Send,
  Loader2,
  Check,
  Info,
  AlertTriangle,
  CreditCard,
  Shield,
  Trash2,
  Sparkles,
  Clock,
} from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Input } from '@ui-sdk/react/input'
import { Textarea } from '@ui-sdk/react/textarea'
import { Card } from '@/components/pospay/Card'
import { hierarchyStyles } from '@/components/settings/hierarchy-shared'
import { cn } from '@/lib/utils'

interface Account {
  id: string
  fullName: string
  email: string
}

interface SentNotification {
  id: string
  accountId: string
  type: string
  title: string
  message: string
  isRead: boolean
  createdAt: string
  accountName: string | null
  accountEmail: string | null
}

interface Template {
  label: string
  icon: typeof Clock
  type: string
  title: string
  message: string
  link?: string
}

export default function AdminNotificationsPage() {
  const t = useTranslations('sysControl')
  const formatting = useFormatting()

  const notificationTypes = [
    { value: 'info', label: t('info'), icon: Info, color: 'text-pp-info' },
    { value: 'warning', label: t('warning'), icon: AlertTriangle, color: 'text-pp-warning' },
    { value: 'billing', label: t('billing'), icon: CreditCard, color: 'text-pp-accent' },
    { value: 'security', label: t('security'), icon: Shield, color: 'text-pp-danger' },
    { value: 'success', label: t('success'), icon: Check, color: 'text-pp-success' },
  ]

  const templates: Template[] = [
    {
      label: t('subscriptionExpiring'),
      icon: Clock,
      type: 'billing',
      title: t('yourSubscriptionIsExpiringSoon'),
      message: t('yourSubscriptionWillEndInAFewDaysUpgrade'),
      link: '/account/billing',
    },
    {
      label: t('paymentReminder'),
      icon: CreditCard,
      type: 'billing',
      title: t('paymentReminderLabel'),
      message: t('yourSubscriptionPaymentIsDuePleaseCompleteThePayment'),
      link: '/account/billing',
    },
    {
      label: t('systemMaintenance'),
      icon: AlertTriangle,
      type: 'warning',
      title: t('scheduledMaintenance'),
      message: t('weWillBePerformingScheduledMaintenanceSomeFeaturesMay'),
    },
    {
      label: t('newFeature'),
      icon: Sparkles,
      type: 'info',
      title: t('newFeatureAvailable'),
      message: t('weVeAddedExcitingNewFeaturesToImproveYour'),
    },
    {
      label: t('welcome'),
      icon: Check,
      type: 'success',
      title: t('welcomeToSmartPos'),
      message: t('thankYouForJoiningSmartPosWeReExcited'),
      link: '/account',
    },
  ]
  const [accounts, setAccounts] = useState<Account[]>([])
  const [sentNotifications, setSentNotifications] = useState<SentNotification[]>([])
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)

  // Form state
  const [type, setType] = useState('info')
  const [title, setTitle] = useState('')
  const [message, setMessage] = useState('')
  const [link, setLink] = useState('')
  const [sendToAll, setSendToAll] = useState(true)
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>([])
  const [activeTemplate, setActiveTemplate] = useState<number | null>(null)

  const fetchData = useCallback(async () => {
    try {
      const [accountsRes, notificationsRes] = await Promise.all([
        fetch('/api/sys-control/users?limit=100'),
        fetch('/api/sys-control/notifications?limit=50'),
      ])

      if (accountsRes.ok) {
        const data = await accountsRes.json()
        // API returns array directly, not { users: [] }
        setAccounts(Array.isArray(data) ? data : data.users || [])
      }

      if (notificationsRes.ok) {
        const data = await notificationsRes.json()
        setSentNotifications(data.notifications || [])
      }
    } catch (error) {
      console.error('Failed to fetch data:', error)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  const applyTemplate = (index: number) => {
    const tmpl = templates[index]
    setType(tmpl.type)
    setTitle(tmpl.title)
    setMessage(tmpl.message)
    setLink(tmpl.link || '')
    setActiveTemplate(index)
  }

  // Clear active template highlight when user manually edits any field
  const handleFieldChange = (setter: (value: string) => void, value: string) => {
    setter(value)
    setActiveTemplate(null)
  }

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim() || !message.trim()) {
      alert(t('titleAndMessageAreRequired'))
      return
    }

    if (!sendToAll && selectedAccounts.length === 0) {
      alert(t('pleaseSelectAtLeastOneUserOrChooseSend'))
      return
    }

    setSending(true)
    try {
      const res = await fetch('/api/sys-control/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type,
          title: title.trim(),
          message: message.trim(),
          link: link.trim() || undefined,
          sendToAll,
          accountIds: sendToAll ? undefined : selectedAccounts,
        }),
      })

      if (res.ok) {
        const data = await res.json()
        alert(typeof data.count === 'number'
          ? t('notificationSentCount', { count: data.count, number: formatting.formatCount(data.count) })
          : t('notificationSentSuccessfully'))
        setTitle('')
        setMessage('')
        setLink('')
        setSelectedAccounts([])
        setActiveTemplate(null)
        fetchData()
      } else {
        const data = await res.json()
        alert(adminError(t, data, 'failedToSendNotification'))
      }
    } catch (error) {
      console.error('Failed to send notification:', error)
      alert(t('failedToSendNotification'))
    } finally {
      setSending(false)
    }
  }

  const handleDelete = async (id: string) => {
    if (!confirm(t('areYouSureYouWantToDeleteThisNotification'))) return

    setDeleting(id)
    try {
      const res = await fetch('/api/sys-control/notifications', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [id] }),
      })

      if (res.ok) {
        fetchData()
      } else {
        const data = await res.json()
        alert(adminError(t, data, 'failedToDeleteNotification'))
      }
    } catch (error) {
      console.error('Failed to delete notification:', error)
      alert(t('failedToDeleteNotification'))
    } finally {
      setDeleting(null)
    }
  }

  const formatDate = (date: string) => {
    return formatting.formatDateTime(date)
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-[48px]">
        <Loader2 aria-hidden="true" className="size-[32px] animate-spin text-pp-fg-muted" />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-[32px]">
      <div>
        <h1 className="flex items-center gap-[8px] text-pp-2xl font-semibold text-pp-fg">
          <Bell aria-hidden="true" className="size-[24px]" />
          {t('sendNotifications')}
        </h1>
        <p className="mt-[4px] text-pp-sm text-pp-fg-muted">{t('sendNotificationsToUsers')}</p>
      </div>

      {/* Quick Templates */}
      <Card>
        <h3 className="mb-[12px] text-pp-sm font-semibold text-pp-fg">{t('quickTemplates')}</h3>
        <div className="flex gap-[8px] overflow-x-auto pb-[4px]">
          {templates.map((tmpl, index) => {
            const Icon = tmpl.icon
            const isActive = activeTemplate === index
            return (
              <Button
                key={tmpl.label}
                type="button"
                data-variant={isActive ? 'primary' : 'secondary'}
                onClick={() => applyTemplate(index)}
                aria-pressed={isActive}
                className="min-h-[44px] shrink-0 whitespace-nowrap"
              >
                <Icon aria-hidden="true" className="size-[16px] shrink-0" />
                {tmpl.label}
              </Button>
            )
          })}
        </div>
      </Card>

      {/* Send Notification Form */}
      <Card className="p-0">
        <div className="border-b border-pp-border px-[16px] py-[12px]">
          <h2 className="flex items-center gap-[8px] text-pp-lg font-semibold text-pp-fg">
            <Send aria-hidden="true" className="size-[20px]" />
            {t('newNotification')}
          </h2>
        </div>
        <form onSubmit={handleSend} className="space-y-[16px] p-[16px]">
          <div className="grid gap-[16px] md:grid-cols-2">
            <div>
              <label htmlFor="notification-type" className="mb-[4px] block text-pp-sm font-medium text-pp-fg-soft">
                {t('type')}
              </label>
              <select
                id="notification-type"
                value={type}
                onChange={(e) => handleFieldChange(setType, e.target.value)}
                className="min-h-[44px] w-full rounded-pp-md border border-pp-border bg-pp-surface px-[12px] py-[8px] text-pp-fg"
              >
                {notificationTypes.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="notification-title" className="mb-[4px] block text-pp-sm font-medium text-pp-fg-soft">
                {t('title')}
              </label>
              <Input
                id="notification-title"
                type="text"
                value={title}
                onChange={(e) => handleFieldChange(setTitle, e.target.value)}
                placeholder={t('notificationTitle')}
                required
                className="min-h-[44px]"
              />
            </div>
          </div>

          <div>
            <label htmlFor="notification-message" className="mb-[4px] block text-pp-sm font-medium text-pp-fg-soft">
              {t('message')}
            </label>
            <Textarea
              id="notification-message"
              value={message}
              onChange={(e) => handleFieldChange(setMessage, e.target.value)}
              rows={3}
              placeholder={t('notificationMessage')}
              required
              className="w-full"
            />
          </div>

          <div>
            <label htmlFor="notification-link" className="mb-[4px] block text-pp-sm font-medium text-pp-fg-soft">
              {t('linkOptional')}
            </label>
            <Input
              id="notification-link"
              type="text"
              value={link}
              onChange={(e) => handleFieldChange(setLink, e.target.value)}
              placeholder={t('eGAccountBilling')}
              className="min-h-[44px]"
            />
          </div>

          <div className="space-y-[12px]">
            <label htmlFor="send-to-all" className="flex min-h-[44px] cursor-pointer items-center gap-[12px]">
              <Checkbox
                id="send-to-all"
                checked={sendToAll}
                onCheckedChange={(checked) => setSendToAll(checked === true)}
                className={hierarchyStyles.checkbox}
              >
                <CheckboxIndicator>
                  <Check aria-hidden="true" className="size-3.5" />
                </CheckboxIndicator>
              </Checkbox>
              <span className="text-pp-sm font-medium text-pp-fg-soft">
                {t('sendAllCount', { count: accounts.length, number: formatting.formatCount(accounts.length) })}
              </span>
            </label>

            {!sendToAll && (
              <div className="max-h-[192px] overflow-y-auto rounded-pp-md border border-pp-border p-[16px]">
                <div className="space-y-[8px]">
                  {accounts.map((account) => (
                    <label
                      key={account.id}
                      className="flex min-h-[44px] cursor-pointer items-center gap-[12px] rounded-pp-md p-[8px] transition-colors hover:bg-pp-surface-2"
                    >
                      <Checkbox
                        checked={selectedAccounts.includes(account.id)}
                        onCheckedChange={(checked) => {
                          setSelectedAccounts((previous) => checked === true
                            ? [...previous, account.id]
                            : previous.filter((id) => id !== account.id))
                        }}
                        className={hierarchyStyles.checkbox}
                      >
                        <CheckboxIndicator>
                          <Check aria-hidden="true" className="size-3.5" />
                        </CheckboxIndicator>
                      </Checkbox>
                      <span>
                        <span className="block text-pp-sm font-medium text-pp-fg">{account.fullName}</span>
                        <span className="block text-pp-xs text-pp-fg-muted">
                          <bdi dir="ltr">{account.email}</bdi>
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="pt-[16px]">
            <Button
              type="submit"
              data-variant="primary"
              className="min-h-[44px]"
              disabled={sending}
            >
              {sending ? (
                <Loader2 aria-hidden="true" className="size-[16px] animate-spin" />
              ) : (
                <Send aria-hidden="true" className="size-[16px]" />
              )}
              {sending ? t('sending') : t('sendNotification')}
            </Button>
          </div>
        </form>
      </Card>

      {/* Sent Notifications History */}
      <Card className="p-0">
        <div className="border-b border-pp-border px-[16px] py-[12px]">
          <h2 className="text-pp-lg font-semibold text-pp-fg">{t('recentNotifications')}</h2>
        </div>
        <div className="divide-y divide-pp-border">
          {sentNotifications.length === 0 ? (
            <p className="p-[24px] text-center text-pp-sm text-pp-fg-muted">
              {t('noNotificationsSentYet')}
            </p>
          ) : (
            sentNotifications.map((notification) => {
              const typeConfig = notificationTypes.find((t) => t.value === notification.type)
              const Icon = typeConfig?.icon || Bell

              return (
                <div key={notification.id} className="px-[16px] py-[16px]">
                  <div className="flex items-start gap-[16px]">
                    <div className="rounded-pp-md bg-pp-surface-2 p-[8px]">
                      <Icon aria-hidden="true" className={cn('size-[20px]', typeConfig?.color || 'text-pp-fg-muted')} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-[8px]">
                        <p className="min-w-0 break-words font-medium text-pp-fg">{notification.title}</p>
                        <div className="flex shrink-0 items-center gap-[8px]">
                          <span className="text-pp-xs text-pp-fg-muted">
                            {formatDate(notification.createdAt)}
                          </span>
                          <Button
                            data-variant="ghost"
                            aria-label={t('deleteNotification')}
                            title={t('deleteNotification')}
                            className="min-h-[44px] min-w-[44px] px-0"
                            onClick={() => { void handleDelete(notification.id) }}
                            disabled={deleting === notification.id}
                          >
                            {deleting === notification.id ? (
                              <Loader2 aria-hidden="true" className="size-[16px] animate-spin" />
                            ) : (
                              <Trash2 aria-hidden="true" className="size-[16px] text-pp-danger" />
                            )}
                          </Button>
                        </div>
                      </div>
                      <p className="mt-[4px] text-pp-sm text-pp-fg-soft">{notification.message}</p>
                      <p className="mt-[4px] text-pp-xs text-pp-fg-muted">
                        {t('to')}{' '}
                        {notification.accountName ||
                          (notification.accountEmail ? (
                            <bdi dir="ltr">{notification.accountEmail}</bdi>
                          ) : (
                            t('unknown')
                          ))}
                        {notification.isRead && (
                          <span className="ms-[8px] text-pp-success">{t('read')}</span>
                        )}
                      </p>
                    </div>
                  </div>
                </div>
              )
            })
          )}
        </div>
      </Card>
    </div>
  )
}
