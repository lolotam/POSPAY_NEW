'use client'

import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Check, AlertTriangle, X, Minus, Camera, ChevronDown, ChevronRight, MessageSquare } from 'lucide-react'
import { isChecklistItemAnswered } from '@/lib/vehicles/checklist-answer'

interface ChecklistItem {
  id: string
  itemName: string
  itemType: 'checkbox' | 'select' | 'text' | 'number'
  options: string | null
  isRequired: boolean
}

interface Category {
  id: string
  name: string
  items: ChecklistItem[]
}

interface Response {
  checklistItemId: string
  response: 'ok' | 'concern' | 'fail' | 'na' | null
  value: string | null
  notes: string | null
}

type ResponseType = 'ok' | 'concern' | 'fail' | 'na'

interface Props {
  categories: Category[]
  responses: Response[]
  onResponseChange: (itemId: string, data: { response?: ResponseType; value?: string; notes?: string }) => void
  onTakePhoto?: (itemId: string, itemName: string) => void
  readonly?: boolean
}

type AutoServiceKey = Parameters<ReturnType<typeof useTranslations<'autoService'>>>[0]

const responseButtons: Array<{ value: ResponseType; labelKey: AutoServiceKey; icon: typeof Check; color: string }> = [
  { value: 'ok', labelKey: 'inspection.response.ok', icon: Check, color: 'bg-pp-success-soft text-pp-success hover:bg-pp-success-soft border-pp-success' },
  { value: 'concern', labelKey: 'inspection.response.concern', icon: AlertTriangle, color: 'bg-pp-warning-soft text-pp-warning hover:bg-pp-warning-soft border-pp-warning' },
  { value: 'fail', labelKey: 'inspection.response.fail', icon: X, color: 'bg-pp-danger-soft text-pp-danger hover:bg-pp-danger-soft border-pp-danger' },
  { value: 'na', labelKey: 'inspection.response.na', icon: Minus, color: 'bg-pp-surface-2 text-pp-fg-soft hover:bg-pp-surface-3 border-pp-border-strong' },
]

export function ChecklistForm({
  categories,
  responses,
  onResponseChange,
  onTakePhoto,
  readonly = false,
}: Props) {
  const t = useTranslations('autoService')
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(
    new Set(categories.map(c => c.id))
  )
  const [notesExpanded, setNotesExpanded] = useState<Set<string>>(new Set())

  const toggleCategory = (categoryId: string) => {
    const newExpanded = new Set(expandedCategories)
    if (newExpanded.has(categoryId)) {
      newExpanded.delete(categoryId)
    } else {
      newExpanded.add(categoryId)
    }
    setExpandedCategories(newExpanded)
  }

  const toggleNotes = (itemId: string) => {
    const newExpanded = new Set(notesExpanded)
    if (newExpanded.has(itemId)) {
      newExpanded.delete(itemId)
    } else {
      newExpanded.add(itemId)
    }
    setNotesExpanded(newExpanded)
  }

  const getResponse = (itemId: string): Response | undefined => {
    return responses.find(r => r.checklistItemId === itemId)
  }

  const getCategoryProgress = (category: Category) => {
    // The rule of an answer is the rule of the server: a checkbox is
    // answered by the answer of the inspection, and an item that carries a
    // value of its own (a choice, a text, a number) is answered by that
    // value. The answer of the inspection never answers a number.
    const answered = category.items.filter((item) =>
      isChecklistItemAnswered(item.itemType, getResponse(item.id)),
    ).length
    return { answered, total: category.items.length }
  }

  return (
    <div className="space-y-4">
      {categories.map((category) => {
        const progress = getCategoryProgress(category)
        const isExpanded = expandedCategories.has(category.id)

        return (
          <div key={category.id} className="bg-pp-surface border border-pp-border rounded overflow-hidden">
            {/* Category Header */}
            <button
              onClick={() => toggleCategory(category.id)}
              className="min-h-[44px] xl:min-h-0 w-full p-3 flex items-center justify-between bg-pp-surface-2 hover:bg-pp-surface-3 transition-colors"
            >
              <div className="flex items-center gap-2">
                {isExpanded ? <ChevronDown size={18} /> : <ChevronRight size={18} className="rtl:-scale-x-100" />}
                <span className="font-medium text-pp-fg">{category.name}</span>
              </div>
              <span className={`text-sm px-2 py-0.5 rounded ${
                progress.answered === progress.total
                  ? 'bg-pp-success-soft text-pp-success'
                  : 'bg-pp-surface-3 text-pp-fg-soft'
              }`}>
                {progress.answered}/{progress.total}
              </span>
            </button>

            {/* Category Items */}
            {isExpanded && (
              <div className="divide-y divide-pp-border">
                {category.items.map((item) => {
                  const response = getResponse(item.id)
                  const hasNotes = notesExpanded.has(item.id) || response?.notes

                  return (
                    <div key={item.id} className="p-3">
                      <div className="flex flex-col sm:flex-row sm:items-start gap-3">
                        {/* Item name */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <span className={`text-sm text-pp-fg ${item.isRequired ? 'font-medium' : ''}`}>
                              {item.itemName}
                            </span>
                            {item.isRequired && (
                              <span className="text-xs text-pp-danger">*</span>
                            )}
                          </div>

                          {/* Value input for text/number/select types */}
                          {item.itemType !== 'checkbox' && (
                            <div className="mt-2">
                              {item.itemType === 'select' && item.options ? (
                                <select
                                  value={response?.value || ''}
                                  onChange={(e) => onResponseChange(item.id, { value: e.target.value })}
                                  disabled={readonly}
                                  className="w-full max-w-xs min-h-[44px] xl:min-h-0 px-2 py-1 text-sm border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring disabled:bg-pp-surface-2"
                                >
                                  <option value="">{t('inspection.select')}</option>
                                  {(Array.isArray(item.options) ? item.options : (item.options || '').split(',')).map((opt: string) => (
                                    <option key={opt.trim()} value={opt.trim()}>
                                      {opt.trim()}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <input
                                  type={item.itemType === 'number' ? 'number' : 'text'}
                                  value={response?.value || ''}
                                  onChange={(e) => onResponseChange(item.id, { value: e.target.value })}
                                  disabled={readonly}
                                  placeholder={item.itemType === 'number' ? '0' : t('inspection.enterValue')}
                                  className="w-full max-w-xs min-h-[44px] xl:min-h-0 px-2 py-1 text-sm border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring disabled:bg-pp-surface-2"
                                />
                              )}
                            </div>
                          )}

                          {/* Notes */}
                          {hasNotes && (
                            <div className="mt-2">
                              <textarea
                                value={response?.notes || ''}
                                onChange={(e) => onResponseChange(item.id, { notes: e.target.value })}
                                disabled={readonly}
                                placeholder={t('inspection.addNotesPlaceholder')}
                                rows={2}
                                className="w-full px-2 py-1 text-sm border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring disabled:bg-pp-surface-2"
                              />
                            </div>
                          )}
                        </div>

                        {/* Response buttons */}
                        <div className="flex items-center gap-1 flex-wrap flex-shrink-0">
                          {responseButtons.map((btn) => {
                            const Icon = btn.icon
                            const isSelected = response?.response === btn.value

                            return (
                              <button
                                key={btn.value}
                                onClick={() => !readonly && onResponseChange(item.id, { response: btn.value })}
                                disabled={readonly}
                                className={`min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 rounded border transition-colors ${
                                  isSelected
                                    ? btn.color + ' border-current'
                                    : 'border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 disabled:hover:bg-transparent'
                                }`}
                                title={t(btn.labelKey)}
                              >
                                <Icon size={16} />
                              </button>
                            )
                          })}

                          {/* Notes toggle */}
                          <button
                            onClick={() => toggleNotes(item.id)}
                            className={`min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 rounded border transition-colors ${
                              hasNotes
                                ? 'bg-pp-info-soft text-pp-info border-pp-info'
                                : 'border-pp-border text-pp-fg-soft hover:bg-pp-surface-2'
                            }`}
                            title={t('inspection.addNotes')}
                          >
                            <MessageSquare size={16} />
                          </button>

                          {/* Photo button */}
                          {onTakePhoto && (
                            <button
                              onClick={() => onTakePhoto(item.id, item.itemName)}
                              disabled={readonly}
                              className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 rounded border border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 disabled:opacity-50"
                              title={t('inspection.takePhoto')}
                            >
                              <Camera size={16} />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
