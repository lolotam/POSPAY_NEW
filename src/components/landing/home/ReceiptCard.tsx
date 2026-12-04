interface ReceiptCardProps {
  title: string
  totalLabel: string
  /** The total, already written the way the currency is written. */
  total: string
  /** The lines above the total. */
  lines?: { label: string; value: string }[]
  className?: string
}

/**
 * The receipt of the hero.
 *
 * It is DOM, not a picture, so the amount stays readable and stays in the
 * language of the page.
 */
export function ReceiptCard({ title, totalLabel, total, lines = [], className }: ReceiptCardProps) {
  return (
    <div className={className}>
      <p className="lp-footer__title">{title}</p>
      {lines.map((line) => (
        <div key={line.label} className="lp-receipt__line">
          <span>{line.label}</span>
          <span className="lp-num">{line.value}</span>
        </div>
      ))}
      <div className="lp-receipt__total">
        <span>{totalLabel}</span>
        <span className="lp-num">{total}</span>
      </div>
    </div>
  )
}

export default ReceiptCard
