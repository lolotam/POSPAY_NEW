'use client'

import { RegisterChoice } from './RegisterChoice'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { getCurrencySymbol } from '@/lib/money/currencies'
import { useMemo, useRef, useState, useCallback, useEffect } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { Search, ScanBarcode, Package, RotateCcw, Loader2, Warehouse, ChevronLeft, ChevronRight, Scale } from 'lucide-react'
import { FormInput } from '@/components/ui/form-elements'
import { ShiftStatus } from './ShiftStatus'
import { Badge } from '@/components/ui/badge'
import { useCurrency } from '@/hooks/useCurrency'
import { useFormatting } from '@/hooks/useFormatting'
import type { Item, Category, ActiveShift, POSBusinessConfig } from './types'
import { POS_ITEMS_LIMIT } from './types'
import { getItemPartNumber } from '@/lib/utils/item-display'
import { useTranslations } from 'next-intl'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'

interface ProductGridProps {
  items: Item[]
  categories: Category[]
  search: string
  onSearchChange: (value: string) => void
  selectedCategory: string | null
  onCategoryChange: (categoryId: string | null) => void
  onAddToCart: (item: Item) => void
  isReturnMode: boolean
  searchingItems: boolean
  hasMoreItems: boolean
  activeShift: ActiveShift | null
  posWarehouseName: string | null
  onOpenShift: () => void
  onCloseShift: () => void
  onOpenReturnLookup: () => void
  cartHasItems: boolean
  onReturnModeConfirm: () => void
  config: POSBusinessConfig
  businessType?: string
}

function CategoryPillBar({ categories, selectedCategory, onCategoryChange, allLabel }: {
  categories: Category[]
  selectedCategory: string | null
  onCategoryChange: (id: string | null) => void
  allLabel: string
}) {
  const t = useTranslations('pos')
  const scrollRef = useRef<HTMLDivElement>(null)
  const [showStartArrow, setShowStartArrow] = useState(false)
  const [showEndArrow, setShowEndArrow] = useState(false)

  const checkScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    // scrollLeft is negative in RTL, so measure the distance from the start edge.
    const fromStart = Math.abs(el.scrollLeft)
    setShowStartArrow(fromStart > 1)
    setShowEndArrow(fromStart < el.scrollWidth - el.clientWidth - 1)
  }, [])

  useEffect(() => {
    checkScroll()
    const el = scrollRef.current
    if (el) {
      const observer = new ResizeObserver(checkScroll)
      observer.observe(el)
      return () => observer.disconnect()
    }
  }, [checkScroll, categories.length])

  const scroll = (towards: 'start' | 'end') => {
    const el = scrollRef.current
    if (!el) return
    const rtl = getComputedStyle(el).direction === 'rtl'
    const step = towards === 'end' ? 200 : -200
    el.scrollBy({ left: rtl ? -step : step, behavior: 'smooth' })
  }

  const pillClasses = (active: boolean) =>
    `min-h-[44px] xl:min-h-0 px-4 py-2 rounded text-sm font-medium whitespace-nowrap transition-colors flex-shrink-0 ${
      active ? 'bg-pp-primary text-pp-primary-fg shadow-pp-md' : 'bg-pp-surface-2 text-pp-fg-soft hover:bg-pp-surface-3'
    }`

  return (
    <div className="relative bg-pp-surface border-b">
      {showStartArrow && (
        <button
          type="button"
          aria-label={t('productGrid.scrollBack')}
          onClick={() => scroll('start')}
          className="absolute start-0 top-0 z-10 h-full min-w-[44px] xl:min-w-0 inline-flex items-center justify-start px-1 bg-gradient-to-r rtl:bg-gradient-to-l from-pp-surface via-pp-surface to-transparent"
        >
          <ChevronLeft size={16} className="text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />
        </button>
      )}
      <div
        ref={scrollRef}
        className="flex items-center gap-2 px-4 py-2 overflow-x-auto no-scrollbar"
        onScroll={checkScroll}
      >
        <button onClick={() => onCategoryChange(null)} className={pillClasses(selectedCategory === null)}>
          {allLabel}
        </button>
        {categories.map(cat => (
          <button key={cat.id} onClick={() => onCategoryChange(cat.id)} className={pillClasses(selectedCategory === cat.id)}>
            {cat.name}
          </button>
        ))}
      </div>
      {showEndArrow && (
        <button
          type="button"
          aria-label={t('productGrid.scrollForward')}
          onClick={() => scroll('end')}
          className="absolute end-0 top-0 z-10 h-full min-w-[44px] xl:min-w-0 inline-flex items-center justify-end px-1 bg-gradient-to-l rtl:bg-gradient-to-r from-pp-surface via-pp-surface to-transparent"
        >
          <ChevronRight size={16} className="text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />
        </button>
      )}
    </div>
  )
}

export function ProductGrid({
  items,
  categories,
  search,
  onSearchChange,
  selectedCategory,
  onCategoryChange,
  onAddToCart,
  isReturnMode,
  searchingItems,
  hasMoreItems,
  activeShift,
  posWarehouseName,
  onOpenShift,
  onCloseShift,
  onOpenReturnLookup,
  cartHasItems,
  onReturnModeConfirm,
  config,
  businessType,
}: ProductGridProps) {
  const t = useTranslations('pos')
  const { currency: currencyCode } = useCurrency()
  const moneyLocale = useMoneyLocale()
  // Station 2.7d: the count of the stock is written with the grouping of the
  // language of the screen.
  const formatting = useFormatting()
  const company = useCompanyOptional()
  const companyBusinessType = company?.businessType
  // B8: a manager or an owner may close the shift of a colleague even when
  // they have no shift of their own on this register.
  const canCloseOtherShift = !!company?.userId && ['owner', 'manager'].includes(company.role ?? '')
  // The business-type terms keep the English contract of `src/lib/terminology.ts`.
  const itemsTerm =
    companyBusinessType === 'restaurant' ? t('business.restaurant.items')
      : companyBusinessType === 'supermarket' ? t('business.supermarket.items')
        : companyBusinessType === 'auto_service' ? t('business.auto_service.items')
          : companyBusinessType === 'dealership' ? t('business.dealership.items')
            : t('business.retail.items')
  const searchPlaceholder =
    companyBusinessType === 'restaurant' ? t('business.restaurant.searchPlaceholder')
      : companyBusinessType === 'supermarket' ? t('business.supermarket.searchPlaceholder')
        : companyBusinessType === 'auto_service' ? t('business.auto_service.searchPlaceholder')
          : companyBusinessType === 'dealership' ? t('business.dealership.searchPlaceholder')
            : t('business.retail.searchPlaceholder')

  const filteredItems = useMemo(() => {
    const searchLower = search.toLowerCase()
    return items.filter(item => {
      const matchesSearch = !search ||
        item.name.toLowerCase().includes(searchLower) ||
        item.sku?.toLowerCase().includes(searchLower) ||
        item.barcode?.toLowerCase().includes(searchLower) ||
        item.oemPartNumber?.toLowerCase().includes(searchLower) ||
        item.supplierPartNumber?.toLowerCase().includes(searchLower) ||
        item.alternatePartNumbers?.some(pn => pn.toLowerCase().includes(searchLower))
      return matchesSearch
    })
  }, [items, search])

  return (
    <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
      {/* Search Header */}
      <div className="bg-pp-surface border-b px-4 py-3">
        <div data-testid="pos-toolbar" className="flex flex-wrap items-center gap-3 xl:flex-nowrap">
          {/* Shift Status */}
          {activeShift && (
            /* The wrapper keeps the compact shift chip inside the toolbar row: below
               xl the chip shrinks with the row and its label ellipsizes instead of
               pushing the search field out of the panel. */
            <div data-testid="pos-toolbar-shift" className="max-xl:min-w-0 max-xl:max-w-full max-xl:[&_div]:min-w-0 max-xl:[&_span]:min-w-0 max-xl:[&_span]:truncate">
              <ShiftStatus
                shift={activeShift}
                hasOpenShift={!!activeShift}
                onOpenShift={onOpenShift}
                onCloseShift={onCloseShift}
                compact
              />
            </div>
          )}

          {/* B8: the entry of a manager who works on no shift of their own. */}
          {!activeShift && canCloseOtherShift && (
            <button
              onClick={onCloseShift}
              className="min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-3 bg-pp-surface-2 text-pp-fg rounded-md font-medium hover:bg-pp-surface-2 transition-colors flex-shrink-0 max-xl:shrink"
            >
              {t('productGrid.closeOtherShift')}
            </button>
          )}

          {/* Warehouse Badge */}
          {posWarehouseName && (
            <div data-testid="pos-toolbar-warehouse" className="flex items-center gap-2 px-3 py-2 bg-pp-info-soft text-pp-primary rounded-md text-sm font-medium flex-shrink-0 max-xl:shrink max-xl:min-w-0 max-xl:max-w-full">
              <Warehouse size={16} className="flex-shrink-0" />
              <span className="min-w-0 truncate">{posWarehouseName}</span>
            </div>
          )}

          {/* Search */}
          <div data-testid="pos-toolbar-search" className="w-full min-w-0 flex-none xl:w-auto xl:flex-1">
            <FormInput
              type="text"
              placeholder={searchPlaceholder}
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              leftIcon={<Search size={20} />}
              rightIcon={<ScanBarcode size={20} />}
              inputSize="lg"
              className="max-xl:min-h-[44px]"
              autoFocus
            />
          </div>

          {/* Return Button */}
          {!isReturnMode && (
            <button
              data-testid="pos-returns" onClick={() => cartHasItems ? onReturnModeConfirm() : onOpenReturnLookup()}
              className="min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-3 bg-pp-danger-soft text-pp-danger rounded-md font-medium hover:bg-pp-danger-soft transition-colors flex-shrink-0"
            >
              <RotateCcw size={18} />
              {t('productGrid.return')}
            </button>
          )}
        </div>
      </div>

      {/* Category Filter */}
      <CategoryPillBar
        categories={categories}
        selectedCategory={selectedCategory}
        onCategoryChange={onCategoryChange}
        allLabel={t('productGrid.allItems', { items: itemsTerm })}
      />

      {/* Products Grid */}
      <div className="flex-1 overflow-y-auto p-4">
        {searchingItems && (
          <div className="flex items-center justify-center py-4">
            <Loader2 size={20} className="animate-spin text-pp-primary me-2" />
            <span className="text-pp-fg-muted">{t('productGrid.searching')}</span>
          </div>
        )}

        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
          {filteredItems.map(item => {
            const stock = parseFloat(item.availableStock)
            const isLowStock = item.trackStock && stock <= 5 && stock > 0
            const isOutOfStock = item.trackStock && stock <= 0

            return (
              <RegisterChoice
                key={item.id}
                onClick={() => onAddToCart(item)}
                disabled={isOutOfStock && !isReturnMode}
                className={`@container flex h-auto flex-col items-stretch justify-start gap-0 bg-pp-surface rounded-2xl border-2 p-4 text-start transition-all hover:shadow-pp-lg hover:-translate-y-0.5 ${
                  isOutOfStock && !isReturnMode
                    ? 'opacity-50 cursor-not-allowed border-pp-border'
                    : 'border-pp-border hover:border-pp-primary'
                }`}
              >
                {/* The card's 140px outer width leaves 104px after padding and borders. */}
                <div className="mb-1 flex flex-col gap-2 @min-[104px]:flex-row @min-[104px]:items-start">
                  {/* Product placeholder with letter */}
                  <div aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-md bg-pp-info-soft">
                    <span className="text-2xl font-bold text-pp-primary">
                      {item.name.charAt(0).toUpperCase()}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    {item.barcode && (
                      <p className="text-xs text-pp-fg-muted mb-0.5 truncate"><bdi dir="ltr">{item.barcode}</bdi></p>
                    )}

                    <h3 className="line-clamp-2 whitespace-normal wrap-anywhere font-semibold text-pp-fg text-sm leading-tight">
                      {item.name}
                    </h3>
                  </div>
                </div>

                {(() => {
                  const partNum = getItemPartNumber(item, businessType)
                  return partNum ? <p className="text-xs text-pp-fg-muted mb-1"><bdi dir="ltr">{partNum}</bdi></p> : null
                })()}

                {item.categoryName && (
                  <p className="text-xs text-pp-fg-muted truncate mb-2">{item.categoryName}</p>
                )}

                {/* Weighable / Core charge indicators */}
                {(config.enableWeighableItems && item.isWeighable) && (
                  <div className="flex items-center gap-1 mb-1">
                    <Scale size={12} className="text-pp-warning" />
                    <span className="text-xs text-pp-warning font-medium">{t('productGrid.weighable')}</span>
                  </div>
                )}
                {(config.enableCoreChargeDisplay && item.coreCharge && parseFloat(item.coreCharge) > 0) && (
                  <div className="text-xs text-pp-accent font-medium mb-1">
                    {t('productGrid.coreCharge', { currency: getCurrencySymbol(currencyCode, moneyLocale), amount: displayMoney(item.coreCharge, currencyCode) })}
                  </div>
                )}

                <div className="flex items-end justify-between">
                  <span className="text-lg font-bold text-pp-primary">
                    {displayMoney(item.sellingPrice, currencyCode, { symbol: true, locale: moneyLocale })}
                    {config.enableWeighableItems && item.isWeighable && (
                      <span className="text-xs font-normal text-pp-fg-muted">{t('productGrid.perKg')}</span>
                    )}
                  </span>
                  {item.trackStock && (
                    <Badge
                      variant={isOutOfStock ? 'danger' : isLowStock ? 'warning' : 'success'}
                      size="sm"
                    >
                      {isOutOfStock ? t('productGrid.outOfStock') : formatting.formatCount(stock)}
                    </Badge>
                  )}
                </div>
              </RegisterChoice>
            )
          })}
        </div>

        {filteredItems.length === 0 && !searchingItems && (
          <div className="text-center py-16">
            <Package className="w-16 h-16 text-pp-fg-muted mx-auto mb-4" />
            <p className="text-pp-fg-muted font-medium">{t('productGrid.noItemsFound', { items: itemsTerm.toLowerCase() })}</p>
            <p className="text-pp-fg-muted text-sm mt-1">{t('productGrid.tryDifferentSearch')}</p>
          </div>
        )}

        {hasMoreItems && !search && (
          <div className="text-center py-4 text-sm text-pp-fg-muted">
            {t('productGrid.showingFirst', { countText: String(POS_ITEMS_LIMIT) })}
          </div>
        )}
      </div>
    </div>
  )
}
