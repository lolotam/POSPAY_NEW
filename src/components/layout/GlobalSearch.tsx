'use client'

import { useState, useRef, useEffect, useCallback, useMemo, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { Search, X, User, Car, Wrench, FileText, ShoppingCart, Package, Loader2, Truck, FolderOpen, ClipboardList, Navigation } from 'lucide-react'
import {
  Autocomplete,
  AutocompleteClear,
  AutocompleteContent,
  AutocompleteEmpty,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
  type AutocompleteValueChangeDetails,
} from '@ui-sdk/react/autocomplete'
import { cn } from '@/lib/utils'

interface SearchResult {
  id: string
  type: 'customer' | 'vehicle' | 'work_order' | 'estimate' | 'sale' | 'item' | 'supplier' | 'category' | 'purchase_order' | 'page'
  title: string
  subtitle?: string
  url: string
}

interface SearchResponse {
  query: string
  totalCount: number
  results: {
    customers: SearchResult[]
    vehicles: SearchResult[]
    workOrders: SearchResult[]
    estimates: SearchResult[]
    sales: SearchResult[]
    items: SearchResult[]
    suppliers: SearchResult[]
    categories: SearchResult[]
    purchaseOrders: SearchResult[]
    pages: SearchResult[]
  }
}

const typeIcons: Record<string, React.ReactNode> = {
  customer: <User size={16} className="text-purple-500" />,
  vehicle: <Car size={16} className="text-blue-500" />,
  work_order: <Wrench size={16} className="text-green-500" />,
  estimate: <FileText size={16} className="text-orange-500" />,
  sale: <ShoppingCart size={16} className="text-teal-500" />,
  item: <Package size={16} className="text-gray-500" />,
  supplier: <Truck size={16} className="text-indigo-500" />,
  category: <FolderOpen size={16} className="text-amber-500" />,
  purchase_order: <ClipboardList size={16} className="text-cyan-500" />,
  page: <Navigation size={16} className="text-rose-500" />,
}

/** The key of a result, so two results of different kinds never collide. */
function resultKey(result: SearchResult): string {
  return `${result.type}-${result.id}`
}

interface GlobalSearchProps {
  /** A ref for the search field, so another owner can focus it. */
  inputRef?: React.RefObject<HTMLInputElement | null>
  /** Focus the field when it appears. */
  autoFocus?: boolean
  /** Skip the built-in Ctrl/Cmd+K shortcut, when another owner has it. */
  disableShortcut?: boolean
  /** Extra classes for the search field, so a shell can size it. */
  className?: string
  /**
   * The palette of the field. The legacy variant keeps the white text of the
   * dark navbar, and the shell variant uses the PosPay tokens, so the field
   * stays readable in the light mode.
   */
  variant?: 'legacy' | 'shell'
  /** Controlled popup state, so a shell can close open panels before a modal. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  onOpenChangeComplete?: (open: boolean) => void
  /** Reports whether the suggestions popup is actually open in the top layer. */
  onPopupOpenChange?: (open: boolean) => void
  /** Translated texts of the field; English by default. */
  labels?: { placeholder?: string; search?: string; clear?: string }
}

/**
 * The hint of the shortcut shows on a device with a fine pointer that can
 * hover (a mouse or a trackpad), the usual sign of a desktop with a keyboard.
 * A phone or a tablet without one shows no hint. A tablet with a keyboard but
 * no pointer still has the shortcut itself; only the hint is left out.
 */
const KEYBOARD_DEVICE = '(hover: hover) and (pointer: fine)'

const subscribeToPlatform = (onChange: () => void) => {
  if (typeof window.matchMedia !== 'function') return () => {}
  const query = window.matchMedia(KEYBOARD_DEVICE)
  // Safari before 14 has only the old listener methods of MediaQueryList.
  if (typeof query.addEventListener === 'function') {
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }
  query.addListener(onChange)
  return () => query.removeListener(onChange)
}

/** The platform of the browser, without the deprecated navigator.platform. */
function browserPlatform(): string {
  const data = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData
  return data?.platform || navigator.userAgent
}

/** The hint of the shortcut, or '' on a device that cannot type it. */
const getSearchShortcut = () => {
  if (typeof window.matchMedia !== 'function' || !window.matchMedia(KEYBOARD_DEVICE).matches) return ''
  return /Mac/i.test(browserPlatform()) ? '⌘K' : 'Ctrl+K'
}

export function GlobalSearch({
  inputRef,
  autoFocus = false,
  disableShortcut = false,
  className = '',
  variant = 'legacy',
  open: controlledOpen,
  onOpenChange,
  onOpenChangeComplete,
  onPopupOpenChange,
  labels,
}: GlobalSearchProps = {}) {
  const t = useTranslations('layout')
  const locale = useLocale()
  const shortcut = useSyncExternalStore(subscribeToPlatform, getSearchShortcut, () => 'Ctrl+K')
  const router = useRouter()
  const [query, setQuery] = useState('')
  const [internalPanelOpen, setInternalPanelOpen] = useState(false)
  const isControlled = controlledOpen !== undefined
  const panelOpen = isControlled ? controlledOpen : internalPanelOpen
  const setPanelOpen = useCallback((next: boolean) => {
    if (!isControlled) setInternalPanelOpen(next)
    onOpenChange?.(next)
  }, [isControlled, onOpenChange])
  const pendingUrlRef = useRef<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [results, setResults] = useState<SearchResponse | null>(null)
  const internalInputRef = useRef<HTMLInputElement>(null)
  const fieldRef = inputRef ?? internalInputRef

  // Keyboard shortcut (Cmd/Ctrl + K). The escape key belongs to the
  // autocomplete, which dismisses the suggestions on its own.
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key === 'k') {
        if (disableShortcut) return
        event.preventDefault()
        fieldRef.current?.focus()
        setPanelOpen(true)
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [disableShortcut, fieldRef, setPanelOpen])

  // Focus the field when another owner asks for it.
  useEffect(() => {
    if (!autoFocus) return
    fieldRef.current?.focus()
  }, [autoFocus, fieldRef])

  // Debounced search
  useEffect(() => {
    if (query.length < 2) {
      setResults(null)
      return
    }

    const timer = setTimeout(async () => {
      setLoading(true)
      try {
        const params = new URLSearchParams({ q: query, locale })
        const res = await fetch(`/api/search?${params}`)
        if (res.ok) {
          const data = await res.json()
          setResults(data)
        } else {
          console.error(`Search failed (${res.status}):`, await res.text().catch(() => ''))
        }
      } catch (error) {
        console.error('Search error:', error)
      } finally {
        setLoading(false)
      }
    }, 300)

    return () => clearTimeout(timer)
  }, [query, locale])

  // Flatten results for display - pages first for quick navigation
  const allResults: SearchResult[] = useMemo(() => results ? [
    ...(results.results.pages || []),
    ...results.results.customers,
    ...results.results.vehicles,
    ...results.results.workOrders,
    ...results.results.estimates,
    ...results.results.sales,
    ...results.results.items,
    ...(results.results.suppliers || []),
    ...(results.results.categories || []),
    ...(results.results.purchaseOrders || []),
  ] : [], [results])

  const resultsByKey = useMemo(
    () => new Map(allResults.map((result) => [resultKey(result), result])),
    [allResults],
  )

  // The suggestions only show once there is something to search for.
  const canShowResults = query.length >= 2 || loading
  const popupOpen = panelOpen && canShowResults

  useEffect(() => {
    onPopupOpenChange?.(popupOpen)
  }, [onPopupOpenChange, popupOpen])

  // Choosing a suggestion navigates to it after the popup settles. The server
  // already filtered the results, so the autocomplete keeps every one of them.
  const handleValueChange = useCallback((next: string, details: AutocompleteValueChangeDetails) => {
    if (details.reason === 'item-press' && details.item) {
      const result = resultsByKey.get(details.item.value)
      setQuery('')
      setPanelOpen(false)
      if (result && result.url.startsWith('/')) {
        if (popupOpen) {
          pendingUrlRef.current = result.url
        } else {
          router.push(result.url)
        }
      }
      return
    }
    setQuery(next)
  }, [popupOpen, resultsByKey, router, setPanelOpen])

  const handleOpenChangeComplete = useCallback((next: boolean) => {
    if (!next && pendingUrlRef.current) {
      const url = pendingUrlRef.current
      pendingUrlRef.current = null
      router.push(url)
    }
    onOpenChangeComplete?.(next)
  }, [onOpenChangeComplete, router])

  return (
    <Autocomplete
      value={query}
      onValueChange={handleValueChange}
      filter={false}
      status={loading ? 'loading' : 'idle'}
      open={popupOpen}
      onOpenChange={(next) => setPanelOpen(next)}
      onOpenChangeComplete={handleOpenChangeComplete}
    >
      {/* Search Input */}
      <div className="relative">
        <Search
          size={16}
          className={
            variant === 'shell'
              ? 'absolute start-3 top-1/2 -translate-y-1/2 text-pp-fg-muted'
              : 'absolute start-3 top-1/2 -translate-y-1/2 text-white/40'
          }
        />
        <AutocompleteInput
          ref={fieldRef}
          type="text"
          placeholder={labels?.placeholder ?? (shortcut ? t('search.placeholder', { shortcut }) : t('search.placeholderTouch'))}
          aria-label={labels?.search ?? t('search.label')}
          onFocus={() => setPanelOpen(true)}
          className={cn(
            variant === 'shell'
              ? 'w-full ps-9 pe-8 py-1.5 text-[13px] rounded bg-pp-surface border border-pp-border focus:outline-none focus:ring-1 focus:ring-pp-ring/40 focus:border-pp-border-strong text-pp-fg placeholder-pp-fg-muted transition-colors'
              : 'w-full ps-9 pe-8 py-1.5 text-[13px] rounded bg-white/10 border border-white/10 focus:outline-none focus:ring-1 focus:ring-white/30 focus:bg-white/15 text-white placeholder-white/40 transition-colors',
            // The autocomplete field brings its own height, padding and
            // border. The legacy field had its own.
            'h-auto',
            className,
          )}
        />
        <AutocompleteClear
          aria-label={labels?.clear ?? t('search.clear')}
          className={
            variant === 'shell'
              ? "absolute end-3 top-1/2 -translate-y-1/2 text-pp-fg-muted hover:text-pp-fg after:absolute after:-inset-[14px] after:content-['']"
              : 'absolute end-3 top-1/2 -translate-y-1/2 text-white/40 hover:text-white/70'
          }
        >
          <X size={16} />
        </AutocompleteClear>
      </div>

      {/* Results Dropdown */}
      <AutocompleteContent
        side="bottom"
        align="start"
        sideOffset={4}
        className="w-[var(--anchor-width)] bg-white dark:bg-gray-800 border border-[#dee2e6] dark:border-gray-700 rounded shadow-lg max-h-[min(24rem,var(--available-height))] overflow-y-auto p-0"
      >
        <AutocompleteEmpty>
          {(state) => (
            state.loading ? (
              <div className="p-4 text-center text-gray-500 dark:text-gray-400">
                <Loader2 size={20} className="animate-spin mx-auto mb-2" />
                <p className="text-sm">{t('search.searching')}</p>
              </div>
            ) : (
              <div className="p-4 text-center text-gray-500 dark:text-gray-400">
                <p className="text-sm">{t('search.noResults', { query: state.query })}</p>
              </div>
            )
          )}
        </AutocompleteEmpty>
        <AutocompleteList>
          {!loading && results ? (
            <p className="px-3 py-1 text-xs text-gray-400 dark:text-gray-500 font-medium">
              {t('search.resultsCount', { count: results.totalCount, countText: String(results.totalCount) })}
            </p>
          ) : null}
          {!loading
            ? allResults.map((result) => {
              const hasKnownType = Object.hasOwn(typeIcons, result.type)
              const typeKey = `search.types.${result.type}` as Parameters<typeof t.has>[0]
              return (
              <AutocompleteItem
                key={resultKey(result)}
                value={resultKey(result)}
                label={result.title}
                className="w-full px-3 py-2 flex items-center gap-3 data-highlighted:bg-gray-50 dark:data-highlighted:bg-gray-700 text-start"
              >
                <span className="flex-shrink-0">{hasKnownType ? typeIcons[result.type] : null}</span>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-gray-900 dark:text-white truncate">{result.title}</p>
                  {result.subtitle && (
                    <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{result.subtitle}</p>
                  )}
                </div>
                <span className="text-xs text-gray-400 dark:text-gray-500 flex-shrink-0">
                  {hasKnownType && t.has(typeKey) ? t(typeKey) : result.type}
                </span>
              </AutocompleteItem>
              )
            })
            : null}
        </AutocompleteList>
      </AutocompleteContent>
    </Autocomplete>
  )
}
