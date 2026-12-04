'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface MarqueeProps {
  /** The facts the row repeats; the track holds two copies of them. */
  items: ReactNode[]
  className?: string
}

/**
 * A row of facts that scrolls sideways.
 *
 * The track holds the facts twice and the keyframes move it by half its
 * width, so the row never shows a gap. It stops while it is off the screen
 * and while the pointer is over it, and it does not move at all when the
 * visitor asked for less motion.
 */
export function Marquee({ items, className }: MarqueeProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [paused, setPaused] = useState(false)

  useEffect(() => {
    const element = ref.current
    if (!element || typeof IntersectionObserver === 'undefined') return

    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        setPaused(!entry.isIntersecting)
      }
    })

    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return (
    <div ref={ref} className={cn('lp-marquee', className)} data-paused={paused ? '' : undefined}>
      <div className="lp-marquee__track">
        <div className="lp-marquee__group">{items}</div>
        <div className="lp-marquee__group" aria-hidden="true">
          {items}
        </div>
      </div>
    </div>
  )
}
