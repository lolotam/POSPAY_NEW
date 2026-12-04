'use client'

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useScroll } from 'framer-motion'
import { useMediaQuery } from './media'
import { cn } from '@/lib/utils'

/** One step of a sequence: a label and the content it shows. */
export interface PinnedScene {
  id: string
  label: string
  node: ReactNode
}

interface PinnedScenesProps {
  scenes: PinnedScene[]
  /** The accessible name of the list of the steps. */
  stepsLabel: string
  className?: string
}

/**
 * A sequence of scenes that pins on a desktop and stacks on a phone.
 *
 * The pinned stage sticks while the track scrolls and the active scene changes
 * with the scroll progress. On a phone, on a coarse pointer and when the
 * visitor asked for less motion, the scenes stack instead: the server and the
 * first client render draw the stacked layout, so nothing shifts.
 */
export function PinnedScenes({ scenes, stepsLabel, className }: PinnedScenesProps) {
  const trackRef = useRef<HTMLDivElement>(null)
  const sceneRefs = useRef<(HTMLDivElement | null)[]>([])
  const isFinePointer = useMediaQuery('(min-width: 1024px) and (pointer: fine)')
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const pinned = isFinePointer && !reduced
  const [active, setActive] = useState(0)

  const { scrollYProgress } = useScroll({
    target: trackRef,
    offset: ['start start', 'end end'],
  })

  useEffect(() => {
    if (!pinned) return

    const last = Math.max(0, scenes.length - 1)

    return scrollYProgress.on('change', (progress) => {
      const next = Math.min(last, Math.max(0, Math.round(progress * last)))
      setActive(next)
    })
  }, [scrollYProgress, pinned, scenes.length])

  function goTo(position: number) {
    if (pinned) {
      const track = trackRef.current
      if (!track) return

      const perScene = track.offsetHeight / scenes.length
      const top = window.scrollY + track.getBoundingClientRect().top + position * perScene
      window.scrollTo({ top, behavior: 'smooth' })
      return
    }

    sceneRefs.current[position]?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <div className={cn('lp-scenes', className)}>
      <div
        ref={trackRef}
        className="lp-scenes__track"
        data-pinned={pinned ? 'true' : 'false'}
        style={{ '--scenes': scenes.length } as CSSProperties}
      >
        <div className="lp-scenes__stage">
          <nav aria-label={stepsLabel} className="lp-scenes__steps">
            <span
              className="lp-scenes__rail"
              aria-hidden="true"
              style={
                {
                  '--lp-progress': `${((active + 1) / Math.max(1, scenes.length)) * 100}%`,
                } as CSSProperties
              }
            />
            <div className="lp-scenes__list">
              {scenes.map((scene, position) => (
                <button
                  key={scene.id}
                  type="button"
                  className="lp-scenes__step"
                  aria-current={pinned && position === active ? 'true' : undefined}
                  onClick={() => goTo(position)}
                >
                  <span>{scene.label}</span>
                </button>
              ))}
            </div>
          </nav>

          <div className="lp-scenes__viewport">
            {scenes.map((scene, position) => (
              <div
                key={scene.id}
                ref={(node) => {
                  sceneRefs.current[position] = node
                }}
                className="lp-scenes__scene"
                data-active={position === active ? 'true' : 'false'}
                aria-hidden={pinned && position !== active ? true : undefined}
                inert={pinned && position !== active ? true : undefined}
              >
                {scene.node}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
