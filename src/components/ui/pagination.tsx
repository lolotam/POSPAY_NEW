'use client'

import { useId, type ComponentPropsWithoutRef } from 'react'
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
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react'
import { cn } from '@/lib/utils'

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
  'inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-auto md:h-auto p-1 border-0 bg-transparent rounded hover:bg-[#f8f9fa] dark:hover:bg-gray-700 text-[#495057] dark:text-gray-400 disabled:opacity-30 disabled:cursor-not-allowed transition-colors'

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
  const pageSizeId = useId()

  if (!total || total === 0) {
    return null
  }

  const startItem = (page - 1) * pageSize + 1
  const endItem = Math.min(page * pageSize, total)
  const pageNumbers = getPageNumbers(page, totalPages)

  return (
    <div className={cn('flex flex-col sm:flex-row items-center justify-between gap-2 py-2', className)}>
      {/* Info text */}
      {showInfo && (
        <div className="text-xs text-[#495057] dark:text-gray-400 order-2 sm:order-1 tabular-nums">
          <bdi dir="ltr">
            {startItem.toLocaleString()}-{endItem.toLocaleString()} / {total.toLocaleString()}
          </bdi>
        </div>
      )}

      {/* Navigation */}
      <SdkPagination
        aria-label="Pagination"
        page={page}
        pageCount={totalPages}
        onPageChange={(nextPage) => onPageChange(nextPage)}
        className="order-1 sm:order-2"
      >
        <PaginationList className="flex items-center gap-0.5">
          {/* First page */}
          <PaginationItem className="hidden sm:block">
            <PaginationFirst
              aria-label="First page"
              render={renderDisabledStep}
              className={stepButtonClass}
            >
              <ChevronsLeft size={14} aria-hidden="true" className="rtl:rotate-180" />
            </PaginationFirst>
          </PaginationItem>

          {/* Previous page */}
          <PaginationItem>
            <PaginationPrevious
              aria-label="Previous page"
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
                <PaginationEllipsis className="w-auto h-auto px-1 text-[#adb5bd] dark:text-gray-500 text-xs">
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
                    'inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-[28px] md:min-h-0 md:h-7 px-2 border-0 rounded text-xs font-medium transition-colors',
                    page === pageNum
                      ? 'bg-[#0d6efd] text-white'
                      : 'bg-transparent hover:bg-[#f8f9fa] dark:hover:bg-gray-700 text-[#495057] dark:text-gray-300',
                  )}
                >
                  {pageNum}
                </PaginationLink>
              </PaginationItem>
            ),
          )}

          {/* Page indicator - mobile */}
          <PaginationItem className="sm:hidden px-2 text-xs text-[#495057] dark:text-gray-400 tabular-nums">
            <bdi dir="ltr">
              {page} / {totalPages}
            </bdi>
          </PaginationItem>

          {/* Next page */}
          <PaginationItem>
            <PaginationNext
              aria-label="Next page"
              render={renderDisabledStep}
              className={stepButtonClass}
            >
              <ChevronRight size={14} aria-hidden="true" className="rtl:rotate-180" />
            </PaginationNext>
          </PaginationItem>

          {/* Last page */}
          <PaginationItem className="hidden sm:block">
            <PaginationLast
              aria-label="Last page"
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
          <label htmlFor={pageSizeId} className="text-xs text-[#495057] dark:text-gray-400">
            Per page:
          </label>
          <select
            id={pageSizeId}
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            className="min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 px-1.5 py-0.5 border border-[#ced4da] dark:border-gray-600 rounded text-xs bg-white dark:bg-gray-800 text-[#212529] dark:text-white focus:outline-none focus:ring-1 focus:ring-[#0d6efd] focus:border-[#86b7fe]"
          >
            {pageSizeOptions.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  )
}
