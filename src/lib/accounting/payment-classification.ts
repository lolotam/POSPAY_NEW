// The classification of a customer receipt (station layaway-cash, R09).
//
// Owner decisions A and E of 2026-12-11:
//
//   - A: cash on an invoice is a direct collection only. A cash payment entry
//     is refused, including a later allocation of it.
//   - E: an unallocated cash payment entry is refused.
//
// The classification never trusts a label of the client and never trusts the
// name of an account. It reads the mode of payment of the tenant, the account
// the mode is mapped to, the account the money is received into and the cash
// account of the tenant:
//
//   - any signal of cash makes the receipt a cash receipt;
//   - contradictory evidence (a bank mode that points at the cash account, or
//     a cash account that is reached through a bank mode) is not a cash
//     receipt: it is a refusal, because the truth of the entry cannot be
//     told;
//   - a receipt that is not cash and carries no usable mode is a draft that
//     may still be saved: the stage decides whether it is refused.

import { and, eq } from 'drizzle-orm'
import { accountingSettings, chartOfAccounts, modesOfPayment } from '@/lib/db/schema'
import { normalizeMethodKey } from '@/lib/accounting/knet-method'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbOrTx = any

/** The answer of the classifier. */
export type PaymentEntryClassification =
  /** The entry is not a receipt of a customer: the rule does not apply. */
  | { kind: 'not_applicable' }
  /** The entry takes cash: it has to be a direct collection. */
  | { kind: 'cash'; cashAccountId: string | null }
  /** The entry is a non-cash receipt. */
  | {
      kind: 'non_cash'
      /** The mode of payment, when it exists and is enabled. */
      modeId: string | null
      /** True when the mode exists and is enabled. */
      modeUsable: boolean
      /** The account the money is received into. */
      accountId: string | null
    }
  /** The evidence of the entry contradicts itself. */
  | { kind: 'invalid'; reason: string }

/**
 * Classifies a payment entry of a customer.
 */
export async function classifyPaymentEntry(
  tx: DbOrTx,
  tenantId: string,
  input: {
    paymentType: string
    partyType: string | null
    modeOfPaymentId: string | null
    paidToAccountId: string | null
  }
): Promise<PaymentEntryClassification> {
  // The rule is about the receipts of a customer. A payment to a supplier and
  // an internal transfer are outside of it.
  if (input.paymentType !== 'receive' || input.partyType !== 'customer') {
    return { kind: 'not_applicable' }
  }

  const [settings] = await tx
    .select({ cashAccountId: accountingSettings.defaultCashAccountId })
    .from(accountingSettings)
    .where(eq(accountingSettings.tenantId, tenantId))
    .limit(1)

  const cashAccountId = settings?.cashAccountId ?? null

  const [mode] = input.modeOfPaymentId
    ? await tx
        .select({
          id: modesOfPayment.id,
          type: modesOfPayment.type,
          methodKey: modesOfPayment.methodKey,
          defaultAccountId: modesOfPayment.defaultAccountId,
          defaultAccountType: chartOfAccounts.accountType,
          isEnabled: modesOfPayment.isEnabled,
        })
        .from(modesOfPayment)
        .leftJoin(
          chartOfAccounts,
          and(
            eq(chartOfAccounts.tenantId, tenantId),
            eq(modesOfPayment.defaultAccountId, chartOfAccounts.id),
          )
        )
        .where(
          and(
            eq(modesOfPayment.tenantId, tenantId),
            eq(modesOfPayment.id, input.modeOfPaymentId),
          )
        )
        .limit(1)
    : []

  const [receiving] = input.paidToAccountId
    ? await tx
        .select({
          id: chartOfAccounts.id,
          rootType: chartOfAccounts.rootType,
          accountType: chartOfAccounts.accountType,
          isGroup: chartOfAccounts.isGroup,
          isActive: chartOfAccounts.isActive,
        })
        .from(chartOfAccounts)
        .where(
          and(
            eq(chartOfAccounts.tenantId, tenantId),
            eq(chartOfAccounts.id, input.paidToAccountId),
          )
        )
        .limit(1)
    : []

  const methodIsCash = mode !== undefined && normalizeMethodKey(mode.methodKey) === 'cash'
  const modeIsCash =
    mode !== undefined &&
    (mode.type === 'cash' || methodIsCash)

  const modeIsBank =
    mode !== undefined &&
    mode.type === 'bank' &&
    !methodIsCash

  const modePointsAtCash =
    mode !== undefined &&
    (mode.defaultAccountType === 'cash' ||
      (cashAccountId !== null && mode.defaultAccountId === cashAccountId))

  const receivingIsCash =
    receiving !== undefined &&
    (receiving.accountType === 'cash' ||
      (cashAccountId !== null && receiving.id === cashAccountId))

  // Contradictory evidence: the mode says bank and points at the cash
  // account, or the money is received into the cash account through a bank
  // mode. The truth of the entry cannot be told, so it is refused.
  if (modeIsBank && modePointsAtCash) {
    return { kind: 'invalid', reason: 'the bank mode of the receipt points at the cash account' }
  }
  if (modeIsBank && receivingIsCash) {
    return { kind: 'invalid', reason: 'the money is received into the cash account through a bank mode' }
  }

  if (modeIsCash || modePointsAtCash || receivingIsCash) {
    return { kind: 'cash', cashAccountId }
  }

  return {
    kind: 'non_cash',
    modeId: mode && mode.isEnabled ? mode.id : null,
    modeUsable: mode !== undefined && mode.isEnabled,
    accountId: input.paidToAccountId,
  }
}

/**
 * True when the money of the entry was received in cash, read from the
 * evidence of the entry itself (R09: a later allocation looks at the
 * original posting evidence, never at the label of today).
 */
export async function isCashPaymentEntry(
  tx: DbOrTx,
  tenantId: string,
  input: {
    paymentType: string
    partyType: string | null
    modeOfPaymentId: string | null
    paidToAccountId: string | null
  }
): Promise<boolean> {
  const classification = await classifyPaymentEntry(tx, tenantId, input)
  return classification.kind === 'cash'
}
