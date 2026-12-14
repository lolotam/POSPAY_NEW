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
import { ChevronDown, Check, Search, Plus, Loader2, X } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface AsyncSelectOption {
  value: string
  label: string
  data?: Record<string, unknown>
}

interface AsyncCreatableSelectProps {
  /** Fetch options from API. Called with search string, returns options. */
  fetchOptions: (search: string) => Promise<AsyncSelectOption[]>
  /**
   * Identifies the data source of this picker (the endpoint it reads, or the
   * kind of record it lists). The option cache is shared by every picker of the
   * page, so it is keyed by this value as well as by the search text: two
   * pickers that read different sources never serve each other's results, not
   * even for the same search text or for the empty one.
   */
  cacheKey: string
  /** Current selected value (option.value) */
  value: string
  /** Called when selection changes */
  onChange: (value: string, option: AsyncSelectOption | null) => void
  /** Called when user clicks "Create new" */
  onCreateNew?: (searchText: string) => void
  inputId?: string
  /** Placeholder text */
  placeholder?: string
  /** Label for create button */
  createLabel?: string
  /** Whether the select is disabled */
  disabled?: boolean
  /** Pre-selected option (to display label when value is set but options aren't loaded) */
  selectedOption?: AsyncSelectOption | null
  /** Additional CSS class */
  className?: string
  /** Cache TTL in ms (default 30000) */
  cacheTtl?: number
}

const CREATE_OPTION_VALUE = '__pp_async_creatable_create__'

// Simple in-memory cache
const optionCache = new Map<string, { options: AsyncSelectOption[]; expires: number }>()

export function clearAsyncSelectCache() {
  optionCache.clear()
}

export function AsyncCreatableSelect({
  fetchOptions,
  cacheKey,
  value,
  onChange,
  onCreateNew,
  inputId,
  placeholder,
  createLabel,
  disabled = false,
  selectedOption: initialSelectedOption = null,
  className,
  cacheTtl = 30000,
}: AsyncCreatableSelectProps) {
  const t = useTranslations('ui')
  const resolvedPlaceholder = placeholder ?? t('select.searchPlaceholder')
  const resolvedCreateLabel = createLabel ?? t('select.createNew')
  const [controller] = useState(() => createComboboxController<string>())
  const [fieldEl, setFieldEl] = useState<HTMLDivElement | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [options, setOptions] = useState<AsyncSelectOption[]>([])
  const [loading, setLoading] = useState(false)
  const [debouncing, setDebouncing] = useState(false)
  const [fetchedQuery, setFetchedQuery] = useState<string | null>(null)
  const [selectedOption, setSelectedOption] = useState<AsyncSelectOption | null>(
    initialSelectedOption,
  )
  const [inputQuery, setInputQuery] = useState(() => initialSelectedOption?.label || '')

  const [prevInitialSelectedOption, setPrevInitialSelectedOption] = useState(initialSelectedOption)
  const [prevValue, setPrevValue] = useState(value)

  if (initialSelectedOption !== prevInitialSelectedOption) {
    setPrevInitialSelectedOption(initialSelectedOption)
    if (initialSelectedOption) {
      setSelectedOption(initialSelectedOption)
      if (!isOpen) {
        setInputQuery(initialSelectedOption.label)
      }
    }
  }

  if (value !== prevValue) {
    setPrevValue(value)
    if (!value) {
      setSelectedOption(null)
      if (!isOpen) {
        setInputQuery('')
      }
    } else if (initialSelectedOption && initialSelectedOption.value === value) {
      setSelectedOption(initialSelectedOption)
      if (!isOpen) {
        setInputQuery(initialSelectedOption.label)
      }
    }
  }

  const fetchIdRef = useRef(0)
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const suppressCreateQueryRef = useRef(false)
  const itemPressHandledRef = useRef(false)
  // The option that was selected before the user started editing the text. ui-sdk
  // clears a single selection as soon as the text is deleted and restores it on
  // Escape, so the original object has to outlive the cleared value: the label is
  // restored from it and Escape re-sends the original onChange arguments.
  const preservedOptionRef = useRef<AsyncSelectOption | null>(initialSelectedOption)
  const typingClearRef = useRef(false)
  const escapeRestoredRef = useRef(false)

  useEffect(() => {
    if (!value) {
      // An empty value coming from our own typing clear is restorable by Escape;
      // an empty value set from outside means there is nothing to restore.
      if (!typingClearRef.current) {
        preservedOptionRef.current = null
      }
      typingClearRef.current = false
      return
    }
    if (initialSelectedOption && initialSelectedOption.value === value) {
      preservedOptionRef.current = initialSelectedOption
    } else if (preservedOptionRef.current?.value !== value) {
      preservedOptionRef.current = null
    }
  }, [value, initialSelectedOption])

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
    async (searchTerm: string) => {
      const fetchId = ++fetchIdRef.current
      // The cache is module-wide, so the key carries the data source of this
      // picker: a customer result must never answer a supplier picker.
      const key = `${cacheKey}\u0000${searchTerm}`
      const cached = optionCache.get(key)
      if (cached && cached.expires > Date.now()) {
        setOptions(cached.options)
        setFetchedQuery(searchTerm)
        setLoading(false)
        return
      }

      setLoading(true)

      try {
        const results = await fetchOptions(searchTerm)
        if (fetchId !== fetchIdRef.current) return // Stale request

        setOptions(results)
        setFetchedQuery(searchTerm)
        optionCache.set(key, { options: results, expires: Date.now() + cacheTtl })
      } catch {
        if (fetchId === fetchIdRef.current) {
          setOptions([])
          setFetchedQuery(searchTerm)
        }
      } finally {
        if (fetchId === fetchIdRef.current) {
          setLoading(false)
        }
      }
    },
    [fetchOptions, cacheKey, cacheTtl],
  )

  const displayLabel = selectedOption?.label || ''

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
    setInputQuery(value ? displayLabel : '')
    controller.close({ reason: 'item-press' })
    onCreateNew(rawText)
  }, [clearDebounce, controller, displayLabel, onCreateNew, search, showCreateOption, value])

  const itemToLabel = useCallback(
    (v: string) => {
      if (selectedOption && selectedOption.value === v) {
        return selectedOption.label
      }
      const preserved = preservedOptionRef.current
      if (preserved && preserved.value === v) {
        return preserved.label
      }
      return options.find((opt) => opt.value === v)?.label ?? v
    },
    [options, selectedOption],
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
              void doFetch('')
            }
          } else {
            const wasHandled = itemPressHandledRef.current
            itemPressHandledRef.current = false
            if (details.reason === 'item-press' && !wasHandled && value) {
              const matched =
                options.find((opt) => opt.value === value) ??
                (selectedOption && selectedOption.value === value ? selectedOption : null)
              if (matched) {
                clearDebounce()
                setSelectedOption(matched)
                setInputQuery(matched.label)
                setSearch('')
                onChange(matched.value, matched)
                return
              }
            }
            if (details.reason === 'escape-key') {
              // Escape restores the selection ui-sdk cleared while typing; keep the
              // original option so the label survives an empty result set.
              const preserved = preservedOptionRef.current
              const restored = escapeRestoredRef.current
              escapeRestoredRef.current = false
              clearDebounce()
              setSearch('')
              if (preserved && (restored || preserved.value === value)) {
                setSelectedOption(preserved)
                setInputQuery(preserved.label)
              }
              return
            }
            clearDebounce()
            setSearch('')
            setInputQuery(value ? displayLabel : '')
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
              void doFetch(nextQuery.trim())
            }, 300)
          } else if (details.reason === 'clear-press') {
            clearDebounce()
            setInputQuery('')
            setSearch('')
            if (isOpen) {
              void doFetch('')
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
              preservedOptionRef.current = null
              typingClearRef.current = false
              setSelectedOption(null)
              setInputQuery('')
              setSearch('')
            } else {
              // The text was deleted: ui-sdk clears the value but Escape brings it
              // back, so keep the original option and remember that this clear came
              // from typing rather than from the caller.
              if (!preservedOptionRef.current && selectedOption) {
                preservedOptionRef.current = selectedOption
              }
              typingClearRef.current = true
              setSelectedOption(null)
            }
            onChange('', null)
            return
          }
          // Escape restores what the user had before the text was deleted, so the
          // preserved object wins over a freshly fetched option with the same value.
          const preserved =
            preservedOptionRef.current?.value === nextValue ? preservedOptionRef.current : null
          const matched =
            details.reason === 'escape-key'
              ? preserved ??
                options.find((opt) => opt.value === nextValue) ??
                (selectedOption && selectedOption.value === nextValue ? selectedOption : null)
              : options.find((opt) => opt.value === nextValue) ??
                (selectedOption && selectedOption.value === nextValue ? selectedOption : null) ??
                preserved
          if (matched) {
            clearDebounce()
            preservedOptionRef.current = matched
            typingClearRef.current = false
            if (details.reason === 'escape-key') {
              escapeRestoredRef.current = true
            }
            setSelectedOption(matched)
            setInputQuery(matched.label)
            setSearch('')
            onChange(matched.value, matched)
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
            'flex items-center gap-1.5 border rounded-pp-md bg-pp-surface text-pp-fg transition-all',
            'min-h-[44px] xl:min-h-0 xl:h-9 ps-3 pe-1.5 py-0 xl:py-1 text-pp-sm w-full',
            disabled && 'opacity-50 cursor-not-allowed',
            !disabled && 'border-pp-border-strong hover:border-pp-fg-muted cursor-text',
            isOpen && !disabled && 'ring-2 ring-pp-ring border-pp-ring',
          )}
        >
          <Search size={14} className="text-pp-fg-muted flex-shrink-0" aria-hidden="true" />
          <ComboboxInput
            id={inputId}
            aria-label={inputId ? undefined : resolvedPlaceholder}
            placeholder={displayLabel || resolvedPlaceholder}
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
              {loading ? (
                <Loader2 size={14} className="animate-spin flex-shrink-0" aria-hidden="true" />
              ) : (
                <ChevronDown
                  size={14}
                  className={cn(
                    'flex-shrink-0 transition-transform',
                    isOpen && 'rotate-180',
                  )}
                  aria-hidden="true"
                />
              )}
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
          <ComboboxStatus
            className={
              loading && options.length === 0
                ? 'py-3 px-3 text-pp-sm text-pp-fg-muted text-center flex items-center justify-center gap-2'
                : 'sr-only'
            }
          >
            {(state) =>
              state.loading ? (
                loading && options.length === 0 ? (
                  <>
                    <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                    {t('select.searching')}
                  </>
                ) : (
                  t('select.searching')
                )
              ) : (
                t('select.resultsCount', { count: options.length, countText: String(options.length) })
              )
            }
          </ComboboxStatus>

          {options.length === 0 && !loading ? (
            <div className="py-3 px-3 text-pp-sm text-pp-fg-muted text-center">
              {search ? t('select.noResults') : t('select.typeToSearch')}
            </div>
          ) : null}

          <ComboboxList className="overflow-y-auto min-h-0 flex-1 max-h-[min(var(--list-h,12rem),12rem)]">
            {options.map((option) => (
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
                label={search}
                className={cn(
                  'px-3 py-2 min-h-[44px] xl:min-h-0 border-t border-pp-border cursor-pointer text-pp-sm flex items-center gap-2 outline-none transition-colors text-start',
                  'text-pp-accent data-highlighted:bg-pp-accent-soft',
                )}
              >
                <Plus size={14} aria-hidden="true" />
                <span>
                  {resolvedCreateLabel}
                  {search ? `: "${search}"` : ''}
                </span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </div>
  )
}
