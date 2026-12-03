import type { ReactNode } from 'react'
import {
  ScrollArea,
  ScrollAreaContent,
  ScrollAreaScrollbar,
  ScrollAreaThumb,
  ScrollAreaViewport,
} from '@ui-sdk/react/scroll-area'
import { cn } from '@/lib/utils'

export interface DetailPanelProps {
  title: ReactNode
  scrollLabel: string
  headerActions?: ReactNode
  footer?: ReactNode
  children: ReactNode
  className?: string
}

export function DetailPanel({ title, scrollLabel, headerActions, footer, children, className }: DetailPanelProps) {
  return (
    <aside
      className={cn(
        'flex h-full w-[var(--pp-panel-width)] shrink-0 flex-col border-s border-pp-border bg-pp-surface',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-[8px] border-b border-pp-border px-[16px] py-[12px]">
        <div className="min-w-0 truncate text-pp-md font-semibold text-pp-fg">{title}</div>
        {headerActions}
      </div>

      <ScrollArea className="min-h-0 flex-1 rounded-none border-0">
        <ScrollAreaViewport role="region" aria-label={scrollLabel} className="h-full w-full">
          <ScrollAreaContent className="p-[16px]">{children}</ScrollAreaContent>
        </ScrollAreaViewport>
        <ScrollAreaScrollbar orientation="vertical">
          <ScrollAreaThumb />
        </ScrollAreaScrollbar>
      </ScrollArea>

      {footer ? <div className="border-t border-pp-border p-[12px]">{footer}</div> : null}
    </aside>
  )
}
