'use client'

import { useEffect, useRef, useState } from 'react'
import { formatFils } from '@/components/landing/format'
import { cn } from '@/lib/utils'
import { useMediaQuery } from './media'

interface CountUpProps {
  /** The value, in the smallest unit of its currency. */
  value: number
  /** The decimals the currency uses. */
  decimals?: number
  className?: string
  /** How long the run takes, in milliseconds. */
  duration?: number
}

/**
 * A number that counts up once, when it comes into view.
 *
 * The final value keeps the width of the box, so nothing moves while the
 * digits roll. The markup that reaches the browser shows the final value, so
 * the number is right without JavaScript; the run starts when the block comes
 * into view. A visitor who asked for less motion sees the final value from
 * the start.
 */
export function CountUp({ value, decimals = 3, className, duration = 1400 }: CountUpProps) {
  const ref = useRef<HTMLSpanElement>(null)
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const [current, setCurrent] = useState(value)

  useEffect(() => {
    if (reduced) return

    const element = ref.current
    if (!element) return

    let frame = 0
    let observer: IntersectionObserver | undefined

    const run = () => {
      const startedAt = performance.now()

      const tick = (now: number) => {
        const progress = Math.min(1, (now - startedAt) / duration)
        const eased = 1 - Math.pow(1 - progress, 3)
        setCurrent(Math.round(value * eased))

        if (progress < 1) {
          frame = requestAnimationFrame(tick)
        } else {
          setCurrent(value)
        }
      }

      frame = requestAnimationFrame(tick)
    }

    if (typeof IntersectionObserver === 'undefined') {
      run()
    } else {
      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue
            observer?.disconnect()
            run()
            break
          }
        },
        { threshold: 0.2 },
      )

      observer.observe(element)
    }

    return () => {
      observer?.disconnect()
      if (frame) cancelAnimationFrame(frame)
    }
  }, [duration, reduced, value])

  return (
    <span ref={ref} className={cn('lp-countup', className)}>
      <span className="lp-countup__placeholder" aria-hidden="true">
        {formatFils(value, decimals)}
      </span>
      <span className="lp-countup__value">
        {formatFils(reduced ? value : current, decimals)}
      </span>
    </span>
  )
}
