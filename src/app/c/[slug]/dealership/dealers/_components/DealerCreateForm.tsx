'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Home, ChevronRight, Save } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Field, FieldError, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select'
import { toast } from '@/components/ui/toast'

const inputClass = 'min-h-[44px] w-full min-w-0 text-base sm:text-sm'
const selectItemClass = 'min-h-[44px] text-start'

const dealerTypes = [
  { value: 'authorized', label: 'Authorized Dealer' },
  { value: 'sub_dealer', label: 'Sub Dealer' },
  { value: 'agent', label: 'Agent' },
  { value: 'franchise', label: 'Franchise' },
]

const dealerStatuses = [
  { value: 'active', label: 'Active' },
  { value: 'suspended', label: 'Suspended' },
  { value: 'inactive', label: 'Inactive' },
]

const initialForm = {
  name: '',
  code: '',
  type: 'authorized',
  contactPerson: '',
  email: '',
  phone: '',
  territory: '',
  commissionRate: '',
  creditLimit: '',
  paymentTermDays: '30',
  status: 'active',
}

/**
 * The form that creates a dealer of the network.
 *
 * The route "/dealership/dealers/new" is a screen of its own: there is no
 * dealer to read, so it never waits for one.
 */
export function DealerCreateForm({ tenantSlug }: { tenantSlug: string }) {
  const router = useRouter()
  const [form, setForm] = useState(initialForm)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [invalidField, setInvalidField] = useState<'name' | 'code' | null>(null)

  function setField(field: keyof typeof initialForm, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }))
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()

    setError('')

    if (!form.name.trim()) {
      setInvalidField('name')
      return
    }
    if (!form.code.trim()) {
      setInvalidField('code')
      return
    }

    setInvalidField(null)
    setSaving(true)

    try {
      const res = await fetch('/api/dealers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name.trim(),
          code: form.code.trim(),
          type: form.type,
          contactPerson: form.contactPerson.trim() || null,
          email: form.email.trim() || null,
          phone: form.phone.trim() || null,
          territory: form.territory.trim() || null,
          commissionRate: form.commissionRate ? Number(form.commissionRate) : null,
          creditLimit: form.creditLimit ? Number(form.creditLimit) : null,
          paymentTermDays: form.paymentTermDays ? Number(form.paymentTermDays) : 30,
          status: form.status,
        }),
      })

      if (res.ok) {
        const dealer = await res.json()
        toast.success('Dealer created')
        router.push(`/c/${tenantSlug}/dealership/dealers/${dealer.id}`)
      } else {
        const data = await res.json()
        setError(data.error || 'Failed to create dealer')
      }
    } catch {
      setError('Failed to create dealer')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-sm text-pp-fg-muted">
        <Link
          href={`/c/${tenantSlug}/dashboard`}
          className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] hover:text-pp-accent"
          aria-label="Dashboard"
        >
          <Home size={14} />
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <Link href={`/c/${tenantSlug}/dealership/dealers`} className="inline-flex min-h-[44px] items-center hover:text-pp-accent">
          Dealers
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <span className="text-pp-fg font-medium">Add Dealer</span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-pp-fg">Add Dealer</h1>
      </div>

      <form
        onSubmit={handleSubmit}
        className="bg-pp-surface rounded border border-pp-border p-4 space-y-4"
      >
        {error && (
          <div className="p-3 bg-pp-danger-soft text-pp-danger rounded text-sm" role="alert">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field name="name" className="min-w-0" invalid={invalidField === 'name' || undefined}>
            <FieldLabel>Name *</FieldLabel>
            <Input
              className={inputClass}
              value={form.name}
              onValueChange={(value) => setField('name', value)}
              placeholder="Dealer name"
              required
            />
            {invalidField === 'name' && (
              <FieldError match role="alert" className="text-sm text-pp-danger">
                Name is required
              </FieldError>
            )}
          </Field>
          <Field name="code" className="min-w-0" invalid={invalidField === 'code' || undefined}>
            <FieldLabel>Code *</FieldLabel>
            <Input
              className={inputClass}
              value={form.code}
              onValueChange={(value) => setField('code', value)}
              placeholder="D-001"
              required
            />
            {invalidField === 'code' && (
              <FieldError match role="alert" className="text-sm text-pp-danger">
                Code is required
              </FieldError>
            )}
          </Field>
          <Field name="type" className="min-w-0">
            <FieldLabel>Type</FieldLabel>
            <Select
              items={dealerTypes}
              value={form.type}
              onValueChange={(value) => setField('type', value ?? initialForm.type)}
            >
              <SelectTrigger className={inputClass}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="z-50">
                {dealerTypes.map(({ value, label }) => (
                  <SelectItem key={value} value={value} className={selectItemClass}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field name="status" className="min-w-0">
            <FieldLabel>Status</FieldLabel>
            <Select
              items={dealerStatuses}
              value={form.status}
              onValueChange={(value) => setField('status', value ?? initialForm.status)}
            >
              <SelectTrigger className={inputClass}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="z-50">
                {dealerStatuses.map(({ value, label }) => (
                  <SelectItem key={value} value={value} className={selectItemClass}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field name="contactPerson" className="min-w-0">
            <FieldLabel>Contact Person</FieldLabel>
            <Input
              className={inputClass}
              value={form.contactPerson}
              onValueChange={(value) => setField('contactPerson', value)}
              placeholder="Contact person"
            />
          </Field>
          <Field name="territory" className="min-w-0">
            <FieldLabel>Territory</FieldLabel>
            <Input
              className={inputClass}
              value={form.territory}
              onValueChange={(value) => setField('territory', value)}
              placeholder="Territory"
            />
          </Field>
          <Field name="email" className="min-w-0">
            <FieldLabel>Email</FieldLabel>
            <Input
              className={inputClass}
              type="email"
              value={form.email}
              onValueChange={(value) => setField('email', value)}
              placeholder="Email address"
            />
          </Field>
          <Field name="phone" className="min-w-0">
            <FieldLabel>Phone</FieldLabel>
            <Input
              className={inputClass}
              type="tel"
              value={form.phone}
              onValueChange={(value) => setField('phone', value)}
              placeholder="Phone number"
            />
          </Field>
          <Field name="commissionRate" className="min-w-0">
            <FieldLabel>Commission Rate (%)</FieldLabel>
            <Input
              className={inputClass}
              type="number"
              min="0"
              max="100"
              step="0.01"
              value={form.commissionRate}
              onValueChange={(value) => setField('commissionRate', value)}
              placeholder="0"
            />
          </Field>
          <Field name="creditLimit" className="min-w-0">
            <FieldLabel>Credit Limit</FieldLabel>
            <Input
              className={inputClass}
              type="number"
              min="0"
              step="0.001"
              value={form.creditLimit}
              onValueChange={(value) => setField('creditLimit', value)}
              placeholder="0"
            />
          </Field>
          <Field name="paymentTermDays" className="min-w-0">
            <FieldLabel>Payment Terms (days)</FieldLabel>
            <Input
              className={inputClass}
              type="number"
              min="0"
              step="1"
              value={form.paymentTermDays}
              onValueChange={(value) => setField('paymentTermDays', value)}
            />
          </Field>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-pp-border">
          <Button
            type="button"
            data-variant="secondary"
            onClick={() => router.push(`/c/${tenantSlug}/dealership/dealers`)}
            className="min-h-[44px] px-4 py-2 text-sm font-normal"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={saving}
            data-variant="primary"
            className="min-h-[44px] px-4 py-2 text-sm font-medium"
          >
            <Save size={16} aria-hidden="true" />
            {saving ? 'Saving...' : 'Create Dealer'}
          </Button>
        </div>
      </form>
    </div>
  )
}
