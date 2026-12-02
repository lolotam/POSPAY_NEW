import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface CardProps {
  className?: string
  children: ReactNode
}

export function Card({ className, children }: CardProps) {
  return (
    <div className={cn('rounded-pp-lg border border-pp-border bg-pp-surface p-[16px] shadow-pp-xs', className)}>
      {children}
    </div>
  )
}

export function CardHeader({ className, children }: CardProps) {
  return <div className={cn('mb-[12px] flex items-start justify-between gap-[12px]', className)}>{children}</div>
}

// tailwind-merge reads every text-pp-* utility as a colour and drops the size,
// so the parts that carry a size and a colour join their classes instead.
export function CardTitle({ className, children }: CardProps) {
  return <h3 className={cn('text-pp-lg font-semibold text-pp-fg', className)}>{children}</h3>
}

export function CardBody({ className, children }: CardProps) {
  return <div className={cn('text-pp-sm text-pp-fg-soft', className)}>{children}</div>
}
