import type { MarketingPreviewLabels } from '@/components/landing/i18n/types'

/** The gift card the screen shows. */
const GIFT = {
  number: '4821-7710-3390-1157',
  balance: '25.000',
  expires: '2027-03-31',
}

/** The points of every customer on the screen. */
const POINTS = ['2,480', '860', '3,120']

/** The tier of every customer on the screen. */
const TIERS = [2, 0, 1]

/**
 * Loyalty, gift cards and the customer record.
 *
 * The points are written on the sale that just happened, and the customer
 * record keeps what the business knows about the person who bought.
 */
export function MarketingPreview({ labels }: { labels: MarketingPreviewLabels }) {
  return (
    <div className="lp-marketing">
      <div className="lp-marketing__cards">
        <section className="lp-loyalty">
          <p className="lp-loyalty__label">{labels.loyaltyTitle}</p>
          <p className="lp-loyalty__member">
            {labels.memberLabel}: {labels.members[0]}
          </p>
          <p className="lp-loyalty__points">
            <bdi dir="ltr">{POINTS[0]}</bdi>
            <span className="lp-loyalty__points-label">{labels.pointsLabel}</span>
          </p>
          <p className="lp-loyalty__tier">
            {labels.tierLabel}: {labels.tiers[2]}
          </p>
        </section>

        <section className="lp-gift">
          <p className="lp-preview__title">{labels.giftTitle}</p>

          <div className="lp-gift__card">
            <p className="lp-gift__label">{labels.cardLabel}</p>
            <p className="lp-gift__number">
              <bdi dir="ltr">{GIFT.number}</bdi>
            </p>
            <p className="lp-gift__balance">
              <bdi dir="ltr">{GIFT.balance} KWD</bdi>
              <span>{labels.balanceLabel}</span>
            </p>
            <p className="lp-gift__expiry">
              {labels.expiryLabel}: <bdi dir="ltr">{GIFT.expires}</bdi>
            </p>
          </div>
        </section>
      </div>

      <section className="lp-marketing__records">
        <h3 className="lp-preview__title">{labels.customersTitle}</h3>

        <ul className="lp-customers">
          {labels.members.map((member, index) => (
            <li key={member} className="lp-customers__row">
              <span className="lp-customers__name">{member}</span>
              <span className="lp-customers__tier">{labels.tiers[TIERS[index]]}</span>
              <span className="lp-customers__points">
                <bdi dir="ltr">{POINTS[index]}</bdi> {labels.pointsLabel}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}

export default MarketingPreview
