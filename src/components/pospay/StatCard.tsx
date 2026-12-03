import type { ReactNode } from 'react'
import { TrendingDown, TrendingUp } from 'lucide-react'
import { cn } from '@/lib/utils'

export type StatDeltaDirection = 'up' | 'down'

export interface StatDelta {
  value: string
  direction: StatDeltaDirection
}

export interface StatCardProps {
  label: string
  value: string
  delta?: StatDelta
  icon?: ReactNode
  className?: string
}

export function StatCard({ label, value, delta, icon, className }: StatCardProps) {
  const DeltaIcon = delta?.direction === 'down' ? TrendingDown : TrendingUp

  return (
    <div className={cn('rounded-pp-lg border border-pp-border bg-pp-surface p-[16px] shadow-pp-xs', className)}>
      <div className="flex items-start justify-between gap-[8px]">
        <span className="text-pp-sm text-pp-fg-muted">{label}</span>
        {icon ? <span className="text-pp-fg-muted">{icon}</span> : null}
      </div>
      <p className="mt-[8px] text-pp-3xl font-semibold tabular-nums whitespace-nowrap text-pp-fg">{value}</p>
      {delta ? (
        <p
          className={cn(
            'mt-[4px] flex items-center gap-[4px] text-pp-xs',
            delta.direction === 'down' ? 'text-pp-danger' : 'text-pp-success',
          )}
        >
          <DeltaIcon aria-hidden="true" className="size-[12px]" />
          {delta.value}
        </p>
      ) : null}
    </div>
  )
}
