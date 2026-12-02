import { cn } from '@/lib/utils'
import type { ReactNode } from 'react'

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info'

const TONE_CLASS: Record<BadgeTone, string> = {
  neutral: 'bg-pp-surface-2 text-pp-fg-soft',
  accent: 'bg-pp-accent-soft text-pp-accent-soft-fg',
  success: 'bg-pp-success-soft text-pp-success',
  warning: 'bg-pp-warning-soft text-pp-warning',
  danger: 'bg-pp-danger-soft text-pp-danger',
  info: 'bg-pp-info-soft text-pp-info',
}

export interface BadgeProps {
  tone?: BadgeTone
  dot?: boolean
  className?: string
  children: ReactNode
}

export function Badge({ tone = 'neutral', dot = false, className, children }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex h-[22px] items-center gap-[6px] rounded-full px-[8px] text-pp-xs font-medium leading-none',
        TONE_CLASS[tone],
        className,
      )}
    >
      {dot ? <span aria-hidden="true" className="size-[6px] rounded-full bg-current" /> : null}
      {children}
    </span>
  )
}
