'use client'

import { useRef, type ReactNode } from 'react'
import { motion, useScroll, useSpring, useTransform } from 'framer-motion'
import { useMediaQuery } from './media'
import { cn } from '@/lib/utils'

/**
 * A heading that drifts sideways while its band crosses the viewport.
 *
 * The drift is a scrub, not a timer: it follows the scroll. It is mirrored in
 * Arabic, and it is dropped entirely when the visitor asked for less motion.
 */
interface ParallaxHeadingProps {
  children: ReactNode
  className?: string
  /** The direction of the page; the drift follows it. */
  dir?: 'ltr' | 'rtl'
}

export function ParallaxHeading({ children, className, dir = 'ltr' }: ParallaxHeadingProps) {
  const ref = useRef<HTMLDivElement>(null)
  const isNarrow = useMediaQuery('(max-width: 767px)')
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')

  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ['start end', 'end start'],
  })

  const distance = isNarrow ? 20 : 60
  const drift = useTransform(
    scrollYProgress,
    [0, 1],
    dir === 'rtl' ? [distance, -distance] : [-distance, distance],
  )
  const x = useSpring(drift, { stiffness: 120, damping: 30, mass: 0.4 })

  return (
    <motion.div
      ref={ref}
      className={cn(className)}
      style={reduced ? undefined : { x }}
    >
      {children}
    </motion.div>
  )
}
