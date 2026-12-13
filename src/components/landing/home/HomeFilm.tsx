'use client'

import Link from 'next/link'
import { Button } from '@ui-sdk/react/button'
import {
  Car,
  Pause,
  Play,
  RotateCcw,
  Scissors,
  Shirt,
  ShoppingBag,
  Store,
  Utensils,
  Volume2,
  VolumeX,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { localizedHref } from '@/components/landing/i18n/locale'
import type { FilmChapterId, LandingDictionary, LandingLocale } from '@/components/landing/i18n/types'
import {
  CHAPTER_STARTS,
  chapterAt,
  chapterProgress,
  chapterState,
} from './film-chapters'

interface HomeFilmProps {
  /** Only English pages enable captions by default because the film already shows Arabic text. */
  locale: LandingLocale
  /** The words of the film, taken from the dictionary of the page. */
  labels: LandingDictionary['film']
}

/**
 * The row of chapters waits for the page to be alive: the server sends the
 * film with the row folded away, and the row appears once the script runs.
 */
function subscribeToNothing() {
  return () => undefined
}

/** The mark of every chapter. */
const CHAPTER_ICONS: Record<FilmChapterId, LucideIcon> = {
  restaurant: Utensils,
  laundry: Shirt,
  salon: Scissors,
  retail: Store,
  supermarket: ShoppingBag,
  'auto-service': Wrench,
  dealership: Car,
}

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'

/**
 * The film of the hero: one short master that shows the seven kinds of
 * business the product serves, in a tilted device frame.
 *
 * The film plays once by itself, with its sound, unless the visitor asked for
 * less motion: then it waits on its poster. A browser that refuses sound before a
 * gesture gets it muted, with a pill to turn the sound on; at the end it stays on
 * the last frame and the play button becomes a replay button. The play and mute buttons sit in
 * the top corner, because the film carries its own text in the lower part.
 *
 * The chips under the screen follow the film: the one of the chapter on the
 * screen is lit, with a thin bar of its progress, and nothing is lit between
 * the end of the last chapter and the end of the film. A chip seeks the film
 * to the start of its chapter and plays it, also with reduced motion.
 */
export function HomeFilm({ locale, labels }: HomeFilmProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const chipsRef = useRef<HTMLDivElement>(null)
  const chipRefs = useRef(new Map<FilmChapterId, HTMLElement>())
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(false)
  const [ended, setEnded] = useState(false)
  // The first gesture turns the sound on at most once per page load, and any
  // choice of the visitor (mute or unmute) ends that help for good.
  const gestureSpent = useRef(false)
  const [salonLinkFocused, setSalonLinkFocused] = useState(false)
  const active = chapterAt(time)
  // The chapter of the salon shows the way to the page of the salon in the
  // corner of the screen. The link stays there while it holds the focus, even
  // when the film has moved on to another chapter.
  const salonChapter = active === 'salon' || salonLinkFocused
  // The server cannot show the row: it would be a row of buttons that do
  // nothing yet. The client shows it as soon as the page is alive.
  const alive = useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  )

  /** Writes the progress bar of the lit chip straight to the DOM: no render per frame. */
  const paintProgress = useCallback((seconds: number) => {
    for (const [id, chip] of chipRefs.current) {
      if (chapterState(id, seconds) === 'active') {
        chip.style.setProperty('--p', chapterProgress(id, seconds).toFixed(3))
      } else {
        chip.style.removeProperty('--p')
      }
    }
  }, [])

  /** Follows the film: the lit chapter changes through state, the bar through the DOM. */
  const follow = useCallback(() => {
    const video = videoRef.current

    if (!video) return

    const seconds = video.currentTime

    paintProgress(seconds)
    setTime((previous) => (chapterAt(previous) === chapterAt(seconds) ? previous : seconds))
  }, [paintProgress])

  // While the film plays the chips follow it on every frame; the timeupdate
  // event covers a paused film that was moved by a seek.
  useEffect(() => {
    if (!playing) return

    let frame = 0
    const tick = () => {
      follow()
      frame = requestAnimationFrame(tick)
    }

    frame = requestAnimationFrame(tick)

    return () => cancelAnimationFrame(frame)
  }, [playing, follow])

  // The film starts by itself, muted, unless the visitor asked for less motion.
  useEffect(() => {
    const video = videoRef.current

    if (!video || window.matchMedia?.(REDUCED_MOTION).matches) return

    // The film plays once, with its sound. A browser that refuses sound before a
    // gesture gets the same film muted, with a pill to turn the sound on.
    video.muted = false
    const started = video.play()

    if (started) {
      started.catch(() => {
        video.muted = true
        setMuted(true)
        video.play()?.catch(() => undefined)
      })
    }
  }, [])

  // The first touch, click or key anywhere on the page turns the sound on, once,
  // while the film still plays muted. The buttons of the film handle themselves.
  useEffect(() => {
    if (!muted || !playing || gestureSpent.current) return

    const unmuteOnGesture = (event: Event) => {
      const target = event.target

      if (target instanceof Element && target.closest('[data-film-ui]')) return

      gestureSpent.current = true

      const video = videoRef.current

      if (video) {
        video.muted = false
        setMuted(false)
      }
    }

    document.addEventListener('pointerdown', unmuteOnGesture, { once: true })
    document.addEventListener('keydown', unmuteOnGesture, { once: true })

    return () => {
      document.removeEventListener('pointerdown', unmuteOnGesture)
      document.removeEventListener('keydown', unmuteOnGesture)
    }
  }, [muted, playing])

  // On a phone the row scrolls sideways: bring the lit chip into view without
  // moving the page.
  useEffect(() => {
    const row = chipsRef.current
    const chip = active ? chipRefs.current.get(active) : null

    if (!row || !chip || typeof row.scrollTo !== 'function') return
    if (row.scrollWidth <= row.clientWidth) return

    const rowBox = row.getBoundingClientRect()
    const chipBox = chip.getBoundingClientRect()
    const target = row.scrollLeft + (chipBox.left + chipBox.width / 2) - (rowBox.left + rowBox.width / 2)
    const calm = window.matchMedia?.(REDUCED_MOTION).matches

    row.scrollTo({ left: target, behavior: calm ? 'auto' : 'smooth' })
  }, [active])

  /** Moves the film to a chapter and lets it play from there. */
  function goToChapter(id: FilmChapterId) {
    const video = videoRef.current

    if (!video) return

    video.currentTime = CHAPTER_STARTS[id]
    // Mark the chosen chapter at once, without waiting for the next frame.
    setTime(CHAPTER_STARTS[id])
    paintProgress(CHAPTER_STARTS[id])

    // The browser may refuse to play without a gesture or after a pause: the
    // play button stays in the corner, so the visitor can start it again.
    const started = video.play()

    if (started) {
      started.catch(() => undefined)
    }
  }

  function togglePlay() {
    const video = videoRef.current

    if (!video) return

    if (video.ended) video.currentTime = 0

    if (video.paused) {
      const started = video.play()

      if (started) {
        started.catch(() => undefined)
      }
    } else {
      video.pause()
    }
  }

  function toggleMute() {
    const video = videoRef.current

    if (!video) return

    gestureSpent.current = true
    video.muted = !video.muted
    setMuted(video.muted)
  }

  return (
    <figure className="lp-film">
      <div className="lp-film__stage">
        <div className="lp-film__device">
          <div className="lp-film__frame">
            <video
              ref={videoRef}
              className="lp-film__video"
              src="/landing/pospay-tour.mp4"
              poster="/landing/pospay-tour.webp"
              preload="none"
              playsInline
              controls={!alive}
              aria-label={labels.videoLabel}
              onTimeUpdate={follow}
              onSeeked={follow}
              onPlay={() => {
                setEnded(false)
                setPlaying(true)
              }}
              onPause={() => setPlaying(false)}
              onEnded={() => {
                setEnded(true)
                setPlaying(false)
                follow()
              }}
            >
              <track
                kind="captions"
                src="/landing/tour-ar.vtt"
                srcLang="ar"
                label={labels.captionsArabic}
              />
              <track
                kind="captions"
                src="/landing/tour-en.vtt"
                srcLang="en"
                label={labels.captionsEnglish}
                default={locale === 'en'}
              />
            </video>

          </div>
          <Link
            className="lp-film__salon-link"
            href={localizedHref('/salon', locale)}
            data-visible={salonChapter ? 'true' : undefined}
            aria-hidden={salonChapter ? undefined : 'true'}
            tabIndex={salonChapter ? undefined : -1}
            onFocus={() => setSalonLinkFocused(true)}
            onBlur={() => setSalonLinkFocused(false)}
          >
            {labels.salonLink}
          </Link>
          {muted && !ended ? (
            <Button
              className="lp-film__sound"
              data-variant="secondary"
              data-film-ui=""
              onClick={toggleMute}
            >
              <VolumeX size={18} aria-hidden="true" />
              <span>{labels.controls.soundOn}</span>
            </Button>
          ) : null}
          <div className="lp-film__controls" data-film-ui="">
            <Button
              className="lp-film__control"
              data-variant="secondary"
              aria-label={ended ? labels.controls.replay : playing ? labels.controls.pause : labels.controls.play}
                data-state={ended ? 'ended' : undefined}
                onClick={togglePlay}
              >
                {ended ? (
                  <RotateCcw size={18} aria-hidden="true" />
                ) : playing ? (
                  <Pause size={18} aria-hidden="true" />
                ) : (
                  <Play size={18} aria-hidden="true" />
                )}
            </Button>
            <Button
              className="lp-film__control"
              data-variant="secondary"
              aria-label={labels.controls.mute}
              aria-pressed={muted}
              onClick={toggleMute}
            >
              {muted ? <VolumeX size={18} aria-hidden="true" /> : <Volume2 size={18} aria-hidden="true" />}
            </Button>
          </div>
        </div>
      </div>

      <div
        ref={chipsRef}
        className="lp-film__chapters"
        role="group"
        aria-label={labels.chaptersLabel}
        hidden={!alive}
      >
        {labels.chapters.map((chapter) => {
          const Icon = CHAPTER_ICONS[chapter.id]

          return (
            <Button
              key={chapter.id}
              ref={(node: HTMLElement | null) => {
                if (node) chipRefs.current.set(chapter.id, node)
                else chipRefs.current.delete(chapter.id)
              }}
              className="lp-film__chapter"
              data-variant="secondary"
              data-size="sm"
              data-state={chapterState(chapter.id, time)}
              aria-current={active === chapter.id ? 'true' : undefined}
              onClick={() => goToChapter(chapter.id)}
            >
              <Icon size={16} aria-hidden="true" />
              <span>{chapter.label}</span>
              <span className="lp-film__bar" aria-hidden="true" />
            </Button>
          )
        })}
      </div>
    </figure>
  )
}

export default HomeFilm
