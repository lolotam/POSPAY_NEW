'use client'

import { DateInput, DateInputSegment } from '@ui-sdk/react/date-input'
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

type DraftState = 'empty' | 'partial' | 'filled'

function DateDraftState({ state, onTransition }: { state: DraftState; onTransition: (state: DraftState) => void }) {
  const previous = useRef(state)
  const notify = useEffectEvent(onTransition)
  useEffect(() => {
    if (previous.current === state) return
    previous.current = state
    notify(state)
  }, [state])
  return null
}

export function LocaleDateInput({ value, onChange, onIncomplete, disabled, 'aria-label': label, className, dir }: LocaleDateInputProps) {
  const locale = useLocale()

  return <DateInput
    locale={locale + '-u-ca-gregory-nu-latn'}
    value={value || null}
    onValueChange={date => {
      if (date !== null || !onIncomplete) onChange(date ?? '')
      else onIncomplete()
    }}
    disabled={disabled}
    aria-label={label}
    dir={dir ?? 'ltr'}
    className={cn(
      className,
      'flex h-auto min-h-[44px] min-w-0 max-w-full flex-wrap items-center gap-1',
      '[&_[role=spinbutton]]:min-h-[44px] [&_[role=spinbutton]]:min-w-[44px] [&_[role=spinbutton]]:text-center',
    )}
  >
    {onIncomplete ? ({ segments, value: date }) => {
      const empty = segments.every(segment => !segment.editable || segment.empty)
      const state = empty ? 'empty' : date === null ? 'partial' : 'filled'
      return <>
        {segments.map(segment => <DateInputSegment key={segment.key} segment={segment} />)}
        <DateDraftState state={state} onTransition={next => {
          if (next === 'empty') onChange('')
          if (next === 'partial') onIncomplete()
        }} />
      </>
    } : undefined}
  </DateInput>
}
