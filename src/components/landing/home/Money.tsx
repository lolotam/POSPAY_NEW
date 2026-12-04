import type { CSSProperties } from 'react'
import { formatAmount, formatFils } from '@/components/landing/format'
import { getDictionary } from '@/components/landing/i18n'
import type { LandingLocale } from '@/components/landing/i18n/types'
import { CountUp } from '@/components/landing/motion/CountUp'
import { Reveal } from '@/components/landing/motion/Reveal'
import { currencyDecimals } from '@/lib/money/currencies'

/**
 * The band that shows the money of the Gulf.
 *
 * The receipt is the proof: its lines add up to the amount that counts up,
 * and both are counted in fils, so the three decimals are exact.
 */
export function Money({ locale }: { locale: LandingLocale }) {
  const dictionary = getDictionary(locale)

  const lines = dictionary.money.receipt.map((line) => ({
    ...line,
    amountFils: line.qty * line.unitFils,
  }))

  const totalFils = lines.reduce((sum, line) => sum + line.amountFils, 0)

  return (
    <section className="lp-band lp-band--cool">
      <div className="lp-inner">
        <Reveal>
          <h2 className="lp-h2">{dictionary.money.title}</h2>
        </Reveal>

        <Reveal>
          <p className="lp-lead lp-section__lead">{dictionary.money.lead}</p>
        </Reveal>

        <div className="lp-money">
          <div>
            <p className="lp-eyebrow">{dictionary.money.amountLabel}</p>
            <p className="lp-money__amount">
              <CountUp value={totalFils} />
              <span className="lp-money__currency">{dictionary.money.currencyLabel}</span>
            </p>

            <p className="lp-footer__title lp-currencies__title">
              {dictionary.money.currenciesTitle}
            </p>
            <div className="lp-currencies">
              {dictionary.money.currencies.map((currency) => (
                <span key={currency.code} className="lp-chip">
                  <bdi dir="ltr">{currency.code}</bdi>
                  <span>{currency.name}</span>
                  <span className="lp-chip__decimals">
                    {currencyDecimals(currency.code)} {dictionary.money.decimalsWord}
                  </span>
                </span>
              ))}
            </div>
          </div>

          <Reveal>
            <div className="lp-card lp-receipt">
              <p className="lp-footer__title">{dictionary.money.receiptTitle}</p>
              {lines.map((line, index) => (
                <div
                  key={line.label}
                  className="lp-receipt__item"
                  style={{ '--lp-i': index } as CSSProperties}
                >
                  <span>
                    {line.label} × {line.qty}
                  </span>
                  <span className="lp-num">{formatFils(line.amountFils)}</span>
                </div>
              ))}
              <div className="lp-receipt__total">
                <span>{dictionary.money.totalLabel}</span>
                <span className="lp-num">
                  {formatAmount(totalFils, dictionary.money.currencyLabel)}
                </span>
              </div>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  )
}

export default Money
