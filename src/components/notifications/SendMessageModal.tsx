'use client'

import { useState, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { Check } from 'lucide-react'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Modal } from '@/components/ui/modal'
import { errorContractHeaders } from '@/lib/errors/contract'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { useErrorDisplay } from '@/lib/errors/adapter'
import type { NotificationChannel, SendNotificationResult } from '@/lib/notifications/types'
import { touchCheckbox, touchCheckboxMark } from '@/components/ui/touch-target'

interface Recipient {
  contact: string
  name?: string
  type?: 'customer' | 'supplier' | 'staff' | 'manual'
  id?: string
}

interface Template {
  id: string
  name: string
  channel: NotificationChannel
}

interface Customer {
  id: string
  name: string
  phone?: string | null
  email?: string | null
}

/**
 * The list of the destinations when the screen opens without any.
 *
 * The list is one and the same for every opening of the screen: a new list
 * on every render would make the screen read itself again and again.
 */
const NO_RECIPIENTS: Recipient[] = []

/**
 * One destination of a message: a recipient and the channel it is reached on.
 *
 * The outcome of a batch is written per recipient and per channel, so a
 * destination that failed is known exactly: the same recipient on another
 * channel may have gone out.
 */
interface PendingDelivery {
  contact: string
  channel: 'sms' | 'email'
}

interface SendMessageModalProps {
  isOpen: boolean
  onClose: () => void
  // Pre-fill options
  defaultRecipients?: Recipient[]
  defaultChannel?: 'sms' | 'email'
  entityType?: string
  entityId?: string
  entityReference?: string
  // Callback after sending
  onSent?: (result: SendNotificationResult) => void
}

export function SendMessageModal({
  isOpen,
  onClose,
  defaultRecipients = NO_RECIPIENTS,
  defaultChannel = 'sms',
  entityType,
  entityId,
  entityReference,
  onSent,
}: SendMessageModalProps) {
  const t = useTranslations('notificationSettings')
  const { describe } = useErrorDisplay()
  const [channel, setChannel] = useState<'sms' | 'email' | 'both'>(defaultChannel)
  const [recipients, setRecipients] = useState<Recipient[]>(defaultRecipients)
  const [newRecipient, setNewRecipient] = useState('')
  const [useTemplate, setUseTemplate] = useState(false)
  const [templates, setTemplates] = useState<Template[]>([])
  const [selectedTemplateId, setSelectedTemplateId] = useState('')
  const [smsContent, setSmsContent] = useState('')
  const [emailSubject, setEmailSubject] = useState('')
  const [emailBody, setEmailBody] = useState('')
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState<SendNotificationResult | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [showCustomerPicker, setShowCustomerPicker] = useState(false)
  const [customerSearch, setCustomerSearch] = useState('')
  const [customers, setCustomers] = useState<Customer[]>([])
  const [loadingCustomers, setLoadingCustomers] = useState(false)
  // The destinations of the last batch that failed. They are the destinations
  // of the next try: a message that went out is never sent again.
  const [failedDeliveries, setFailedDeliveries] = useState<PendingDelivery[] | null>(null)
  // The contacts an earlier batch of this opening already tried. A recipient
  // added after that batch has never been tried, so the next try carries it.
  const [attemptedContacts, setAttemptedContacts] = useState<string[]>([])

  useEffect(() => {
    if (isOpen) {
      fetchTemplates()
      setRecipients(defaultRecipients)
      setChannel(defaultChannel)
      setResult(null)
      setFailure(null)
      setFailedDeliveries(null)
      setAttemptedContacts([])
    }
  }, [isOpen, defaultRecipients, defaultChannel])

  const fetchTemplates = async () => {
    try {
      const res = await fetch('/api/notification-templates?all=true')
      if (res.ok) {
        const data = await res.json()
        // Handle both array and {data: [...]} response formats
        setTemplates(Array.isArray(data) ? data : data.data || [])
      }
    } catch (error) {
      console.error('Failed to fetch templates:', error)
    }
  }

  const searchCustomers = async (search: string) => {
    if (!search.trim()) {
      setCustomers([])
      return
    }

    setLoadingCustomers(true)
    try {
      const res = await fetch(`/api/customers?search=${encodeURIComponent(search)}&pageSize=10`)
      if (res.ok) {
        const data = await res.json()
        setCustomers(Array.isArray(data) ? data : data.data || [])
      }
    } catch (error) {
      console.error('Failed to search customers:', error)
    } finally {
      setLoadingCustomers(false)
    }
  }

  const addCustomerAsRecipient = (customer: Customer) => {
    const contact = channel === 'email' ? customer.email : customer.phone
    if (!contact) return

    // Check for duplicates
    if (recipients.some(r => r.contact === contact)) return

    setRecipients([
      ...recipients,
      {
        contact,
        name: customer.name,
        type: 'customer',
        id: customer.id,
      },
    ])
    setShowCustomerPicker(false)
    setCustomerSearch('')
    setCustomers([])
  }

  const addRecipient = () => {
    if (!newRecipient.trim()) return

    // Validate format based on channel
    if (channel === 'sms' || channel === 'both') {
      // Basic phone validation - allow digits, +, -, spaces
      if (!/^[\d\s+()-]+$/.test(newRecipient)) {
        // Might be email
        if (!newRecipient.includes('@')) {
          return
        }
      }
    }

    setRecipients([...recipients, { contact: newRecipient.trim(), type: 'manual' }])
    setNewRecipient('')
  }

  const removeRecipient = (index: number) => {
    setRecipients(recipients.filter((_, i) => i !== index))
  }

  /**
   * The sentence of one failed recipient.
   *
   * The route answers the outcome of every recipient inside a successful
   * response, so the result of the operation decides, not the status of the
   * answer.
   */
  const failureTextOf = (outcome: { issue?: { code: string }; errorMessage?: string }): string => {
    const descriptor = outcome.issue
      ? resolveErrorDescriptor({ issue: outcome.issue })
      : resolveErrorDescriptor({ error: outcome.errorMessage })

    return descriptor ? describe(descriptor) : describe({ code: 'DELIVERY_FAILED' })
  }

  /**
   * The channels a batch of the screen reaches.
   */
  const channelsOf = (value: 'sms' | 'email' | 'both'): Array<'sms' | 'email'> =>
    value === 'both' ? ['sms', 'email'] : [value]

  /**
   * The destinations of a batch: every recipient on every channel of the
   * batch.
   */
  const deliveriesOf = (
    list: Recipient[],
    channels: Array<'sms' | 'email'>,
  ): PendingDelivery[] =>
    list.flatMap((recipient) =>
      channels.map((one) => ({ contact: recipient.contact, channel: one })),
    )

  /**
   * The destinations of the next try.
   *
   * The first try carries every recipient on every channel of the batch. A
   * try after a partial failure carries the destinations that failed only: a
   * message that went out is never sent again.
   */
  const pendingDeliveries = (): PendingDelivery[] => {
    if (!failedDeliveries) return deliveriesOf(recipients, channelsOf(channel))

    // The try follows the list as it is now: a failed recipient that was
    // removed is not tried again, and a recipient added after the last batch
    // is tried on every channel of the batch.
    const current = new Set(recipients.map((r) => r.contact))
    const retried = failedDeliveries.filter((delivery) => current.has(delivery.contact))
    const added = recipients.filter((r) => !attemptedContacts.includes(r.contact))
    return [...retried, ...deliveriesOf(added, channelsOf(channel))]
  }

  /**
   * The recipients of one channel, in the order of the destinations.
   */
  const recipientsOfChannel = (
    deliveries: PendingDelivery[],
    one: 'sms' | 'email',
  ): Recipient[] => {
    const list: Recipient[] = []
    for (const delivery of deliveries) {
      if (delivery.channel !== one) continue
      const recipient = recipients.find((r) => r.contact === delivery.contact)
      list.push(recipient ?? { contact: delivery.contact, type: 'manual' })
    }
    return list
  }

  const handleSend = async () => {
    if (!isOpen) return
    if (recipients.length === 0) return

    const deliveries = pendingDeliveries()
    if (deliveries.length === 0) return

    setSending(true)
    setResult(null)
    setFailure(null)

    // The result of the whole batch: the destinations of a channel travel
    // together, and every channel answers for itself.
    const combined: SendNotificationResult = {
      success: true,
      results: [],
      totalSent: 0,
      totalFailed: 0,
    }
    let answered = true

    /**
     * The result of the batch as it stands.
     *
     * The answer of a channel is written as soon as it settles, so a channel
     * that never answers never hides the answer of the channels that
     * answered.
     */
    const publish = (): SendNotificationResult => {
      const snapshot: SendNotificationResult = {
        success: answered && combined.totalFailed === 0,
        results: [...combined.results],
        totalSent: combined.totalSent,
        totalFailed: combined.totalFailed,
      }
      setResult(snapshot)
      return snapshot
    }

    const channels = Array.from(new Set(deliveries.map((delivery) => delivery.channel)))

    await Promise.all(
      channels.map(async (one) => {
        const group = recipientsOfChannel(deliveries, one)
        if (group.length === 0) return

        const payload: Record<string, unknown> = {
          channel: one,
          recipients: group,
          entityType,
          entityId,
          entityReference,
        }

        if (useTemplate && selectedTemplateId) {
          payload.templateId = selectedTemplateId
        } else {
          if (one === 'sms') {
            payload.smsContent = smsContent
          } else {
            payload.emailSubject = emailSubject
            payload.emailBody = emailBody
          }
        }

        try {
          const res = await fetch('/api/send-notification', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
            body: JSON.stringify(payload),
          })

          const data: SendNotificationResult | null = await res.json().catch(() => null)

          if (!res.ok || !data) {
            // The channel answered nothing that can be read: its
            // destinations failed, and the destinations of the other
            // channels keep the answer they already have.
            answered = false
            combined.totalFailed += group.length

            for (const recipient of group) {
              combined.results.push({
                channel: one,
                recipient: recipient.contact,
                success: false,
                errorMessage: t('sendModal.networkFailed'),
                issue: { code: 'DELIVERY_FAILED' },
              })
            }
          } else {
            combined.results.push(...data.results)
            combined.totalSent += data.totalSent
            combined.totalFailed += data.totalFailed
          }
        } catch {
          // The network failed for this channel: the destinations of this
          // channel failed, and the destinations of the other channels keep
          // the answer they already have.
          answered = false
          combined.totalFailed += group.length

          for (const recipient of group) {
            combined.results.push({
              channel: one,
              recipient: recipient.contact,
              success: false,
              errorMessage: t('sendModal.networkFailed'),
              issue: { code: 'DELIVERY_FAILED' },
            })
          }
        } finally {
          // The answer of this channel is recorded as soon as it settles.
          publish()
        }
      }),
    )

    const snapshot = publish()
    onSent?.(snapshot)

    // A failed send answers 200 with a failed result, so the result of the
    // operation decides whether the message went out.
    const failedRecipients = snapshot.results.filter((r) => !r.success)

    // The destinations that failed are the destinations of the next try: a
    // message that went out is never sent again.
    setAttemptedContacts((before) =>
      Array.from(new Set([...before, ...deliveries.map((delivery) => delivery.contact)])),
    )
    setFailedDeliveries(
      failedRecipients.map((r) => ({ contact: r.recipient, channel: r.channel })),
    )

    if (!snapshot.success || failedRecipients.length > 0) {
      setFailure(
        failedRecipients.length > 0
          ? failureTextOf(failedRecipients[0])
          : describe({ code: 'DELIVERY_FAILED' })
      )
    }

    // Auto-close on complete success
    if (snapshot.success && snapshot.totalFailed === 0) {
      setTimeout(onClose, 2000)
    }

    setSending(false)
  }

  /**
   * The number of the destinations of the next try: a try after a partial
   * failure names the recipients that did not get their message.
   */
  const pendingRecipientCount = new Set(pendingDeliveries().map((d) => d.contact)).size

  const isValid = () => {
    if (recipients.length === 0) return false

    if (useTemplate) {
      return !!selectedTemplateId
    }

    if (channel === 'sms' || channel === 'both') {
      if (!smsContent.trim()) return false
    }

    if (channel === 'email' || channel === 'both') {
      if (!emailSubject.trim() || !emailBody.trim()) return false
    }

    return true
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={t('sendModal.title')}>
      <div className="p-4 space-y-4">
        {/* Channel Selection */}
        <div>
          <Label>{t('sendModal.channel')}</Label>
          <div className="flex flex-wrap gap-2 mt-1">
            <Button
              type="button"
              variant={channel === 'sms' ? 'default' : 'outline'}
              size="sm"
              onClick={() => setChannel('sms')}
              className="h-auto min-h-[44px] xl:min-h-0"
            >
              {t('sendModal.sms')}
            </Button>
            <Button
              type="button"
              variant={channel === 'email' ? 'default' : 'outline'}
              size="sm"
              onClick={() => setChannel('email')}
              className="h-auto min-h-[44px] xl:min-h-0"
            >
              {t('sendModal.email')}
            </Button>
            <Button
              type="button"
              variant={channel === 'both' ? 'default' : 'outline'}
              size="sm"
              onClick={() => setChannel('both')}
              className="h-auto min-h-[44px] xl:min-h-0"
            >
              {t('sendModal.both')}
            </Button>
          </div>
        </div>

        {/* Recipients */}
        <div>
          <Label>{t('sendModal.recipients')}</Label>
          <div className="mt-1 flex flex-wrap gap-2">
            <Input
              value={newRecipient}
              onChange={(e) => setNewRecipient(e.target.value)}
              placeholder={channel === 'email' ? 'email@example.com' : '+965 5000 0000'}
              onKeyDown={(e) => e.key === 'Enter' && addRecipient()}
              className="flex-1 min-w-[160px]"
            />
            <Button type="button" onClick={addRecipient} className="h-auto min-h-[44px] xl:min-h-0">
              {t('sendModal.add')}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowCustomerPicker(!showCustomerPicker)}
              className="h-auto min-h-[44px] xl:min-h-0"
            >
              {showCustomerPicker ? t('sendModal.hide') : t('sendModal.fromCustomers')}
            </Button>
          </div>

          {/* Customer Picker */}
          {showCustomerPicker && (
            <div className="mt-2 p-3 bg-pp-surface-2 rounded-md">
              <Input
                value={customerSearch}
                onChange={(e) => {
                  setCustomerSearch(e.target.value)
                  searchCustomers(e.target.value)
                }}
                placeholder={t('sendModal.searchCustomers')}
              />
              {loadingCustomers && (
                <p className="text-sm text-pp-fg-muted mt-2">{t('sendModal.searching')}</p>
              )}
              {customers.length > 0 && (
                <div className="mt-2 max-h-[150px] overflow-y-auto divide-y divide-pp-border border border-pp-border rounded-md bg-pp-surface">
                  {customers.map((c) => {
                    const contact = channel === 'email' ? c.email : c.phone
                    const hasContact = !!contact
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => hasContact && addCustomerAsRecipient(c)}
                        disabled={!hasContact}
                        className={`w-full min-h-[44px] xl:min-h-0 text-start px-3 py-2 text-sm hover:bg-pp-surface-2 ${!hasContact ? 'opacity-50 cursor-not-allowed' : ''}`}
                      >
                        <div className="font-medium">{c.name}</div>
                        <div className="text-pp-fg-muted text-xs">
                          {contact ? (
                            <bdi dir="ltr">{contact}</bdi>
                          ) : channel === 'email' ? (
                            t('sendModal.noEmail')
                          ) : (
                            t('sendModal.noPhone')
                          )}
                        </div>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {recipients.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {recipients.map((r, i) => (
                <span
                  key={i}
                  className={`inline-flex items-center gap-1 ps-2.5 pe-1 py-0.5 rounded-full text-sm ${
                    r.type === 'customer' ? 'bg-pp-info-soft' : 'bg-pp-surface-2'
                  }`}
                >
                  {r.name ? <>{r.name} (<bdi dir="ltr">{r.contact}</bdi>)</> : <bdi dir="ltr">{r.contact}</bdi>}
                  <button
                    type="button"
                    onClick={() => removeRecipient(i)}
                    aria-label={t('sendModal.removeRecipient', { name: r.name || r.contact })}
                    className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center text-pp-fg-muted hover:text-pp-danger"
                  >
                    &times;
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Template Toggle */}
        <label className="flex items-center gap-2 min-h-[44px] xl:min-h-0">
          <Checkbox
            checked={useTemplate}
            onCheckedChange={(checked) => setUseTemplate(checked === true)}
            aria-label={t('sendModal.useTemplate')}
            className={touchCheckbox}
          >
            <CheckboxIndicator className={touchCheckboxMark}>
              <Check size={12} aria-hidden="true" />
            </CheckboxIndicator>
          </Checkbox>
          <span className="text-sm">{t('sendModal.useTemplate')}</span>
        </label>

        {/* Template Selection */}
        {useTemplate ? (
          <div>
            <Label>{t('sendModal.template')}</Label>
            <select
              className="mt-1 block w-full min-h-[44px] xl:min-h-0 rounded-md border border-pp-border-strong bg-pp-surface text-pp-fg shadow-pp-sm focus:border-pp-primary focus:ring-pp-ring text-[16px] md:text-sm px-3 py-2"
              value={selectedTemplateId}
              onChange={(e) => setSelectedTemplateId(e.target.value)}
            >
              <option value="">{t('sendModal.selectTemplate')}</option>
              {templates
                .filter((tpl) => tpl.channel === channel || tpl.channel === 'both')
                .map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name} ({tpl.channel})
                  </option>
                ))}
            </select>
          </div>
        ) : (
          <>
            {/* SMS Content */}
            {(channel === 'sms' || channel === 'both') && (
              <div>
                <Label>{t('sendModal.smsMessage')}</Label>
                <textarea
                  className="mt-1 block w-full min-h-[44px] xl:min-h-0 rounded-md border border-pp-border-strong bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted shadow-pp-sm focus:border-pp-primary focus:ring-pp-ring text-[16px] md:text-sm px-3 py-2"
                  rows={3}
                  value={smsContent}
                  onChange={(e) => setSmsContent(e.target.value)}
                  placeholder={t('sendModal.smsPlaceholder')}
                />
                <p className="text-xs text-pp-fg-muted mt-1">
                  {t('sendModal.characters', { count: smsContent.length })}
                </p>
              </div>
            )}

            {/* Email Content */}
            {(channel === 'email' || channel === 'both') && (
              <>
                <div>
                  <Label>{t('sendModal.emailSubject')}</Label>
                  <Input
                    value={emailSubject}
                    onChange={(e) => setEmailSubject(e.target.value)}
                    placeholder={t('sendModal.subjectPlaceholder')}
                  />
                </div>
                <div>
                  <Label>{t('sendModal.emailBody')}</Label>
                  <textarea
                    className="mt-1 block w-full min-h-[44px] xl:min-h-0 rounded-md border border-pp-border-strong bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted shadow-pp-sm focus:border-pp-primary focus:ring-pp-ring text-[16px] md:text-sm px-3 py-2"
                    rows={6}
                    value={emailBody}
                    onChange={(e) => setEmailBody(e.target.value)}
                    placeholder={t('sendModal.bodyPlaceholder')}
                  />
                </div>
              </>
            )}
          </>
        )}

        {/* Result Display */}
        {result && (
          <div
            className={`p-3 rounded-md ${
              result.success ? 'bg-pp-success-soft text-pp-success' : 'bg-pp-danger-soft text-pp-danger'
            }`}
          >
            {result.success ? (
              <p>{t('sendModal.sentSummary', { count: result.totalSent })}</p>
            ) : (
              <div>
                <p>{t('sendModal.failedSummary')}</p>
                {result.results
                  .filter((r) => !r.success)
                  .slice(0, 3)
                  .map((r, i) => (
                    <p key={i} className="text-xs mt-1">
                      <bdi dir="ltr">{r.recipient}</bdi>: {failureTextOf(r)}
                    </p>
                  ))}
              </div>
            )}
          </div>
        )}

        {failure && (
          <div className="p-3 rounded-md bg-pp-danger-soft text-pp-danger text-sm">
            {failure}
          </div>
        )}

        {/* Actions */}
        <div className="flex flex-wrap justify-end gap-2 pt-4 border-t border-pp-border">
          <Button type="button" variant="outline" onClick={onClose} className="h-auto min-h-[44px] xl:min-h-0">
            {t('sendModal.cancel')}
          </Button>
          <Button
            type="button"
            onClick={() => { if (isOpen) handleSend() }}
            disabled={!isOpen || sending || !isValid()}
            className="h-auto min-h-[44px] xl:min-h-0"
          >
            {sending ? t('sendModal.sending') : t('sendModal.send', { count: pendingRecipientCount })}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
