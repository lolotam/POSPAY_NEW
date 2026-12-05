'use client'

import { Modal } from '@/components/ui/modal'
import { allVariableGroups } from '@/lib/notifications/templates/variables'

interface VariablePickerProps {
  isOpen: boolean
  onClose: () => void
  onSelect: (variable: string) => void
}

export function VariablePicker({ isOpen, onClose, onSelect }: VariablePickerProps) {
  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Insert Variable">
      <div className="p-4 max-h-[60dvh] overflow-y-auto">
        <p className="text-sm text-pp-fg-muted mb-4">
          Click a variable to insert it into your message. Variables will be replaced with actual values when the message is sent.
        </p>

        <div className="space-y-6">
          {allVariableGroups.map((group) => (
            <div key={group.name}>
              <h4 className="font-medium text-sm text-pp-fg mb-2">{group.name}</h4>
              <p className="text-xs text-pp-fg-muted mb-2">{group.description}</p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {group.variables.map((variable) => (
                  <button
                    key={variable.key}
                    type="button"
                    onClick={() => onSelect(variable.key)}
                    className="min-h-[44px] xl:min-h-0 text-start p-2 rounded-md border border-pp-border hover:border-pp-primary hover:bg-pp-info-soft transition-colors"
                  >
                    <div className="font-mono text-xs text-pp-primary">
                      <bdi dir="ltr">{`{{${variable.key}}}`}</bdi>
                    </div>
                    <div className="text-xs text-pp-fg-soft mt-1">{variable.label}</div>
                    <div className="text-xs text-pp-fg-muted truncate">{variable.example}</div>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  )
}
