import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** The background of a band; the stylesheet owns the colours. */
export type BandTone = 'paper' | 'paper-2' | 'cool' | 'surface' | 'ink' | 'accent'

interface BandProps {
  tone: BandTone
  children: ReactNode
  className?: string
}

/**
 * One band of a page.
 *
 * Every page of the landing site is a stack of bands, and each band carries one
 * background from the stylesheet, so the rhythm of the home page is the rhythm
 * of every other page.
 */
export function Band({ tone, children, className }: BandProps) {
  return (
    <section className={cn('lp-band', `lp-band--${tone}`, className)}>
      <div className="lp-inner">{children}</div>
    </section>
  )
}

export default Band
