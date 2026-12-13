'use client'

import { type ComponentPropsWithoutRef } from 'react'
import { useTranslations } from 'next-intl'
import {
  Pagination as SdkPagination,
  PaginationEllipsis,
  PaginationFirst,
  PaginationItem,
  PaginationLast,
  PaginationLink,
  PaginationList,
  PaginationNext,
  PaginationPrevious,
  type PaginationStepState,
} from '@ui-sdk/react/pagination'
import { Select, SelectContent, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@ui-sdk/react/select'
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useFormatting } from '@/hooks/useFormatting'

interface PaginationProps {
  page: number
  pageSize: number
  total: number
  totalPages: number
  onPageChange: (page: number) => void
  onPageSizeChange?: (pageSize: number) => void
  pageSizeOptions?: number[]
  showPageSize?: boolean
  showInfo?: boolean
  className?: string
}

/**
 * Legacy page-window generator: shows all pages when totalPages <= 7,
 * otherwise endpoints plus current ±1 with ellipsis gaps.
 */
function getPageNumbers(page: number, totalPages: number): (number | 'ellipsis')[] {
  const pages: (number | 'ellipsis')[] = []
  const showPages = 5

  if (totalPages <= showPages + 2) {
    for (let i = 1; i <= totalPages; i++) {
      pages.push(i)
    }
  } else {
    pages.push(1)

    if (page > 3) {
      pages.push('ellipsis')
    }

    const start = Math.max(2, page - 1)
    const end = Math.min(totalPages - 1, page + 1)

    for (let i = start; i <= end; i++) {
      pages.push(i)
    }

    if (page < totalPages - 2) {
      pages.push('ellipsis')
    }

    if (totalPages > 1) {
      pages.push(totalPages)
    }
  }

  return pages
}

const stepButtonClass =
  'inline-flex items-center justify-center min-w-[44px] min-h-[44px] xl:min-w-0 xl:min-h-0 xl:w-auto xl:h-auto p-1 border-0 bg-transparent rounded hover:bg-pp-surface-2 text-pp-fg-soft disabled:opacity-30 disabled:cursor-not-allowed transition-colors'

function renderDisabledStep(
  props: ComponentPropsWithoutRef<'button'>,
  state: PaginationStepState,
) {
  return (
    <button
      {...props}
      type="button"
      disabled={state.disabled}
      aria-disabled={undefined}
    />
  )
}

export function Pagination({
  page,
  pageSize,
  total,
  totalPages,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [25, 50, 100],
  showPageSize = true,
  showInfo = true,
  className,
}: PaginationProps) {
  const t = useTranslations('ui')
  // The counts of the pager are counts of rows: they are grouped by the
  // language of the screen, while the page numbers stay the indexes they
  // are.
  const formatting = useFormatting()

  if (!total || total === 0) {
    return null
  }

  const startItem = (page - 1) * pageSize + 1
  const endItem = Math.min(page * pageSize, total)
  const pageNumbers = getPageNumbers(page, totalPages)
  const sizeOptions = pageSizeOptions.map(String)

  return (
    <div className={cn('flex flex-col sm:flex-row sm:flex-wrap items-center justify-between gap-2 py-2', className)}>
      {/* Info text */}
      {showInfo && (
        <div className="text-xs text-pp-fg-soft order-2 sm:order-1 tabular-nums">
          <bdi dir="ltr">
            {formatting.formatCount(startItem)}-{formatting.formatCount(endItem)} /{' '}
            {formatting.formatCount(total)}
          </bdi>
        </div>
      )}

      {/* Navigation */}
      <SdkPagination
        aria-label={t('pagination.label')}
        page={page}
        pageCount={totalPages}
        onPageChange={(nextPage) => onPageChange(nextPage)}
        className="order-1 sm:order-2"
      >
        <PaginationList className="flex items-center gap-0.5">
          {/* First page */}
          <PaginationItem className="hidden sm:block">
            <PaginationFirst
              aria-label={t('pagination.firstPage')}
              render={renderDisabledStep}
              className={stepButtonClass}
            >
              <ChevronsLeft size={14} aria-hidden="true" className="rtl:rotate-180" />
            </PaginationFirst>
          </PaginationItem>

          {/* Previous page */}
          <PaginationItem>
            <PaginationPrevious
              aria-label={t('pagination.previousPage')}
              render={renderDisabledStep}
              className={stepButtonClass}
            >
              <ChevronLeft size={14} aria-hidden="true" className="rtl:rotate-180" />
            </PaginationPrevious>
          </PaginationItem>

          {/* Page numbers - desktop */}
          {pageNumbers.map((pageNum, idx) =>
            pageNum === 'ellipsis' ? (
              <PaginationItem
                key={idx === 1 ? 'ellipsis-start' : 'ellipsis-end'}
                className="hidden sm:block"
              >
                <PaginationEllipsis className="w-auto h-auto px-1 text-pp-fg-muted text-xs">
                  ...
                </PaginationEllipsis>
              </PaginationItem>
            ) : (
              <PaginationItem key={pageNum} className="hidden sm:block">
                <PaginationLink
                  page={pageNum}
                  // SDK suppresses same-page activation; preserve legacy click callback for the current page.
                  onClick={pageNum === page ? () => onPageChange(pageNum) : undefined}
                  className={cn(
                    'inline-flex items-center justify-center min-w-[44px] min-h-[44px] xl:min-w-[28px] xl:min-h-0 xl:h-7 px-2 border-0 rounded text-xs font-medium transition-colors',
                    page === pageNum
                      ? 'bg-pp-accent text-pp-accent-fg'
                      : 'bg-transparent hover:bg-pp-surface-2 text-pp-fg-soft',
                  )}
                >
                  {pageNum}
                </PaginationLink>
              </PaginationItem>
            ),
          )}

          {/* Page indicator - mobile */}
          <PaginationItem className="sm:hidden px-2 text-xs text-pp-fg-soft tabular-nums">
            <bdi dir="ltr">
              {page} / {totalPages}
            </bdi>
          </PaginationItem>

          {/* Next page */}
          <PaginationItem>
            <PaginationNext
              aria-label={t('pagination.nextPage')}
              render={renderDisabledStep}
              className={stepButtonClass}
            >
              <ChevronRight size={14} aria-hidden="true" className="rtl:rotate-180" />
            </PaginationNext>
          </PaginationItem>

          {/* Last page */}
          <PaginationItem className="hidden sm:block">
            <PaginationLast
              aria-label={t('pagination.lastPage')}
              render={renderDisabledStep}
              className={stepButtonClass}
            >
              <ChevronsRight size={14} aria-hidden="true" className="rtl:rotate-180" />
            </PaginationLast>
          </PaginationItem>
        </PaginationList>
      </SdkPagination>

      {/* Page size selector */}
      {showPageSize && onPageSizeChange && (
        <div className="flex items-center gap-1.5 order-3">
          <Select
            items={sizeOptions}
            value={sizeOptions.includes(String(pageSize)) ? String(pageSize) : null}
            onValueChange={(value) => { if (value !== null) onPageSizeChange(Number(value)) }}
          >
            <SelectLabel className="text-xs text-pp-fg-soft">{t('pagination.perPage')}</SelectLabel>
            <SelectTrigger className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 px-1.5 py-0.5 border border-pp-border-strong rounded text-xs bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-ring">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="z-50 max-h-[var(--available-height)] min-w-[var(--anchor-width)] overflow-auto rounded border border-pp-border bg-pp-surface shadow-pp-lg">
              {sizeOptions.map((size) => (
                <SelectItem key={size} value={size} className="flex min-h-[44px] xl:min-h-0 cursor-pointer items-center px-2 py-1 text-xs data-highlighted:bg-pp-surface-2">{size}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
    </div>
  )
}
