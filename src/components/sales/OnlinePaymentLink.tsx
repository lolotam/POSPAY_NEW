'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@ui-sdk/react/button'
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

/**
 * The online payment link of a sale.
 *
 * The customer pays on the hosted page of the provider of the company. This
 * part creates the link, shows it, and asks the provider about the payment
 * when a member of the company wants to know where it stands.
 *
 * The rows that wait for a person are shown read-only: the money of the
 * customer was taken and it is not applied to the sale yet.
 */

interface ProviderOption {
  provider: string
  label: string
  configured: boolean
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

/** The words of the screen for the state of a link. */
const STATUS_LABELS: Record<string, string> = {
  pending: 'Waiting for the customer',
  success: 'Paid',
  failed: 'Failed',
  cancelled: 'Closed',
  duplicate: 'Duplicate',
  needs_review: 'Needs review',
  refunded: 'Refunded',
  charged_back: 'Charged back',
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
  const [providers, setProviders] = useState<ProviderOption[]>([])
  const [link, setLink] = useState<LinkRow | null>(null)
  const [review, setReview] = useState<ReviewRow[]>([])
  const [provider, setProvider] = useState('')
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState<'create' | 'check' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/sales/${saleId}/payment-link`)
      if (!res.ok) return
      const data = await res.json()
      setProviders(data.providers ?? [])
      setLink(data.link ?? null)
      setReview(data.review ?? [])
      setProvider((current) => {
        if (current) return current
        const usable = (data.providers ?? []).find((p: ProviderOption) => p.configured)
        return usable?.provider ?? ''
      })
    } catch {
      // The screen stays what it is; the member creates the link again.
    }
  }, [saleId])

  useEffect(() => {
    void load()
  }, [load])

  const usable = providers.filter((entry) => entry.configured)

  async function createLink() {
    if (!provider) return
    setBusy('create')
    setError(null)
    try {
      const res = await fetch(`/api/sales/${saleId}/payment-link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, ...(amount.trim() ? { amount: amount.trim() } : {}) }),
      })
      const payload = await res.json().catch(() => null)
      if (!res.ok) {
        setError(payload?.error ?? 'The payment link could not be created')
        if (payload?.code === 'PAYMENT_IN_PROGRESS') await load()
        return
      }
      toast.success('The payment link is ready')
      await load()
    } catch {
      setError('The payment link could not be created')
    } finally {
      setBusy(null)
    }
  }

  async function checkStatus() {
    setBusy('check')
    setError(null)
    try {
      const res = await fetch(`/api/sales/${saleId}/payment-link/check`, { method: 'POST' })
      const payload = await res.json().catch(() => null)
      if (!res.ok) {
        setError(payload?.error ?? 'The provider could not be asked')
        return
      }
      await load()
    } catch {
      setError('The provider could not be asked')
    } finally {
      setBusy(null)
    }
  }

  async function copyLink() {
    if (!link?.url) return
    try {
      await navigator.clipboard.writeText(link.url)
      toast.success('The link was copied')
    } catch {
      toast.error('The link could not be copied')
    }
  }

  return (
    <div className="bg-pp-surface rounded border border-pp-border">
      <div className="px-4 py-3 flex items-center justify-between border-b border-pp-border font-medium text-pp-fg">
        <span className="flex items-center gap-2">
          <Link2 size={16} /> Online payment link
        </span>
      </div>

      <div className="px-4 py-4 space-y-4">
        {usable.length === 0 ? (
          <p className="text-pp-sm text-pp-fg-muted">
            No payment provider is connected for this company yet. Connect one in
            Settings, then create the link here.
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel>Payment provider</FieldLabel>
              <Select
                value={provider}
                onValueChange={(value: string | null) => setProvider(value ?? '')}
                items={usable.map((entry) => ({
                  value: entry.provider,
                  label: entry.label,
                }))}
              >
                <SelectLabel>Payment provider</SelectLabel>
                <SelectTrigger className="min-h-[44px] w-full rounded border border-pp-border-strong bg-pp-surface px-2.5 text-sm text-pp-fg">
                  <SelectValue placeholder="Choose a provider" />
                </SelectTrigger>
                <SelectContent>
                  {usable.map((entry) => (
                    <SelectItem key={entry.provider} value={entry.provider}>
                      {entry.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldDescription>
                The customer pays on the page of the provider.
              </FieldDescription>
            </Field>

            <Field>
              <FieldLabel>Amount</FieldLabel>
              <Input
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                inputMode="decimal"
                placeholder={outstandingLabel}
                className="min-h-[44px] w-full rounded border border-pp-border-strong bg-pp-surface px-2.5 text-sm text-pp-fg"
              />
              <FieldDescription>
                Leave it empty to ask for everything that is still due: {outstandingLabel}.
              </FieldDescription>
              <FieldError />
            </Field>
          </div>
        )}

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
            {busy === 'create' ? 'Creating the link…' : 'Create payment link'}
          </Button>
        ) : null}

        {link ? (
          <div className="space-y-2 rounded border border-pp-border bg-pp-surface-2 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-pp-sm font-medium text-pp-fg">
                {STATUS_LABELS[link.status] ?? link.status}
              </span>
              <span className="text-pp-xs text-pp-fg-muted">{link.orderRef}</span>
            </div>

            {link.url ? (
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  readOnly
                  value={link.url}
                  className="min-h-[44px] w-full rounded border border-pp-border-strong bg-pp-surface px-2.5 text-sm text-pp-fg"
                  aria-label="The payment link"
                />
                <Button
                  type="button"
                  onClick={() => void copyLink()}
                  className="min-h-[44px] shrink-0"
                >
                  <Copy size={14} />
                  Copy
                </Button>
              </div>
            ) : null}

            <Button
              type="button"
              onClick={() => void checkStatus()}
              disabled={busy !== null || link.status === 'success'}
              className="min-h-[44px]"
            >
              <RefreshCw size={14} />
              {busy === 'check' ? 'Asking the provider…' : 'Check status'}
            </Button>
          </div>
        ) : null}

        {review.length > 0 ? (
          <div className="space-y-2">
            <p className="text-pp-sm font-medium text-pp-fg">
              Payments that wait for a person
            </p>
            {review.map((row) => (
              <div
                key={row.id}
                className="rounded border border-pp-warning bg-pp-warning-soft px-3 py-2 text-pp-sm text-pp-fg"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">
                    {STATUS_LABELS[row.status] ?? row.status}
                  </span>
                  <span>{row.amount}</span>
                </div>
                {row.reason ? <p className="mt-1 text-pp-xs">{row.reason}</p> : null}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  )
}
