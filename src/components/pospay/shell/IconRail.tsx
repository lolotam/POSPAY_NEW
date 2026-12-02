'use client'

import { Avatar, AvatarFallback } from '@ui-sdk/react/avatar'
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface RailEntry {
  id: string
  label: string
  icon: LucideIcon
}

export interface IconRailProps {
  modules: RailEntry[]
  activeId: string
  onSelect?: (id: string) => void
  onUtilitySelect?: (id: string) => void
  utilities?: RailEntry[]
  user?: { name: string; initials: string }
  className?: string
}

const iconButton = cn(
  'flex size-[36px] items-center justify-center rounded-pp-md border border-transparent bg-transparent p-0',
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
  className,
}: IconRailProps) {
  return (
    <div
      className={cn(
        'flex h-full w-[var(--pp-rail-width)] shrink-0 flex-col items-center gap-[8px] border-e border-pp-border bg-pp-surface py-[12px]',
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="flex size-[32px] shrink-0 items-center justify-center rounded-pp-md bg-pp-accent text-pp-md font-semibold text-pp-accent-fg"
      >
        P
      </span>

      <div className="flex flex-1 flex-col items-center gap-[4px]">
        {modules.map((module) => (
          <Tooltip key={module.id} type="label">
            <TooltipTrigger
              className={cn(
                iconButton,
                module.id === activeId && 'bg-pp-accent-soft text-pp-accent-soft-fg hover:bg-pp-accent-soft hover:text-pp-accent-soft-fg',
              )}
              aria-current={module.id === activeId ? 'true' : undefined}
              onClick={() => onSelect?.(module.id)}
            >
              <module.icon aria-hidden="true" className="size-[18px]" />
            </TooltipTrigger>
            <TooltipContent side="end" sideOffset={8}>
              {module.label}
            </TooltipContent>
          </Tooltip>
        ))}
      </div>

      <div className="flex flex-col items-center gap-[4px]">
        {utilities.map((entry) => (
          <Tooltip key={entry.id} type="label">
            <TooltipTrigger className={iconButton} onClick={() => onUtilitySelect?.(entry.id)}>
              <entry.icon aria-hidden="true" className="size-[18px]" />
            </TooltipTrigger>
            <TooltipContent side="end" sideOffset={8}>
              {entry.label}
            </TooltipContent>
          </Tooltip>
        ))}

        {user ? (
          <Tooltip type="label">
            <TooltipTrigger className={cn(iconButton, 'rounded-full')}>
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
