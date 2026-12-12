'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'

interface ScrollCraftInstance {
  layout: () => void
  dispose: () => void
}

/**
 * The stage the ScrollCraft runtime drives.
 *
 * The runtime is a bonus, not a requirement: the bands are ordinary markup
 * that the stylesheet draws on its own, so a visitor without JavaScript, or
 * one who asked for less motion, reads the page as a plain document.
 *
 * The runtime is loaded only once the stage is on the screen, and it is
 * thrown away again when the stage leaves it, so a navigation never leaves a
 * runtime running on a page that is no longer there.
 */
export function ScrollStage({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [shouldAnimate, setShouldAnimate] = useState(false)

  // The answer to "may this visitor have motion" is read once, and then kept
  // in step with the system: a visitor who turns reduced motion off again
  // gets the runtime back, and one who turns it on loses it at once.
  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => setShouldAnimate(!motion.matches)

    sync()
    motion.addEventListener('change', sync)

    return () => motion.removeEventListener('change', sync)
  }, [])

  useEffect(() => {
    const root = ref.current
    if (!root || !shouldAnimate) return

    let instance: ScrollCraftInstance | null = null
    let observer: ResizeObserver | null = null
    let frame = 0
    let stopped = false

    // The runtime measures the page when it mounts, and the bands change
    // height without a scroll event: a tab that opens a panel is one.
    // The children are watched for that reason. The calls are folded into a
    // single frame, so a burst of resizes is one relayout.
    function relayout() {
      if (stopped || frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        instance?.layout()
      })
    }

    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(relayout)
      observer.observe(root)
      for (const child of Array.from(root.children)) observer.observe(child)
    }

    import('./scrollcraft.mjs')
      .then((mod) => {
        // The stage may be gone by the time the runtime arrives.
        if (stopped) return
        const mounted = mod.mountScrollCraft(root)
        if (stopped) {
          mounted.dispose()
          return
        }
        instance = mounted
        root.dataset.scActive = 'true'
        relayout()
      })
      .catch(() => {
        // The runtime failed to load: the page stays the plain document it
        // was before, with every band visible.
      })

    const stop = () => {
      stopped = true
      if (frame) {
        window.cancelAnimationFrame(frame)
        frame = 0
      }
      observer?.disconnect()
      observer = null
      instance?.dispose()
      instance = null

      // The runtime leaves its last transform on the decorative plane, and
      // the styles that belong to the window behind it: take the inline
      // transform off that plane alone, so the page the visitor reads is the
      // plain one, and leave the rest of the window alone.
      for (const plane of Array.from(root.querySelectorAll<HTMLElement>('[data-sc-parallax]'))) {
        plane.style.removeProperty('transform')
      }
      root.removeAttribute('data-sc-active')
    }

    return stop
  }, [shouldAnimate])

  return (
    <div className="lp-story" ref={ref}>
      {children}
    </div>
  )
}
