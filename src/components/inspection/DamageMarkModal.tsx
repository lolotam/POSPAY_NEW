'use client'

import { useTranslations } from 'next-intl'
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

type AutoServiceKey = Parameters<ReturnType<typeof useTranslations<'autoService'>>>[0]

const damageTypes: { value: string; labelKey: AutoServiceKey; descriptionKey: AutoServiceKey }[] = [
  { value: 'scratch', labelKey: 'inspection.damageLabel.scratch', descriptionKey: 'inspection.damageDescription.scratch' },
  { value: 'dent', labelKey: 'inspection.damageLabel.dent', descriptionKey: 'inspection.damageDescription.dent' },
  { value: 'crack', labelKey: 'inspection.damageLabel.crack', descriptionKey: 'inspection.damageDescription.crack' },
  { value: 'rust', labelKey: 'inspection.damageLabel.rust', descriptionKey: 'inspection.damageDescription.rust' },
  { value: 'paint', labelKey: 'inspection.damageLabel.paint', descriptionKey: 'inspection.damageDescription.paint' },
  { value: 'broken', labelKey: 'inspection.damageLabel.broken', descriptionKey: 'inspection.damageDescription.broken' },
  { value: 'missing', labelKey: 'inspection.damageLabel.missing', descriptionKey: 'inspection.damageDescription.missing' },
  { value: 'other', labelKey: 'inspection.damageLabel.other', descriptionKey: 'inspection.damageDescription.other' },
]

const severityLevels: { value: string; labelKey: AutoServiceKey; color: string }[] = [
  { value: 'minor', labelKey: 'inspection.severityLabel.minor', color: 'bg-pp-warning-soft text-pp-warning' },
  { value: 'moderate', labelKey: 'inspection.severityLabel.moderate', color: 'bg-pp-warning-soft text-pp-warning border border-pp-warning' },
  { value: 'severe', labelKey: 'inspection.severityLabel.severe', color: 'bg-pp-danger-soft text-pp-danger' },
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
  const t = useTranslations('autoService')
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
      title={readOnly ? t('inspection.viewDamageMark') : existingMark ? t('inspection.editDamageMark') : t('inspection.addDamageMark')}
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
              {t('inspection.delete')}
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
            {readOnly ? t('inspection.close') : t('inspection.cancel')}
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
              {existingMark ? t('inspection.update') : t('inspection.addMark')}
            </Button>
          )}
        </div>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="space-y-4">
        {/* Position info */}
        {position && (
          <div className="text-sm text-pp-fg-muted bg-pp-surface-2 px-3 py-2 rounded">
            {t.rich('inspection.position', {
              x: position.x.toFixed(1),
              y: position.y.toFixed(1),
              coordinates: chunks => <bdi dir="ltr">{chunks}</bdi>,
            })}
          </div>
        )}

        {/* Damage Type */}
        <div>
          <label className="block text-sm font-medium mb-2 text-pp-fg-soft">{t('inspection.damageType')}</label>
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
                <div className="font-medium text-sm">{t(type.labelKey)}</div>
                <div className="text-xs text-pp-fg-muted line-clamp-1">{t(type.descriptionKey)}</div>
              </button>
            ))}
          </div>
        </div>

        {/* Severity */}
        <div>
          <label className="block text-sm font-medium mb-2 text-pp-fg-soft">{t('inspection.severity')}</label>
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
                {t(level.labelKey)}
              </button>
            ))}
          </div>
        </div>

        {/* Description */}
        <div>
          <label className="block text-sm font-medium mb-1 text-pp-fg-soft">{t('inspection.descriptionOptional')}</label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t('inspection.damageDescriptionPlaceholder')}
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
          <span className="text-sm text-pp-fg-soft">{t('inspection.preExistingExplanation')}</span>
        </label>
      </form>
    </Modal>
  )
}
