'use client'

import { Fragment, useEffect, useRef, type ReactNode } from 'react'
import Link from 'next/link'
import { Input } from '@ui-sdk/react/input'
import { ChevronRight, Search } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface TopBarCrumb {
  label: string
  href?: string
}

export interface TopBarProps {
  breadcrumbs: TopBarCrumb[]
  breadcrumbLabel: string
  searchLabel: string
  searchShortcut?: string
  actions?: ReactNode
  /** Buttons at the inline start, such as the menu and sidebar toggles. */
  start?: ReactNode
  /** Content beside the breadcrumb, such as the company switcher. */
  beside?: ReactNode
  /** Replaces the built-in search field, such as the tenant's global search. */
  search?: ReactNode
  className?: string
}

export function TopBar({
  breadcrumbs,
  breadcrumbLabel,
  searchLabel,
  searchShortcut,
  actions,
  start,
  beside,
  search,
  className,
}: TopBarProps) {
  const lastIndex = breadcrumbs.length - 1
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!searchShortcut) return

    const focusSearch = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k') return
      if (!event.ctrlKey && !event.metaKey) return

      event.preventDefault()
      searchRef.current?.focus()
    }

    window.addEventListener('keydown', focusSearch)
    return () => window.removeEventListener('keydown', focusSearch)
  }, [searchShortcut])

  return (
    <header
      className={cn(
        'flex h-[var(--pp-topbar-height)] w-full items-center gap-[12px]',
        'border-b border-pp-border bg-pp-surface px-[12px] md:px-[16px]',
        className,
      )}
    >
      {start ? <div className="flex shrink-0 items-center gap-[4px]">{start}</div> : null}

      <nav aria-label={breadcrumbLabel} className="flex min-w-0 flex-1 items-center gap-[6px] text-pp-sm text-pp-fg-muted">
        {breadcrumbs.map((crumb, index) => (
          <Fragment key={`${crumb.label}-${index}`}>
            {index > 0 ? (
              <ChevronRight aria-hidden="true" className="hidden size-[14px] shrink-0 rtl:rotate-180 md:inline" />
            ) : null}
            {crumb.href ? (
              <Link
                href={crumb.href}
                className={cn(
                  'truncate transition-colors duration-[var(--pp-duration-fast)] ease-[var(--pp-ease)] hover:text-pp-fg',
                  // The last crumb is always visible, so it carries the 44px target
                  // below xl. An ancestor only shows from md up, so its target starts
                  // there and the compact size returns from xl.
                  index === lastIndex
                    ? 'font-semibold text-pp-fg max-xl:inline-flex max-xl:items-center max-xl:min-h-[44px] max-xl:min-w-[44px]'
                    : 'hidden md:inline-flex md:items-center md:min-h-[44px] md:min-w-[44px] xl:inline xl:min-h-0 xl:min-w-0',
                )}
              >
                <span className="block truncate">{crumb.label}</span>
              </Link>
            ) : (
              <span
                className={cn(
                  'truncate',
                  index === lastIndex ? 'font-semibold text-pp-fg' : 'hidden md:inline',
                )}
              >
                {crumb.label}
              </span>
            )}
          </Fragment>
        ))}
      </nav>

      {beside ? <div className="hidden shrink-0 items-center md:flex">{beside}</div> : null}

      {search ?? (
        <div className="relative hidden w-[320px] md:block">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute start-[10px] top-1/2 size-[14px] -translate-y-1/2 text-pp-fg-muted"
          />
          <Input
            ref={searchRef}
            aria-label={searchLabel}
            placeholder={searchLabel}
            className="h-[32px] ps-[32px] pe-[56px] text-pp-sm"
          />
          {searchShortcut ? (
            <kbd className="pointer-events-none absolute end-[6px] top-1/2 -translate-y-1/2 rounded-pp-sm border border-pp-border bg-pp-surface-2 px-[5px] py-[1px] font-mono text-pp-2xs text-pp-fg-muted">
              {searchShortcut}
            </kbd>
          ) : null}
        </div>
      )}

      <div className="flex shrink-0 items-center justify-end gap-[8px]">{actions}</div>
    </header>
  )
}
