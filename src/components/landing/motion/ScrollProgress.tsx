'use client'

import { motion, useScroll, useSpring } from 'framer-motion'
import { useMediaQuery } from './media'

/**
 * The line under the nav that shows how far the page has been read.
 *
 * It grows from the inline start, so it fills the same way in both
 * directions. A visitor who asked for less motion gets the raw scroll
 * position rather than the spring, so the line follows the page without
 * easing after it.
 */
export function ScrollProgress() {
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const { scrollYProgress } = useScroll()
  const smoothX = useSpring(scrollYProgress, {
    stiffness: 140,
    damping: 30,
    restDelta: 0.001,
  })

  return (
    <motion.div
      aria-hidden="true"
      className="lp-progress"
      style={{ scaleX: reduced ? scrollYProgress : smoothX }}
    />
  )
}
