'use client'

import { useLinkStatus } from 'next/link'
import { cn } from '@/lib/utils'

/**
 * The dot that shows the navigation of a link is on its way.
 *
 * useLinkStatus reads the status of the link above it, so this component has
 * to stay inside the Link it belongs to. The dot is decorative: the loading
 * state of the page is announced by the page itself.
 */
export function LinkPendingIndicator({ className }: { className?: string }) {
  const { pending } = useLinkStatus()

  if (!pending) return null

  return (
    <span
      aria-hidden="true"
      data-testid="link-pending-indicator"
      className={cn(
        'ms-1 inline-block size-[12px] shrink-0 rounded-full bg-pp-accent motion-safe:animate-pulse',
        className,
      )}
    />
  )
}

export default LinkPendingIndicator
