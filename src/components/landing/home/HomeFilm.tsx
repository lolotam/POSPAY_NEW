'use client'

import Link from 'next/link'
import { Button } from '@ui-sdk/react/button'
import {
  Car,
  Scissors,
  Shirt,
  ShoppingBag,
  Store,
  Utensils,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import { useRef, useState, useSyncExternalStore } from 'react'
import { localizedHref } from '@/components/landing/i18n/locale'
import type { FilmChapterId, LandingDictionary, LandingLocale } from '@/components/landing/i18n/types'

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

/** The second of the film in which each chapter begins. */
const CHAPTER_STARTS: Record<FilmChapterId, number> = {
  restaurant: 0,
  laundry: 6.8,
  salon: 12,
  retail: 17,
  supermarket: 22,
  'auto-service': 27,
  dealership: 32,
}

/** The film ends here: after that no chapter is the current one. */
const FILM_END = 37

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

/** The chapter the film is showing at that second, or nothing after the end. */
function chapterAt(seconds: number): FilmChapterId | null {
  if (seconds >= FILM_END) return null

  let current: FilmChapterId | null = null

  for (const id of Object.keys(CHAPTER_STARTS) as FilmChapterId[]) {
    if (seconds >= CHAPTER_STARTS[id]) current = id
  }

  return current
}

/**
 * The film of the hero: one short master that shows the seven kinds of
 * business the product serves.
 *
 * The player is a native video element, with the controls of the browser and
 * nothing added to it: the film plays without any script of ours, and a
 * visitor who refuses to play it can still read the poster and the chapters
 * below. There is no autoplay and no mute, so the sound belongs to the
 * visitor, and the captions come in both languages of the site.
 *
 * The row of chapters under the player is the only part that needs the
 * script: it seeks the film to the beginning of a chapter and marks the one
 * that is playing. It stays hidden until the page is alive, so the buttons
 * never appear before they can do their work.
 */
export function HomeFilm({ locale, labels }: HomeFilmProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [active, setActive] = useState<FilmChapterId | null>(null)
  const [salonLinkFocused, setSalonLinkFocused] = useState(false)
  // The chapter of the salon shows the way to the page of the salon in the
  // same line of the caption bar. The link stays there while it holds the
  // focus, even when the film has moved on to another chapter.
  const salonChapter = active === 'salon' || salonLinkFocused
  // The server cannot show the row: it would be a row of buttons that do
  // nothing yet. The client shows it as soon as the page is alive.
  const alive = useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  )

  /** Moves the film to a chapter and lets it play from there. */
  function goToChapter(id: FilmChapterId) {
    const video = videoRef.current

    if (!video) return

    video.currentTime = CHAPTER_STARTS[id]

    if (active !== id) setActive(id)

    // The browser may refuse to play without a gesture or after a pause:
    // the native controls stay there, so the visitor can start it again.
    const started = video.play()

    if (started) {
      started.catch(() => undefined)
    }
  }

  /** Follows the film and marks the chapter that is on the screen. */
  function followFilm() {
    const video = videoRef.current

    if (!video) return

    const next = chapterAt(video.currentTime)

    if (next !== active) setActive(next)
  }

  return (
    <figure className="lp-film">
      <div className="lp-film__head">
        <h2 className="lp-film__caption">
          <span className="lp-film__dot" aria-hidden="true" />
          <span>{labels.caption}</span>
        </h2>
        <div className="lp-film__meta">
          <p
            className="lp-film__duration"
            data-hidden={salonChapter ? 'true' : undefined}
            aria-hidden={salonChapter ? 'true' : undefined}
          >
            {labels.duration}
          </p>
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
        </div>
      </div>

      <div className="lp-film__frame">
        <video
          ref={videoRef}
          className="lp-film__video"
          src="/landing/pospay-tour.mp4"
          poster="/landing/pospay-tour.webp"
          preload="none"
          playsInline
          controls
          aria-label={labels.videoLabel}
          onTimeUpdate={followFilm}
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

      <div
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
              className="lp-film__chapter"
              data-variant="secondary"
              data-size="sm"
              aria-current={active === chapter.id ? 'true' : undefined}
              onClick={() => goToChapter(chapter.id)}
            >
              <Icon size={16} aria-hidden="true" />
              <span>{chapter.label}</span>
            </Button>
          )
        })}
      </div>
    </figure>
  )
}

export default HomeFilm
