'use client'

import { useRef, useState, useEffect } from 'react'
import { Sun, Moon, Monitor } from 'lucide-react'
import { useTheme } from '@/components/providers/ThemeProvider'
import { cn } from '@/lib/utils'

const themeOptions = [
  { value: 'light' as const, label: 'Light', icon: Sun },
  { value: 'dark' as const, label: 'Dark', icon: Moon },
  { value: 'system' as const, label: 'System', icon: Monitor },
]

interface ThemeToggleProps {
  onThemeChange?: (theme: 'light' | 'dark' | 'system') => void
  /** Extra classes for the trigger, so a shell can give it a larger hit area. */
  className?: string
  /**
   * The alignment of the panel. The legacy panel hugs the physical end, and
   * the shell panel follows the reading direction.
   */
  variant?: 'legacy' | 'shell'
}

export function ThemeToggle({
  onThemeChange,
  className,
  variant = 'legacy',
}: ThemeToggleProps) {
  const { theme, setTheme, resolvedTheme } = useTheme()
  const [isOpen, setIsOpen] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)

  // Close dropdown when clicking outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const handleSelect = (value: 'light' | 'dark' | 'system') => {
    setTheme(value)
    setIsOpen(false)
    onThemeChange?.(value)
  }

  const CurrentIcon = resolvedTheme === 'dark' ? Moon : Sun

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className={cn('p-2 rounded hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors', className)}
        aria-label="Toggle theme"
      >
        <CurrentIcon className="w-5 h-5 text-gray-600 dark:text-gray-400" />
      </button>

      {isOpen && (
        <div
          className={cn(
            'absolute mt-2 w-36 rounded shadow-lg bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 py-1 z-50',
            // The legacy panel hugs the physical end, the shell panel follows
            // the reading direction.
            variant === 'shell' ? 'end-0' : 'right-0',
          )}
        >
          {themeOptions.map((option) => {
            const Icon = option.icon
            const isSelected = theme === option.value

            return (
              <button
                key={option.value}
                type="button"
                onClick={() => handleSelect(option.value)}
                className={`w-full flex items-center gap-2 px-3 py-2 text-sm transition-colors
                  ${isSelected
                    ? 'bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400'
                    : 'text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'
                  }`}
              >
                <Icon className="w-4 h-4" />
                {option.label}
                {isSelected && (
                  <span className="ml-auto text-blue-600 dark:text-blue-400">✓</span>
                )}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
