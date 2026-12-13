import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { getDictionary } from '@/components/landing/i18n'
import { CHAPTER_STARTS, FILM_END, chapterAt, chapterProgress } from '../film-chapters'
import { Hero } from '../Hero'

describe('film chapters by second', () => {
  it.each([
    [0, 'restaurant'],
    [6.79, 'restaurant'],
    [6.8, 'laundry'],
    [14, 'salon'],
    [36.9, 'dealership'],
    [FILM_END, null],
    [41, null],
    [44.9, null],
  ])('lights %s s as %s', (seconds, expected) => {
    expect(chapterAt(seconds)).toBe(expected)
  })

  it('measures the progress inside a chapter, the last one ending at the film end', () => {
    expect(chapterProgress('laundry', CHAPTER_STARTS.laundry)).toBe(0)
    expect(chapterProgress('laundry', 9.4)).toBeCloseTo(0.5, 5)
    expect(chapterProgress('dealership', FILM_END)).toBe(1)
  })
})

describe.each(['ar', 'en'] as const)('Hero chips follow the film (%s)', (locale) => {
  const media = window.matchMedia
  const { film: labels } = getDictionary(locale)

  beforeEach(() => {
    window.matchMedia = (query) => ({ ...media(query), matches: query.includes('reduced-motion') })
  })

  afterEach(() => {
    window.matchMedia = media
  })

  function chips() {
    return within(screen.getByRole('group', { name: labels.chaptersLabel })).getAllByRole('button')
  }

  function playAt(video: HTMLVideoElement, seconds: number) {
    act(() => {
      video.currentTime = seconds
      fireEvent.timeUpdate(video)
    })
  }

  it('lights the chip of the chapter on the screen, with the earlier ones past', () => {
    render(<Hero locale={locale} />)
    const video = document.querySelector('video')!

    playAt(video, 14)

    const states = chips().map((chip) => chip.getAttribute('data-state'))
    expect(states).toEqual(['past', 'past', 'active', 'upcoming', 'upcoming', 'upcoming', 'upcoming'])
    expect(chips()[2]).toHaveAttribute('aria-current', 'true')
    expect(chips()[2].style.getPropertyValue('--p')).toBe('0.400')
  })

  it('lights nothing from the end of the last chapter to the end of the loop', () => {
    render(<Hero locale={locale} />)
    const video = document.querySelector('video')!

    for (const seconds of [37, 41, 44.9]) {
      playAt(video, seconds)
      expect(chips().filter((chip) => chip.hasAttribute('aria-current'))).toHaveLength(0)
      expect(chips().every((chip) => chip.getAttribute('data-state') === 'past')).toBe(true)
    }
  })

  it('seeks to the chapter and plays when a chip is clicked, also with reduced motion', () => {
    const play = jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    try {
      render(<Hero locale={locale} />)
      const video = document.querySelector('video')!

      fireEvent.click(chips()[4])

      expect(video.currentTime).toBe(CHAPTER_STARTS.supermarket)
      expect(chips()[4]).toHaveAttribute('aria-current', 'true')
      expect(play).toHaveBeenCalledTimes(1)
    } finally {
      play.mockRestore()
    }
  })

  it('plays once with sound, and falls back to muted with a pill when the browser refuses', async () => {
    window.matchMedia = media
    const play = jest
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockRejectedValueOnce(new DOMException('Blocked', 'NotAllowedError'))
      .mockResolvedValue(undefined)
    try {
      render(<Hero locale={locale} />)
      const video = document.querySelector('video')!

      await waitFor(() => expect(play).toHaveBeenCalledTimes(2))
      expect(video).not.toHaveAttribute('loop')
      expect(video.muted).toBe(true)
      const pill = await screen.findByRole('button', { name: labels.controls.soundOn })

      fireEvent.click(pill)

      expect(video.muted).toBe(false)
      expect(screen.queryByRole('button', { name: labels.controls.soundOn })).not.toBeInTheDocument()
    } finally {
      play.mockRestore()
    }
  })

  it('turns the sound on at the first touch or key anywhere, while the film plays muted', async () => {
    window.matchMedia = media
    const play = jest
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockRejectedValueOnce(new DOMException('Blocked', 'NotAllowedError'))
      .mockResolvedValue(undefined)
    try {
      render(<Hero locale={locale} />)
      const video = document.querySelector('video')!

      await waitFor(() => expect(video.muted).toBe(true))
      act(() => {
        fireEvent.play(video)
      })

      fireEvent.pointerDown(document.body)

      expect(video.muted).toBe(false)
    } finally {
      play.mockRestore()
    }
  })

  it('never turns the sound on again by a gesture after the visitor muted by hand', async () => {
    window.matchMedia = media
    const play = jest
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockRejectedValueOnce(new DOMException('Blocked', 'NotAllowedError'))
      .mockResolvedValue(undefined)
    try {
      render(<Hero locale={locale} />)
      const video = document.querySelector('video')!

      await waitFor(() => expect(video.muted).toBe(true))
      act(() => {
        fireEvent.play(video)
      })
      // unmute with the button, then mute with the same button
      fireEvent.click(screen.getByRole('button', { name: labels.controls.mute }))
      expect(video.muted).toBe(false)
      fireEvent.click(screen.getByRole('button', { name: labels.controls.mute }))
      expect(video.muted).toBe(true)

      fireEvent.pointerDown(document.body)
      fireEvent.keyDown(document.body, { key: 'a' })

      expect(video.muted).toBe(true)
    } finally {
      play.mockRestore()
    }
  })

  it('stops on the last frame after the end: replay button, no chip lit, no sound pill', () => {
    const play = jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    try {
      render(<Hero locale={locale} />)
      const video = document.querySelector('video')!

      act(() => {
        video.currentTime = 44.9
        fireEvent.ended(video)
      })

      expect(screen.getByRole('button', { name: labels.controls.replay })).toBeInTheDocument()
      expect(chips().filter((chip) => chip.hasAttribute('aria-current'))).toHaveLength(0)
      expect(screen.queryByRole('button', { name: labels.controls.soundOn })).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: labels.controls.replay }))

      expect(play).toHaveBeenCalled()
    } finally {
      play.mockRestore()
    }
  })

  it('does not start the film by itself when the visitor asked for less motion', () => {
    const play = jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    try {
      render(<Hero locale={locale} />)
      expect(play).not.toHaveBeenCalled()
    } finally {
      play.mockRestore()
    }
  })
})
