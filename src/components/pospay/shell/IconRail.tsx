'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { Avatar, AvatarFallback } from '@ui-sdk/react/avatar'
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip'
import type { LucideIcon } from 'lucide-react'
import { Logo } from '@/components/ui/logo'
import { cn } from '@/lib/utils'
import { LinkPendingIndicator } from '@/components/layout/LinkPendingIndicator'

export interface RailEntry {
  id: string
  label: string
  icon: LucideIcon
  /** When set, the entry is a client navigation to this path. */
  href?: string
}

export interface IconRailProps {
  modules: RailEntry[]
  activeId: string
  /**
   * Called when a module is chosen. The event is there so a caller can keep
   * the current page, for example when a tablet opens the section overlay.
   */
  onSelect?: (id: string, event?: React.MouseEvent) => void
  onUtilitySelect?: (id: string) => void
  utilities?: RailEntry[]
  user?: { name: string; initials: string }
  /**
   * Real components for the rail footer, such as the alert bell, the help
   * menu and the user menu. They sit in place of, or next to, `utilities`.
   */
  footer?: ReactNode
  /** The rail mark links here when set, so the dashboard stays reachable. */
  logoHref?: string
  /** The accessible name of the logo link. */
  logoLabel?: string
  className?: string
}

/** The icon button of the rail, shared with the menus that live in its footer. */
export const railIconClass = cn(
  'relative flex size-[44px] items-center justify-center rounded-pp-md border border-transparent bg-transparent p-0',
  'xl:size-[36px]',
  'text-pp-fg-soft transition-colors duration-[var(--pp-duration-fast)] ease-[var(--pp-ease)]',
  'hover:bg-pp-surface-2 hover:text-pp-fg',
)

export function IconRail({
  modules,
  activeId,
  onSelect,
  onUtilitySelect,
  utilities = [],
  user,
  footer,
  logoHref,
  logoLabel = 'Dashboard',
  className,
}: IconRailProps) {
  const mark = <Logo size={32} />

  return (
    <div
      className={cn(
        'flex h-full w-[var(--pp-rail-width)] shrink-0 flex-col items-center gap-[8px] border-e border-pp-border bg-pp-surface py-[12px]',
        className,
      )}
    >
      {logoHref ? (
        <Link
          href={logoHref}
          // The mark stays 32px, but the link takes a finger-sized target on
          // a phone and a tablet.
          className="flex size-[44px] shrink-0 items-center justify-center xl:size-[32px]"
          aria-label={logoLabel}
        >
          {mark}
        </Link>
      ) : (
        mark
      )}

      <div className="flex min-h-0 flex-1 flex-col items-center gap-[4px] overflow-y-auto">
        {modules.map((module) => {
          const active = module.id === activeId
          const moduleHref = module.href
          const triggerClass = cn(
            railIconClass,
            active && 'bg-pp-accent-soft text-pp-accent-soft-fg hover:bg-pp-accent-soft hover:text-pp-accent-soft-fg',
          )
          const icon = <module.icon aria-hidden="true" className="size-[18px]" />

          return (
            <Tooltip key={module.id} type="label">
              {moduleHref ? (
                <TooltipTrigger
                  // The part renders a button, so the anchor drops the button type.
                  render={(props) => (
                    <Link {...props} type={undefined} href={moduleHref}>
                      {props.children}
                      {/* Pinned to a corner so the icon stays centred in its square. */}
                      <LinkPendingIndicator className="absolute end-[4px] top-[4px] ms-0 size-[8px]" />
                    </Link>
                  )}
                  className={triggerClass}
                  aria-current={active ? 'page' : undefined}
                  onClick={(event) => onSelect?.(module.id, event)}
                >
                  {icon}
                </TooltipTrigger>
              ) : (
                <TooltipTrigger
                  className={triggerClass}
                  aria-current={active ? 'page' : undefined}
                  onClick={(event) => onSelect?.(module.id, event)}
                >
                  {icon}
                </TooltipTrigger>
              )}
              <TooltipContent side="end" sideOffset={8}>
                {module.label}
              </TooltipContent>
            </Tooltip>
          )
        })}
      </div>

      <div className="flex shrink-0 flex-col items-center gap-[4px]">
        {utilities.map((entry) => (
          <Tooltip key={entry.id} type="label">
            <TooltipTrigger className={railIconClass} onClick={() => onUtilitySelect?.(entry.id)}>
              <entry.icon aria-hidden="true" className="size-[18px]" />
            </TooltipTrigger>
            <TooltipContent side="end" sideOffset={8}>
              {entry.label}
            </TooltipContent>
          </Tooltip>
        ))}

        {footer}

        {user ? (
          <Tooltip type="label">
            <TooltipTrigger className={cn(railIconClass, 'rounded-full')}>
              <Avatar className="size-[28px] rounded-full bg-pp-accent-soft">
                <AvatarFallback className="text-pp-xs font-semibold text-pp-accent-soft-fg">
                  {user.initials}
                </AvatarFallback>
              </Avatar>
            </TooltipTrigger>
            <TooltipContent side="end" sideOffset={8}>
              {user.name}
            </TooltipContent>
          </Tooltip>
        ) : null}
      </div>
    </div>
  )
}
