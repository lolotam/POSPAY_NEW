'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Button } from '@ui-sdk/react/button'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible'
import { ChevronDown, ChevronRight, PanelLeftClose, Plus } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { LinkPendingIndicator } from '@/components/layout/LinkPendingIndicator'

export interface NavItem {
  href: string
  label: string
  icon: LucideIcon
  count?: number
  children?: NavItem[]
}

export interface NavSection {
  id: string
  title: string
  items: NavItem[]
}

export interface AppSidebarProps {
  id?: string
  title: string
  sections: NavSection[]
  /** The active row, when the shell knows of exactly one. */
  activeHref?: string
  /** The active rows, when several can match at once. */
  activeHrefs?: string[]
  /** A per-row rule, when the shell owns the comparison. */
  isActive?: (href: string) => boolean
  collapsed: boolean
  onCollapsedChange: (collapsed: boolean) => void
  /** The new-sale action is optional: the tenant shell has no such button. */
  newSaleLabel?: string
  newSaleHref?: string
  collapseLabel: string
  onNewSale?: () => void
  /** The preview's navigation handler. It cancels the browser navigation. */
  onNavigate?: (href: string) => void
  /**
   * Called for every link click, modified clicks included. It never cancels
   * the navigation, so closing a menu keeps the link working.
   */
  onLinkClick?: (href: string) => void
  /** The tablet mode, where the sidebar floats over the content. */
  overlay?: boolean
}

const rowClass = [
  // A finger-sized target on a phone and a tablet, a dense row on a desktop.
  'flex h-[44px] w-full items-center gap-[8px] rounded-pp-md px-[8px] text-pp-sm text-pp-fg-soft',
  'xl:h-[32px]',
  'transition-colors duration-[var(--pp-duration-fast)] ease-[var(--pp-ease)] hover:bg-pp-surface-2',
].join(' ')

const activeRowClass = 'bg-pp-surface-2 font-semibold text-pp-fg hover:bg-pp-surface-2'

function isRowActive(
  item: NavItem,
  activeHref: string | undefined,
  activeHrefs: string[] | undefined,
  isActive: ((href: string) => boolean) | undefined,
): boolean {
  if (isActive) return isActive(item.href)
  if (activeHrefs) return activeHrefs.includes(item.href)
  if (activeHref) return item.href === activeHref
  return false
}

function NavRow({
  item,
  activeHref,
  activeHrefs,
  isActive,
  onNavigate,
  onLinkClick,
}: {
  item: NavItem
  activeHref?: string
  activeHrefs?: string[]
  isActive?: (href: string) => boolean
  onNavigate?: (href: string) => void
  onLinkClick?: (href: string) => void
}) {
  const [open, setOpen] = useState(true)
  const active = isRowActive(item, activeHref, activeHrefs, isActive)
  const count = item.count === undefined ? null : <span className="text-pp-xs tabular-nums text-pp-fg-muted">{item.count}</span>

  function handleClick(event: React.MouseEvent<HTMLAnchorElement>) {
    onLinkClick?.(item.href)
    if (!onNavigate) return
    // A modified click keeps its native behaviour.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    onNavigate(item.href)
  }

  if (item.children?.length) {
    return (
      <li>
        <Collapsible open={open} onOpenChange={setOpen}>
          <CollapsibleTrigger className={cn(rowClass, active && activeRowClass)}>
            <item.icon aria-hidden="true" className="size-[16px] shrink-0" />
            <span className="flex-1 truncate text-start">{item.label}</span>
            {count}
            {open ? (
              <ChevronDown aria-hidden="true" className="size-[14px] shrink-0" />
            ) : (
              <ChevronRight aria-hidden="true" className="size-[14px] shrink-0 rtl:rotate-180" />
            )}
          </CollapsibleTrigger>
          <CollapsiblePanel>
            <ul className="ms-[20px] flex flex-col gap-[2px] border-s border-pp-border ps-[8px] pt-[2px]">
              {item.children.map((child) => (
                <NavRow
                  key={child.href}
                  item={child}
                  activeHref={activeHref}
                  activeHrefs={activeHrefs}
                  isActive={isActive}
                  onNavigate={onNavigate}
                  onLinkClick={onLinkClick}
                />
              ))}
            </ul>
          </CollapsiblePanel>
        </Collapsible>
      </li>
    )
  }

  return (
    <li>
      <Link
        href={item.href}
        aria-current={active ? 'page' : undefined}
        onClick={handleClick}
        className={cn(rowClass, active && activeRowClass)}
      >
        <item.icon aria-hidden="true" className="size-[16px] shrink-0" />
        <span className="flex-1 truncate text-start">{item.label}</span>
        {count}
        <LinkPendingIndicator />
      </Link>
    </li>
  )
}

function NavGroup({
  section,
  activeHref,
  activeHrefs,
  isActive,
  onNavigate,
  onLinkClick,
}: {
  section: NavSection
  activeHref?: string
  activeHrefs?: string[]
  isActive?: (href: string) => boolean
  onNavigate?: (href: string) => void
  onLinkClick?: (href: string) => void
}) {
  const [open, setOpen] = useState(true)

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="mb-[12px]">
      <CollapsibleTrigger className="flex min-h-[44px] w-full items-center gap-[8px] rounded-pp-md px-[8px] py-[6px] text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted transition-colors duration-[var(--pp-duration-fast)] ease-[var(--pp-ease)] hover:bg-pp-surface-2 xl:min-h-[32px]">
        <span className="flex-1 text-start">{section.title}</span>
        {open ? (
          <ChevronDown aria-hidden="true" className="size-[14px] shrink-0" />
        ) : (
          <ChevronRight aria-hidden="true" className="size-[14px] shrink-0 rtl:rotate-180" />
        )}
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <ul className="mt-[2px] flex flex-col gap-[2px]">
          {section.items.map((item) => (
            <NavRow
              key={item.href}
              item={item}
              activeHref={activeHref}
              activeHrefs={activeHrefs}
              isActive={isActive}
              onNavigate={onNavigate}
              onLinkClick={onLinkClick}
            />
          ))}
        </ul>
      </CollapsiblePanel>
    </Collapsible>
  )
}

export interface SidebarSectionsProps {
  sections: NavSection[]
  activeHref?: string
  activeHrefs?: string[]
  isActive?: (href: string) => boolean
  onNavigate?: (href: string) => void
  onLinkClick?: (href: string) => void
}

/** The titled sections of the sidebar, without the scroll container. */
export function SidebarSections({
  sections,
  activeHref,
  activeHrefs,
  isActive,
  onNavigate,
  onLinkClick,
}: SidebarSectionsProps) {
  return (
    <>
      {sections.map((section) => (
        <NavGroup
          key={section.id}
          section={section}
          activeHref={activeHref}
          activeHrefs={activeHrefs}
          isActive={isActive}
          onNavigate={onNavigate}
          onLinkClick={onLinkClick}
        />
      ))}
    </>
  )
}

export function AppSidebar({
  id,
  title,
  sections,
  activeHref,
  activeHrefs,
  isActive,
  collapsed,
  onCollapsedChange,
  newSaleLabel,
  newSaleHref,
  collapseLabel,
  onNewSale,
  onNavigate,
  onLinkClick,
  overlay = false,
}: AppSidebarProps) {
  return (
    <aside
      id={id}
      className={cn(
        'shrink-0 overflow-hidden border-e border-pp-border bg-pp-surface',
        overlay ? 'h-dvh' : 'h-full',
        'transition-[width] duration-[var(--pp-duration)] ease-[var(--pp-ease)]',
        collapsed ? 'w-0' : 'w-[var(--pp-sidebar-width)]',
      )}
      inert={collapsed ? true : undefined}
    >
      <div className="flex h-full w-[var(--pp-sidebar-width)] flex-col">
        <div className="flex items-center justify-between gap-[8px] px-[12px] pb-[8px] pt-[12px]">
          <span className="truncate text-pp-md font-semibold text-pp-fg">{title}</span>
          <button
            type="button"
            aria-label={collapseLabel}
            onClick={() => onCollapsedChange(true)}
            className="flex size-[44px] shrink-0 items-center justify-center rounded-pp-md text-pp-fg-soft transition-colors duration-[var(--pp-duration-fast)] ease-[var(--pp-ease)] hover:bg-pp-surface-2 hover:text-pp-fg xl:size-[36px]"
          >
            <PanelLeftClose aria-hidden="true" className="size-[16px] rtl:-scale-x-100" />
          </button>
        </div>

        {newSaleLabel ? (
          <div className="px-[12px] pb-[12px]">
            <Button
              data-variant="secondary"
              data-size="sm"
              className="w-full justify-center"
              onClick={onNewSale}
              render={
                newSaleHref
                  ? (props) => <Link {...props} type={undefined} href={newSaleHref} />
                  : undefined
              }
            >
              <Plus aria-hidden="true" className="size-[14px]" />
              {newSaleLabel}
            </Button>
          </div>
        ) : null}

        <nav className="min-h-0 flex-1 overflow-y-auto px-[8px] pb-[12px]">
          <SidebarSections
            sections={sections}
            activeHref={activeHref}
            activeHrefs={activeHrefs}
            isActive={isActive}
            onNavigate={onNavigate}
            onLinkClick={onLinkClick}
          />
        </nav>
      </div>
    </aside>
  )
}
