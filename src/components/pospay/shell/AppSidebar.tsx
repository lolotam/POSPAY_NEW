'use client'

import { useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible'
import { ChevronDown, ChevronRight, PanelLeftClose, Plus } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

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
  activeHref: string
  collapsed: boolean
  onCollapsedChange: (collapsed: boolean) => void
  newSaleLabel: string
  collapseLabel: string
  onNewSale?: () => void
  onNavigate?: (href: string) => void
}

const rowClass = [
  'flex h-[32px] w-full items-center gap-[8px] rounded-pp-md px-[8px] text-pp-sm text-pp-fg-soft',
  'transition-colors duration-[var(--pp-duration-fast)] ease-[var(--pp-ease)] hover:bg-pp-surface-2',
].join(' ')

const activeRowClass = 'bg-pp-surface-2 font-semibold text-pp-fg hover:bg-pp-surface-2'

function NavRow({
  item,
  activeHref,
  onNavigate,
}: {
  item: NavItem
  activeHref: string
  onNavigate?: (href: string) => void
}) {
  const [open, setOpen] = useState(true)
  const active = item.href === activeHref
  const count = item.count === undefined ? null : <span className="text-pp-xs tabular-nums text-pp-fg-muted">{item.count}</span>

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
                <NavRow key={child.href} item={child} activeHref={activeHref} onNavigate={onNavigate} />
              ))}
            </ul>
          </CollapsiblePanel>
        </Collapsible>
      </li>
    )
  }

  return (
    <li>
      <a
        href={item.href}
        aria-current={active ? 'page' : undefined}
        onClick={
          onNavigate
            ? (event) => {
                if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                event.preventDefault()
                onNavigate(item.href)
              }
            : undefined
        }
        className={cn(rowClass, active && activeRowClass)}
      >
        <item.icon aria-hidden="true" className="size-[16px] shrink-0" />
        <span className="flex-1 truncate text-start">{item.label}</span>
        {count}
      </a>
    </li>
  )
}

function NavGroup({
  section,
  activeHref,
  onNavigate,
}: {
  section: NavSection
  activeHref: string
  onNavigate?: (href: string) => void
}) {
  const [open, setOpen] = useState(true)

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="mb-[12px]">
      <CollapsibleTrigger className="flex min-h-0 w-full items-center gap-[8px] rounded-pp-md px-[8px] py-[6px] text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted transition-colors duration-[var(--pp-duration-fast)] ease-[var(--pp-ease)] hover:bg-pp-surface-2">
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
            <NavRow key={item.href} item={item} activeHref={activeHref} onNavigate={onNavigate} />
          ))}
        </ul>
      </CollapsiblePanel>
    </Collapsible>
  )
}

export function AppSidebar({
  id,
  title,
  sections,
  activeHref,
  collapsed,
  onCollapsedChange,
  newSaleLabel,
  collapseLabel,
  onNewSale,
  onNavigate,
}: AppSidebarProps) {
  return (
    <aside
      id={id}
      className={cn(
        'h-full shrink-0 overflow-hidden border-e border-pp-border bg-pp-surface',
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
            className="flex size-[28px] shrink-0 items-center justify-center rounded-pp-md text-pp-fg-soft transition-colors duration-[var(--pp-duration-fast)] ease-[var(--pp-ease)] hover:bg-pp-surface-2 hover:text-pp-fg"
          >
            <PanelLeftClose aria-hidden="true" className="size-[16px] rtl:-scale-x-100" />
          </button>
        </div>

        <div className="px-[12px] pb-[12px]">
          <Button data-variant="secondary" data-size="sm" className="w-full justify-center" onClick={onNewSale}>
            <Plus aria-hidden="true" className="size-[14px]" />
            {newSaleLabel}
          </Button>
        </div>

        <nav className="flex-1 overflow-y-auto px-[8px] pb-[12px]">
          {sections.map((section) => (
            <NavGroup key={section.id} section={section} activeHref={activeHref} onNavigate={onNavigate} />
          ))}
        </nav>
      </div>
    </aside>
  )
}
