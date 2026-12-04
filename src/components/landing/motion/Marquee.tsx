'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@ui-sdk/react/button'
import { Pause, Play } from 'lucide-react'
import { cn } from '@/lib/utils'

interface MarqueeProps {
  /** The facts the row repeats; the track holds two copies of them. */
  items: ReactNode[]
  className?: string
  /** The accessible name of the control while the row is moving. */
  pauseLabel: string
  /** The accessible name of the control while the row is paused. */
  playLabel: string
}

/**
 * A row of facts that scrolls sideways.
 *
 * The track holds the facts twice and the keyframes move it by half its
 * width, so the row never shows a gap. It stops while it is off the screen,
 * while the pointer is over it, while the keyboard focus is inside it, and
 * while the visitor has paused it with the control beside the row. It does
 * not move at all when the visitor asked for less motion, and the control is
 * not drawn then.
 *
 * The pause the visitor asked for is kept apart from the pause the observer
 * applies, so scrolling away and back never clears it.
 */
export function Marquee({ items, className, pauseLabel, playLabel }: MarqueeProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [offscreen, setOffscreen] = useState(false)
  const [userPaused, setUserPaused] = useState(false)

  useEffect(() => {
    const element = ref.current
    if (!element || typeof IntersectionObserver === 'undefined') return

    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        setOffscreen(!entry.isIntersecting)
      }
    })

    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const paused = offscreen || userPaused
  const Icon = userPaused ? Play : Pause

  return (
    <div className={cn('lp-marquee-wrap', className)}>
      <div ref={ref} className="lp-marquee" data-paused={paused ? '' : undefined}>
        <div className="lp-marquee__track">
          <div className="lp-marquee__group">{items}</div>
          <div className="lp-marquee__group" aria-hidden="true">
            {items}
          </div>
        </div>
      </div>

      <Button
        className="lp-marquee__toggle"
        data-variant="ghost"
        aria-pressed={userPaused}
        aria-label={userPaused ? playLabel : pauseLabel}
        onClick={() => setUserPaused((value) => !value)}
      >
        <Icon aria-hidden="true" />
      </Button>
    </div>
  )
}
