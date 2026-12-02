import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface AppShellProps {
  rail: ReactNode
  sidebar: ReactNode
  topbar?: ReactNode
  children: ReactNode
  panel?: ReactNode
  className?: string
}

export function AppShell({ rail, sidebar, topbar, children, panel, className }: AppShellProps) {
  return (
    <div
      className={cn(
        'grid h-full min-h-0 w-full grid-cols-[auto_auto_minmax(0,1fr)_auto] grid-rows-[auto_minmax(0,1fr)]',
        'overflow-hidden bg-pp-bg',
        className,
      )}
    >
      <div className="col-start-1 row-start-1 row-span-2 min-h-0">{rail}</div>
      <div className="col-start-2 row-start-1 row-span-2 min-h-0">{sidebar}</div>
      <div className="col-start-3 row-start-1 min-h-0">{topbar}</div>
      <div className="col-start-3 row-start-2 min-h-0 overflow-auto">{children}</div>
      <div className="col-start-4 row-start-1 row-span-2 min-h-0">{panel}</div>
    </div>
  )
}
