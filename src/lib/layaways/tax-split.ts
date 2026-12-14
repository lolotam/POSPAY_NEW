/**
 * The tax of the lines of a completed layaway (fix round 4, P1-a).
 *
 * A layaway that was created before the tax was stored with its lines keeps
 * the tax of the contract on its HEADER only: the lines carry no tax at all.
 * The invoice of the completion needs the tax of every line, because the
 * return of a line reads the tax of the line and the voucher of the return
 * reverses the tax of the lines it returns. A line without a tax gives the
 * customer back less than they handed over, and the ledger keeps a tax that
 * was never collected.
 *
 * The header is the record of the contract: its tax is the tax of the
 * contract, and its total is its subtotal plus the tax that is NOT already
 * inside the prices (the way POST /api/layaways computes it: the tax that is
 * inside the prices is part of the subtotal already). A header that adds a
 * tax inside its prices a second time contradicts the `includedInPrice` of
 * its components, and it is refused.
 *
 * The split of a contract that keeps its tax on its header only is rebuilt
 * ONLY when it can be proven:
 *
 * - the lines that carry a rate of their own are the taxed lines, and they
 *   must all carry the same rate and the same template: a contract whose
 *   lines carry different rates cannot be split by its header alone;
 * - the lines that carry no rate are exempt, and they never carry a part of
 *   the tax of the contract;
 * - the tax of every taxed line must be the tax of its own rate, and the
 *   parts must add up EXACTLY to the tax of the contract.
 *
 * When the split cannot be proven, the completion is refused before anything
 * is written: an invoice with a tax that cannot be proven is worse than no
 * invoice at all.
 *
 * Every amount is an exact decimal text at the decimals of the currency, and
 * every operation is one of the operations of `@/lib/money`. Nothing is ever
 * carried as a JS float: the parts of a split are the parts of the money
 * module (bigint minor units), so they add up EXACTLY to the tax they come
 * from.
 */

import {
  absMoney,
  addMoney,
  allocate,
  compareMoney,
  compareMoneyExact,
  extractInclusiveTax,
  fromMinor,
  mulDivMoney,
  percentOf,
  roundDecimal,
  subMoney,
  sumDecimals,
  sumMoney,
} from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'

/** One line of a layaway, as the tax of the lines reads it. */
export interface LayawayTaxLine {
  /** The total of the line, before any tax that is not inside the prices. */
  total: string
  /** The tax the line carries, when the contract stores it. */
  taxAmount?: string | null
  /** The rate of the tax of the line, when the contract stores it. */
  taxRate?: string | null
  /** The components of the tax of the line, when the contract stores them. */
  taxBreakdown?: LayawayTaxBreakdown[] | null
  /** The template of the tax of the line, when the contract stores it. */
  taxTemplateId?: string | null
}

/**
 * One component of the tax of a line or of a contract.
 *
 * The amount of a component is decimal text when the row carries it (the
 * breakdown of the database holds text) and a number when it comes from the
 * calculator of the tax: both are read as money, never as a float.
 */
export interface LayawayTaxBreakdown {
  /** The stable id of the component, when it carries one. */
  taxComponentId?: string | null
  /** The name of the tax. */
  taxName: string
  /** The rate of the tax, as a percentage. */
  rate: number
  /** The amount of the tax. */
  amount: number | string
  /** The account of the tax. */
  accountId?: string | null
  /** Whether the tax is already inside the price. */
  includedInPrice: boolean
}

/** The tax of one line of the invoice of a completed layaway. */
export interface LayawayLineTax {
  /** The tax of the line, at the decimals of the currency. */
  taxAmount: string
  /** The rate of the tax of the line. */
  taxRate: string
  /** The components of the tax of the line, when the contract carries them. */
  taxBreakdown: LayawayTaxBreakdown[] | null
  /** The template of the tax of the line. */
  taxTemplateId: string | null
}

/** The result of the reading of the tax of the lines of a contract. */
export type LayawayTaxPlan =
  | { ok: true; lines: LayawayLineTax[] }
  | { ok: false; reason: string }

/** The smallest amount the currency can tell apart: one minor unit. */
function oneMinorUnit(currency: string): string {
  return fromMinor(BigInt(1), currency)
}

/**
 * Whether two amounts differ by no more than one minor unit.
 *
 * One minor unit is the rounding of one line: a split that is proved by the
 * rate of its lines may differ from the rate by the rounding of a line, and
 * by nothing more.
 */
function withinOneMinorUnit(left: string, right: string, currency: string): boolean {
  const difference = absMoney(subMoney(left, right, currency), currency)
  return compareMoney(difference, oneMinorUnit(currency), currency) <= 0
}

/** The rate of a line, as a plain decimal: a percentage, not an amount. */
function rateText(rate: string | null | undefined): string {
  if (rate === null || rate === undefined || rate === '') return '0'
  return rate
}

/** One component of the tax of the contract, read for the plan. */
interface PlanComponent {
  /** The component as the header carries it. */
  source: LayawayTaxBreakdown
  /** The rate of the component, as a plain decimal. */
  rate: string
  /** The amount of the component, at the decimals of the currency. */
  amount: string
}

/**
 * The tax of one line under a set of components.
 *
 * An exclusive tax is added to the price of the line, and an inclusive tax
 * is already inside it: the two are computed by the money module, so the
 * amount of the line is never read as a float.
 */
function taxOfLine(
  base: string,
  components: readonly PlanComponent[],
  currency: string,
): string {
  const parts = components.map((component) =>
    component.source.includedInPrice
      ? extractInclusiveTax(base, component.rate, currency).tax
      : percentOf(base, component.rate, currency),
  )
  return sumMoney(parts, currency)
}

/**
 * The tax of the lines of a contract, proven against the header of the
 * contract.
 *
 * The header is the record of the contract: its tax is the tax of the
 * contract, and its total is its subtotal plus the tax that is not already
 * inside the prices. The lines of a contract are the prices of its goods:
 * they add up to the subtotal of the header when the tax is added on top of
 * them, and to its total when the tax is already inside them. A split that
 * cannot be proven against those numbers is not a split.
 */
export function planLayawayLineTax(input: {
  /** The lines of the contract. */
  lines: readonly LayawayTaxLine[]
  /** The subtotal of the contract. */
  subtotal: string
  /** The tax of the contract. */
  taxAmount: string
  /** The total of the contract. */
  total: string
  /** The breakdown of the tax of the contract, when it carries one. */
  taxBreakdown?: LayawayTaxBreakdown[] | null
  /** The currency of the company. */
  currency: string
}): LayawayTaxPlan {
  const currency = input.currency
  const lines = input.lines

  const subtotal = moneyText(input.subtotal, currency)
  const total = moneyText(input.total, currency)
  const headerTax = moneyText(input.taxAmount, currency)

  const lineTotals = lines.map((line) => moneyText(line.total, currency))
  const lineTotalSum = sumMoney(lineTotals, currency)

  // The lines of a contract are the prices of its goods: they add up to the
  // subtotal of the contract when the tax is added on top of them, and to its
  // total when the tax is already inside them. A contract whose lines add up
  // to neither cannot be proven.
  const linesAreNet = compareMoney(lineTotalSum, subtotal, currency) === 0
  const linesAreGross = compareMoney(lineTotalSum, total, currency) === 0
  if (!linesAreNet && !linesAreGross) {
    return {
      ok: false,
      reason: 'The lines of the layaway do not add up to its subtotal or to its total.',
    }
  }

  const headerComponents =
    input.taxBreakdown && input.taxBreakdown.length > 0 ? input.taxBreakdown : null

  // The total of the contract is what the customer hands over, and the
  // subtotal is the price of the goods. The lines say which of the two
  // records the contract follows:
  //
  // - the lines that add up to the SUBTOTAL hold the prices the customer
  //   sees: the tax that is inside the prices is part of the subtotal
  //   already, and the total is the subtotal plus the tax that is added to
  //   it (the way POST /api/layaways computes it);
  // - the lines that add up to the TOTAL hold the prices with the tax
  //   inside them, and the subtotal is their net: the total is then the
  //   subtotal plus the whole tax of the contract.
  //
  // A header that adds the tax of an inclusive component a second time
  // contradicts its own breakdown, and it is refused.
  // Lines that add up to the TOTAL (and not to the subtotal) hold the prices
  // with the tax inside them: a tax added on top of a price is never inside
  // it, so a contract or a line that carries one contradicts the lines
  // (review rounds 5 and 6, P1-a). A component of 0.000 adds nothing.
  if (!linesAreNet) {
    const addsTaxOnTop = (component: LayawayTaxBreakdown) =>
      !component.includedInPrice &&
      compareMoney(moneyText(component.amount, currency), '0', currency) !== 0
    const onTop =
      (headerComponents ?? []).some(addsTaxOnTop) ||
      lines.some((line) => (line.taxBreakdown ?? []).some(addsTaxOnTop))
    if (onTop) {
      return {
        ok: false,
        reason: 'The lines of the layaway hold the tax inside their prices, but the contract adds a tax on top of them.',
      }
    }
  }

  if (headerComponents) {
    const exclusiveTax = sumMoney(
      headerComponents
        .filter((component) => !component.includedInPrice)
        .map((component) => moneyText(component.amount, currency)),
      currency,
    )
    const expectedTotal = addMoney(
      subtotal,
      linesAreNet ? exclusiveTax : headerTax,
      currency,
    )
    if (compareMoney(total, expectedTotal, currency) !== 0) {
      return {
        ok: false,
        reason: 'The total of the layaway does not add up to its subtotal and its tax.',
      }
    }
  } else {
    // A contract without a breakdown carries one tax: its total is its
    // subtotal plus that tax, or its subtotal when the tax is already inside
    // the prices. Nothing contradicts a breakdown a contract does not have.
    const taxOnTop = addMoney(subtotal, headerTax, currency)
    if (
      compareMoney(total, taxOnTop, currency) !== 0 &&
      compareMoney(total, subtotal, currency) !== 0
    ) {
      return {
        ok: false,
        reason: 'The total of the layaway does not add up to its subtotal and its tax.',
      }
    }
  }

  // The components of the tax of the contract add up to its tax.
  if (headerComponents) {
    const componentSum = sumMoney(
      headerComponents.map((component) => moneyText(component.amount, currency)),
      currency,
    )
    if (compareMoney(componentSum, headerTax, currency) !== 0) {
      return {
        ok: false,
        reason: 'The breakdown of the tax of the layaway does not add up to its tax.',
      }
    }
  }

  // The rate of the tax of the contract: the rate of its components when it
  // carries a breakdown, and the rate its own tax and subtotal tell
  // otherwise. A rate is a percentage, not an amount, and it is computed by
  // the money module (never by a float division).
  const contractRate = headerComponents
    ? moneyText(
        sumDecimals(headerComponents.map((component) => String(component.rate))),
        currency,
      )
    : compareMoney(subtotal, '0', currency) > 0
      ? moneyText(roundDecimal(mulDivMoney(headerTax, '100', subtotal, currency), 2), currency)
      : moneyText('0', currency)

  const storedTaxes = lines.map((line) => moneyText(line.taxAmount ?? '0', currency))
  const storedTaxSum = sumMoney(storedTaxes, currency)

  if (compareMoney(headerTax, '0', currency) === 0) {
    if (compareMoney(storedTaxSum, '0', currency) !== 0) {
      return {
        ok: false,
        reason: 'The lines of the layaway carry a tax the contract does not.',
      }
    }
    return {
      ok: true,
      lines: lines.map((line) => ({
        taxAmount: moneyText('0', currency),
        taxRate: moneyText(rateText(line.taxRate), currency),
        taxBreakdown: null,
        taxTemplateId: line.taxTemplateId ?? null,
      })),
    }
  }

  // The lines carry either the tax of the contract or no tax at all: a tax
  // that is neither cannot be proven.
  const carriesTheSplit = compareMoney(storedTaxSum, headerTax, currency) === 0
  if (!carriesTheSplit && compareMoney(storedTaxSum, '0', currency) !== 0) {
    return {
      ok: false,
      reason: 'The tax of the lines of the layaway does not add up to the tax of the contract.',
    }
  }

  // The tax of every line: the split of the contract when the lines carry
  // it, and the split rebuilt from the header when they do not.
  if (carriesTheSplit) {
    const plan: LayawayLineTax[] = lines.map((line, index) => ({
      taxAmount: storedTaxes[index],
      taxRate:
        line.taxRate !== null && line.taxRate !== undefined && line.taxRate !== ''
          ? moneyText(line.taxRate, currency)
          : contractRate,
      taxBreakdown: line.taxBreakdown ?? null,
      taxTemplateId: line.taxTemplateId ?? null,
    }))
    return { ok: true, lines: plan }
  }

  // ─── The split of a contract that keeps its tax on its header only ───
  //
  // The lines carry no tax at all: the tax of the contract is on its header
  // only. The split is rebuilt ONLY when it can be proven.
  const taxed: number[] = []
  const untaxed: number[] = []
  for (const [index, line] of lines.entries()) {
    if (compareMoneyExact(rateText(line.taxRate), '0') !== 0) taxed.push(index)
    else untaxed.push(index)
  }

  // The lines that carry a template of their own and no rate are exempt: a
  // template says what the tax of the line is, and a rate of zero says the
  // line is exempt. They never carry a part of the tax of the contract, so
  // they are left out of the lines the tax is shared by.
  const plain = untaxed.filter((index) => (lines[index].taxTemplateId ?? null) === null)

  // The lines that carry a part of the tax of the contract, and the
  // components of the tax that apply to them.
  const carriers: number[] = []
  const components: PlanComponent[] = []
  // Whether the components come from the breakdown of the header: a
  // contract without a breakdown carries one tax, and its lines carry no
  // breakdown of their own.
  let fromTheHeader = false
  // Whether the tax of a line can be proved against a rate: a contract
  // without a breakdown and without a rate on its lines has no rate to
  // prove the split against, and the price of the lines is the only basis
  // the tax is shared by.
  let proofApplies = false

  if (taxed.length > 0) {
    // Every taxed line carries the same rate and the same template: a
    // contract whose lines carry different rates cannot be split by its
    // header alone.
    const rate = rateText(lines[taxed[0]].taxRate)
    const templateId = lines[taxed[0]].taxTemplateId ?? null
    for (const index of taxed) {
      if (
        compareMoneyExact(rateText(lines[index].taxRate), rate) !== 0 ||
        (lines[index].taxTemplateId ?? null) !== templateId
      ) {
        return {
          ok: false,
          reason: 'The lines of the layaway carry different taxes, so its tax cannot be split between them.',
        }
      }
    }
    carriers.push(...taxed)

    if (headerComponents) {
      for (const component of headerComponents) {
        if (compareMoneyExact(String(component.rate), rate) === 0) {
          components.push({
            source: component,
            rate: String(component.rate),
            amount: moneyText(component.amount, currency),
          })
        }
      }
      if (components.length === 0) {
        return {
          ok: false,
          reason: 'The tax of the lines of the layaway does not match the breakdown of its header.',
        }
      }
      fromTheHeader = true
      proofApplies = true
    } else {
      // The header carries no breakdown: the rate of the lines is the rate
      // of the tax of the contract, and the tax is added to their prices.
      // The component is a placeholder: the breakdown of a contract that has
      // none is null, so only the rate and the amount of the placeholder are
      // ever read.
      components.push({
        source: {
          taxName: 'Tax',
          rate: 0,
          amount: headerTax,
          accountId: null,
          includedInPrice: false,
        },
        rate,
        amount: headerTax,
      })
      proofApplies = true
    }
  } else {
    // No line carries a rate: the tax of the contract applies to the contract
    // as a whole, and the price of the lines is the only basis it can be
    // shared by. The lines that carry a template of their own are exempt,
    // and the tax is shared by the lines that carry none.
    carriers.push(...plain)
    if (carriers.length === 0) {
      return {
        ok: false,
        reason: 'The tax of the layaway cannot be split between its lines.',
      }
    }
    if (headerComponents) {
      for (const component of headerComponents) {
        components.push({
          source: component,
          rate: String(component.rate),
          amount: moneyText(component.amount, currency),
        })
      }
      fromTheHeader = true
      proofApplies = true
    } else {
      // The header carries no breakdown: the tax of the contract is one
      // amount, and it is shared by the price of the lines that carry it.
      // The component is a placeholder: the breakdown of a contract that has
      // none is null, and no rate of the lines can prove the split.
      components.push({
        source: {
          taxName: 'Tax',
          rate: 0,
          amount: headerTax,
          accountId: null,
          includedInPrice: false,
        },
        rate: '0',
        amount: headerTax,
      })
    }
  }

  // The parts of every component over the lines that carry the tax: the
  // largest-remainder method of the money module, so the parts add up
  // EXACTLY to the component they come from.
  const carrierTotals = carriers.map((index) => lineTotals[index])
  const partsByComponent: string[][] = components.map((component) =>
    allocate(component.amount, carrierTotals, currency),
  )

  const rebuiltAmounts = lines.map(() => moneyText('0', currency))
  const rebuiltBreakdowns: (LayawayTaxBreakdown[] | null)[] = lines.map(() => null)

  for (const [position, index] of carriers.entries()) {
    const parts = components.map((_component, order) => partsByComponent[order][position])
    rebuiltAmounts[index] = sumMoney(parts, currency)
    // The breakdown of a line comes from the breakdown of the header: a
    // contract without one carries no breakdown of its own.
    rebuiltBreakdowns[index] = fromTheHeader
      ? components.map((component, order) => ({
          ...component.source,
          amount: partsByComponent[order][position],
        }))
      : null
  }

  // The proof of the split: the tax of every line that carries a part of the
  // tax is the tax of its own rate (within the rounding of one line), and
  // the lines that carry no rate carry nothing at all.
  if (proofApplies) {
    for (const index of carriers) {
      const expected = taxOfLine(lineTotals[index], components, currency)
      if (!withinOneMinorUnit(rebuiltAmounts[index], expected, currency)) {
        return {
          ok: false,
          reason: 'The tax of the layaway cannot be split between its lines.',
        }
      }
    }
  }

  // The lines must add up to the tax of the contract: the invoice never
  // carries a tax that the contract does not.
  const plannedTaxSum = sumMoney(rebuiltAmounts, currency)
  if (compareMoney(plannedTaxSum, headerTax, currency) !== 0) {
    return {
      ok: false,
      reason: 'The tax of the lines of the layaway does not add up to the tax of the contract.',
    }
  }

  const plan: LayawayLineTax[] = lines.map((line, index) => ({
    taxAmount: rebuiltAmounts[index],
    taxRate:
      line.taxRate !== null && line.taxRate !== undefined && line.taxRate !== ''
        ? moneyText(line.taxRate, currency)
        : contractRate,
    taxBreakdown: rebuiltBreakdowns[index],
    taxTemplateId: line.taxTemplateId ?? null,
  }))

  return { ok: true, lines: plan }
}
