import Image from 'next/image'
import { ChartNoAxesCombined, Store, UsersRound } from 'lucide-react'
import { ReceiptCard } from './ReceiptCard'

interface PrinterProps {
  /** The name of the company printed at the top of the slip. */
  companyName: string
  /** The line under the name: what the slip is. */
  title: string
  /** The label of the total line. */
  totalLabel: string
  /** The total, already written the way the currency is written. */
  total: string
  /** The accessible name of the figure. */
  label: string
}

/**
 * The printer of the hero, with the slip that comes out of it.
 *
 * The picture is the cutout of the machine, 1024 by 688 pixels, and the slip
 * is DOM placed over the black slot of that picture. The lower edge of the
 * paper sits inside the slot and the stage cuts everything under that line,
 * so the paper looks like it is standing in the machine.
 *
 * The room above the machine is reserved in the stylesheet, because the slip
 * is taller than the picture and has to rise out of the slot.
 */
export function Printer({
  companyName,
  title,
  totalLabel,
  total,
  label,
}: PrinterProps) {
  return (
    <figure className="lp-printer" aria-label={label}>
      <span className="lp-printer__glow" aria-hidden="true">
        <span className="lp-printer__sun" />
        <span className="lp-printer__orbit">
          <span className="lp-printer__medallion lp-printer__medallion--one">
            <Store aria-hidden="true" />
          </span>
          <span className="lp-printer__medallion lp-printer__medallion--two">
            <UsersRound aria-hidden="true" />
          </span>
          <span className="lp-printer__medallion lp-printer__medallion--three">
            <ChartNoAxesCombined aria-hidden="true" />
          </span>
        </span>
        <span className="lp-printer__ticks" />
      </span>

      <Image
        className="lp-printer__image"
        src="/landing/pospay-printer.webp"
        width={1024}
        height={688}
        alt=""
        unoptimized
        loading="eager"
        fetchPriority="high"
      />

      <div className="lp-printer__stage">
        <ReceiptCard
          className="lp-printer__paper"
          companyName={companyName}
          title={title}
          totalLabel={totalLabel}
          total={total}
        />
      </div>
    </figure>
  )
}

export default Printer
