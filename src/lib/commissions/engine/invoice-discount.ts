/**
 * One invoice line as the invoice discount allocation sees it: the identity of the
 * line and its net in minor units.
 */
export interface InvoiceDiscountLine {
  readonly lineId: string;
  readonly netMinor: bigint;
}

/**
 * Allocates an invoice level discount to the lines in proportion to their net,
 * before the commission is computed (owner decision).
 *
 * The proportional shares are floored and the remaining minor units are handed out by the
 * largest remainder, so the allocated amounts add up to the invoice discount
 * exactly. A tie on the remainder is broken by the input order. A line with a zero
 * or a negative net receives nothing, because it cannot carry a share of the
 * proportion.
 *
 * @param lines The lines of the invoice with their nets in minor units; the line identities must be unique
 * @param invoiceDiscountMinor The invoice level discount in minor units, not negative and not above the total net
 * @returns The allocated discount of every line in minor units, keyed by the line identity
 * @throws {RangeError} When the discount is negative or above the total net of the lines
 */
export function allocateInvoiceDiscount(
  lines: readonly InvoiceDiscountLine[],
  invoiceDiscountMinor: bigint,
): Map<string, bigint> {
  const zero = BigInt(0);
  const one = BigInt(1);
  if (invoiceDiscountMinor < zero) {
    throw new RangeError('Invoice discount must not be negative');
  }
  const totalNet = lines.reduce(
    (sum, line) => (line.netMinor > zero ? sum + line.netMinor : sum),
    zero,
  );
  if (invoiceDiscountMinor > totalNet) {
    throw new RangeError('Invoice discount cannot exceed the total net of the lines');
  }
  const allocation = new Map<string, bigint>();
  if (totalNet === zero) {
    for (const line of lines) allocation.set(line.lineId, zero);
    return allocation;
  }
  const remainders: { lineId: string; remainder: bigint; order: number }[] = [];
  let allocated = zero;
  for (const [order, line] of lines.entries()) {
    if (line.netMinor <= zero) {
      allocation.set(line.lineId, zero);
      continue;
    }
    const numerator = invoiceDiscountMinor * line.netMinor;
    const share = numerator / totalNet;
    allocation.set(line.lineId, share);
    allocated += share;
    remainders.push({ lineId: line.lineId, remainder: numerator % totalNet, order });
  }
  let remaining = invoiceDiscountMinor - allocated;
  remainders.sort((left, right) => {
    if (left.remainder !== right.remainder) return left.remainder > right.remainder ? -1 : 1;
    return left.order - right.order;
  });
  for (const entry of remainders) {
    if (remaining === zero) break;
    allocation.set(entry.lineId, (allocation.get(entry.lineId) ?? zero) + one);
    remaining -= one;
  }
  return allocation;
}
