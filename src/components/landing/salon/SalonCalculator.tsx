'use client'

import { Button } from '@ui-sdk/react/button'
import { Switch, SwitchThumb } from '@ui-sdk/react/switch'
import { Equal, Info, RotateCcw, ShoppingBag } from 'lucide-react'
import type { CSSProperties } from 'react'
import type { LandingLocale } from '@/components/landing/i18n/types'
import { getSalonCopy, type SalonCopy } from './salon.copy'
import { useSalonSplit } from './SalonSplit'
import {
  formatFils,
  RATE_MAX,
  RATE_MIN,
  RATE_STEP,
  SERVICE_PRICES_FILS,
  SHARE_MAX,
  SHARE_MIN,
  SHARE_STEP,
  type SalonStaffResult,
} from './salon.math'

/** The commission rates the demo offers, in percent. */
const RATES: number[] = Array.from(
  { length: (RATE_MAX - RATE_MIN) / RATE_STEP + 1 },
  (_unused, index) => RATE_MIN + index * RATE_STEP
)

/**
 * The split of one service on the till of a salon.
 *
 * The page shows what happens when two stylists share one service: the price
 * of the service, the share of each of them, the rate of each of them, and
 * what the invoice and the two commissions come to. The arithmetic lives in
 * `salon.math.ts` and works in whole fils, so nothing here rounds a float.
 *
 * This is a demonstration of the rule, not a promise of the product: the
 * percentages are examples, and the note under the controls says so.
 */
export function SalonCalculator({ locale }: { locale: LandingLocale }) {
  const copy = getSalonCopy(locale).calculator
  const receipt = copy.receipt

  const {
    serviceFils,
    salmaShare,
    salmaRate,
    nouraRate,
    includeShampoo,
    returned,
    result,
    setServiceFils,
    setSalmaShare,
    setSalmaRate,
    setNouraRate,
    setIncludeShampoo,
    setReturned,
  } = useSalonSplit()

  const reason = returned
    ? result.productFils > 0
      ? receipt.refundReasonProduct
      : receipt.refundReason
    : result.productFils > 0
      ? receipt.saleReasonProduct
      : receipt.saleReason

  return (
    <div className="lp-salon-calculator">
      <div className="lp-salon-calculator__controls">
        <div className="lp-salon-field">
          <p className="lp-salon-field__label" id="lp-salon-price-label">
            {copy.priceLabel}
            <span className="lp-salon-field__unit">{copy.priceUnit}</span>
          </p>

          <div
            className="lp-salon-choices"
            role="group"
            aria-labelledby="lp-salon-price-label"
          >
            {SERVICE_PRICES_FILS.map((price) => (
              <Button
                key={price}
                type="button"
                data-variant="secondary"
                data-size="sm"
                aria-pressed={price === serviceFils}
                onClick={() => setServiceFils(price)}
                className="lp-salon-choice"
              >
                <bdi className="lp-num">{formatFils(price)}</bdi>
              </Button>
            ))}
          </div>
        </div>

        <div className="lp-salon-rates">
          <label className="lp-salon-rate">
            <span className="lp-salon-rate__label">{copy.rateSalma}</span>
            <select
              dir="ltr"
              value={salmaRate}
              onChange={(event) => setSalmaRate(Number(event.target.value))}
            >
              {RATES.map((rate) => (
                <option key={rate} value={rate}>
                  {rate}%
                </option>
              ))}
            </select>
          </label>

          <label className="lp-salon-rate">
            <span className="lp-salon-rate__label">{copy.rateNoura}</span>
            <select
              dir="ltr"
              value={nouraRate}
              onChange={(event) => setNouraRate(Number(event.target.value))}
            >
              {RATES.map((rate) => (
                <option key={rate} value={rate}>
                  {rate}%
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="lp-salon-shares">
          <div className="lp-salon-shares__names">
            <span className="lp-salon-share">
              <span
                className="lp-salon-share__initial lp-salon-share__initial--rose"
                aria-hidden="true"
              >
                {receipt.salma.charAt(0)}
              </span>
              {receipt.salma}
              <bdi className="lp-num">{result.salma.sharePercent}%</bdi>
            </span>

            <span className="lp-salon-share">
              <bdi className="lp-num">{result.noura.sharePercent}%</bdi>
              {receipt.noura}
              <span
                className="lp-salon-share__initial lp-salon-share__initial--mint"
                aria-hidden="true"
              >
                {receipt.noura.charAt(0)}
              </span>
            </span>
          </div>

          <input
            type="range"
            className="lp-salon-range"
            min={SHARE_MIN}
            max={SHARE_MAX}
            step={SHARE_STEP}
            value={salmaShare}
            onChange={(event) => setSalmaShare(Number(event.target.value))}
            aria-label={copy.sliderLabel}
            aria-valuetext={
              receipt.salma +
              ' ' +
              result.salma.sharePercent +
              '%, ' +
              receipt.noura +
              ' ' +
              result.noura.sharePercent +
              '%'
            }
            style={
              {
                '--lp-salon-progress':
                  (salmaShare - SHARE_MIN) / (SHARE_MAX - SHARE_MIN),
              } as CSSProperties
            }
          />

          <div className="lp-salon-shares__actions">
            <span className="lp-salon-hint">{copy.sliderHint}</span>

            <Button
              type="button"
              data-variant="ghost"
              data-size="sm"
              onClick={() => setSalmaShare(50)}
              className="lp-salon-equal"
            >
              <Equal size={16} aria-hidden="true" />
              <span>{copy.equalSplit}</span>
            </Button>
          </div>
        </div>

        <div className="lp-salon-switches">
          <label className="lp-salon-switch" htmlFor="lp-salon-shampoo">
            <span className="lp-salon-switch__text" id="lp-salon-shampoo-label">
              <ShoppingBag size={16} aria-hidden="true" />
              {copy.shampoo}
            </span>

            <Switch
              id="lp-salon-shampoo"
              checked={includeShampoo}
              onCheckedChange={setIncludeShampoo}
              aria-labelledby="lp-salon-shampoo-label"
              className="lp-salon-switch__control"
            >
              <SwitchThumb />
            </Switch>
          </label>

          <label className="lp-salon-switch" htmlFor="lp-salon-returned">
            <span className="lp-salon-switch__text" id="lp-salon-returned-label">
              <RotateCcw size={16} aria-hidden="true" />
              {copy.returned}
            </span>

            <Switch
              id="lp-salon-returned"
              checked={returned}
              onCheckedChange={setReturned}
              aria-labelledby="lp-salon-returned-label"
              className="lp-salon-switch__control"
            >
              <SwitchThumb />
            </Switch>
          </label>
        </div>

        <div className="lp-salon-quick">
          <p className="lp-salon-quick__title">{copy.quickTitle}</p>

          <div className="lp-salon-quick__row">
            <div className="lp-salon-quick__cell">
              <span>{copy.quickSalma}</span>
              <bdi className="lp-num">{formatFils(result.salma.commissionFils)}</bdi>
            </div>

            <div className="lp-salon-quick__cell">
              <span>{copy.quickNoura}</span>
              <bdi className="lp-num">{formatFils(result.noura.commissionFils)}</bdi>
            </div>

            <div className="lp-salon-quick__cell lp-salon-quick__cell--total">
              <span>{copy.quickTotal}</span>
              <bdi className="lp-num">{formatFils(result.totalCommissionFils)}</bdi>
            </div>
          </div>
        </div>

        <p className="lp-salon-note">{copy.note}</p>
      </div>

      <div className="lp-salon-receipt-wrap">
        <article className="lp-salon-receipt">
          <header className="lp-salon-receipt__head">
            <h3 className="lp-salon-receipt__title">{receipt.title}</h3>
            <span className="lp-salon-receipt__state" data-refunded={returned}>
              {returned ? receipt.stateRefund : receipt.stateSale}
            </span>
          </header>

          <p className="lp-salon-receipt__subtitle">{receipt.subtitle}</p>

          <hr className="lp-salon-receipt__rule" />

          <div className="lp-salon-receipt__line">
            <span>{receipt.serviceLine}</span>
            <bdi className="lp-num">{formatFils(result.serviceFils)}</bdi>
          </div>

          {result.productFils > 0 ? (
            <div className="lp-salon-receipt__line">
              <span>{receipt.productLine}</span>
              <bdi className="lp-num">{formatFils(result.productFils)}</bdi>
            </div>
          ) : null}

          {returned ? (
            <div className="lp-salon-receipt__line lp-salon-receipt__line--minus">
              <span>{receipt.reversalLine}</span>
              <bdi className="lp-num">- {formatFils(result.reversalFils)}</bdi>
            </div>
          ) : null}

          <div
            className="lp-salon-receipt__line lp-salon-receipt__line--net"
            aria-live="polite"
          >
            <span>{receipt.netLine}</span>
            <bdi className="lp-num">{formatFils(result.invoiceFils)}</bdi>
          </div>

          <hr className="lp-salon-receipt__rule" />

          <p className="lp-salon-receipt__note">{receipt.commissionNote}</p>

          <StaffLine
            name={receipt.salma}
            staff={result.salma}
            returned={returned}
            copy={receipt}
          />
          <StaffLine
            name={receipt.noura}
            staff={result.noura}
            returned={returned}
            copy={receipt}
          />

          <div className="lp-salon-receipt__total" aria-live="polite">
            <span>{receipt.totalLine}</span>
            <strong className="lp-salon-receipt__amount">
              <bdi className="lp-num">{formatFils(result.totalCommissionFils)}</bdi>
              <span>{receipt.currency}</span>
            </strong>
          </div>

          <p className="lp-salon-receipt__why">
            <Info size={15} aria-hidden="true" />
            <span>{reason}</span>
          </p>
        </article>
      </div>
    </div>
  )
}

/**
 * One stylist of the receipt: what she earned, and the line that shows why.
 *
 * The line is the arithmetic of the rule: her share of the service and her
 * rate. When the service was returned, the line shows the commission of the
 * original sale and the reversal of it, side by side.
 */
function StaffLine({
  name,
  staff,
  returned,
  copy,
}: {
  name: string
  staff: SalonStaffResult
  returned: boolean
  copy: SalonCopy['calculator']['receipt']
}) {
  return (
    <>
      <div className="lp-salon-receipt__line lp-salon-receipt__line--staff">
        <b>{name}</b>
        <bdi className="lp-num">{formatFils(staff.commissionFils)}</bdi>
      </div>

      <p className="lp-salon-receipt__math">
        {returned ? (
          <>
            <span>{copy.originalWord} </span>
            <bdi className="lp-num">{formatFils(staff.originalCommissionFils)}</bdi>
            <span aria-hidden="true"> · </span>
            <span>{copy.reversalWord} </span>
            <bdi className="lp-num">- {formatFils(staff.originalCommissionFils)}</bdi>
          </>
        ) : (
          <>
            <span>{copy.shareWord} </span>
            <bdi className="lp-num">{formatFils(staff.shareFils)}</bdi>
            <span aria-hidden="true"> × </span>
            <span>{copy.rateWord} </span>
            <bdi className="lp-num">{staff.ratePercent}%</bdi>
          </>
        )}
      </p>
    </>
  )
}

export default SalonCalculator
