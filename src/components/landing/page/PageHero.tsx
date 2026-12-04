import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { Reveal } from '@/components/landing/motion/Reveal'
import { Band } from './Band'

interface PageHeroProps {
  eyebrow: string
  title: string
  lead: ReactNode
  /** The buttons under the lead. */
  actions?: ReactNode
  /** The picture beside the copy. */
  image?: ReactNode
}

/**
 * The first band of a page.
 *
 * The eyebrow, the title, the lead and, when the page has them, the buttons
 * and the picture. The copy is never wider than a comfortable line, so the
 * page reads the same on a phone and on a desktop.
 */
export function PageHero({ eyebrow, title, lead, actions, image }: PageHeroProps) {
  return (
    <Band tone="paper">
      <div className={cn('lp-page-hero', image && 'lp-page-hero--split')}>
        <div className="lp-page-hero__copy">
          <Reveal>
            <p className="lp-eyebrow lp-hero__eyebrow">{eyebrow}</p>
          </Reveal>

          <h1 className="lp-display lp-hero__headline">{title}</h1>

          <Reveal>
            <p className="lp-lead lp-hero__lead">{lead}</p>
          </Reveal>

          {actions ? (
            <Reveal>
              <div className="lp-hero__actions">{actions}</div>
            </Reveal>
          ) : null}
        </div>

        {image ? <div className="lp-page-hero__visual">{image}</div> : null}
      </div>
    </Band>
  )
}

export default PageHero
