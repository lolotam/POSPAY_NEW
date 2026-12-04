import type { FeatureGroup } from '@/components/landing/i18n/types'
import { Reveal } from '@/components/landing/motion/Reveal'

/**
 * The feature groups of a page: a title, the sentence that introduces it and
 * the bullets it lists.
 */
export function FeatureGroups({ groups }: { groups: FeatureGroup[] }) {
  return (
    <div className="lp-groups">
      {groups.map((group) => (
        <Reveal key={group.title} className="lp-card lp-group">
          <h3 className="lp-group__title">{group.title}</h3>

          {group.text ? <p className="lp-section__lead">{group.text}</p> : null}

          <ul className="lp-group__features">
            {group.features.map((feature) => (
              <li key={feature} className="lp-claim">
                <span className="lp-claim__mark" aria-hidden="true" />
                <span>{feature}</span>
              </li>
            ))}
          </ul>
        </Reveal>
      ))}
    </div>
  )
}

export default FeatureGroups
