import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'

interface ReceiptCardProps {
  /** The name of the company, printed at the top of the slip. */
  companyName: string
  /** The small line under the name: what the slip is. */
  title: string
  /** The label of the total line. */
  totalLabel: string
  /** The total, already written the way the currency is written. */
  total: string
  /** The departments the slip prints under the total, in the language of the page. */
  printedLabels?: string[]
  className?: string
}

/**
 * The slip of paper that comes out of the printer.
 *
 * It is DOM, not picture, so the amount stays readable and stays in the
 * language of the page. The paper is white and the ink is dark in both
 * colour schemes: a receipt does not change with the theme.
 *
 * Under the total the slip prints the departments of the till, one line
 * each, and the barcode of the sale. Those lines come out of the slot while
 * the chapter scrolls, so they sit under the line of the slot until the slip
 * has fed enough.
 */
export function ReceiptCard({
  companyName,
  title,
  totalLabel,
  total,
  printedLabels = [],
  className,
}: ReceiptCardProps) {
  return (
    <div className={cn('lp-slip', className)}>
      <span className="lp-slip__perf" aria-hidden="true" />

      <p className="lp-slip__company">{companyName}</p>
      <p className="lp-slip__kind">{title}</p>

      <div className="lp-slip__rule" aria-hidden="true" />

      <div className="lp-slip__total">
        <span>{totalLabel}</span>
        <bdi className="lp-slip__amount" dir="ltr">
          {total}
        </bdi>
      </div>

      {printedLabels.length > 0 ? (
        <ul className="lp-slip__rows">
          {printedLabels.map((label) => (
            <li key={label} className="lp-slip__row">
              <Check aria-hidden="true" className="lp-slip__tick" />
              <span>{label}</span>
            </li>
          ))}
        </ul>
      ) : null}

      <span className="lp-slip__barcode" aria-hidden="true" />
    </div>
  )
}

export default ReceiptCard
