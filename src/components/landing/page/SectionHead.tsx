import { Reveal } from '@/components/landing/motion/Reveal'

interface SectionHeadProps {
  title: string
  /** The sentence under the title; a section without one shows the title alone. */
  lead?: string
}

/**
 * The head of a section: the big title and the sentence that introduces it.
 */
export function SectionHead({ title, lead }: SectionHeadProps) {
  return (
    <div className="lp-section__head">
      <Reveal>
        <h2 className="lp-h2">{title}</h2>
      </Reveal>

      {lead ? (
        <Reveal>
          <p className="lp-lead lp-section__lead">{lead}</p>
        </Reveal>
      ) : null}
    </div>
  )
}

export default SectionHead
