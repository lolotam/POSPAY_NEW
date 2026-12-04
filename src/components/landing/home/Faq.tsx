import { getDictionary } from '@/components/landing/i18n'
import type { LandingLocale } from '@/components/landing/i18n/types'
import { Reveal } from '@/components/landing/motion/Reveal'
import { FaqList } from '@/components/landing/page/FaqList'

/**
 * The band that answers the questions worth asking.
 *
 * The answers follow the offer and the tenancy of the product: the first
 * month, what happens after it, several companies under one account, the
 * currencies, the kinds of business and the data of each company.
 */
export function Faq({ locale }: { locale: LandingLocale }) {
  const dictionary = getDictionary(locale)

  return (
    <section className="lp-band lp-band--paper-2">
      <div className="lp-inner">
        <Reveal>
          <h2 className="lp-h2">{dictionary.faq.title}</h2>
        </Reveal>

        <Reveal>
          <p className="lp-lead lp-section__lead">{dictionary.faq.lead}</p>
        </Reveal>

        <FaqList items={dictionary.faq.items} />
      </div>
    </section>
  )
}

export default Faq
