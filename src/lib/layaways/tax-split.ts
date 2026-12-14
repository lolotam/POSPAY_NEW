/**
 * The tax of the lines of a completed layaway (fix round 3, P1-a).
 *
 * A layaway that was created before the tax was stored with its lines keeps
 * the tax of the contract on its HEADER only: the lines carry no tax at all.
 * The invoice of the completion needs the tax of every line, because the
 * return of a line reads the tax of the line and the voucher of the return
 * reverses the tax of the lines it returns. A line without a tax gives the
 * customer back less than they handed over, and the ledger keeps a tax that
 * was never collected.
 *
 * The split is rebuilt from the header with the largest-remainder method, so
 * the lines add up EXACTLY to the tax of the header (and to the tax of every
 * component of the header). When the split cannot be proven, the completion
 * is refused before anything is written: an invoice with a tax that cannot be
 * proven is worse than no invoice at all.
 *
 * Every amount is an exact decimal text at the decimals of the currency, and
 * every operation is one of the operations of `@/lib/money`.
 */

import { addMoney, allocate, compareMoney, sumMoney } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import type { TaxBreakdownItem } from '@/lib/utils/tax-template'

/** One line of a layaway, as the tax of the lines reads it. */
export interface LayawayTaxLine {
  /** The total of the line, before any tax that is not inside the prices. */
  total: string
  /** The tax the line carries, when the contract stores it. */
  taxAmount?: string | null
  /** The rate of the tax of the line, when the contract stores it. */
  taxRate?: string | null
  /** The components of the tax of the line, when the contract stores them. */
  taxBreakdown?: TaxBreakdownItem[] | null
  /** The template of the tax of the line, when the contract stores it. */
  taxTemplateId?: string | null
}

/** The tax of one line of the invoice of a completed layaway. */
export interface LayawayLineTax {
  /** The tax of the line, at the decimals of the currency. */
  taxAmount: string
  /** The rate of the tax of the line. */
  taxRate: string
  /** The components of the tax of the line, when the contract carries them. */
  taxBreakdown: TaxBreakdownItem[] | null
  /** The template of the tax of the line. */
  taxTemplateId: string | null
}

/** The result of the reading of the tax of the lines of a contract. */
export type LayawayTaxPlan =
  | { ok: true; lines: LayawayLineTax[] }
  | { ok: false; reason: string }

/**
 * The tax of every line of a contract, proven against the header of the
 * contract.
 *
 * The header is the record of the contract: its tax is the tax of the
 * contract, and its total is its subtotal plus that tax (or its subtotal
 * alone, when the tax is already inside the prices). The lines of a contract
 * are the prices of its goods: they add up to the subtotal of the header
 * when the tax is added on top of them, and to its total when the tax is
 * already inside them. A split that cannot be proven against those numbers
 * is not a split.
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
  taxBreakdown?: TaxBreakdownItem[] | null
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

  // The total of the contract is its subtotal plus its tax, or its subtotal
  // when the tax is already inside the prices. A contract whose total is
  // neither cannot be proven.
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
        taxRate: moneyText(line.taxRate ?? '0', currency),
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

  // The tax of every line: the split of the contract when the lines carry it,
  // and the split rebuilt from the header when they do not.
  const rebuiltAmounts = allocate(headerTax, lineTotals, currency)

  // The components of every line: the components of the contract, allocated
  // over the lines with the largest-remainder method, so they add up EXACTLY
  // to the components of the contract.
  const rebuiltBreakdowns: TaxBreakdownItem[][] = lines.map(() => [])
  if (headerComponents) {
    for (const component of headerComponents) {
      const parts = allocate(moneyText(component.amount, currency), lineTotals, currency)
      for (const [index, part] of parts.entries()) {
        rebuiltBreakdowns[index].push({ ...component, amount: Number(part) })
      }
    }
  }

  const rebuilt = headerComponents
    ? rebuiltBreakdowns.map((components) =>
        sumMoney(
          components.map((component) => moneyText(component.amount, currency)),
          currency,
        ),
      )
    : rebuiltAmounts

  // The rate of the tax of the contract: the rate of its components when
  // it carries a breakdown, and the rate its own tax and subtotal tell
  // otherwise. A rate is a percentage, not an amount of money.
  const contractRate = headerComponents
    ? sumMoney(
        headerComponents.map((component) => moneyText(component.rate, currency)),
        currency,
      )
    : compareMoney(subtotal, '0', currency) > 0
      ? moneyText(
          String(Math.round((Number(headerTax) / Number(subtotal)) * 10000) / 100),
          currency,
        )
      : moneyText('0', currency)

  const plan: LayawayLineTax[] = lines.map((line, index) => {
    const taxAmount = carriesTheSplit ? storedTaxes[index] : rebuilt[index]
    const taxBreakdown = carriesTheSplit
      ? line.taxBreakdown ?? null
      : headerComponents
        ? rebuiltBreakdowns[index]
        : null
    const taxRate =
      line.taxRate !== null && line.taxRate !== undefined && line.taxRate !== ''
        ? moneyText(line.taxRate, currency)
        : contractRate
    return {
      taxAmount,
      taxRate,
      taxBreakdown,
      taxTemplateId: line.taxTemplateId ?? null,
    }
  })

  // The lines must add up to the tax of the contract: the invoice never
  // carries a tax that the contract does not.
  const plannedTaxSum = sumMoney(
    plan.map((line) => line.taxAmount),
    currency,
  )
  if (compareMoney(plannedTaxSum, headerTax, currency) !== 0) {
    return {
      ok: false,
      reason: 'The tax of the lines of the layaway does not add up to the tax of the contract.',
    }
  }

  return { ok: true, lines: plan }
}
