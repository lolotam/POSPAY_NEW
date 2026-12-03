'use client'

import { Fragment, useEffect, useRef, useCallback } from 'react'
import {
  Menu as SdkMenu,
  MenuContent as SdkMenuContent,
  MenuItem as SdkMenuItem,
  MenuItemIcon as SdkMenuItemIcon,
  MenuSeparator as SdkMenuSeparator,
} from '@ui-sdk/react/menu'
import { cn } from '@/lib/utils'

export interface ContextMenuItem {
  label: string
  icon?: React.ReactNode
  onClick: () => void
  disabled?: boolean
  danger?: boolean
  divider?: boolean
  shortcut?: string
}

interface ContextMenuProps {
  items: ContextMenuItem[]
  position: { x: number; y: number } | null
  onClose: () => void
}

export function ContextMenu({ items, position, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null)
  const closedRef = useRef(false)

  useEffect(() => {
    closedRef.current = false
  }, [position])

  const closeOnce = useCallback(() => {
    if (closedRef.current) return
    closedRef.current = true
    onClose()
  }, [onClose])

  useEffect(() => {
    if (!position) return

    function handleClickOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        closeOnce()
      }
    }

    function handleScroll(e: Event) {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return
      }
      closeOnce()
    }

    // Delay adding mousedown listener to avoid immediately closing from the opening right-click
    const timer = setTimeout(() => {
      document.addEventListener('mousedown', handleClickOutside)
    }, 0)
    window.addEventListener('scroll', handleScroll, true)
    window.addEventListener('resize', closeOnce)

    return () => {
      clearTimeout(timer)
      document.removeEventListener('mousedown', handleClickOutside)
      window.removeEventListener('scroll', handleScroll, true)
      window.removeEventListener('resize', closeOnce)
    }
  }, [position, closeOnce])

  return (
    <SdkMenu
      open={Boolean(position)}
      modal={false}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          closeOnce()
        }
      }}
    >
      <SdkMenuContent
        ref={menuRef}
        anchor={position ?? undefined}
        side="bottom"
        align="start"
        sideOffset={0}
        collisionPadding={8}
        finalFocus="none"
        container={typeof document !== 'undefined' ? document.body : undefined}
        onClick={(e) => e.stopPropagation()}
        className="z-[9999] min-w-[200px] max-w-[280px] [--list-h:var(--available-height)] max-h-[min(var(--list-h,18rem),18rem)] overflow-y-auto bg-pp-surface border border-pp-border rounded-pp-lg shadow-pp-md py-1 text-pp-fg outline-none"
      >
        {items.map((item, index) => (
          <Fragment key={index}>
            {item.divider && index > 0 && (
              <SdkMenuSeparator className="border-t border-pp-border my-1" />
            )}
            <SdkMenuItem
              disabled={item.disabled}
              destructive={item.danger}
              onSelect={() => {
                if (!item.disabled) {
                  item.onClick()
                }
              }}
              className={cn(
                'w-full flex items-center gap-3 px-3 py-2 min-h-[44px] xl:min-h-0 text-pp-sm transition-colors text-start outline-none cursor-default',
                item.disabled
                  ? 'text-pp-fg-muted opacity-50 cursor-not-allowed'
                  : item.danger
                    ? 'text-pp-danger data-highlighted:bg-pp-danger-soft'
                    : 'text-pp-fg-soft data-highlighted:bg-pp-surface-2 data-highlighted:text-pp-fg'
              )}
            >
              {item.icon && (
                <SdkMenuItemIcon className="w-4 h-4 flex items-center justify-center flex-shrink-0">
                  {item.icon}
                </SdkMenuItemIcon>
              )}
              <span className="flex-1">{item.label}</span>
              {item.shortcut && (
                <span className="text-pp-xs text-pp-fg-muted ms-4">{item.shortcut}</span>
              )}
            </SdkMenuItem>
          </Fragment>
        ))}
      </SdkMenuContent>
    </SdkMenu>
  )
}
