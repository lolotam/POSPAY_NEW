'use client'

import { useState, useRef, useEffect, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import {
  Combobox,
  ComboboxClear,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxList,
  ComboboxStatus,
  ComboboxTrigger,
  createComboboxController,
} from '@ui-sdk/react/combobox'
import { Check, ChevronDown, X, Plus, Loader2, Search } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface LinkFieldOption {
  value: string
  label: string
  sublabel?: string
  data?: Record<string, unknown>
}

export interface LinkFieldProps {
  value: string
  onChange: (value: string, option?: LinkFieldOption) => void
  fetchOptions: (search: string) => Promise<LinkFieldOption[]>
  onCreateNew?: (searchTerm: string) => void
  placeholder?: string
  createLabel?: string
  disabled?: boolean
  className?: string
  displayValue?: string // What to show when value is selected
  autoFocus?: boolean
}

const CREATE_OPTION_VALUE = '__pp_link_field_create__'

export function LinkField({
  value,
  onChange,
  fetchOptions,
  onCreateNew,
  placeholder,
  createLabel,
  disabled = false,
  className = '',
  displayValue,
  autoFocus = false,
}: LinkFieldProps) {
  const t = useTranslations('ui')
  const resolvedPlaceholder = placeholder ?? t('select.selectPlaceholder')
  const resolvedCreateLabel = createLabel ?? t('select.createNew')
  const [controller] = useState(() => createComboboxController<string>())
  const [fieldEl, setFieldEl] = useState<HTMLDivElement | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [options, setOptions] = useState<LinkFieldOption[]>([])
  const [loading, setLoading] = useState(false)
  const [debouncing, setDebouncing] = useState(false)
  const [fetchedQuery, setFetchedQuery] = useState<string | null>(null)
  const [selectedLabel, setSelectedLabel] = useState(displayValue || '')
  const [inputQuery, setInputQuery] = useState(() => displayValue || '')

  const [prevDisplayValue, setPrevDisplayValue] = useState(displayValue)
  const [prevValue, setPrevValue] = useState(value)

  if (displayValue !== prevDisplayValue) {
    setPrevDisplayValue(displayValue)
    if (displayValue !== undefined) {
      setSelectedLabel(displayValue)
      if (!isOpen) {
        setInputQuery(displayValue)
      }
    }
  }

  if (value !== prevValue) {
    setPrevValue(value)
    if (!value && displayValue === undefined) {
      setSelectedLabel('')
      if (!isOpen) {
        setInputQuery('')
      }
    }
  }

  const fetchIdRef = useRef(0)
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const suppressCreateQueryRef = useRef(false)
  const itemPressHandledRef = useRef(false)
  const selectedOptionRef = useRef<LinkFieldOption | null>(null)
  // ui-sdk clears a single selection as soon as the text is deleted and restores
  // it on Escape, so the option that was selected before the user started editing
  // has to outlive the cleared value: Escape restores its label and re-sends the
  // original onChange arguments.
  const preservedOptionRef = useRef<LinkFieldOption | null>(null)
  const clearedRestoreRef = useRef<{ value: string; label: string } | null>(null)
  const typingClearRef = useRef(false)
  const escapeRestoredRef = useRef(false)

  useEffect(() => {
    if (!value) {
      // An empty value from our own typing clear is restorable by Escape; an empty
      // value set from outside means there is nothing to restore.
      if (!typingClearRef.current) {
        preservedOptionRef.current = null
        clearedRestoreRef.current = null
      }
      typingClearRef.current = false
      return
    }
    if (preservedOptionRef.current && preservedOptionRef.current.value !== value) {
      preservedOptionRef.current = null
    }
    if (clearedRestoreRef.current && clearedRestoreRef.current.value !== value) {
      clearedRestoreRef.current = null
    }
  }, [value])

  const clearDebounce = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current)
      debounceTimerRef.current = null
    }
    setDebouncing(false)
  }, [])

  useEffect(() => {
    return () => {
      clearDebounce()
    }
  }, [clearDebounce])

  const doFetch = useCallback(
    (searchTerm: string) => {
      const fetchId = ++fetchIdRef.current
      setLoading(true)

      fetchOptions(searchTerm)
        .then((results) => {
          if (fetchId === fetchIdRef.current) {
            setOptions(results || [])
            setFetchedQuery(searchTerm)
            setLoading(false)
          }
        })
        .catch((error) => {
          console.error('LinkField fetch error:', error)
          if (fetchId === fetchIdRef.current) {
            setOptions([])
            setFetchedQuery(searchTerm)
            setLoading(false)
          }
        })
    },
    [fetchOptions],
  )

  // fetchOptions is called with the trimmed text, so the exact-match rule and the
  // pending/result comparisons use the same trimmed form.
  const trimmedSearch = search.trim()
  const normalizedQuery = trimmedSearch.toLowerCase()
  const isPendingNonEmpty =
    trimmedSearch.length > 0 && (debouncing || loading || fetchedQuery !== trimmedSearch)
  const resultsForCurrentQuery = fetchedQuery === trimmedSearch ? options : []
  const hasExactMatch = resultsForCurrentQuery.some(
    (opt) => opt.label.trim().toLowerCase() === normalizedQuery,
  )
  const showCreateOption = Boolean(onCreateNew && !isPendingNonEmpty && !hasExactMatch)

  const handleCreateNew = useCallback(() => {
    if (!onCreateNew || !showCreateOption) return
    const rawText = search
    clearDebounce()
    itemPressHandledRef.current = true
    suppressCreateQueryRef.current = true
    queueMicrotask(() => {
      itemPressHandledRef.current = false
      suppressCreateQueryRef.current = false
    })
    setSearch('')
    setInputQuery(value ? selectedLabel : '')
    controller.close({ reason: 'item-press' })
    onCreateNew(rawText)
  }, [clearDebounce, controller, onCreateNew, search, selectedLabel, showCreateOption, value])

  const itemToLabel = useCallback(
    (v: string) => {
      if (v === value && selectedLabel) {
        return selectedLabel
      }
      const preserved = preservedOptionRef.current
      if (preserved && preserved.value === v) {
        return preserved.label
      }
      const snapshot = clearedRestoreRef.current
      if (snapshot && snapshot.value === v) {
        return snapshot.label
      }
      return options.find((opt) => opt.value === v)?.label ?? v
    },
    [options, selectedLabel, value],
  )

  return (
    <div className={cn('relative', className)}>
      <Combobox<string>
        controller={controller}
        value={value ? value : null}
        query={inputQuery}
        filter={false}
        disabled={disabled}
        status={loading ? 'loading' : 'idle'}
        itemToLabel={itemToLabel}
        onOpenChange={(nextOpen, details) => {
          setIsOpen(nextOpen)
          if (nextOpen) {
            escapeRestoredRef.current = false
            if (details.reason !== 'input-change') {
              clearDebounce()
              setSearch('')
              doFetch('')
            }
          } else {
            const wasHandled = itemPressHandledRef.current
            itemPressHandledRef.current = false
            if (details.reason === 'item-press' && !wasHandled && value) {
              const matched =
                options.find((opt) => opt.value === value) ??
                (selectedOptionRef.current?.value === value ? selectedOptionRef.current : null)
              if (matched) {
                clearDebounce()
                selectedOptionRef.current = matched
                setSelectedLabel(matched.label)
                setInputQuery(matched.label)
                setSearch('')
                onChange(matched.value, matched)
                return
              }
              if (selectedLabel) {
                clearDebounce()
                setInputQuery(selectedLabel)
                setSearch('')
                onChange(value, { value, label: selectedLabel })
                return
              }
            }
            if (details.reason === 'escape-key') {
              // Escape restores the selection ui-sdk cleared while typing; keep the
              // original label so it survives an empty result set.
              const preserved = preservedOptionRef.current
              const snapshot = clearedRestoreRef.current
              const restored = escapeRestoredRef.current
              escapeRestoredRef.current = false
              clearDebounce()
              setSearch('')
              const label = preserved?.label ?? snapshot?.label
              if (
                label &&
                (restored || preserved?.value === value || snapshot?.value === value)
              ) {
                setSelectedLabel(label)
                setInputQuery(label)
              }
              return
            }
            clearDebounce()
            setSearch('')
            setInputQuery(value ? selectedLabel : '')
          }
        }}
        onQueryChange={(nextQuery, details) => {
          if (suppressCreateQueryRef.current && details.reason === 'item-press') {
            return
          }
          if (details.reason === 'input-change') {
            setInputQuery(nextQuery)
            setSearch(nextQuery)
            clearDebounce()
            setDebouncing(true)
            debounceTimerRef.current = setTimeout(() => {
              debounceTimerRef.current = null
              setDebouncing(false)
              doFetch(nextQuery.trim())
            }, 300)
          } else if (details.reason === 'clear-press') {
            clearDebounce()
            setInputQuery('')
            setSearch('')
            if (isOpen) {
              doFetch('')
            }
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
              selectedOptionRef.current = null
              preservedOptionRef.current = null
              clearedRestoreRef.current = null
              typingClearRef.current = false
              setSelectedLabel('')
              setInputQuery('')
              setSearch('')
            } else {
              // The text was deleted: ui-sdk clears the value but Escape brings it
              // back, so keep the original option (or at least its label) and
              // remember that this clear came from typing, not from the caller.
              if (!preservedOptionRef.current && selectedOptionRef.current) {
                preservedOptionRef.current = selectedOptionRef.current
              }
              if (selectedLabel) {
                clearedRestoreRef.current = { value, label: selectedLabel }
              }
              typingClearRef.current = true
              selectedOptionRef.current = null
              setSelectedLabel('')
            }
            onChange('', undefined)
            return
          }
          // Escape restores what the user had before the text was deleted, so the
          // preserved object wins over a freshly fetched option with the same value.
          const preserved =
            preservedOptionRef.current?.value === nextValue ? preservedOptionRef.current : null
          const matched =
            details.reason === 'escape-key'
              ? preserved ?? options.find((opt) => opt.value === nextValue)
              : options.find((opt) => opt.value === nextValue) ?? preserved
          if (matched) {
            clearDebounce()
            selectedOptionRef.current = matched
            preservedOptionRef.current = matched
            clearedRestoreRef.current = null
            typingClearRef.current = false
            if (details.reason === 'escape-key') {
              escapeRestoredRef.current = true
            }
            setSelectedLabel(matched.label)
            setInputQuery(matched.label)
            setSearch('')
            onChange(matched.value, matched)
          } else if (nextValue === value && selectedLabel) {
            onChange(nextValue, { value: nextValue, label: selectedLabel })
          } else if (clearedRestoreRef.current?.value === nextValue) {
            // Escape restore for a value whose original option object is unknown
            const restored = { value: nextValue, label: clearedRestoreRef.current.label }
            clearDebounce()
            selectedOptionRef.current = restored
            preservedOptionRef.current = restored
            clearedRestoreRef.current = null
            typingClearRef.current = false
            escapeRestoredRef.current = true
            setSelectedLabel(restored.label)
            setInputQuery(restored.label)
            setSearch('')
            onChange(nextValue, restored)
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
          <Search size={14} className="text-pp-fg-muted flex-shrink-0" aria-hidden="true" />
          <ComboboxInput
            aria-label={resolvedPlaceholder}
            placeholder={selectedLabel || resolvedPlaceholder}
            autoFocus={autoFocus}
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
          container={typeof document !== 'undefined' ? document.body : undefined}
          side="bottom"
          align="start"
          sideOffset={4}
          className="z-[9999] w-[var(--anchor-width)] [--list-h:var(--available-height)] max-h-[min(var(--list-h,18rem),18rem)] flex flex-col bg-pp-surface border border-pp-border rounded-pp-lg shadow-pp-md overflow-hidden text-pp-fg"
        >
          <ComboboxStatus
            className={
              loading
                ? 'flex items-center justify-center py-4 px-3'
                : 'sr-only'
            }
          >
            {(state) =>
              state.loading ? (
                <>
                  <Loader2 size={16} className="animate-spin text-pp-fg-muted" aria-hidden="true" />
                  <span className="ms-2 text-pp-sm text-pp-fg-muted">{t('select.loading')}</span>
                </>
              ) : (
                t('select.resultsCount', { count: options.length, countText: String(options.length) })
              )
            }
          </ComboboxStatus>

          {!loading && options.length === 0 ? (
            <div className="py-3 px-3 text-pp-sm text-pp-fg-muted text-center">
              {search ? t('select.noResults') : t('select.noItems')}
            </div>
          ) : null}

          <ComboboxList className="overflow-y-auto min-h-0 flex-1 max-h-[min(var(--list-h,12rem),12rem)]">
            {!loading &&
              options.map((option) => (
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
                  <div className="flex-1 min-w-0">
                    <div className="font-medium text-pp-fg truncate">
                      {option.label}
                    </div>
                    {option.sublabel && (
                      <div className="text-pp-xs text-pp-fg-muted truncate">
                        {option.sublabel}
                      </div>
                    )}
                  </div>
                  <ComboboxItemIndicator className="text-pp-accent flex-shrink-0">
                    <Check size={14} aria-hidden="true" />
                  </ComboboxItemIndicator>
                </ComboboxItem>
              ))}

            {showCreateOption && (
              <ComboboxItem
                value={CREATE_OPTION_VALUE}
                label={search}
                className={cn(
                  'flex items-center gap-2 px-3 py-2 min-h-[44px] xl:min-h-0 border-t border-pp-border cursor-pointer text-pp-sm text-pp-accent outline-none transition-colors text-start',
                  'data-highlighted:bg-pp-accent-soft',
                )}
              >
                <Plus size={14} aria-hidden="true" />
                <span>
                  {resolvedCreateLabel}
                  {search && `: "${search}"`}
                </span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </div>
  )
}
