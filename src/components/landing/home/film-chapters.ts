import type { FilmChapterId } from '@/components/landing/i18n/types'

/** The second of the film in which each chapter begins. */
export const CHAPTER_STARTS: Record<FilmChapterId, number> = {
  restaurant: 0,
  laundry: 6.8,
  salon: 12,
  retail: 17,
  supermarket: 22,
  'auto-service': 27,
  dealership: 32,
}

/** The film ends here: after that (until the loop) no chapter is lit. */
export const FILM_END = 37

/** The chapters in the order of the film. */
export const CHAPTER_ORDER = Object.keys(CHAPTER_STARTS) as FilmChapterId[]

/** The chapter the film is showing at that second, or nothing after the end. */
export function chapterAt(seconds: number): FilmChapterId | null {
  if (seconds >= FILM_END) return null

  let current: FilmChapterId | null = null

  for (const id of CHAPTER_ORDER) {
    if (seconds >= CHAPTER_STARTS[id]) current = id
  }

  return current
}

/** How far the film is through one chapter, from 0 to 1. */
export function chapterProgress(id: FilmChapterId, seconds: number): number {
  const index = CHAPTER_ORDER.indexOf(id)
  const start = CHAPTER_STARTS[id]
  const end = index === CHAPTER_ORDER.length - 1 ? FILM_END : CHAPTER_STARTS[CHAPTER_ORDER[index + 1]]

  return Math.min(1, Math.max(0, (seconds - start) / (end - start)))
}

export type ChapterState = 'past' | 'active' | 'upcoming'

/** The state of a chip: the ones before the lit chapter are past. After the end all are past. */
export function chapterState(id: FilmChapterId, seconds: number): ChapterState {
  const active = chapterAt(seconds)

  if (active === null) return seconds >= FILM_END ? 'past' : 'upcoming'
  if (active === id) return 'active'

  return CHAPTER_ORDER.indexOf(id) < CHAPTER_ORDER.indexOf(active) ? 'past' : 'upcoming'
}
