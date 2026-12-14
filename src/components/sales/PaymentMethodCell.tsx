'use client'

import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip'

export interface PaymentMethodCellProps {
  /** The method the header of the invoice carries. */
  headerMethod: string
  /**
   * The distinct methods the invoice really received, when the server
   * answered them. A sale that carries none (old data, paid before the
   * tenders existed) falls back to the method of its header.
   *
   * A return carries the tenders its refund was paid back with, read from
   * the refund rows of the return (fix round 3, P1-3): a refund that went
   * to the store credit of the customer is one of them, and a return that
   * paid nothing back carries none.
   */
  methods?: string[] | null
  /** The label of every method, by its code. */
  labels: Record<string, string>
  /** The label of an invoice that was paid with more than one method. */
  splitLabel: string
}

/**
 * The tone of the badge of a method.
 *
 * The cash is the money of the drawer, the credit of the customer is not, and
 * every other way of paying is a way of paying.
 */
function toneOf(method: string): string {
  if (method === 'cash') return 'bg-pp-success-soft text-pp-success'
  if (method === 'credit') return 'bg-pp-accent-soft text-pp-accent'
  return 'bg-pp-info-soft text-pp-primary'
}

/** The methods of an invoice, without a repeat and in the order of the tenders. */
function distinctMethods(methods: readonly string[] | null | undefined): string[] {
  const seen: string[] = []
  for (const method of methods ?? []) {
    if (!method || seen.includes(method)) continue
    seen.push(method)
  }
  return seen
}

/**
 * The method of an invoice, as the list of the sales shows it
 * (fix round 2, R20).
 *
 * The header of a sale carries ONE method, so an invoice that was settled with
 * several tenders (3.000 in cash and 2.000 on a card) says only the first one.
 * This cell shows the methods that were really received:
 *
 * - one method: the label of that method, exactly as the cell of today;
 * - two or more methods: the label of a split, and the methods themselves
 *   under it, so the row stays compact and the cashier still reads what the
 *   money was;
 * - no payment row at all (old data): the method of the header, the way the
 *   cell of today reads it;
 * - a return: the tenders its refund was paid back with (fix round 3, P1-3),
 *   read from the refund rows of the return. A return that paid nothing back
 *   has no tender, and the cell reads the method of its header.
 *
 * The badge is a span and not a button: every button of a phone screen is
 * given a height of 44 pixels, and a badge of that height would break the row
 * of the invoice on a width of 390 pixels. The tip of the ui-sdk rides on the
 * badge itself, so the pointer that rests on it names the methods, and the
 * methods are written under the badge for a screen of touch, which has no
 * hover at all.
 */
export function PaymentMethodCell({
  headerMethod,
  methods,
  labels,
  splitLabel,
}: PaymentMethodCellProps) {
  // The methods the money really came in (a sale) or really went back (a
  // return). A sale that carries no payment row (old data) and a return that
  // paid nothing back fall back to the method of the header.
  const received = distinctMethods(methods)
  const shown = received.length > 0 ? received : [headerMethod]
  const split = shown.length > 1

  const labelOf = (method: string) => labels[method] || method
  const methodsText = shown.map(labelOf).join(' + ')
  const badgeClass = `px-2 py-0.5 rounded-full text-xs ${toneOf(split ? 'split' : shown[0])}`

  return (
    <div className="text-sm mt-1">
      {split ? (
        <>
          <Tooltip toggleable>
            <TooltipTrigger
              render={<span className={badgeClass} />}
              onClick={(event) => {
                // The press stays inside the badge: the row of the invoice
                // opens and closes on a press anywhere on it, and the badge
                // is not the row.
                event.stopPropagation()
              }}
            >
              {splitLabel}
            </TooltipTrigger>
            <TooltipContent>{methodsText}</TooltipContent>
          </Tooltip>
          {/* The methods are written under the badge, so a screen of touch,
              which has no hover, reads them too. The line is small and it is
              cut when it does not fit, so the row never breaks. */}
          <div className="text-xs text-pp-fg-muted mt-0.5 max-w-[10rem] truncate">
            {methodsText}
          </div>
        </>
      ) : (
        <span className={badgeClass}>{labelOf(shown[0])}</span>
      )}
    </div>
  )
}

export default PaymentMethodCell
