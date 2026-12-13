'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Home, ChevronRight, Save } from 'lucide-react'
import { FormInput, FormSelect, FormLabel } from '@/components/ui/form-elements'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/toast'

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

  function setField(field: keyof typeof initialForm, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }))
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()

    if (!form.name.trim()) {
      setError('Name is required')
      return
    }
    if (!form.code.trim()) {
      setError('Code is required')
      return
    }

    setSaving(true)
    setError('')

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
          className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 hover:text-pp-accent"
          aria-label="Dashboard"
        >
          <Home size={14} />
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <Link href={`/c/${tenantSlug}/dealership/dealers`} className="hover:text-pp-accent">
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
          <div>
            <FormLabel htmlFor="dealerName">Name *</FormLabel>
            <FormInput
              id="dealerName"
              value={form.name}
              onChange={(e) => setField('name', e.target.value)}
              placeholder="Dealer name"
              required
            />
          </div>
          <div>
            <FormLabel htmlFor="dealerCode">Code *</FormLabel>
            <FormInput
              id="dealerCode"
              value={form.code}
              onChange={(e) => setField('code', e.target.value)}
              placeholder="D-001"
              required
            />
          </div>
          <div>
            <FormLabel htmlFor="dealerType">Type</FormLabel>
            <FormSelect
              id="dealerType"
              value={form.type}
              onChange={(e) => setField('type', e.target.value)}
            >
              <option value="authorized">Authorized Dealer</option>
              <option value="sub_dealer">Sub Dealer</option>
              <option value="agent">Agent</option>
              <option value="franchise">Franchise</option>
            </FormSelect>
          </div>
          <div>
            <FormLabel htmlFor="dealerStatus">Status</FormLabel>
            <FormSelect
              id="dealerStatus"
              value={form.status}
              onChange={(e) => setField('status', e.target.value)}
            >
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="inactive">Inactive</option>
            </FormSelect>
          </div>
          <div>
            <FormLabel htmlFor="dealerContact">Contact Person</FormLabel>
            <FormInput
              id="dealerContact"
              value={form.contactPerson}
              onChange={(e) => setField('contactPerson', e.target.value)}
              placeholder="Contact person"
            />
          </div>
          <div>
            <FormLabel htmlFor="dealerTerritory">Territory</FormLabel>
            <FormInput
              id="dealerTerritory"
              value={form.territory}
              onChange={(e) => setField('territory', e.target.value)}
              placeholder="Territory"
            />
          </div>
          <div>
            <FormLabel htmlFor="dealerEmail">Email</FormLabel>
            <FormInput
              id="dealerEmail"
              type="email"
              value={form.email}
              onChange={(e) => setField('email', e.target.value)}
              placeholder="Email address"
            />
          </div>
          <div>
            <FormLabel htmlFor="dealerPhone">Phone</FormLabel>
            <FormInput
              id="dealerPhone"
              type="tel"
              value={form.phone}
              onChange={(e) => setField('phone', e.target.value)}
              placeholder="Phone number"
            />
          </div>
          <div>
            <FormLabel htmlFor="dealerCommission">Commission Rate (%)</FormLabel>
            <FormInput
              id="dealerCommission"
              type="number"
              min="0"
              max="100"
              step="0.01"
              value={form.commissionRate}
              onChange={(e) => setField('commissionRate', e.target.value)}
              placeholder="0"
            />
          </div>
          <div>
            <FormLabel htmlFor="dealerCreditLimit">Credit Limit</FormLabel>
            <FormInput
              id="dealerCreditLimit"
              type="number"
              min="0"
              step="0.001"
              value={form.creditLimit}
              onChange={(e) => setField('creditLimit', e.target.value)}
              placeholder="0"
            />
          </div>
          <div>
            <FormLabel htmlFor="dealerPaymentTerms">Payment Terms (days)</FormLabel>
            <FormInput
              id="dealerPaymentTerms"
              type="number"
              min="0"
              step="1"
              value={form.paymentTermDays}
              onChange={(e) => setField('paymentTermDays', e.target.value)}
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-3 pt-2 border-t border-pp-border">
          <Button
            type="button"
            variant="secondary"
            onClick={() => router.push(`/c/${tenantSlug}/dealership/dealers`)}
            className="min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-normal"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={saving}
            leftIcon={<Save size={16} />}
            className="min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium"
          >
            {saving ? 'Saving...' : 'Create Dealer'}
          </Button>
        </div>
      </form>
    </div>
  )
}
