'use client'

import { motion, useScroll, useSpring } from 'framer-motion'

/**
 * The line under the nav that shows how far the page has been read.
 *
 * It grows from the inline start, so it fills the same way in both
 * directions.
 */
export function ScrollProgress() {
  const { scrollYProgress } = useScroll()
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 140,
    damping: 30,
    restDelta: 0.001,
  })

  return <motion.div aria-hidden="true" className="lp-progress" style={{ scaleX }} />
}
