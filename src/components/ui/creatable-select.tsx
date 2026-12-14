'use client'

import { useState, useRef, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import {
  Combobox,
  ComboboxClear,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxList,
  ComboboxTrigger,
  createComboboxController,
} from '@ui-sdk/react/combobox'
import { Check, Plus, ChevronDown, X } from 'lucide-react'
import { cn } from '@/lib/utils'

interface Option {
  value: string
  label: string
}

interface CreatableSelectProps {
  options: Option[]
  value: string
  onChange: (value: string) => void
  onCreateNew?: (searchValue: string) => void
  inputId?: string
  placeholder?: string
  disabled?: boolean
  className?: string
  createLabel?: string
}

const CREATE_OPTION_VALUE = '__pp_creatable_create__'

export function CreatableSelect({
  options,
  value,
  onChange,
  onCreateNew,
  inputId,
  placeholder,
  disabled = false,
  className = '',
  createLabel,
}: CreatableSelectProps) {
  const t = useTranslations('ui')
  const resolvedPlaceholder = placeholder ?? t('select.selectPlaceholder')
  const resolvedCreateLabel = createLabel ?? t('select.createNew')
  const [controller] = useState(() => createComboboxController<string>())
  const [fieldEl, setFieldEl] = useState<HTMLDivElement | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  const [search, setSearch] = useState('')
  const highlightedValueRef = useRef<string | null>(null)
  const suppressCreateQueryRef = useRef(false)
  const itemPressHandledRef = useRef(false)

  const selectedOption = options.find((o) => o.value === value)
  const displayLabel = selectedOption?.label || ''

  const [inputQuery, setInputQuery] = useState(() => displayLabel)
  const [prevDisplayLabel, setPrevDisplayLabel] = useState(displayLabel)

  if (displayLabel !== prevDisplayLabel) {
    setPrevDisplayLabel(displayLabel)
    if (!isOpen) {
      setInputQuery(displayLabel)
    }
  }

  const normalizedQuery = search.trim().toLowerCase()
  const filteredOptions = options.filter((o) =>
    o.label.toLowerCase().includes(normalizedQuery),
  )

  const hasExactMatch = options.some(
    (o) => o.label.trim().toLowerCase() === normalizedQuery,
  )
  const showCreateOption = Boolean(onCreateNew && normalizedQuery.length > 0 && !hasExactMatch)

  const handleCreateNew = useCallback(() => {
    const trimmed = search.trim()
    highlightedValueRef.current = null
    itemPressHandledRef.current = true
    suppressCreateQueryRef.current = true
    queueMicrotask(() => {
      itemPressHandledRef.current = false
      suppressCreateQueryRef.current = false
    })
    setSearch('')
    setInputQuery(displayLabel)
    controller.close({ reason: 'item-press' })
    onCreateNew?.(trimmed)
  }, [controller, displayLabel, onCreateNew, search])

  const itemToLabel = useCallback(
    (v: string) => options.find((o) => o.value === v)?.label ?? v,
    [options],
  )

  return (
    <div className={cn('relative', className)}>
      <Combobox<string>
        controller={controller}
        value={value ? value : null}
        query={inputQuery}
        filter={false}
        disabled={disabled}
        itemToLabel={itemToLabel}
        onHighlight={(highlightedValue) => {
          highlightedValueRef.current = highlightedValue
        }}
        onOpenChange={(nextOpen, details) => {
          setIsOpen(nextOpen)
          if (nextOpen) {
            if (details.reason !== 'input-change') {
              setSearch('')
            }
          } else {
            const wasHandled = itemPressHandledRef.current
            itemPressHandledRef.current = false
            if (details.reason === 'item-press' && !wasHandled && value) {
              const matched = options.find((o) => o.value === value)
              if (matched) {
                highlightedValueRef.current = null
                setInputQuery(matched.label)
                setSearch('')
                onChange(matched.value)
                return
              }
            }
            highlightedValueRef.current = null
            setSearch('')
            setInputQuery(displayLabel)
          }
        }}
        onQueryChange={(nextQuery, details) => {
          if (suppressCreateQueryRef.current && details.reason === 'item-press') {
            return
          }
          if (details.reason === 'input-change') {
            setInputQuery(nextQuery)
            setSearch(nextQuery)
          } else if (details.reason === 'clear-press') {
            setInputQuery('')
            setSearch('')
          } else {
            setInputQuery(nextQuery)
          }
        }}
        onValueChange={(nextValue, details) => {
          if (details.reason === 'item-press') {
            itemPressHandledRef.current = true
            queueMicrotask(() => {
              itemPressHandledRef.current = false
            })
          }
          if (nextValue === CREATE_OPTION_VALUE) {
            details.cancel()
            handleCreateNew()
            return
          }
          if (nextValue === null) {
            if (details.reason === 'clear-press') {
              setInputQuery('')
              setSearch('')
            }
            onChange('')
            return
          }
          const matched = options.find((o) => o.value === nextValue)
          if (matched) {
            highlightedValueRef.current = null
            setInputQuery(matched.label)
            setSearch('')
            onChange(matched.value)
          }
        }}
      >
        <div
          ref={setFieldEl}
          onMouseDown={(e) => {
            if (disabled) return
            const target = e.target as HTMLElement
            if (!target.closest('button, input')) {
              e.preventDefault()
            }
          }}
          onClick={(e) => {
            if (disabled) return
            const target = e.target as HTMLElement
            if (target.closest('button, input')) return
            controller.focus()
            if (!isOpen) {
              controller.open({ reason: 'trigger-press', event: e.nativeEvent })
            }
          }}
          className={cn(
            'flex items-center gap-1 border rounded-pp-md bg-pp-surface text-pp-fg transition-all',
            'min-h-[44px] xl:min-h-0 xl:h-9 ps-2.5 pe-1.5 py-0 xl:py-1 text-pp-sm w-full',
            disabled ? 'opacity-50 cursor-not-allowed' : 'border-pp-border-strong hover:border-pp-fg-muted cursor-text',
            isOpen && !disabled && 'ring-2 ring-pp-ring border-pp-ring',
          )}
        >
          <ComboboxInput
            id={inputId}
            aria-label={inputId ? undefined : resolvedPlaceholder}
            placeholder={displayLabel || resolvedPlaceholder}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                !e.nativeEvent.isComposing &&
                isOpen &&
                highlightedValueRef.current === null &&
                onCreateNew &&
                search.trim() &&
                !hasExactMatch
              ) {
                e.preventDefault()
                handleCreateNew()
              }
            }}
            className="flex-1 min-w-0 min-h-[44px] xl:min-h-0 bg-transparent outline-none border-0 p-0 text-pp-sm max-md:text-[16px] text-pp-fg placeholder:text-pp-fg-muted disabled:cursor-not-allowed"
          />

          <div className="flex items-center gap-0.5 flex-shrink-0">
            <ComboboxClear
              aria-label={t('select.clearSelection')}
              className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1 hover:bg-pp-surface-2 rounded-pp-sm text-pp-fg-muted hover:text-pp-fg transition-colors"
            >
              <X size={14} aria-hidden="true" />
            </ComboboxClear>
            <ComboboxTrigger
              aria-label={t('select.toggleOptions')}
              className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1 text-pp-fg-muted hover:text-pp-fg bg-transparent border-0 rounded-pp-sm"
            >
              <ChevronDown
                size={14}
                className={cn('flex-shrink-0 transition-transform', isOpen && 'rotate-180')}
                aria-hidden="true"
              />
            </ComboboxTrigger>
          </div>
        </div>

        <ComboboxContent
          anchor={fieldEl}
          side="bottom"
          align="start"
          sideOffset={4}
          className="z-50 w-[var(--anchor-width)] [--list-h:var(--available-height)] max-h-[min(var(--list-h,18rem),18rem)] flex flex-col bg-pp-surface border border-pp-border rounded-pp-lg shadow-pp-md overflow-hidden text-pp-fg"
        >
          {filteredOptions.length === 0 && !showCreateOption ? (
            <div className="py-3 px-3 text-pp-sm text-pp-fg-muted text-center">
              {search ? t('select.noResults') : t('select.typeToSearch')}
            </div>
          ) : null}

          <ComboboxList className="overflow-y-auto min-h-0 flex-1 max-h-[min(var(--list-h,12rem),12rem)]">
            {filteredOptions.map((option) => (
              <ComboboxItem
                key={option.value}
                value={option.value}
                label={option.label}
                className={cn(
                  'px-3 py-2 min-h-[44px] xl:min-h-0 cursor-pointer text-pp-sm flex items-center gap-2 outline-none transition-colors text-start',
                  'data-highlighted:bg-pp-surface-2',
                  option.value === value && 'bg-pp-accent-soft text-pp-accent-soft-fg',
                )}
              >
                <span className="flex-1 truncate">{option.label}</span>
                <ComboboxItemIndicator className="text-pp-accent flex-shrink-0">
                  <Check size={14} aria-hidden="true" />
                </ComboboxItemIndicator>
              </ComboboxItem>
            ))}

            {showCreateOption && (
              <ComboboxItem
                value={CREATE_OPTION_VALUE}
                label={search.trim()}
                className={cn(
                  'flex items-center gap-2 px-3 py-2 min-h-[44px] xl:min-h-0 border-t border-pp-border cursor-pointer text-pp-sm text-pp-accent outline-none transition-colors text-start',
                  'data-highlighted:bg-pp-accent-soft',
                )}
              >
                <Plus size={14} aria-hidden="true" />
                <span>
                  {resolvedCreateLabel}: &quot;{search}&quot;
                </span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </div>
  )
}
