'use client'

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
import { Input } from '@ui-sdk/react/input'
import { Textarea } from '@ui-sdk/react/textarea'
import { Card } from '@/components/pospay/Card'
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

const notificationTypes = [
  { value: 'info', label: 'Info', icon: Info, color: 'text-pp-info' },
  { value: 'warning', label: 'Warning', icon: AlertTriangle, color: 'text-pp-warning' },
  { value: 'billing', label: 'Billing', icon: CreditCard, color: 'text-pp-accent' },
  { value: 'security', label: 'Security', icon: Shield, color: 'text-pp-danger' },
  { value: 'success', label: 'Success', icon: Check, color: 'text-pp-success' },
]

interface Template {
  label: string
  icon: typeof Clock
  type: string
  title: string
  message: string
  link?: string
}

const templates: Template[] = [
  {
    label: 'Subscription Expiring',
    icon: Clock,
    type: 'billing',
    title: 'Your subscription is expiring soon',
    message: 'Your subscription will end in a few days. Upgrade now to keep all your data and continue using all features.',
    link: '/account/billing',
  },
  {
    label: 'Payment Reminder',
    icon: CreditCard,
    type: 'billing',
    title: 'Payment reminder',
    message: 'Your subscription payment is due. Please complete the payment to avoid any service interruption.',
    link: '/account/billing',
  },
  {
    label: 'System Maintenance',
    icon: AlertTriangle,
    type: 'warning',
    title: 'Scheduled maintenance',
    message: 'We will be performing scheduled maintenance. Some features may be temporarily unavailable.',
  },
  {
    label: 'New Feature',
    icon: Sparkles,
    type: 'info',
    title: 'New feature available!',
    message: 'We\'ve added exciting new features to improve your experience. Check them out!',
  },
  {
    label: 'Welcome',
    icon: Check,
    type: 'success',
    title: 'Welcome to Smart POS!',
    message: 'Thank you for joining Smart POS. We\'re excited to have you on board. Get started by setting up your first company.',
    link: '/account',
  },
]

export default function AdminNotificationsPage() {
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
      alert('Title and message are required')
      return
    }

    if (!sendToAll && selectedAccounts.length === 0) {
      alert('Please select at least one user or choose "Send to All"')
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
        alert(data.message || 'Notification sent successfully!')
        setTitle('')
        setMessage('')
        setLink('')
        setSelectedAccounts([])
        setActiveTemplate(null)
        fetchData()
      } else {
        const data = await res.json()
        alert(data.error || 'Failed to send notification')
      }
    } catch (error) {
      console.error('Failed to send notification:', error)
      alert('Failed to send notification')
    } finally {
      setSending(false)
    }
  }

  const handleDelete = async (id: string) => {
    if (!confirm('Are you sure you want to delete this notification?')) return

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
        alert(data.error || 'Failed to delete notification')
      }
    } catch (error) {
      console.error('Failed to delete notification:', error)
      alert('Failed to delete notification')
    } finally {
      setDeleting(null)
    }
  }

  const formatDate = (date: string) => {
    return new Date(date).toLocaleString()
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
          Send Notifications
        </h1>
        <p className="mt-[4px] text-pp-sm text-pp-fg-muted">Send notifications to users</p>
      </div>

      {/* Quick Templates */}
      <Card>
        <h3 className="mb-[12px] text-pp-sm font-semibold text-pp-fg">Quick Templates</h3>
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
                className="min-h-[44px] shrink-0 whitespace-nowrap xl:min-h-0"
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
            New Notification
          </h2>
        </div>
        <form onSubmit={handleSend} className="space-y-[16px] p-[16px]">
          <div className="grid gap-[16px] md:grid-cols-2">
            <div>
              <label htmlFor="notification-type" className="mb-[4px] block text-pp-sm font-medium text-pp-fg-soft">
                Type
              </label>
              <select
                id="notification-type"
                value={type}
                onChange={(e) => handleFieldChange(setType, e.target.value)}
                className="min-h-[44px] w-full rounded-pp-md border border-pp-border bg-pp-surface px-[12px] py-[8px] text-pp-fg xl:min-h-0"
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
                Title
              </label>
              <Input
                id="notification-title"
                type="text"
                value={title}
                onChange={(e) => handleFieldChange(setTitle, e.target.value)}
                placeholder="Notification title"
                required
                className="min-h-[44px] xl:min-h-0"
              />
            </div>
          </div>

          <div>
            <label htmlFor="notification-message" className="mb-[4px] block text-pp-sm font-medium text-pp-fg-soft">
              Message
            </label>
            <Textarea
              id="notification-message"
              value={message}
              onChange={(e) => handleFieldChange(setMessage, e.target.value)}
              rows={3}
              placeholder="Notification message..."
              required
              className="w-full"
            />
          </div>

          <div>
            <label htmlFor="notification-link" className="mb-[4px] block text-pp-sm font-medium text-pp-fg-soft">
              Link (Optional)
            </label>
            <Input
              id="notification-link"
              type="text"
              value={link}
              onChange={(e) => handleFieldChange(setLink, e.target.value)}
              placeholder="e.g., /account/billing"
              className="min-h-[44px] xl:min-h-0"
            />
          </div>

          <div className="space-y-[12px]">
            <div className="flex items-center gap-[12px]">
              <input
                type="checkbox"
                id="send-to-all"
                checked={sendToAll}
                onChange={(e) => setSendToAll(e.target.checked)}
                className="size-[16px] accent-pp-accent"
              />
              <label htmlFor="send-to-all" className="text-pp-sm font-medium text-pp-fg-soft">
                Send to all users ({accounts.length} users)
              </label>
            </div>

            {!sendToAll && (
              <div className="max-h-[192px] overflow-y-auto rounded-pp-md border border-pp-border p-[16px]">
                <div className="space-y-[8px]">
                  {accounts.map((account) => (
                    <label
                      key={account.id}
                      className="flex cursor-pointer items-center gap-[12px] rounded-pp-md p-[8px] transition-colors hover:bg-pp-surface-2"
                    >
                      <input
                        type="checkbox"
                        checked={selectedAccounts.includes(account.id)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedAccounts([...selectedAccounts, account.id])
                          } else {
                            setSelectedAccounts(selectedAccounts.filter((id) => id !== account.id))
                          }
                        }}
                        className="size-[16px] accent-pp-accent"
                      />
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
              className="min-h-[44px] xl:min-h-0"
              disabled={sending}
            >
              {sending ? (
                <Loader2 aria-hidden="true" className="size-[16px] animate-spin" />
              ) : (
                <Send aria-hidden="true" className="size-[16px]" />
              )}
              {sending ? 'Sending...' : 'Send Notification'}
            </Button>
          </div>
        </form>
      </Card>

      {/* Sent Notifications History */}
      <Card className="p-0">
        <div className="border-b border-pp-border px-[16px] py-[12px]">
          <h2 className="text-pp-lg font-semibold text-pp-fg">Recent Notifications</h2>
        </div>
        <div className="divide-y divide-pp-border">
          {sentNotifications.length === 0 ? (
            <p className="p-[24px] text-center text-pp-sm text-pp-fg-muted">
              No notifications sent yet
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
                            aria-label="Delete notification"
                            title="Delete notification"
                            className="min-h-[44px] min-w-[44px] px-0 xl:min-h-0 xl:min-w-0"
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
                        To:{' '}
                        {notification.accountName ||
                          (notification.accountEmail ? (
                            <bdi dir="ltr">{notification.accountEmail}</bdi>
                          ) : (
                            'Unknown'
                          ))}
                        {notification.isRead && (
                          <span className="ms-[8px] text-pp-success">Read</span>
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
