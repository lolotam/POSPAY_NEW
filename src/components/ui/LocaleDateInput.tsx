'use client'

import { DateInput } from '@ui-sdk/react/date-input'
import { useLocale } from 'next-intl'
import { useEffect, useEffectEvent, useRef } from 'react'
import { cn } from '@/lib/utils'

type LocaleDateInputProps = {
  value: string
  onChange: (value: string) => void
  onIncomplete?: () => void
  disabled?: boolean
  'aria-label'?: string
  className?: string
  dir?: 'ltr' | 'rtl' | 'auto'
}

export function LocaleDateInput({ value, onChange, onIncomplete, disabled, 'aria-label': label, className, dir }: LocaleDateInputProps) {
  const locale = useLocale()
  const root = useRef<HTMLDivElement>(null)
  const distinguishEmpty = onIncomplete !== undefined
  const reportEmptyState = useEffectEvent((state: 'empty' | 'partial' | 'filled') => {
    if (state === 'empty') onChange('')
    if (state === 'partial') onIncomplete?.()
  })

  useEffect(() => {
    const group = root.current
    if (!distinguishEmpty || !group) return
    const emptyState = () => group.hasAttribute('data-empty') ? 'empty'
      : group.querySelector('[role="spinbutton"][data-empty]') ? 'partial' : 'filled'
    let previous = emptyState()
    // The SDK value stays null throughout a partial edit, including the last segment's deletion.
    const observer = new MutationObserver(() => {
      const state = emptyState()
      if (state === previous) return
      previous = state
      reportEmptyState(state)
    })
    observer.observe(group, { attributes: true, attributeFilter: ['data-empty'], subtree: true })
    return () => observer.disconnect()
  }, [distinguishEmpty])

  return <DateInput
    ref={root}
    locale={locale + '-u-ca-gregory-nu-latn'}
    value={value || null}
    onValueChange={date => {
      if (date !== null || !distinguishEmpty) onChange(date ?? '')
      else onIncomplete?.()
    }}
    disabled={disabled}
    aria-label={label}
    dir={dir ?? 'ltr'}
    className={cn(
      className,
      'flex h-auto min-h-[44px] min-w-0 max-w-full flex-wrap items-center gap-1',
      '[&_[role=spinbutton]]:min-h-[44px] [&_[role=spinbutton]]:min-w-[44px] [&_[role=spinbutton]]:text-center',
    )}
  />
}
