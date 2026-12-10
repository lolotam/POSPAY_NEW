/**
 * The mode of payment of KNET (station 3.4, decision D1).
 *
 * KNET is a payment method of its own: the money of a KNET tender is money of
 * the bank, not money of the drawer. Every company therefore needs a row of
 * `modes_of_payment` with the key `knet` that points at its bank account,
 * otherwise the posting of a KNET tender would fall back to the cash account
 * of the company and the drawer of the shift would be wrong.
 *
 * The row is written when the company is seeded and when its accounting is set
 * up. A company that was set up before KNET existed gets it here, the first
 * time a KNET tender is posted: the function is idempotent and never touches a
 * row that is already there.
 */

import { and, eq, sql } from 'drizzle-orm'
import { accountingSettings, chartOfAccounts, modesOfPayment } from '@/lib/db/schema'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbOrTx = any

/** The key of the mode of payment of KNET. */
export const KNET_METHOD_KEY = 'knet'

/** The name the mode of payment carries in the interface of the company. */
export const KNET_MODE_NAME = 'KNET'

/**
 * The bank account of the company: the account of the mode of payment of a
 * bank transfer, else the default bank account of its accounting settings,
 * else the bank group of its chart of accounts.
 */
async function resolveBankAccountId(db: DbOrTx, tenantId: string): Promise<string | null> {
  const [bankMode] = await db
    .select({ defaultAccountId: modesOfPayment.defaultAccountId })
    .from(modesOfPayment)
    .where(and(
      eq(modesOfPayment.tenantId, tenantId),
      eq(modesOfPayment.methodKey, 'bank_transfer'),
    ))
    .limit(1)

  if (bankMode?.defaultAccountId) return bankMode.defaultAccountId

  const [settings] = await db
    .select({ bankAccountId: accountingSettings.defaultBankAccountId })
    .from(accountingSettings)
    .where(eq(accountingSettings.tenantId, tenantId))
    .limit(1)

  if (settings?.bankAccountId) return settings.bankAccountId

  const [bankAccount] = await db
    .select({ id: chartOfAccounts.id })
    .from(chartOfAccounts)
    .where(and(
      eq(chartOfAccounts.tenantId, tenantId),
      eq(chartOfAccounts.accountNumber, '1120'),
    ))
    .limit(1)

  return bankAccount?.id ?? null
}

/**
 * Makes sure the company has a mode of payment for KNET, and returns the
 * account it points at (or `null` when the company has no bank account yet).
 *
 * The write is idempotent: a company that already has the row keeps it, with
 * the account its owner chose.
 *
 * A row that was written before the company had a bank account carries no
 * account. It is filled in here as soon as the company has one, so the mode
 * of payment of KNET never keeps a `null` account and the KNET money is
 * never posted to the cash account of the company.
 */
export async function ensureKnetModeOfPayment(
  db: DbOrTx,
  tenantId: string,
): Promise<string | null> {
  const [existing] = await db
    .select({ defaultAccountId: modesOfPayment.defaultAccountId })
    .from(modesOfPayment)
    .where(and(
      eq(modesOfPayment.tenantId, tenantId),
      eq(modesOfPayment.methodKey, KNET_METHOD_KEY),
    ))
    .limit(1)

  if (existing) {
    if (existing.defaultAccountId) return existing.defaultAccountId

    // The row exists without an account: the company had no bank account when
    // it was written. The account is filled in now, when there is one.
    const accountId = await resolveBankAccountId(db, tenantId)
    if (!accountId) return null

    await db
      .update(modesOfPayment)
      .set({ defaultAccountId: accountId })
      .where(and(
        eq(modesOfPayment.tenantId, tenantId),
        eq(modesOfPayment.methodKey, KNET_METHOD_KEY),
      ))

    return accountId
  }

  const accountId = await resolveBankAccountId(db, tenantId)

  await db.insert(modesOfPayment).values({
    tenantId,
    name: KNET_MODE_NAME,
    type: 'bank',
    methodKey: KNET_METHOD_KEY,
    defaultAccountId: accountId,
    isEnabled: true,
    sortOrder: 5,
  }).onConflictDoNothing({
    target: [modesOfPayment.tenantId, modesOfPayment.methodKey],
    // The unique index of the method is partial
    // (`idx_modes_of_payment_tenant_method_key ON modes_of_payment(tenant_id, method_key) WHERE method_key IS NOT NULL`).
    // The predicate of the index has to travel with the conflict target, or
    // Postgres cannot infer the index and refuses the statement with 42P10
    // ("there is no unique or exclusion constraint matching the ON CONFLICT
    // specification").
    where: sql`${modesOfPayment.methodKey} IS NOT NULL`,
  })

  return accountId
}
