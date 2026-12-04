'use client'

import {
  useCallback,
  useEffect,
  useLayoutEffect,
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
 * before the first paint and the script only has to follow it. A viewport
 * that is too short for a scene to fit under the navigation stacks instead,
 * so no part of the active scene ever sits under the nav or below the fold
 * while it pins.
 */
export const PINNED_QUERY =
  '(min-width: 1024px) and (min-height: 720px) and (pointer: fine) and (prefers-reduced-motion: no-preference)'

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

/** `useLayoutEffect` on the client, `useEffect` on the server. */
const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

/**
 * A sequence of scenes that pins on a desktop and stacks on a phone.
 *
 * The pinned stage sticks while the track scrolls and the active scene changes
 * with the scroll progress. On a phone, on a coarse pointer, on a short
 * viewport and when the visitor asked for less motion, the scenes stack
 * instead.
 *
 * A scene that is not active is hidden from assistive technology and from the
 * keyboard, so focus is carried to the scene that takes over rather than left
 * on a link nobody can see.
 *
 * The steps are fragment links to the scenes, so they work with no script at
 * all; the click is only taken over while the scenes are pinned.
 */
export function PinnedScenes({ scenes, stepsLabel, className }: PinnedScenesProps) {
  const trackRef = useRef<HTMLDivElement>(null)
  const sceneRefs = useRef<(HTMLDivElement | null)[]>([])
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

  // The scene that is losing the stage is made inert here rather than through
  // props: React commits a declarative `inert` before this effect runs, and
  // the browser drops the focus to the body by then, so the element that held
  // it could no longer be read.
  useIsomorphicLayoutEffect(() => {
    const previous = previousActive.current
    previousActive.current = active
    const from = sceneRefs.current[previous]
    const activeElement = document.activeElement
    const shouldTransfer =
      pinned && previous !== active && Boolean(from && activeElement && from.contains(activeElement))

    sceneRefs.current.forEach((node, index) => {
      if (!node) return
      const hidden = pinned && index !== active
      node.inert = hidden
      node.toggleAttribute('inert', hidden)
      if (hidden) node.setAttribute('aria-hidden', 'true')
      else node.removeAttribute('aria-hidden')
    })

    if (!shouldTransfer) return

    const target =
      sceneRefs.current[active]?.querySelector<HTMLElement>('.lp-scene__link') ??
      trackRef.current?.querySelectorAll<HTMLElement>('.lp-scenes__step')[active]
    target?.focus({ preventScroll: true })
  }, [active, pinned, scenes.length])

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
                <a
                  key={scene.id}
                  href={`#${scene.id}`}
                  className="lp-scenes__step"
                  aria-current={pinned && position === active ? 'true' : undefined}
                  onClick={(event) => {
                    if (
                      !pinned ||
                      event.button !== 0 ||
                      event.metaKey ||
                      event.ctrlKey ||
                      event.shiftKey ||
                      event.altKey
                    ) {
                      return
                    }
                    event.preventDefault()
                    goTo(position)
                  }}
                >
                  <span>{scene.label}</span>
                </a>
              ))}
            </div>
          </nav>

          <div className="lp-scenes__viewport">
            {scenes.map((scene, position) => (
              <div
                key={scene.id}
                id={scene.id}
                ref={(node) => {
                  sceneRefs.current[position] = node
                }}
                className="lp-scenes__scene"
                data-active={position === active ? 'true' : 'false'}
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
