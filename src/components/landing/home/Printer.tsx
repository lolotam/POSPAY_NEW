import Image from 'next/image'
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
  /** The departments the slip prints under the total, in the language of the page. */
  printedLabels?: string[]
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
 *
 * The shadow of the machine on the counter is drawn by the stylesheet, on
 * the wood under its feet.
 */
export function Printer({
  companyName,
  title,
  totalLabel,
  total,
  label,
  printedLabels = [],
}: PrinterProps) {
  return (
    <figure className="lp-printer" aria-label={label}>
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
          printedLabels={printedLabels}
        />
      </div>
    </figure>
  )
}

export default Printer
