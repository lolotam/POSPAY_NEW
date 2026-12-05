'use client'

import { useState, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { Sun, Moon, Monitor } from 'lucide-react'
import {
  Menu,
  MenuContent,
  MenuItemIcon,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from '@ui-sdk/react/menu'
import { useTheme } from '@/components/providers/ThemeProvider'
import { usePanelAlign } from '@/lib/ui/use-panel-align'
import { cn } from '@/lib/utils'

const themeOptions = [
  { value: 'light' as const, icon: Sun },
  { value: 'dark' as const, icon: Moon },
  { value: 'system' as const, icon: Monitor },
]

type ThemeChoice = 'light' | 'dark' | 'system'

interface ThemeToggleProps {
  onThemeChange?: (theme: 'light' | 'dark' | 'system') => void
  /** Extra classes for the trigger, so a shell can give it a larger hit area. */
  className?: string
  /**
   * The alignment of the panel. The legacy panel hugs the physical right, and
   * the shell panel follows the reading direction.
   */
  variant?: 'legacy' | 'shell'
  /** Controlled open state, so a shell can close open panels before a modal. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  onOpenChangeComplete?: (open: boolean) => void
  /** Translated texts; English by default. */
  labels?: { toggle?: string; light?: string; dark?: string; system?: string }
}

export function ThemeToggle({
  onThemeChange,
  className,
  variant = 'legacy',
  open: controlledOpen,
  onOpenChange,
  onOpenChangeComplete,
  labels,
}: ThemeToggleProps) {
  const t = useTranslations('ui')
  const { theme, setTheme, resolvedTheme } = useTheme()
  const [internalOpen, setInternalOpen] = useState(false)
  const isControlled = controlledOpen !== undefined
  const isOpen = isControlled ? controlledOpen : internalOpen
  const align = usePanelAlign(variant, 'right', 'end')

  const handleOpenChange = useCallback((next: boolean) => {
    if (!isControlled) setInternalOpen(next)
    onOpenChange?.(next)
  }, [isControlled, onOpenChange])

  // The menu owns the dismissal now: an outside press and Escape close it.
  const handleSelect = (value: ThemeChoice) => {
    setTheme(value)
    onThemeChange?.(value)
  }

  const CurrentIcon = resolvedTheme === 'dark' ? Moon : Sun

  return (
    <Menu
      modal={false}
      open={isOpen}
      onOpenChange={handleOpenChange}
      onOpenChangeComplete={onOpenChangeComplete}
    >
      <MenuTrigger
        className={cn(
          'p-2 rounded hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors',
          // The menu trigger brings its own surface, border and height. The
          // legacy trigger had none of them.
          'h-auto border-0 bg-transparent text-inherit font-normal',
          className,
        )}
        aria-label={labels?.toggle ?? t('theme.toggle')}
      >
        <CurrentIcon className="w-5 h-5 text-gray-600 dark:text-gray-400" />
      </MenuTrigger>

      {/* The legacy panel hugs the physical right, while the shell panel follows
          the reading direction. */}
      <MenuContent
        side="bottom"
        align={align}
        sideOffset={8}
        className="min-w-0 w-36 rounded shadow-lg bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 py-1 px-0"
      >
        <MenuRadioGroup
          name="theme"
          value={theme}
          onValueChange={(value) => handleSelect(value as ThemeChoice)}
        >
          {themeOptions.map((option) => {
            const Icon = option.icon

            return (
              <MenuRadioItem
                key={option.value}
                value={option.value}
                closeOnSelect
                className={(state) => cn(
                  'w-full flex items-center gap-2 px-3 py-2 text-sm transition-colors',
                  state.checked
                    ? 'bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400'
                    : 'text-gray-700 dark:text-gray-300 data-highlighted:bg-gray-100 dark:data-highlighted:bg-gray-700',
                )}
              >
                <MenuItemIcon>
                  <Icon className="w-4 h-4" />
                </MenuItemIcon>
                {labels?.[option.value] ?? t(`theme.${option.value}`)}
                <MenuItemIndicator className="static ms-auto text-blue-600 dark:text-blue-400 before:hidden">
                  ✓
                </MenuItemIndicator>
              </MenuRadioItem>
            )
          })}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  )
}
