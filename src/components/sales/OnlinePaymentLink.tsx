'use client'

import { useCallback, useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Checkbox } from '@ui-sdk/react/checkbox'
import { Field, FieldDescription, FieldError, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { Copy, Link2, RefreshCw } from 'lucide-react'
import { toast } from '@/components/ui/toast'
import { isCustomerEmail } from '@/lib/payments/gateways/customer-requirements'

/**
 * The online payment link of a sale.
 *
 * The customer pays on the hosted page of the provider of the company. This
 * part creates the link, shows it, and asks the provider about the payment
 * when a member of the company wants to know where it stands.
 *
 * The rows that wait for a person are shown read-only: the money of the
 * customer was taken and it is not applied to the sale yet.
 *
 * The words of the screen are the words of the product: the screen is read in
 * Arabic and in English, and it says the same thing in both.
 */

interface ProviderOption {
  provider: string
  label: string
  configured: boolean
  /** The fields of the customer the provider requires at a checkout. */
  requiredCustomerFields?: string[]
}

interface LinkRow {
  id: string
  provider: string
  orderRef: string
  status: string
  amount: string
  currency: string
  url: string | null
  createdAt: string
  expiresAt: string
}

interface ReviewRow {
  id: string
  status: string
  reason: string | null
  amount: string
  currency: string
  createdAt: string
}

export function OnlinePaymentLink({
  saleId,
  outstandingLabel,
  canPay,
}: {
  saleId: string
  outstandingLabel: string
  canPay: boolean
}) {
  const t = useTranslations('common')
  const [providers, setProviders] = useState<ProviderOption[]>([])
  const [link, setLink] = useState<LinkRow | null>(null)
  const [review, setReview] = useState<ReviewRow[]>([])
  const [provider, setProvider] = useState('')
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState<'create' | 'check' | null>(null)
  // The row the provider is being asked about. The member of the company may
  // ask about one row and not about the other ones.
  const [checkingLinkId, setCheckingLinkId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Whether the customer of the sale already carries an email. The address
  // itself never comes to the screen: only the fact that it is missing does.
  const [customerHasEmail, setCustomerHasEmail] = useState(true)
  const [customerEmail, setCustomerEmail] = useState('')
  const [saveEmail, setSaveEmail] = useState(false)
  // The server refused a link because the customer carries no email: the
  // field is shown even when the screen was built before that was known.
  const [serverNeedsEmail, setServerNeedsEmail] = useState(false)

  // The words of the screen for the state of a link. The states the provider
  // knows are the ones that are named; a state nobody knows is shown as it
  // is.
  const statusLabels: Record<string, string> = {
    pending: t('onlinePayment.status.pending'),
    success: t('onlinePayment.status.success'),
    failed: t('onlinePayment.status.failed'),
    cancelled: t('onlinePayment.status.cancelled'),
    duplicate: t('onlinePayment.status.duplicate'),
    needs_review: t('onlinePayment.status.needs_review'),
    refunded: t('onlinePayment.status.refunded'),
    charged_back: t('onlinePayment.status.charged_back'),
  }

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/sales/${saleId}/payment-link`)
      if (!res.ok) return
      const data = await res.json()
      setProviders(data.providers ?? [])
      setLink(data.link ?? null)
      setReview(data.review ?? [])
      setCustomerHasEmail(data.customer?.hasEmail ?? false)
      setProvider((current) => {
        if (current) return current
        const usable = (data.providers ?? []).find((p: ProviderOption) => p.configured)
        return usable?.provider ?? ''
      })
    } catch {
      // The screen stays what it is; the member creates the link again.
    }
  }, [saleId])

  // The link is read again when the money that is still due changes: a link
  // that was created for one amount is not the link of another one.
  useEffect(() => {
    void load()
  }, [load, outstandingLabel, canPay])

  const usable = providers.filter((entry) => entry.configured)

  /** The name of a provider, as the screen shows it. */
  function providerLabel(provider: string | undefined): string {
    if (!provider) return ''
    return providers.find((entry) => entry.provider === provider)?.label ?? provider
  }

  const selectedProvider = usable.find((entry) => entry.provider === provider)

  // A provider that requires the email of the customer cannot start a link for
  // a customer that carries none: the member of the company types it here.
  const showEmailField =
    serverNeedsEmail ||
    ((selectedProvider?.requiredCustomerFields ?? []).includes('email') && !customerHasEmail)

  /**
   * The words of a refusal, decided by the stable code of the answer and not by
   * the sentence the server wrote for a log: the screen says the same thing in
   * Arabic and in English, whatever language the server answered in.
   */
  function messageForError(
    payload: { code?: string; outstanding?: string; field?: string; provider?: string } | null,
    fallback: string,
  ): string {
    switch (payload?.code) {
      case 'AMOUNT_OVER_OUTSTANDING':
        return t('onlinePayment.errors.amountOverOutstanding', {
          amount: payload?.outstanding ?? outstandingLabel,
        })
      case 'SALE_NOT_PAYABLE':
        return t('onlinePayment.errors.saleNotPayable')
      case 'INVALID_AMOUNT':
        return t('onlinePayment.errors.invalidAmount')
      case 'PAYMENT_IN_PROGRESS':
        return t('onlinePayment.errors.paymentInProgress')
      case 'CONNECTOR_NOT_READY':
        return t('onlinePayment.errors.connectorNotReady')
      case 'CURRENCY_MISMATCH':
        return t('onlinePayment.errors.currencyMismatch')
      case 'PAYMENT_LINK_CLOSED':
        return t('onlinePayment.errors.linkClosed')
      case 'CUSTOMER_FIELD_REQUIRED':
        return payload?.field === 'name'
          ? t('onlinePayment.errors.customerNameRequired', {
              provider: providerLabel(payload?.provider),
            })
          : t('onlinePayment.errors.customerEmailRequired', {
              provider: providerLabel(payload?.provider),
            })
      case 'INVALID_CUSTOMER_EMAIL':
        return t('onlinePayment.errors.invalidCustomerEmail')
      case 'PROVIDER_REJECTED':
        return t('onlinePayment.errors.providerRejected')
      default:
        return fallback
    }
  }

  async function createLink() {
    if (!provider) return

    // The provider requires an email and the customer carries none: the link
    // is not sent with an empty field, the member of the company is told what
    // to type.
    const typedEmail = customerEmail.trim()
    if (showEmailField) {
      if (typedEmail === '') {
        setError(
          t('onlinePayment.errors.customerEmailRequired', {
            provider: selectedProvider?.label ?? provider,
          }),
        )
        return
      }
      if (!isCustomerEmail(typedEmail)) {
        setError(t('onlinePayment.errors.invalidCustomerEmail'))
        return
      }
    }

    setBusy('create')
    setError(null)
    try {
      const res = await fetch(`/api/sales/${saleId}/payment-link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          ...(amount.trim() ? { amount: amount.trim() } : {}),
          ...(showEmailField
            ? { customerEmail: typedEmail, saveCustomerEmail: saveEmail }
            : {}),
        }),
      })
      const payload = await res.json().catch(() => null)
      if (!res.ok) {
        setError(messageForError(payload, t('onlinePayment.createFailed')))
        // The server asked for an email the screen did not know was missing.
        if (payload?.code === 'CUSTOMER_FIELD_REQUIRED' && payload?.field === 'email') {
          setServerNeedsEmail(true)
        }
        if (payload?.code === 'PAYMENT_IN_PROGRESS') await load()
        return
      }
      setServerNeedsEmail(false)
      setCustomerEmail('')
      setSaveEmail(false)
      toast.success(t('onlinePayment.linkReady'))
      await load()
    } catch {
      setError(t('onlinePayment.createFailed'))
    } finally {
      setBusy(null)
    }
  }

  /**
   * Asks the provider about one row of the sale.
   *
   * The row is named when the member of the company presses the button of a
   * row: the provider is asked about that row and not about another one. A
   * row that is not named is the open link of the sale.
   */
  async function checkStatus(linkId?: string) {
    setBusy('check')
    setCheckingLinkId(linkId ?? null)
    setError(null)
    try {
      const res = await fetch(`/api/sales/${saleId}/payment-link/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(linkId ? { linkId } : {}),
      })
      const payload = await res.json().catch(() => null)
      if (!res.ok) {
        setError(messageForError(payload, t('onlinePayment.providerUnreachable')))
        return
      }
      await load()
    } catch {
      setError(t('onlinePayment.providerUnreachable'))
    } finally {
      setBusy(null)
      setCheckingLinkId(null)
    }
  }

  async function copyLink() {
    if (!link?.url) return
    try {
      await navigator.clipboard.writeText(link.url)
      toast.success(t('onlinePayment.copied'))
    } catch {
      toast.error(t('onlinePayment.copyFailed'))
    }
  }

  return (
    <div className="bg-pp-surface rounded border border-pp-border">
      <div className="px-4 py-3 flex items-center justify-between border-b border-pp-border font-medium text-pp-fg">
        <span className="flex items-center gap-2">
          <Link2 size={16} /> {t('onlinePayment.title')}
        </span>
      </div>

      <div className="px-4 py-4 space-y-4">
        {usable.length === 0 ? (
          <p className="text-pp-sm text-pp-fg-muted">{t('onlinePayment.noProvider')}</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel>{t('onlinePayment.providerLabel')}</FieldLabel>
              <Select
                value={provider}
                onValueChange={(value: string | null) => setProvider(value ?? '')}
                items={usable.map((entry) => ({
                  value: entry.provider,
                  label: entry.label,
                }))}
              >
                <SelectLabel>{t('onlinePayment.providerLabel')}</SelectLabel>
                <SelectTrigger className="min-h-[44px] w-full rounded border border-pp-border-strong bg-pp-surface px-2.5 text-sm text-pp-fg">
                  <SelectValue placeholder={t('onlinePayment.chooseProvider')} />
                </SelectTrigger>
                <SelectContent>
                  {usable.map((entry) => (
                    <SelectItem key={entry.provider} value={entry.provider}>
                      {entry.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldDescription>{t('onlinePayment.providerDescription')}</FieldDescription>
            </Field>

            <Field>
              <FieldLabel>{t('onlinePayment.amountLabel')}</FieldLabel>
              <Input
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                inputMode="decimal"
                placeholder={outstandingLabel}
                className="min-h-[44px] w-full rounded border border-pp-border-strong bg-pp-surface px-2.5 text-sm text-pp-fg"
              />
              <FieldDescription>
                {t('onlinePayment.amountDescription', { amount: outstandingLabel })}
              </FieldDescription>
              <FieldError />
            </Field>
          </div>
        )}

        {showEmailField ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel>{t('onlinePayment.customerEmailLabel')}</FieldLabel>
              <Input
                type="email"
                value={customerEmail}
                onChange={(event) => setCustomerEmail(event.target.value)}
                placeholder={t('onlinePayment.customerEmailPlaceholder')}
                className="min-h-[44px] w-full rounded border border-pp-border-strong bg-pp-surface px-2.5 text-sm text-pp-fg"
              />
              <FieldDescription>
                {t('onlinePayment.customerEmailDescription', {
                  provider: selectedProvider?.label ?? provider,
                })}
              </FieldDescription>
              <FieldError />
            </Field>

            <label className="flex min-h-[44px] items-center gap-2 text-sm text-pp-fg">
              <Checkbox
                checked={saveEmail}
                onCheckedChange={(next) => setSaveEmail(next === true)}
              />
              {t('onlinePayment.saveEmailToCustomer')}
            </label>
          </div>
        ) : null}

        {error ? (
          <p role="alert" className="text-pp-sm text-pp-danger">
            {error}
          </p>
        ) : null}

        {usable.length > 0 ? (
          <Button
            type="button"
            onClick={() => void createLink()}
            disabled={!provider || busy !== null || !canPay}
            className="min-h-[44px]"
          >
            {busy === 'create' ? t('onlinePayment.creating') : t('onlinePayment.create')}
          </Button>
        ) : null}

        {link ? (
          <div className="space-y-2 rounded border border-pp-border bg-pp-surface-2 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-pp-sm font-medium text-pp-fg">
                {statusLabels[link.status] ?? link.status}
              </span>
              <span className="text-pp-xs text-pp-fg-muted">{link.orderRef}</span>
            </div>

            {link.url ? (
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  readOnly
                  value={link.url}
                  className="min-h-[44px] w-full rounded border border-pp-border-strong bg-pp-surface px-2.5 text-sm text-pp-fg"
                  aria-label={t('onlinePayment.linkLabel')}
                />
                <Button
                  type="button"
                  onClick={() => void copyLink()}
                  className="min-h-[44px] shrink-0"
                >
                  <Copy size={14} />
                  {t('onlinePayment.copy')}
                </Button>
              </div>
            ) : null}

            <Button
              type="button"
              onClick={() => void checkStatus(link.id)}
              disabled={busy !== null || link.status === 'success'}
              className="min-h-[44px]"
            >
              <RefreshCw size={14} />
              {busy === 'check' && checkingLinkId === link.id
                ? t('onlinePayment.checking')
                : t('onlinePayment.check')}
            </Button>
          </div>
        ) : null}

        {review.length > 0 ? (
          <div className="space-y-2">
            <p className="text-pp-sm font-medium text-pp-fg">{t('onlinePayment.reviewTitle')}</p>
            {review.map((row) => (
              <div
                key={row.id}
                className="rounded border border-pp-warning bg-pp-warning-soft px-3 py-2 text-pp-sm text-pp-fg"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{statusLabels[row.status] ?? row.status}</span>
                  <span>{row.amount}</span>
                </div>
                {row.reason ? <p className="mt-1 text-pp-xs">{row.reason}</p> : null}
                <Button
                  type="button"
                  onClick={() => void checkStatus(row.id)}
                  disabled={busy !== null}
                  className="mt-2 min-h-[44px] w-full sm:w-auto"
                >
                  <RefreshCw size={14} />
                  {busy === 'check' && checkingLinkId === row.id
                    ? t('onlinePayment.checking')
                    : t('onlinePayment.checkRow')}
                </Button>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  )
}
