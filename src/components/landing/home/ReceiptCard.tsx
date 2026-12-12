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
  className?: string
}

/**
 * The slip of paper that comes out of the printer.
 *
 * It is DOM, not a picture, so the amount stays readable and stays in the
 * language of the page. The paper is white and the ink is dark in both
 * colour schemes: a receipt does not change with the theme.
 */
export function ReceiptCard({
  companyName,
  title,
  totalLabel,
  total,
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

      <span className="lp-slip__barcode" aria-hidden="true" />
    </div>
  )
}

export default ReceiptCard
