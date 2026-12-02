'use client'

import { Fragment, useEffect, useRef, type ReactNode } from 'react'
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
  className?: string
}

export function TopBar({
  breadcrumbs,
  breadcrumbLabel,
  searchLabel,
  searchShortcut,
  actions,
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
        'grid h-[var(--pp-topbar-height)] w-full grid-cols-[1fr_auto_1fr] items-center gap-[16px]',
        'border-b border-pp-border bg-pp-surface px-[16px]',
        className,
      )}
    >
      <nav aria-label={breadcrumbLabel} className="flex min-w-0 items-center gap-[6px] text-pp-sm text-pp-fg-muted">
        {breadcrumbs.map((crumb, index) => (
          <Fragment key={`${crumb.label}-${index}`}>
            {index > 0 ? <ChevronRight aria-hidden="true" className="size-[14px] shrink-0 rtl:rotate-180" /> : null}
            {crumb.href ? (
              <a href={crumb.href} className="truncate transition-colors duration-[var(--pp-duration-fast)] ease-[var(--pp-ease)] hover:text-pp-fg">
                {crumb.label}
              </a>
            ) : (
              <span className={cn('truncate', index === lastIndex && 'font-semibold text-pp-fg')}>{crumb.label}</span>
            )}
          </Fragment>
        ))}
      </nav>

      <div className="relative w-[320px]">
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

      <div className="flex items-center justify-end gap-[8px]">{actions}</div>
    </header>
  )
}
