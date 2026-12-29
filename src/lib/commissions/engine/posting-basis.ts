/**
 * The posting arithmetic of station 4.5: what a line really earns on (section 1.4).
 *
 * The commission base of a line is not the line total the cashier sees. The invoice
 * discount is taken off the gross, the tax that is inside the price is taken out of
 * what is left, and the difference between the net before the discount and the net
 * after it (Dnet) is the discount that actually reaches the commission. The inclusive
 * tax is why the two differ: a discount of 11.000 on a line of 110.000 that includes
 * 10% takes 10.000 off the base and not 11.000.
 *
 * The steps, in order:
 *
 * 1. Gross weights. G(i) is the finalized line total after the line discount, before
 *    the invoice discount and before exclusive tax. The accepted stored invoice
 *    discount D is apportioned over the positive weights in the units of the receipt
 *    currency: every share is floored and the leftover units go to the largest
 *    remainder, ties by the persisted checkout ordinal.
 * 2. Net bases. The inclusive components are extracted from G(i) at the decimals of
 *    the currency; an exclusive component never reduces the net.
 * 3. Dnet. The same facts are applied to G(i) - d(i); Dnet is the sum of the
 *    differences of the two nets.
 * 4. Q1 allocation. N(i) and Dnet are converted exactly to integer thousandths and
 *    allocateInvoiceDiscount runs once, over all positive pre-discount net weights, in
 *    checkout ordinal order. The base of the line is N(i) - allocated_net_discount(i).
 *
 * E1: the separately recorded redeemed loyalty value is never part of D. It is
 * carried through for the evidence of the posting and it changes no base.
 *
 * The tax facts are the ones the server resolved. The evidence a client sent is only
 * checked against them: a forged exemption, template, inclusion flag or amount fails
 * the basis with a named error instead of deciding what an employee earns.
 *
 * The module reads the shared money module for the arithmetic at the decimals of the
 * receipt currency and the engine's own allocator for the allocation in thousandths.
 * It has no database, no clock and no request in it.
 */

import {
  allocateInclusiveTaxes,
  currencyDecimals,
  percentOf,
  roundMoney,
  subMoney,
  sumMoney,
  toMinor,
} from '@/lib/money';
import { directDiscountShares, invoiceDiscountShares, type InvoiceDiscountPolicy } from '@/lib/pos/gift-discount';

import { assertMoney } from './domain';
import { allocateInvoiceDiscount } from './invoice-discount';

/** One component of the tax template the server resolved for a line. */
export interface BasisTaxComponent {
  /**
   * The id of the row in tax_template_items: the stable identity of the
   * component. Two components may share a taxName (the table has no unique
   * taxName), so the id is what tells them apart. It is null on a legacy row.
   */
  readonly taxComponentId?: string | null;
  readonly taxName: string;
  /** The rate in percent, like 10 for 10%. */
  readonly rate: number;
  readonly accountId: string | null;
  readonly includedInPrice: boolean;
}

/**
 * What the server knows about the tax of a line.
 *
 * 'unresolved' is a fact the server could not establish. It is not a zero tax: a
 * covered sale fails atomically with a named basis error rather than paying an
 * employee on a guess.
 */
export type BasisTaxFacts =
  | { readonly kind: 'none' }
  | { readonly kind: 'unresolved' }
  | {
      readonly kind: 'resolved';
      readonly templateId: string | null;
      readonly components: readonly BasisTaxComponent[];
      readonly exempt: boolean;
    };

/** One component of the tax breakdown a client sent for a line. */
export interface ClientTaxComponent {
  /** The id of the component the amount belongs to; absent on legacy evidence. */
  readonly taxComponentId?: string | null;
  readonly taxName: string;
  readonly rate: number;
  readonly amount: string | number;
  readonly accountId?: string | null;
  readonly includedInPrice: boolean;
}

/** The tax evidence of a client for one line. It never decides the base. */
export interface ClientTaxEvidence {
  readonly taxTemplateId?: string | null;
  readonly taxExempt?: boolean | null;
  readonly taxAmount?: string | number | null;
  readonly breakdown?: readonly ClientTaxComponent[] | null;
}

/** One finalized line of the invoice, as the basis reads it. */
export interface BasisLineInput {
  readonly lineId: string;
  /** The persisted checkout ordinal of the line; it breaks every tie. */
  readonly ordinal: number;
  /**
   * G(i): the line total after the line discount, before the invoice discount and
   * before exclusive tax, as decimal text.
   */
  readonly gross: string;
  /** True when the line issues a gift card: it carries no invoice discount weight. */
  readonly giftCard?: boolean;
  /** Alias accepted for callers that mirror the catalogue column name. */
  readonly isGiftCard?: boolean;
  readonly taxFacts: BasisTaxFacts;
  readonly clientTax?: ClientTaxEvidence | null;
}

/** The basis of one line, in integer thousandths. */
export interface BasisLineResult {
  readonly lineId: string;
  readonly ordinal: number;
  /** G(i) in thousandths. */
  readonly grossMinor: bigint;
  /** d(i): the share of the invoice discount this line carries, in thousandths. */
  readonly grossDiscountMinor: bigint;
  /** N(i): the net before the invoice discount, in thousandths. */
  readonly netMinor: bigint;
  /** The net after the invoice discount, in thousandths. */
  readonly postNetMinor: bigint;
  /** The inclusive tax that was inside G(i), in thousandths. */
  readonly includedTaxMinor: bigint;
  /** The inclusive tax that was inside G(i) - d(i), in thousandths. */
  readonly postIncludedTaxMinor: bigint;
  /** The part of Dnet this line carries, in thousandths. */
  readonly allocatedNetDiscountMinor: bigint;
  /** The commission base of the line: N(i) - allocated, in thousandths. */
  readonly baseMinor: bigint;
  readonly taxTemplateId: string | null;
  readonly taxExempt: boolean;
  readonly components: readonly BasisTaxComponent[];
}

/** The basis of an invoice. */
export interface CommissionBasis {
  readonly currency: string;
  /** D: the accepted stored invoice discount, in thousandths. */
  readonly invoiceDiscountMinor: bigint;
  /** The separately recorded redeemed loyalty value (E1); it is never allocated. */
  readonly loyaltyRedeemedMinor: bigint;
  /** Dnet, in thousandths. */
  readonly dnetMinor: bigint;
  /** The lines in the order of their persisted checkout ordinal. */
  readonly lines: readonly BasisLineResult[];
}

/** Why a basis could not be computed. */
export type CommissionBasisErrorCode =
  | 'COMMISSION_BASIS_UNRESOLVED'
  | 'COMMISSION_BASIS_TAX_CONTRADICTION'
  | 'COMMISSION_BASIS_INVALID'
  | 'COMMISSION_BASIS_OVERFLOW';

/** A basis that cannot be posted. The covered sale fails with it, atomically. */
export class CommissionBasisError extends Error {
  readonly code: CommissionBasisErrorCode;

  constructor(code: CommissionBasisErrorCode, message: string) {
    super(message);
    this.name = 'CommissionBasisError';
    this.code = code;
  }
}

const ZERO = BigInt(0);

/** The thousandths of a money value at the decimals of the currency, exactly. */
function toMills(value: string, currency: string): bigint {
  const decimals = currencyDecimals(currency);
  return toMinor(value, currency) * BigInt(10 ** (3 - decimals));
}

/** The magnitude of a bigint. */
function magnitudeOf(value: bigint): bigint {
  return value < ZERO ? -value : value;
}

/** The tax the server-resolved facts produce for a gross amount. */
interface LineTax {
  readonly net: string;
  readonly inclusiveTax: string;
  /** The amount of every component, in the order of the components. */
  readonly componentAmounts: readonly string[];
  readonly totalTax: string;
}

function resolveLineTax(gross: string, facts: BasisTaxFacts, currency: string): LineTax {
  if (facts.kind === 'unresolved') {
    throw new CommissionBasisError(
      'COMMISSION_BASIS_UNRESOLVED',
      'The tax facts of a line are unresolved and the basis cannot be computed',
    );
  }

  const components = facts.kind === 'resolved' && !facts.exempt ? facts.components : [];
  const inclusiveIndexes: number[] = [];
  const exclusiveIndexes: number[] = [];
  components.forEach((component, index) => {
    (component.includedInPrice ? inclusiveIndexes : exclusiveIndexes).push(index);
  });

  let net = roundMoney(gross, currency);
  let inclusiveTax = roundMoney('0', currency);

  // A template may list two components under one tax name — tax_template_items
  // has no unique taxName, so nothing forbids a 10% inclusive VAT next to a 5%
  // exclusive VAT. An amount is therefore keyed by the position of its
  // component in the resolved facts and never by its name: a name is shared by
  // every component that carries it, a position is not.
  const componentAmounts: string[] = components.map(() => roundMoney('0', currency));

  if (inclusiveIndexes.length > 0) {
    const split = allocateInclusiveTaxes(
      gross,
      inclusiveIndexes.map((index) => components[index].rate),
      currency,
    );
    net = split.net;
    inclusiveTax = sumMoney(split.taxes, currency);
    inclusiveIndexes.forEach((componentIndex, index) => {
      componentAmounts[componentIndex] = split.taxes[index];
    });
  }

  // An exclusive component is added to the net and never reduces it.
  const exclusiveAmounts = exclusiveIndexes.map(
    (componentIndex) => percentOf(net, components[componentIndex].rate, currency),
  );
  exclusiveIndexes.forEach((componentIndex, index) => {
    componentAmounts[componentIndex] = exclusiveAmounts[index];
  });

  return {
    net,
    inclusiveTax,
    componentAmounts,
    totalTax: sumMoney([inclusiveTax, ...exclusiveAmounts], currency),
  };
}

/**
 * True when a component a client sent is the component the server resolved.
 *
 * The stable id of the component (tax_template_items.id) keys the match when
 * both sides carry one: two components may share a taxName and still be two
 * different components, and only the id tells them apart for certain. The name,
 * the rate, the inclusion flag and the order are the fallback of a legacy row
 * that carries no id, on either side.
 *
 * A row that names a component by its id still has to describe it correctly:
 * the descriptive facts are checked against the component the id selects.
 */
function sameComponent(server: BasisTaxComponent, client: ClientTaxComponent): boolean {
  const serverId = server.taxComponentId ?? null;
  const clientId = client.taxComponentId ?? null;

  const sameFacts =
    server.taxName === client.taxName
    && server.includedInPrice === client.includedInPrice
    && server.rate === client.rate;

  if (serverId !== null && clientId !== null) return serverId === clientId && sameFacts;
  return sameFacts;
}

/**
 * Checks the tax evidence of a client against the facts the server resolved.
 *
 * The evidence is compared at the stage the screen computes it on: the line after the
 * invoice discount. A difference is allowed only for the rounding of the currency and
 * the bounded residual of the conserved allocation: one minor unit per component plus
 * one unit for the residual.
 */
function verifyClientTax(
  lineId: string,
  facts: BasisTaxFacts,
  evidence: ClientTaxEvidence,
  postTax: LineTax,
  currency: string,
): void {
  const contradiction = (what: string): never => {
    throw new CommissionBasisError(
      'COMMISSION_BASIS_TAX_CONTRADICTION',
      'The tax evidence of line ' + lineId + ' contradicts the resolved facts: ' + what,
    );
  };

  const resolved = facts.kind === 'resolved' ? facts : null;
  const exempt = resolved?.exempt ?? false;
  const components = resolved && !exempt ? resolved.components : [];

  if (evidence.taxExempt === true && !exempt) {
    contradiction('the line is not exempt');
  }

  if (evidence.taxTemplateId !== undefined && evidence.taxTemplateId !== null) {
    const serverTemplateId = resolved?.templateId ?? null;
    if (evidence.taxTemplateId !== serverTemplateId) {
      contradiction('the template of the line is another one');
    }
  }

  const breakdown = evidence.breakdown ?? null;
  // The components are matched by what they are, never by where the client put
  // them: the facts keep the order of the template, while a screen computes its
  // breakdown with the inclusive components first. Every server component is
  // used once, so the lengths being equal makes the match a bijection.
  let matched: readonly number[] | null = null;
  if (breakdown !== null) {
    if (breakdown.length !== components.length) {
      contradiction('the components of the line are not the resolved ones');
    }
    const unmatched = components.map((_, index) => index);
    const positions: number[] = [];
    for (const clientComponent of breakdown) {
      const position = unmatched.findIndex((index) => {
        const serverComponent = components[index];
        return serverComponent !== undefined && sameComponent(serverComponent, clientComponent);
      });
      if (position === -1) {
        contradiction('a component of the line is not the resolved one');
      }
      positions.push(unmatched[position]);
      unmatched.splice(position, 1);
    }
    matched = positions;
  }

  // One minor unit of the currency per component, plus one unit for the residual of
  // the conserved allocation.
  const tolerance = BigInt(components.length + 1) * BigInt(10 ** (3 - currencyDecimals(currency)));

  if (evidence.taxAmount !== undefined && evidence.taxAmount !== null) {
    const difference = magnitudeOf(
      toMills(roundMoney(evidence.taxAmount, currency), currency) - toMills(postTax.totalTax, currency),
    );
    if (difference > tolerance) contradiction('the tax of the line is not the resolved one');
  }

  if (breakdown !== null && matched !== null) {
    breakdown.forEach((clientComponent, index) => {
      const serverAmount = postTax.componentAmounts[matched[index]];
      if (serverAmount === undefined) return;
      const difference = magnitudeOf(
        toMills(roundMoney(clientComponent.amount, currency), currency) - toMills(serverAmount, currency),
      );
      if (difference > tolerance) contradiction('the amount of a component is not the resolved one');
    });
  }
}

/**
 * Computes the commission basis of an invoice: the net base of every line after the
 * H1 invoice discount, in integer thousandths.
 *
 * @param input The currency, the accepted stored invoice discount, the separately
 *   recorded loyalty redemption and the finalized lines
 * @returns The basis of the invoice, lines in checkout ordinal order
 * @throws {CommissionBasisError} When a required fact is unresolved, when the evidence
 *   of a client contradicts the resolved facts, when the invoice is inconsistent or
 *   when an amount does not fit the column
 */
export function computeCommissionBasis(input: {
  readonly currency: string;
  /** D: the accepted stored invoice discount, as decimal text. */
  readonly invoiceDiscount: string;
  /** The separately recorded redeemed loyalty value (E1); it changes no base. */
  readonly loyaltyRedeemed?: string;
  /** The pricing allocation origin of the sale; defaults to retail. */
  readonly discountPolicy?: InvoiceDiscountPolicy;
  readonly lines: readonly BasisLineInput[];
}): CommissionBasis {
  const { currency } = input;

  const lineIds = new Set<string>();
  const ordinals = new Set<number>();
  for (const line of input.lines) {
    if (lineIds.has(line.lineId)) {
      throw new CommissionBasisError(
        'COMMISSION_BASIS_INVALID',
        'Line ' + line.lineId + ' appears twice in the invoice',
      );
    }
    if (ordinals.has(line.ordinal)) {
      throw new CommissionBasisError(
        'COMMISSION_BASIS_INVALID',
        'Two lines share the checkout ordinal ' + String(line.ordinal),
      );
    }
    lineIds.add(line.lineId);
    ordinals.add(line.ordinal);
  }

  const ordered = [...input.lines].sort((left, right) => left.ordinal - right.ordinal);

  const invoiceDiscount = roundMoney(input.invoiceDiscount, currency);
  if (toMinor(invoiceDiscount, currency) < ZERO) {
    throw new CommissionBasisError(
      'COMMISSION_BASIS_INVALID',
      'The invoice discount of a basis cannot be negative',
    );
  }
  const loyaltyRedeemed = roundMoney(input.loyaltyRedeemed ?? '0', currency);

  // Step 1: the gross weights and the gross allocation of D. Gift-card lines
  // stay out of the discount weights: the invoice discount can reach only the
  // ordinary merchandise, and a gift line never carries a share of it.
  const giftFlags = ordered.map((line) => line.giftCard === true || line.isGiftCard === true);
  const grossTexts = ordered.map((line) => roundMoney(line.gross, currency));
  const positiveGross = grossTexts.filter(
    (gross, index) => !giftFlags[index] && toMinor(gross, currency) > ZERO,
  );
  const grossTotal = sumMoney(positiveGross, currency);
  if (toMinor(invoiceDiscount, currency) > toMinor(grossTotal, currency)) {
    throw new CommissionBasisError(
      'COMMISSION_BASIS_INVALID',
      'The invoice discount of a basis cannot exceed the gross of its eligible lines',
    );
  }

  // The gross distribution is the exact per-line distribution the sale
  // accepted: restaurant/offline sales use the direct allocateDiscount rule
  // in persisted checkout ordinal order, retail sales keep the remaining-total
  // allocation. It is never a second independent rounding of the discount.
  const grossAllocations = new Map<string, string>();
  const shareTexts = input.discountPolicy === 'restaurant'
    ? directDiscountShares(grossTexts, giftFlags, invoiceDiscount, currency)
    : invoiceDiscountShares(grossTexts, giftFlags, invoiceDiscount, currency);
  for (const [index, line] of ordered.entries()) {
    grossAllocations.set(line.lineId, shareTexts[index] ?? roundMoney('0', currency));
  }

  // Steps 2 and 3: the net before and after the gross allocation, and Dnet.
  const netTexts: string[] = [];
  const postNetTexts: string[] = [];
  const netDifferences: string[] = [];
  const lineTaxes: { pre: LineTax; post: LineTax }[] = [];

  for (const [index, line] of ordered.entries()) {
    const pre = resolveLineTax(grossTexts[index], line.taxFacts, currency);
    const postGross = subMoney(
      grossTexts[index],
      grossAllocations.get(line.lineId) ?? '0',
      currency,
    );
    const post = resolveLineTax(postGross, line.taxFacts, currency);

    if (line.clientTax) {
      verifyClientTax(line.lineId, line.taxFacts, line.clientTax, post, currency);
    }

    netTexts.push(pre.net);
    postNetTexts.push(post.net);
    netDifferences.push(subMoney(pre.net, post.net, currency));
    lineTaxes.push({ pre, post });
  }

  const dnetText = sumMoney(netDifferences, currency);

  // Step 4: one Q1 allocation over the pre-discount net weights of the
  // ordinary lines only, in thousandths. Gift-card net weights are excluded.
  const netMinors = netTexts.map((net) => toMills(net, currency));
  const dnetMinor = toMills(dnetText, currency);
  let allocations: Map<string, bigint>;
  try {
    allocations = allocateInvoiceDiscount(
      ordered
        .map((line, index) => ({
          lineId: line.lineId,
          netMinor: netMinors[index],
          gift: giftFlags[index],
        }))
        .filter((line) => !line.gift)
        .map(({ lineId, netMinor }) => ({ lineId, netMinor })),
      dnetMinor,
    );
  } catch (error) {
    if (error instanceof RangeError) {
      throw new CommissionBasisError('COMMISSION_BASIS_INVALID', error.message);
    }
    throw error;
  }

  const lines: BasisLineResult[] = ordered.map((line, index) => {
    const allocated = allocations.get(line.lineId) ?? ZERO;
    const base = netMinors[index] - allocated;
    try {
      assertMoney(toMills(grossTexts[index], currency));
      assertMoney(netMinors[index]);
      assertMoney(base);
      assertMoney(allocated);
      assertMoney(toMills(lineTaxes[index].pre.inclusiveTax, currency));
      assertMoney(toMills(lineTaxes[index].post.inclusiveTax, currency));
    } catch (error) {
      if (error instanceof RangeError) {
        throw new CommissionBasisError(
          'COMMISSION_BASIS_OVERFLOW',
          'An amount of line ' + line.lineId + ' does not fit the numeric(14,3) column',
        );
      }
      throw error;
    }

    const resolved = line.taxFacts.kind === 'resolved' ? line.taxFacts : null;
    return {
      lineId: line.lineId,
      ordinal: line.ordinal,
      grossMinor: toMills(grossTexts[index], currency),
      grossDiscountMinor: toMills(grossAllocations.get(line.lineId) ?? '0', currency),
      netMinor: netMinors[index],
      postNetMinor: toMills(postNetTexts[index], currency),
      includedTaxMinor: toMills(lineTaxes[index].pre.inclusiveTax, currency),
      postIncludedTaxMinor: toMills(lineTaxes[index].post.inclusiveTax, currency),
      allocatedNetDiscountMinor: allocated,
      baseMinor: base,
      taxTemplateId: resolved?.templateId ?? null,
      taxExempt: resolved?.exempt ?? false,
      components: resolved ? resolved.components : [],
    };
  });

  try {
    assertMoney(dnetMinor);
    assertMoney(toMills(invoiceDiscount, currency));
    assertMoney(toMills(loyaltyRedeemed, currency));
  } catch (error) {
    if (error instanceof RangeError) {
      throw new CommissionBasisError(
        'COMMISSION_BASIS_OVERFLOW',
        'An amount of the invoice does not fit the numeric(14,3) column',
      );
    }
    throw error;
  }

  return {
    currency,
    invoiceDiscountMinor: toMills(invoiceDiscount, currency),
    loyaltyRedeemedMinor: toMills(loyaltyRedeemed, currency),
    dnetMinor,
    lines,
  };
}
