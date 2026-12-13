'use client'

import { Button } from '@ui-sdk/react/button'
import { Pause, Play, RotateCcw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { LandingLocale } from '@/components/landing/i18n/types'
import { getSalonCopy } from './salon.copy'

/**
 * The frame the scene rests on when it ends: a still worth looking at.
 *
 * The clip is five seconds long. When it finishes, the picture stays on a
 * frame of the salon instead of the last frame of the file, and the replay
 * starts the clip again from its first frame.
 */
const STILL_FRAME = 2.15

/**
 * The first band of the salon page.
 *
 * The scene of the salon runs behind the words, and the copy stands on the
 * dark side of the frame: in Arabic the words are on the right and the scene
 * on the left, and in English the other way round, so the two languages read
 * the way they are written.
 *
 * The scene plays itself once, and only when it is on the screen. A visitor
 * who asked for less motion never gets it started on its own, and a visitor
 * who asks for less motion while it plays gets it stopped at once. The
 * poster of the scene stays as the picture of the band.
 *
 * There is one control in the corner, and it says what it does: play the
 * scene, pause it, or replay it once it has ended.
 */
export function SalonHero({ locale }: { locale: LandingLocale }) {
  const copy = getSalonCopy(locale).hero
  const videoRef = useRef<HTMLVideoElement>(null)
  const autoplayedRef = useRef(false)
  const [playing, setPlaying] = useState(false)
  const [ended, setEnded] = useState(false)
  const [reduced, setReduced] = useState<boolean | null>(null)

  // The answer to "may this visitor have motion" is read once, and then kept
  // in step with the system. A browser without the query keeps the scene.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => setReduced(motion.matches)

    sync()

    if (typeof motion.addEventListener === 'function') {
      motion.addEventListener('change', sync)

      return () => motion.removeEventListener('change', sync)
    }

    motion.addListener(sync)

    return () => motion.removeListener(sync)
  }, [])

  // A visitor who turns reduced motion on while the scene plays gets it
  // stopped at once. A scene started by hand afterwards is left alone.
  useEffect(() => {
    if (reduced !== true) return

    const video = videoRef.current
    if (!video || video.paused) return

    video.pause()
  }, [reduced])

  // The scene starts once, when it is on the screen, and never for a visitor
  // who asked for less motion.
  useEffect(() => {
    const video = videoRef.current
    if (!video || reduced !== false) return
    if (autoplayedRef.current) return
    if (typeof IntersectionObserver === 'undefined') return

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          observer.disconnect()
          autoplayedRef.current = true
          void video.play().catch(() => setPlaying(false))
        }
      },
      { threshold: 0.4 }
    )

    observer.observe(video)

    return () => observer.disconnect()
  }, [reduced])

  const play = useCallback(() => {
    const video = videoRef.current
    if (!video) return

    if (video.ended) {
      video.currentTime = 0
      setEnded(false)
    }

    void video.play().catch(() => setPlaying(false))
  }, [])

  const replay = useCallback(() => {
    const video = videoRef.current
    if (!video) return

    setEnded(false)
    video.currentTime = 0

    void video.play().catch(() => setPlaying(false))
  }, [])

  const toggle = useCallback(() => {
    const video = videoRef.current
    if (!video) return

    if (video.paused) {
      play()
      return
    }

    video.pause()
    setEnded(false)
  }, [play])

  const onEnded = useCallback(() => {
    setEnded(true)
    setPlaying(false)

    const video = videoRef.current
    if (!video) return

    // The scene rests on a still of the salon, and the replay starts it
    // again from the first frame.
    try {
      video.currentTime = STILL_FRAME
    } catch {
      // A browser that refuses the seek keeps the poster of the scene.
    }
  }, [])

  return (
    <section className="lp-salon-hero" data-sc-act="flow">
      <div className="lp-salon-hero__media">
        <video
          ref={videoRef}
          className="lp-salon-hero__film"
          src="/landing/salon-studio.mp4"
          poster="/landing/salon-studio.webp"
          muted
          playsInline
          preload="metadata"
          aria-label={copy.videoLabel}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={onEnded}
        />
      </div>

      <div className="lp-salon-hero__scrim" aria-hidden="true" />

      <div className="lp-salon-hero__inner lp-inner">
        <p className="lp-salon-kicker">{copy.eyebrow}</p>

        <h1 className="lp-salon-hero__title">
          <span className="lp-salon-hero__line">{copy.headlineFirst}</span>
          <span className="lp-salon-hero__line lp-salon-hero__line--peach">
            {copy.headlineSecond}
          </span>
        </h1>

        <p className="lp-salon-hero__lead">{copy.lead}</p>

        <Button data-variant="accent" data-size="lg" render={<a href="#salon-calculator" />}>
          <span>{copy.cta}</span>
        </Button>
      </div>

      <div className="lp-salon-hero__controls">
        {ended ? (
          <Button
            data-variant="ghost"
            data-size="sm"
            onClick={replay}
            aria-label={copy.replay}
            className="lp-salon-hero__control"
            data-state="replay"
          >
            <RotateCcw size={16} aria-hidden="true" />
            <span>{copy.replay}</span>
          </Button>
        ) : (
          <Button
            data-variant="ghost"
            data-size="sm"
            onClick={toggle}
            aria-label={playing ? copy.pause : copy.play}
            className="lp-salon-hero__control"
            data-state={playing ? 'pause' : 'play'}
          >
            {playing ? (
              <Pause size={16} aria-hidden="true" />
            ) : (
              <Play size={16} aria-hidden="true" />
            )}
            <span>{playing ? copy.pause : copy.play}</span>
          </Button>
        )}

        <span className="lp-salon-hero__note">{copy.filmNote}</span>
      </div>
    </section>
  )
}

export default SalonHero
