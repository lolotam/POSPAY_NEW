'use client'

import { useState, useEffect, useId } from 'react'
import { Loader2 } from 'lucide-react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'

interface Props {
  isOpen: boolean
  position?: { x: number; y: number }
  existingMark?: {
    id: string
    damageType: string
    severity: string
    description?: string | null
    isPreExisting: boolean
  }
  onConfirm?: (data: {
    damageType: string
    severity: string
    description: string
    isPreExisting: boolean
  }) => void
  onDelete?: () => void
  onClose: () => void
  processing?: boolean
  readOnly?: boolean
}

const damageTypes = [
  { value: 'scratch', label: 'Scratch', description: 'Surface scratch on paint or material' },
  { value: 'dent', label: 'Dent', description: 'Indentation or depression in body' },
  { value: 'crack', label: 'Crack', description: 'Visible crack in glass or plastic' },
  { value: 'rust', label: 'Rust', description: 'Corrosion or rust spots' },
  { value: 'paint', label: 'Paint Damage', description: 'Chipped, peeling, or faded paint' },
  { value: 'broken', label: 'Broken', description: 'Part is broken or non-functional' },
  { value: 'missing', label: 'Missing', description: 'Part is missing entirely' },
  { value: 'other', label: 'Other', description: 'Other type of damage' },
]

const severityLevels = [
  { value: 'minor', label: 'Minor', color: 'bg-pp-warning-soft text-pp-warning' },
  { value: 'moderate', label: 'Moderate', color: 'bg-pp-warning-soft text-pp-warning border border-pp-warning' },
  { value: 'severe', label: 'Severe', color: 'bg-pp-danger-soft text-pp-danger' },
]

export function DamageMarkModal({
  isOpen,
  position,
  existingMark,
  onConfirm,
  onDelete,
  onClose,
  processing = false,
  readOnly = false,
}: Props) {
  const formId = useId()
  const [damageType, setDamageType] = useState('scratch')
  const [severity, setSeverity] = useState('minor')
  const [description, setDescription] = useState('')
  const [isPreExisting, setIsPreExisting] = useState(false)

  // Sync form state with existing mark when modal opens - intentional prop->state sync for modal pattern
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (existingMark) {
      setDamageType(existingMark.damageType)
      setSeverity(existingMark.severity)
      setDescription(existingMark.description || '')
      setIsPreExisting(existingMark.isPreExisting)
    } else {
      setDamageType('scratch')
      setSeverity('minor')
      setDescription('')
      setIsPreExisting(false)
    }
  }, [existingMark, isOpen])
  /* eslint-enable react-hooks/set-state-in-effect */

  if (!isOpen) return null

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (onConfirm && !readOnly) {
      onConfirm({ damageType, severity, description, isPreExisting })
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => { if (!processing) onClose() }}
      title={readOnly ? 'View Damage Mark' : existingMark ? 'Edit Damage Mark' : 'Add Damage Mark'}
      size="sm"
      footer={
        <div className="flex flex-wrap items-center gap-2">
          {!readOnly && existingMark && onDelete && (
            <Button
              type="button"
              variant="destructive"
              onClick={onDelete}
              disabled={processing}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-transparent border border-pp-danger text-pp-danger shadow-none hover:bg-pp-danger-soft active:bg-pp-danger-soft disabled:opacity-50"
            >
              Delete
            </Button>
          )}
          <div className="flex-1" />
          <Button
            type="button"
            variant="secondary"
            onClick={onClose}
            disabled={processing}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg-soft shadow-none hover:bg-pp-surface-2 active:bg-pp-surface-3 disabled:opacity-50"
          >
            {readOnly ? 'Close' : 'Cancel'}
          </Button>
          {!readOnly && (
            <Button
              type="submit"
              form={formId}
              variant="default"
              disabled={processing}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50"
            >
              {processing && <Loader2 className="w-4 h-4 animate-spin" />}
              {existingMark ? 'Update' : 'Add Mark'}
            </Button>
          )}
        </div>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="space-y-4">
        {/* Position info */}
        {position && (
          <div className="text-sm text-pp-fg-muted bg-pp-surface-2 px-3 py-2 rounded">
            Position: (<bdi dir="ltr">{position.x.toFixed(1)}%, {position.y.toFixed(1)}%</bdi>)
          </div>
        )}

        {/* Damage Type */}
        <div>
          <label className="block text-sm font-medium mb-2 text-pp-fg-soft">Damage Type</label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {damageTypes.map((type) => (
              <button
                key={type.value}
                type="button"
                onClick={() => !readOnly && setDamageType(type.value)}
                disabled={readOnly}
                className={`min-h-[44px] xl:min-h-0 p-2 text-start border rounded transition-colors ${
                  damageType === type.value
                    ? 'border-pp-accent bg-pp-accent-soft text-pp-accent-soft-fg'
                    : readOnly ? 'border-pp-border bg-pp-surface-2 cursor-not-allowed' : 'border-pp-border hover:bg-pp-surface-2'
                }`}
              >
                <div className="font-medium text-sm">{type.label}</div>
                <div className="text-xs text-pp-fg-muted line-clamp-1">{type.description}</div>
              </button>
            ))}
          </div>
        </div>

        {/* Severity */}
        <div>
          <label className="block text-sm font-medium mb-2 text-pp-fg-soft">Severity</label>
          <div className="flex gap-2">
            {severityLevels.map((level) => (
              <button
                key={level.value}
                type="button"
                onClick={() => !readOnly && setSeverity(level.value)}
                disabled={readOnly}
                className={`min-h-[44px] xl:min-h-0 flex-1 px-3 py-2 rounded text-sm font-medium transition-all ${
                  severity === level.value
                    ? `${level.color} ring-2 ring-offset-1 ring-current`
                    : readOnly ? 'bg-pp-surface-2 text-pp-fg-muted cursor-not-allowed' : 'bg-pp-surface-2 text-pp-fg-soft hover:bg-pp-surface-3'
                }`}
              >
                {level.label}
              </button>
            ))}
          </div>
        </div>

        {/* Description */}
        <div>
          <label className="block text-sm font-medium mb-1 text-pp-fg-soft">Description (optional)</label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe the damage location and details..."
            rows={2}
            readOnly={readOnly}
            disabled={readOnly}
            className={`w-full px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring ${readOnly ? 'bg-pp-surface-2 cursor-not-allowed' : ''}`}
          />
        </div>

        {/* Pre-existing */}
        <label className={`min-h-[44px] xl:min-h-0 flex items-center gap-2 ${readOnly ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
          <input
            type="checkbox"
            checked={isPreExisting}
            onChange={(e) => !readOnly && setIsPreExisting(e.target.checked)}
            disabled={readOnly}
            className="w-4 h-4 rounded border-pp-border-strong text-pp-accent focus:ring-pp-ring disabled:cursor-not-allowed"
          />
          <span className="text-sm text-pp-fg-soft">Pre-existing damage (was present before service)</span>
        </label>
      </form>
    </Modal>
  )
}
