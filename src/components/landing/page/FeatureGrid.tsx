import type { ReactNode } from 'react'
import { Reveal, RevealGroup } from '@/components/landing/motion/Reveal'

export interface FeatureGridItem {
  /** The icon of the card; it is decorative, so it is hidden from readers. */
  icon: ReactNode
  title: string
  text: string
}

/**
 * Cards of an icon, a title and a sentence.
 *
 * The columns follow the width of the grid itself, not the width of the
 * window, so the same grid lays out one, two or three columns wherever it is
 * placed.
 */
export function FeatureGrid({ items }: { items: FeatureGridItem[] }) {
  return (
    <div className="lp-features">
      <RevealGroup className="lp-features__grid">
        {items.map((item) => (
          <Reveal key={item.title} className="lp-card lp-feature">
            <span className="lp-feature__icon" aria-hidden="true">
              {item.icon}
            </span>
            <h3 className="lp-feature__title">{item.title}</h3>
            <p className="lp-section__lead">{item.text}</p>
          </Reveal>
        ))}
      </RevealGroup>
    </div>
  )
}

export default FeatureGrid
