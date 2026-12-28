/**
 * The posting arithmetic of station 4.5: the H1 inclusive-tax invoice discount
 * and the E1 loyalty treatment (section 1.4 of the plan).
 *
 * The commission base of a line is not the line total the cashier sees: the
 * invoice discount is taken off the gross, the tax that is inside the price is
 * taken out of what is left, and the difference of the two net amounts — Dnet —
 * is the discount that really reaches the commission. Every step runs at the
 * decimals of the receipt currency; the allocation itself runs once, on the
 * pre-discount net weights, in integer thousandths.
 */

import { calculateItemTaxForCurrency } from '@/lib/utils/tax-template';
import { allocateLineShares } from '../line-shares';
import { computeLineCommission } from '../line-commission';
import {
  CommissionBasisError,
  computeCommissionBasis,
  type BasisLineInput,
  type BasisTaxComponent,
  type ClientTaxComponent,
} from '../posting-basis';

const INCLUSIVE_10: BasisTaxComponent = {
  taxName: 'VAT',
  rate: 10,
  accountId: null,
  includedInPrice: true,
};

const EXCLUSIVE_10: BasisTaxComponent = {
  taxName: 'VAT',
  rate: 10,
  accountId: null,
  includedInPrice: false,
};

function resolved(components: readonly BasisTaxComponent[], exempt = false, templateId: string | null = 'tpl-1') {
  return { kind: 'resolved' as const, templateId, components, exempt };
}

const UNTAXED = { kind: 'none' as const } as const;

function line(
  lineId: string,
  ordinal: number,
  gross: string,
  taxFacts: BasisLineInput['taxFacts'],
): BasisLineInput {
  return { lineId, ordinal, gross, taxFacts };
}

function basis(
  lines: readonly BasisLineInput[],
  invoiceDiscount: string,
  currency = 'KWD',
  loyaltyRedeemed = '0.000',
) {
  return computeCommissionBasis({ currency, invoiceDiscount, loyaltyRedeemed, lines });
}

describe('the H1 basis of a single inclusive line', () => {
  it('takes the invoice discount out of the net and not out of the gross', () => {
    const result = basis([line('a', 0, '110.000', resolved([INCLUSIVE_10]))], '11.000');

    expect(result.lines[0].grossMinor).toBe(BigInt(110000));
    expect(result.lines[0].grossDiscountMinor).toBe(BigInt(11000));
    // Pre-discount net/tax 100.000 / 10.000.
    expect(result.lines[0].netMinor).toBe(BigInt(100000));
    expect(result.lines[0].includedTaxMinor).toBe(BigInt(10000));
    // Post-discount gross/net/tax 99.000 / 90.000 / 9.000.
    expect(result.lines[0].postNetMinor).toBe(BigInt(90000));
    expect(result.lines[0].postIncludedTaxMinor).toBe(BigInt(9000));
    expect(result.dnetMinor).toBe(BigInt(10000));
    expect(result.lines[0].allocatedNetDiscountMinor).toBe(BigInt(10000));
    expect(result.lines[0].baseMinor).toBe(BigInt(90000));
  });

  it('is zero at a zero discount', () => {
    const result = basis([line('a', 0, '110.000', resolved([INCLUSIVE_10]))], '0.000');
    expect(result.dnetMinor).toBe(BigInt(0));
    expect(result.lines[0].baseMinor).toBe(BigInt(100000));
  });
});

describe('E1 — the loyalty redemption', () => {
  it('does not reduce the commission base', () => {
    const withoutLoyalty = basis([line('a', 0, '110.000', resolved([INCLUSIVE_10]))], '11.000');
    const withLoyalty = basis(
      [line('a', 0, '110.000', resolved([INCLUSIVE_10]))],
      '11.000',
      'KWD',
      '5.000',
    );

    expect(withLoyalty.dnetMinor).toBe(withoutLoyalty.dnetMinor);
    expect(withLoyalty.lines[0].baseMinor).toBe(withoutLoyalty.lines[0].baseMinor);
    expect(withLoyalty.lines[0].allocatedNetDiscountMinor).toBe(
      withoutLoyalty.lines[0].allocatedNetDiscountMinor,
    );
    // The redemption is recorded, and it is not part of the allocated discount.
    expect(withLoyalty.loyaltyRedeemedMinor).toBe(BigInt(5000));
    expect(withLoyalty.invoiceDiscountMinor).toBe(BigInt(11000));
  });
});

describe('the mixed receipt of the plan', () => {
  const receipt = [
    line('inclusive', 0, '110.000', resolved([INCLUSIVE_10])),
    line('exclusive', 1, '50.000', resolved([EXCLUSIVE_10])),
    line('product', 2, '40.000', UNTAXED),
  ];

  it('allocates the gross discount, derives Dnet and prices the bases', () => {
    const result = basis(receipt, '20.000');

    expect(result.lines.map((entry) => entry.grossDiscountMinor)).toEqual([
      BigInt(11000),
      BigInt(5000),
      BigInt(4000),
    ]);
    // An exclusive tax does not reduce the net of the line.
    expect(result.lines.map((entry) => entry.netMinor)).toEqual([
      BigInt(100000),
      BigInt(50000),
      BigInt(40000),
    ]);
    expect(result.dnetMinor).toBe(BigInt(19000));
    expect(result.lines.map((entry) => entry.allocatedNetDiscountMinor)).toEqual([
      BigInt(10000),
      BigInt(5000),
      BigInt(4000),
    ]);
    expect(result.lines.map((entry) => entry.baseMinor)).toEqual([
      BigInt(90000),
      BigInt(45000),
      BigInt(36000),
    ]);
  });

  it('gives every line a base of zero at the full accepted discount', () => {
    const result = basis(receipt, '200.000');

    expect(result.dnetMinor).toBe(BigInt(190000));
    expect(result.lines.map((entry) => entry.baseMinor)).toEqual([
      BigInt(0),
      BigInt(0),
      BigInt(0),
    ]);
  });
});

describe('the sub-fils receipt of the plan', () => {
  it('keeps the gross allocation and the net bases at the fil', () => {
    // Sol R5 P2 #5: the per-line shares of the invoice discount are the exact
    // shares the sale accepts — the unified discountedLineTotals allocation
    // of the remaining total over the eligible lines. For the receipt below:
    // allocate(0.006, [0.011, 0.001]) leaves [0.006, 0.000], so the shares
    // are total - remaining = [0.005, 0.001]. Both exact remainders of the
    // allocation are 0.5, and the tie must never decide a fil of its own:
    // Dnet always matches the invoice net discount of the receipt, whatever
    // the inclusive rounding of every line does to its own net.
    const result = basis(
      [
        line('inclusive', 0, '0.011', resolved([INCLUSIVE_10])),
        line('untaxed', 1, '0.001', UNTAXED),
      ],
      '0.006',
    );

    expect(result.lines.map((entry) => entry.grossDiscountMinor)).toEqual([
      BigInt(5),
      BigInt(1),
    ]);
    expect(result.lines.map((entry) => entry.netMinor)).toEqual([BigInt(10), BigInt(1)]);
    expect(result.lines.map((entry) => entry.postNetMinor)).toEqual([BigInt(5), BigInt(0)]);
    // The commission Dnet is the invoice net discount: the whole 0.006 of the
    // receipt reaches the nets (0.005 on the taxed line with its VAT, 0.001
    // on the untaxed line) and no fil diverges between the invoice and the
    // commission.
    expect(result.dnetMinor).toBe(BigInt(6));
    expect(result.lines.map((entry) => entry.allocatedNetDiscountMinor)).toEqual([
      BigInt(5),
      BigInt(1),
    ]);
  });
});

describe('the tax facts of a line', () => {
  it('takes no tax out of an exempt line', () => {
    const result = basis(
      [line('a', 0, '110.000', resolved([INCLUSIVE_10], true))],
      '11.000',
    );
    expect(result.lines[0].netMinor).toBe(BigInt(110000));
    expect(result.lines[0].baseMinor).toBe(BigInt(99000));
    expect(result.dnetMinor).toBe(BigInt(11000));
  });

  it('takes only the inclusive components out of a mixed template', () => {
    const mixed: BasisTaxComponent[] = [
      INCLUSIVE_10,
      { taxName: 'Municipal', rate: 5, accountId: null, includedInPrice: false },
    ];
    const result = basis([line('a', 0, '110.000', resolved(mixed))], '0.000');
    expect(result.lines[0].netMinor).toBe(BigInt(100000));
    expect(result.lines[0].includedTaxMinor).toBe(BigInt(10000));
  });

  it('gives a line of zero weight no allocation and a base of zero', () => {
    const result = basis(
      [
        line('zero', 0, '0.000', resolved([INCLUSIVE_10])),
        line('positive', 1, '110.000', resolved([INCLUSIVE_10])),
      ],
      '11.000',
    );

    expect(result.lines[0].grossDiscountMinor).toBe(BigInt(0));
    expect(result.lines[0].allocatedNetDiscountMinor).toBe(BigInt(0));
    expect(result.lines[0].baseMinor).toBe(BigInt(0));
    expect(result.lines[1].baseMinor).toBe(BigInt(90000));
  });

  it('fails with a named basis error when a required fact is unresolved', () => {
    expect(() =>
      basis([line('a', 0, '110.000', { kind: 'unresolved' })], '0.000'),
    ).toThrow(CommissionBasisError);
    try {
      basis([line('a', 0, '110.000', { kind: 'unresolved' })], '0.000');
    } catch (error) {
      expect((error as CommissionBasisError).code).toBe('COMMISSION_BASIS_UNRESOLVED');
    }
  });
});

describe('the tax evidence of the client', () => {
  const serverLine = line('a', 0, '110.000', resolved([INCLUSIVE_10]));

  it('accepts evidence that agrees with the server-resolved facts', () => {
    const result = computeCommissionBasis({
      currency: 'KWD',
      invoiceDiscount: '11.000',
      lines: [
        {
          ...serverLine,
          clientTax: {
            taxTemplateId: 'tpl-1',
            taxExempt: false,
            taxAmount: '9.000',
            breakdown: [
              { taxName: 'VAT', rate: 10, amount: '9.000', accountId: null, includedInPrice: true },
            ],
          },
        },
      ],
    });
    expect(result.lines[0].baseMinor).toBe(BigInt(90000));
  });

  it('refuses a forged exemption', () => {
    expect(() =>
      computeCommissionBasis({
        currency: 'KWD',
        invoiceDiscount: '0.000',
        lines: [{ ...serverLine, clientTax: { taxExempt: true } }],
      }),
    ).toThrow(CommissionBasisError);
  });

  it('refuses a forged template', () => {
    expect(() =>
      computeCommissionBasis({
        currency: 'KWD',
        invoiceDiscount: '0.000',
        lines: [{ ...serverLine, clientTax: { taxTemplateId: 'tpl-other' } }],
      }),
    ).toThrow(CommissionBasisError);
  });

  it('refuses a forged inclusion flag', () => {
    expect(() =>
      computeCommissionBasis({
        currency: 'KWD',
        invoiceDiscount: '0.000',
        lines: [
          {
            ...serverLine,
            clientTax: {
              breakdown: [
                { taxName: 'VAT', rate: 10, amount: '10.000', accountId: null, includedInPrice: false },
              ],
            },
          },
        ],
      }),
    ).toThrow(CommissionBasisError);
  });

  it('refuses an amount the server facts cannot produce', () => {
    expect(() =>
      computeCommissionBasis({
        currency: 'KWD',
        invoiceDiscount: '0.000',
        lines: [{ ...serverLine, clientTax: { taxAmount: '0.000' } }],
      }),
    ).toThrow(CommissionBasisError);
  });

  it('never lets the evidence of the client decide the base', () => {
    const honest = computeCommissionBasis({
      currency: 'KWD',
      invoiceDiscount: '11.000',
      lines: [serverLine],
    });
    const withEvidence = computeCommissionBasis({
      currency: 'KWD',
      invoiceDiscount: '11.000',
      lines: [
        {
          ...serverLine,
          clientTax: {
            taxAmount: '9.000',
            breakdown: [
              { taxName: 'VAT', rate: 10, amount: '9.000', accountId: null, includedInPrice: true },
            ],
          },
        },
      ],
    });
    expect(withEvidence.lines[0].baseMinor).toBe(honest.lines[0].baseMinor);
  });
});

describe('the order of the components a client sends', () => {
  // The template of the company lists an exclusive component BEFORE an
  // inclusive one, while the screen computes its breakdown with the inclusive
  // components first (calculateItemTaxForCurrency). A component is matched by
  // what it is, never by where the client put it.
  const TEMPLATE_ORDER: readonly BasisTaxComponent[] = [
    { taxName: 'Municipal', rate: 5, accountId: null, includedInPrice: false },
    INCLUSIVE_10,
  ];

  const CLIENT_ORDER = [
    { taxName: 'VAT', rate: 10, amount: '10.000', accountId: null, includedInPrice: true },
    { taxName: 'Municipal', rate: 5, amount: '5.000', accountId: null, includedInPrice: false },
  ];

  it('matches a component by its identity and compares its amount through that match', () => {
    const result = computeCommissionBasis({
      currency: 'KWD',
      invoiceDiscount: '0.000',
      lines: [
        {
          lineId: 'a',
          ordinal: 0,
          gross: '110.000',
          taxFacts: resolved(TEMPLATE_ORDER),
          clientTax: {
            taxTemplateId: 'tpl-1',
            taxExempt: false,
            taxAmount: '15.000',
            breakdown: CLIENT_ORDER,
          },
        },
      ],
    });

    expect(result.lines[0].netMinor).toBe(BigInt(100000));
    expect(result.lines[0].baseMinor).toBe(BigInt(100000));

    // The same two components in the same client order, with the amounts of
    // the two swapped: the identities still match and the amounts contradict
    // the facts, so the basis is still refused.
    try {
      computeCommissionBasis({
        currency: 'KWD',
        invoiceDiscount: '0.000',
        lines: [
          {
            lineId: 'a',
            ordinal: 0,
            gross: '110.000',
            taxFacts: resolved(TEMPLATE_ORDER),
            clientTax: {
              taxTemplateId: 'tpl-1',
              taxExempt: false,
              taxAmount: '15.000',
              breakdown: [
                { ...CLIENT_ORDER[0], amount: '5.000' },
                { ...CLIENT_ORDER[1], amount: '10.000' },
              ],
            },
          },
        ],
      });
      throw new Error('expected the basis to refuse the contradicting amounts');
    } catch (error) {
      expect(error).toBeInstanceOf(CommissionBasisError);
      expect((error as CommissionBasisError).code).toBe('COMMISSION_BASIS_TAX_CONTRADICTION');
    }
  });
});

describe('the stable id of a tax component', () => {
  // PM decision: a component is keyed by the id of its row in tax_template_items.
  // The name, the rate, the inclusion flag and the order are only the fallback
  // of a legacy row that carries no id.
  //
  // tax_template_items carries no unique taxName: two components may share a
  // name and differ in rate or inclusion.
  type KeyedComponent = BasisTaxComponent & { readonly taxComponentId?: string | null };

  const INCLUDED_ID = 'aaaa1111-1111-4111-8111-000000000001';
  const EXCLUDED_ID = 'aaaa1111-1111-4111-8111-000000000002';
  const FOREIGN_ID = 'aaaa1111-1111-4111-8111-000000000003';

  const TWO_VAT: readonly KeyedComponent[] = [
    { taxComponentId: INCLUDED_ID, taxName: 'VAT', rate: 10, accountId: null, includedInPrice: true },
    { taxComponentId: EXCLUDED_ID, taxName: 'VAT', rate: 5, accountId: null, includedInPrice: false },
  ];

  /** The id a component of a breakdown carries, read without the type of the module. */
  function idOf(component: unknown): string | null {
    return (component as { taxComponentId?: string | null }).taxComponentId ?? null;
  }

  function screenBreakdown(components: readonly KeyedComponent[] = TWO_VAT) {
    return calculateItemTaxForCurrency(
      '110.00',
      'USD',
      { id: 'tpl-1', name: 'Two VAT', items: [...components] },
      false,
    );
  }

  function lineWithEvidence(
    breakdown: readonly ClientTaxComponent[],
    taxAmount: string | number,
    facts: readonly KeyedComponent[] = TWO_VAT,
  ) {
    return {
      lineId: 'a',
      ordinal: 0,
      gross: '110.00',
      taxFacts: resolved(facts),
      clientTax: {
        taxTemplateId: 'tpl-1',
        taxExempt: false,
        taxAmount,
        breakdown,
      },
    };
  }

  function expectContradiction(
    breakdown: readonly ClientTaxComponent[],
    taxAmount: string | number,
    facts: readonly KeyedComponent[] = TWO_VAT,
  ) {
    try {
      computeCommissionBasis({
        currency: 'USD',
        invoiceDiscount: '0.00',
        lines: [lineWithEvidence(breakdown, taxAmount, facts)],
      });
      throw new Error('expected the basis to refuse the contradicting evidence');
    } catch (error) {
      expect(error).toBeInstanceOf(CommissionBasisError);
      expect((error as CommissionBasisError).code).toBe('COMMISSION_BASIS_TAX_CONTRADICTION');
    }
  }

  it('carries the id of every component into the breakdown of the screen', () => {
    const client = screenBreakdown();

    expect(client.breakdown.map((component) => idOf(component))).toEqual([INCLUDED_ID, EXCLUDED_ID]);
    expect(client.breakdown.map((component) => component.amount)).toEqual([10, 5]);
  });

  it('accepts the breakdown of the screen when two components share a tax name', () => {
    const client = screenBreakdown();

    const result = computeCommissionBasis({
      currency: 'USD',
      invoiceDiscount: '0.00',
      lines: [lineWithEvidence(client.breakdown, client.totalTax)],
    });

    expect(result.lines[0].netMinor).toBe(BigInt(100000));
    expect(result.lines[0].baseMinor).toBe(BigInt(100000));
  });

  it('refuses a breakdown whose ids do not name the components they describe', () => {
    const client = screenBreakdown();
    const swappedIds = [
      { ...client.breakdown[0], taxComponentId: EXCLUDED_ID },
      { ...client.breakdown[1], taxComponentId: INCLUDED_ID },
    ];

    expectContradiction(swappedIds, client.totalTax);
  });

  it('refuses an id that belongs to no component of the template', () => {
    const client = screenBreakdown();
    const foreign = [
      { ...client.breakdown[0], taxComponentId: FOREIGN_ID },
      client.breakdown[1],
    ];

    expectContradiction(foreign, client.totalTax);
  });

  it('still refuses the amounts of the two components swapped', () => {
    const client = screenBreakdown();
    const swapped = [
      { ...client.breakdown[0], amount: client.breakdown[1].amount },
      { ...client.breakdown[1], amount: client.breakdown[0].amount },
    ];

    expectContradiction(swapped, client.totalTax);
  });

  it('accepts a legacy breakdown without ids through the fallback', () => {
    const client = screenBreakdown();
    const legacy = client.breakdown.map((component) => ({
      taxName: component.taxName,
      rate: component.rate,
      amount: component.amount,
      accountId: component.accountId,
      includedInPrice: component.includedInPrice,
    }));

    const result = computeCommissionBasis({
      currency: 'USD',
      invoiceDiscount: '0.00',
      lines: [lineWithEvidence(legacy, client.totalTax)],
    });

    expect(result.lines[0].netMinor).toBe(BigInt(100000));
    expect(result.lines[0].baseMinor).toBe(BigInt(100000));
  });

  it('refuses a legacy breakdown whose amount contradicts the facts', () => {
    const client = screenBreakdown();
    const legacy = client.breakdown.map((component, index) => ({
      taxName: component.taxName,
      rate: component.rate,
      amount: client.breakdown[1 - index].amount,
      accountId: component.accountId,
      includedInPrice: component.includedInPrice,
    }));

    expectContradiction(legacy, client.totalTax);
  });

  it('matches an excluded component listed before an included one by its id', () => {
    // The template lists the excluded component first, while the screen puts
    // the inclusive components first: the id of the component decides.
    const TEMPLATE_ORDER: readonly KeyedComponent[] = [
      { taxComponentId: EXCLUDED_ID, taxName: 'Municipal', rate: 5, accountId: null, includedInPrice: false },
      { taxComponentId: INCLUDED_ID, taxName: 'VAT', rate: 10, accountId: null, includedInPrice: true },
    ];
    const client = screenBreakdown(TEMPLATE_ORDER);
    expect(client.breakdown.map((component) => idOf(component))).toEqual([INCLUDED_ID, EXCLUDED_ID]);

    const result = computeCommissionBasis({
      currency: 'USD',
      invoiceDiscount: '0.00',
      lines: [lineWithEvidence(client.breakdown, client.totalTax, TEMPLATE_ORDER)],
    });

    expect(result.lines[0].netMinor).toBe(BigInt(100000));
    expect(result.lines[0].baseMinor).toBe(BigInt(100000));
  });
});

describe('the currency and the ties of the allocation', () => {
  it('runs at the decimals of a two-decimal currency', () => {
    const result = basis([line('a', 0, '110.00', resolved([INCLUSIVE_10]))], '11.00', 'SAR');
    expect(result.lines[0].netMinor).toBe(BigInt(100000));
    expect(result.lines[0].baseMinor).toBe(BigInt(90000));
    expect(result.dnetMinor).toBe(BigInt(10000));
  });

  it('gives the leftover mill to the line of the earliest persisted ordinal', () => {
    // Three equal positive weights and one mill of discount: the tie is broken
    // by the persisted checkout ordinal, not by the order of the array.
    const result = basis(
      [
        line('third', 2, '1.000', UNTAXED),
        line('first', 0, '1.000', UNTAXED),
        line('second', 1, '1.000', UNTAXED),
      ],
      '0.001',
    );

    expect(result.lines.map((entry) => entry.lineId)).toEqual(['first', 'second', 'third']);
    expect(result.lines.map((entry) => entry.allocatedNetDiscountMinor)).toEqual([
      BigInt(1),
      BigInt(0),
      BigInt(0),
    ]);
  });

  it('answers the lines in the order of their persisted ordinal', () => {
    const result = basis(
      [line('b', 1, '2.000', UNTAXED), line('a', 0, '1.000', UNTAXED)],
      '0.000',
    );
    expect(result.lines.map((entry) => entry.lineId)).toEqual(['a', 'b']);
  });

  it('refuses an amount that does not fit the numeric(14,3) column', () => {
    try {
      basis([line('a', 0, '100000000000.000', UNTAXED)], '0.000');
      throw new Error('expected the basis to refuse the overflow');
    } catch (error) {
      expect(error).toBeInstanceOf(CommissionBasisError);
      expect((error as CommissionBasisError).code).toBe('COMMISSION_BASIS_OVERFLOW');
    }
  });

  it('refuses a discount above the gross of the lines', () => {
    expect(() => basis([line('a', 0, '1.000', UNTAXED)], '2.000')).toThrow(CommissionBasisError);
  });

  it('refuses two lines with the same identity or the same ordinal', () => {
    expect(() =>
      basis([line('a', 0, '1.000', UNTAXED), line('a', 1, '1.000', UNTAXED)], '0.000'),
    ).toThrow(CommissionBasisError);
    expect(() =>
      basis([line('a', 0, '1.000', UNTAXED), line('b', 0, '1.000', UNTAXED)], '0.000'),
    ).toThrow(CommissionBasisError);
  });

  it('does not change the lines it reads', () => {
    const lines = Object.freeze([
      Object.freeze(line('a', 0, '110.000', resolved([INCLUSIVE_10]))),
      Object.freeze(line('b', 1, '40.000', UNTAXED)),
    ]);
    const snapshot = JSON.stringify(lines);
    computeCommissionBasis({ currency: 'KWD', invoiceDiscount: '11.000', lines });
    expect(JSON.stringify(lines)).toBe(snapshot);
  });
});

describe('the split of a base of 1.001 between two performers', () => {
  it('gives the extra mill to the lower user id and rounds once per line', () => {
    const baseMinor = BigInt(1001);
    const shares = allocateLineShares(baseMinor, [
      { employeeId: 'ffffffff-ffff-4fff-8fff-ffffffffffff', shareBps: BigInt(5000) },
      { employeeId: '00000000-0000-4000-8000-000000000001', shareBps: BigInt(5000) },
    ]);

    const lower = shares.get('00000000-0000-4000-8000-000000000001') as bigint;
    const higher = shares.get('ffffffff-ffff-4fff-8fff-ffffffffffff') as bigint;
    expect([lower, higher]).toEqual([BigInt(501), BigInt(500)]);

    const rule = { kind: 'PCT' as const, value: BigInt(5000) };
    const lowerCommission = computeLineCommission(
      { netShare: lower, shareBps: BigInt(5000), counts: true },
      rule,
      null,
      BigInt(0),
    );
    const higherCommission = computeLineCommission(
      { netShare: higher, shareBps: BigInt(5000), counts: true },
      rule,
      null,
      BigInt(0),
    );

    // 0.501 at 50% is 0.2505, which rounds half away from zero to 0.251.
    expect(lowerCommission).toEqual({ ok: true, amount: BigInt(251) });
    expect(higherCommission).toEqual({ ok: true, amount: BigInt(250) });
  });
});

describe('the gift-card issuance line of a basis (SAL-P06-GIFT)', () => {
  // The receipt of the money scenario: the face of a gift card beside an
  // ordinary line, with the invoice discount that may reach the ordinary
  // merchandise only.
  const receipt = [
    line('gift', 0, '10.999', UNTAXED),
    line('ordinary', 1, '2.000', UNTAXED),
  ];

  function withGiftLine(lines: readonly BasisLineInput[]): BasisLineInput[] {
    return lines.map((entry) => (entry.lineId === 'gift' ? { ...entry, giftCard: true } : entry));
  }

  it('assigns no gross or net share of the discount to the gift line', () => {
    const result = basis(withGiftLine(receipt), '0.200');

    // The lines answer in the order of their persisted ordinal.
    const [gift, ordinary] = result.lines;

    // The face of the gift card carries no share of the discount: not in the
    // gross allocation and not in the net allocation of Dnet. Its base is the
    // whole net of the line, and no rounding remainder lands on it.
    expect(gift.grossDiscountMinor).toBe(BigInt(0));
    expect(gift.allocatedNetDiscountMinor).toBe(BigInt(0));
    expect(gift.baseMinor).toBe(BigInt(10999));

    // The ordinary line carries the whole discount: the gross share, the Dnet
    // allocation and the base that is left.
    expect(ordinary.grossDiscountMinor).toBe(BigInt(200));
    expect(ordinary.allocatedNetDiscountMinor).toBe(BigInt(200));
    expect(ordinary.baseMinor).toBe(BigInt(1800));

    // Dnet is earned on the ordinary line alone.
    expect(result.dnetMinor).toBe(BigInt(200));
  });

  it('refuses a discount over the gross of the eligible lines alone', () => {
    // The old limit compared D with the gross of every line, so a discount of
    // 12.999 passed while only 2.000 of this receipt may carry it.
    expect(() => basis(withGiftLine(receipt), '12.999')).toThrow(CommissionBasisError);
    try {
      basis(withGiftLine(receipt), '12.999');
    } catch (error) {
      expect(error).toBeInstanceOf(CommissionBasisError);
      expect((error as CommissionBasisError).code).toBe('COMMISSION_BASIS_INVALID');
    }
  });
});

describe('the rounding parity of a mill across a taxed and an untaxed line (Sol R5 P2 #5)', () => {
  const INCLUSIVE_5: BasisTaxComponent = {
    taxName: 'VAT',
    rate: 5,
    accountId: null,
    includedInPrice: true,
  };

  it('keeps Dnet at the invoice net discount of 0.001 across two ordinary lines of 0.011', () => {
    // Two ordinary lines of the same 0.011 gross: the first carries 5% VAT
    // inside the price, the second is untaxed, and the invoice discount is a
    // single mill. Whatever the inclusive rounding of each line does to its
    // own net, the net discount of the basis (Dnet) must stay the mill the
    // invoice carries — the commission base must never swallow it as 0.000,
    // and the per-line net allocations must add up to the same mill.
    const result = basis([
      line('taxed', 0, '0.011', resolved([INCLUSIVE_5])),
      line('untaxed', 1, '0.011', UNTAXED),
    ], '0.001');

    expect(result.dnetMinor).toBe(BigInt(1));

    const allocatedSum = result.lines.reduce(
      (sum, line) => sum + line.allocatedNetDiscountMinor,
      BigInt(0),
    );
    expect(allocatedSum).toBe(BigInt(1));

    // Each line carries part of the mill and nothing more: no line may take
    // the whole basis discount twice and none may go negative.
    for (const line of result.lines) {
      expect(line.allocatedNetDiscountMinor).toBeGreaterThanOrEqual(BigInt(0));
      expect(line.allocatedNetDiscountMinor).toBeLessThanOrEqual(BigInt(1));
    }
  });
});
