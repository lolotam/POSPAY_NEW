'use client'

import {
  useCallback,
  useEffect,
  useRef,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from 'react'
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
 * The query the scenes pin on.
 *
 * The stylesheet pins on the very same query, so the geometry is in place
 * before the first paint and the script only has to follow it.
 */
const PINNED_QUERY =
  '(min-width: 1024px) and (pointer: fine) and (prefers-reduced-motion: no-preference)'

/**
 * The stacked layout, for a browser that runs no script at all.
 *
 * The pinned geometry comes from a media query, so it does not wait for this
 * component. A browser without scripts never runs the code that switches the
 * scenes, so this puts the stacked layout back for it.
 */
const NO_SCRIPT_STYLE = `<style>
.lp-root .lp-scenes__track { height: auto; }
.lp-root .lp-scenes__stage { position: static; height: auto; align-content: start; grid-template-columns: none; }
.lp-root .lp-scenes__viewport { height: auto; display: grid; gap: 32px; }
.lp-root .lp-scenes__scene { position: static; inset: auto; display: block; opacity: 1; transform: none; pointer-events: auto; }
</style>`

/**
 * A sequence of scenes that pins on a desktop and stacks on a phone.
 *
 * The pinned stage sticks while the track scrolls and the active scene changes
 * with the scroll progress. On a phone, on a coarse pointer and when the
 * visitor asked for less motion, the scenes stack instead.
 *
 * A scene that is not active is hidden from assistive technology and from the
 * keyboard, so focus is carried to the scene that takes over rather than left
 * on a link nobody can see.
 */
export function PinnedScenes({ scenes, stepsLabel, className }: PinnedScenesProps) {
  const trackRef = useRef<HTMLDivElement>(null)
  const sceneRefs = useRef<(HTMLDivElement | null)[]>([])
  const lastFocused = useRef<HTMLElement | null>(null)
  const previousActive = useRef(0)
  const pinned = useMediaQuery(PINNED_QUERY)
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const last = Math.max(0, scenes.length - 1)

  const { scrollYProgress } = useScroll({
    target: trackRef,
    offset: ['start start', 'end end'],
  })

  // The active scene is read from the scroll progress rather than held in
  // state, so a scroll position the browser restored opens on the scene it
  // left instead of on the first one.
  const subscribe = useCallback(
    (onStoreChange: () => void) => scrollYProgress.on('change', onStoreChange),
    [scrollYProgress],
  )
  const getSnapshot = useCallback(
    () => Math.min(last, Math.max(0, Math.round(scrollYProgress.get() * last))),
    [scrollYProgress, last],
  )
  const getServerSnapshot = useCallback(() => 0, [])
  const active = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)

  // The element that had focus is remembered here: by the time the scene that
  // holds it turns inert, the browser has already dropped the focus, so the
  // live value can no longer be read.
  useEffect(() => {
    const track = trackRef.current
    if (!track) return

    const onFocusIn = (event: FocusEvent) => {
      const target = event.target
      lastFocused.current = target instanceof HTMLElement ? target : null
    }

    track.addEventListener('focusin', onFocusIn)
    return () => track.removeEventListener('focusin', onFocusIn)
  }, [])

  useEffect(() => {
    const previous = previousActive.current
    previousActive.current = active
    if (previous === active || !pinned) return

    const from = sceneRefs.current[previous]
    const focused = lastFocused.current
    if (!from || !focused || !from.contains(focused)) return

    const link = sceneRefs.current[active]?.querySelector<HTMLElement>('.lp-scene__link')
    if (link) {
      link.focus()
      return
    }

    const steps = trackRef.current?.querySelectorAll<HTMLElement>('.lp-scenes__step')
    steps?.[active]?.focus()
  }, [active, pinned])

  function goTo(position: number) {
    const behavior: ScrollBehavior = reduced ? 'auto' : 'smooth'

    if (pinned) {
      const track = trackRef.current
      if (!track) return

      const perScene = track.offsetHeight / scenes.length
      const top = window.scrollY + track.getBoundingClientRect().top + position * perScene
      window.scrollTo({ top, behavior })
      return
    }

    sceneRefs.current[position]?.scrollIntoView({ behavior, block: 'start' })
  }

  return (
    <div className={cn('lp-scenes', className)}>
      <div
        ref={trackRef}
        className="lp-scenes__track"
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

      <noscript dangerouslySetInnerHTML={{ __html: NO_SCRIPT_STYLE }} />
    </div>
  )
}
