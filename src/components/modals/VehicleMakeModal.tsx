'use client'

import { useState, useEffect } from 'react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface VehicleMakeModalProps {
  isOpen: boolean
  onClose: () => void
  onCreated: (make: { id: string; name: string }) => void
  initialName?: string
}

export function VehicleMakeModal({ isOpen, onClose, onCreated, initialName = '' }: VehicleMakeModalProps) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [formData, setFormData] = useState({
    name: initialName,
    country: '',
  })

  useEffect(() => {
    if (isOpen) {
      setFormData(prev => ({ ...prev, name: initialName }))
      setError('')
    }
  }, [isOpen, initialName])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError('')

    try {
      const res = await fetch('/api/vehicle-makes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData),
      })

      if (res.ok) {
        const make = await res.json()
        onCreated(make)
        handleClose()
      } else {
        const data = await res.json()
        setError(data.error || 'Failed to create make')
      }
    } catch {
      setError('Failed to create make')
    } finally {
      setSaving(false)
    }
  }

  function handleClose() {
    setFormData({ name: '', country: '' })
    setError('')
    onClose()
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title="New Vehicle Make"
      size="sm"
      footer={
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={handleClose}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg-soft shadow-none hover:bg-pp-surface-2 active:bg-pp-surface-3"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form="vehicle-make-form"
            disabled={saving}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50"
          >
            {saving ? 'Creating...' : 'Create Make'}
          </Button>
        </div>
      }
    >
      <form id="vehicle-make-form" onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="p-3 bg-pp-danger-soft text-pp-danger rounded text-sm">
            {error}
          </div>
        )}

        <div>
          <label className="block text-sm font-medium text-pp-fg-soft mb-1">Make Name *</label>
          <Input
            type="text"
            value={formData.name}
            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
            className="h-auto min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-accent placeholder:text-pp-fg-muted"
            placeholder="e.g., Honda, Yamaha, Suzuki"
            required
            autoFocus
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-pp-fg-soft mb-1">Country</label>
          <Input
            type="text"
            value={formData.country}
            onChange={(e) => setFormData({ ...formData, country: e.target.value })}
            className="h-auto min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-accent placeholder:text-pp-fg-muted"
            placeholder="e.g., Japan, USA, India"
          />
        </div>
      </form>
    </Modal>
  )
}
