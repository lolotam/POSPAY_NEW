import { Button } from '@ui-sdk/react/button'
import { useFormatting } from '@/hooks/useFormatting'
import { sampleTemplateVariables } from '@/lib/notifications/templates/preview'
import { useTranslations } from 'next-intl'
import { Modal } from '@/components/ui/modal'
import { allVariableGroups } from '@/lib/notifications/templates/variables'
import { translateDynamic } from './translation-keys'

interface VariablePickerProps {
  isOpen: boolean
  onClose: () => void
  onSelect: (variable: string) => void
}

export function VariablePicker({ isOpen, onClose, onSelect }: VariablePickerProps) {
  const t = useTranslations('notificationSettings')
  const { context } = useFormatting({ channel: 'sms' })
  const sample: Record<string, string> = isOpen
    ? sampleTemplateVariables(context.currency ?? undefined, context.referenceTime, { ...context, channel: 'sms' })
    : {}

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={t('variables.title')}>
      <div className="p-4 max-h-[60dvh] overflow-y-auto">
        <p className="text-sm text-pp-fg-muted mb-4">
          {t('variables.description')}
        </p>

        <div className="space-y-6">
          {allVariableGroups.map((group) => (
            <div key={group.key}>
              <h4 className="font-medium text-sm text-pp-fg mb-2">
                {translateDynamic(t, `variables.groups.${group.key}`, group.name)}
              </h4>
              <p className="text-xs text-pp-fg-muted mb-2">
                {translateDynamic(t, `variables.groupDescriptions.${group.key}`, group.description)}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {group.variables.map((variable) => (
                  <Button
                    key={variable.key}
                    type="button"
                    onClick={() => onSelect(variable.key)}
                    className="min-h-[44px] xl:min-h-0 text-start p-2 rounded-md border border-pp-border hover:border-pp-primary hover:bg-pp-info-soft transition-colors"
                  >
                    <div className="font-mono text-xs text-pp-primary">
                      <bdi dir="ltr">{`{{${variable.key}}}`}</bdi>
                    </div>
                    <div className="text-xs text-pp-fg-soft mt-1">
                      {translateDynamic(t, `variables.items.${variable.key}`, variable.label)}
                    </div>
                    <div className="text-xs text-pp-fg-muted truncate">{sample[variable.key] ?? variable.example}</div>
                  </Button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  )
}
