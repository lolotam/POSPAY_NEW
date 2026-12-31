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

import { and, asc, eq, isNull, or, sql } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import { accountingSettings, chartOfAccounts, modesOfPayment } from '@/lib/db/schema'
import { GLAccountInvalidError, lockTenantUsageForGL } from '@/lib/accounting/gl'
import { isKnet, KNET_METHOD_KEY } from '@/lib/accounting/knet-method'
import { knetBankAccountRefusal as markKnetBankAccountRefusal } from '@/lib/accounting/knet-bank-account-setting'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbOrTx = any

/**
 * The refusal of the mapping of the mode of payment of KNET: the typed refusal
 * of the ledger, named by the setting the owner has to fix (fix round 1,
 * P2-1).
 */
function knetAccountInvalid(message: string) {
  return markKnetBankAccountRefusal(new GLAccountInvalidError(message))
}

/**
 * The key of the mode of payment of KNET.
 *
 * The key lives in the leaf module of the name of the method
 * (src/lib/accounting/knet-method.ts), so the schema of a request may read it
 * without dragging the ledger with it.
 */
export { KNET_METHOD_KEY }

/** The name the mode of payment carries in the interface of the company. */
export const KNET_MODE_NAME = 'KNET'

const depositBankNames = { wamd: 'wamd', bank_transfer: 'bank transfer', knet: 'knet', card: 'credit card' } as const

export async function provisionSalonWamdMode(tx: TenantDb, tenantId: string, bankAccountId: string | null) {
  const [existing] = await tx.select({ id: modesOfPayment.id }).from(modesOfPayment).where(and(
    eq(modesOfPayment.tenantId, tenantId), or(eq(modesOfPayment.methodKey, 'wamd'),
      and(isNull(modesOfPayment.methodKey), sql`lower(btrim(${modesOfPayment.name})) = 'wamd'`)),
  )).limit(1)
  if (!existing) await tx.insert(modesOfPayment).values({
    tenantId, name: 'Wamd', methodKey: 'wamd', type: 'bank',
    defaultAccountId: await readBankAccountId(tx, tenantId, bankAccountId), sortOrder: 6,
  }).onConflictDoNothing()
}

/**
 * The bank account of the mode of payment of a deposit.
 *
 * The money of a deposit lands on an account of its OWN currency: an account
 * of another currency never carries it (station 4.11, Carbon round 4,
 * finding 8). The currency is therefore read with the mode, and a request
 * that reserved an account of another currency may never be confirmed.
 *
 * @param tx - The transaction of the company
 * @param tenantId - The company of the mode of payment
 * @param method - The mode of payment of the deposit
 * @param lock - The row is read FOR SHARE (it is a mapping of the company)
 * @param currency - The currency of the money of the deposit
 */
export async function readDepositBankMode(
  tx: TenantDb, tenantId: string, method: keyof typeof depositBankNames, lock = false, currency?: string,
) {
  const query = tx.select().from(modesOfPayment).where(and(eq(modesOfPayment.tenantId, tenantId),
    or(eq(modesOfPayment.methodKey, method), and(isNull(modesOfPayment.methodKey),
      sql`lower(btrim(${modesOfPayment.name})) = ${depositBankNames[method]}`))))
  const modes = lock ? await query.for('share') : await query
  const keyed = modes.find(mode => mode.methodKey === method)
  const mode = keyed ?? (modes.length === 1 ? modes[0] : null)
  return mode?.isEnabled && mode.type === 'bank'
    ? readBankAccountId(tx, tenantId, mode.defaultAccountId, currency) : null
}

/**
 * The characters the normalisation of the helper of the method of payment
 * removes (src/lib/accounting/knet-method.ts): the whitespace of
 * ECMAScript, the same set `String.prototype.trim()` removes.
 *
 * The class of POSIX (`[[:space:]]`) is NOT used, because it depends on the
 * locale of the server: it never removes U+FEFF, and it removes U+00A0
 * only in some locales (PGlite and some containers run with LC_CTYPE=C).
 * The SQL and the helper have to read the SAME key: a key the helper calls
 * KNET is a key the SQL finds.
 */
const trimmedModeKeyChars = sql.raw(
  '[\\u0009\\u000A\\u000B\\u000C\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]',
)

// Match legacy keys as well as keys stored by the current routes.
export const normalizedModeKey = sql<string>`lower(regexp_replace(${modesOfPayment.methodKey}, '^${trimmedModeKeyChars}+|${trimmedModeKeyChars}+$', '', 'g'))`
const preferCanonicalKnet = sql`(${modesOfPayment.methodKey} = ${KNET_METHOD_KEY}) desc`

/**
 * Reads an account of the company and keeps it only when it is a bank account
 * that can carry a voucher (R36).
 *
 * The mode of payment of KNET points at a bank account, never at another
 * account: an account of another company, an account that is not a bank
 * account, an account that is deactivated and a group of accounts are all
 * refused here.
 */
export async function readBankAccountId(
  db: DbOrTx,
  tenantId: string,
  accountId: string | null | undefined,
  currency?: string,
): Promise<string | null> {
  if (!accountId) return null

  const [account] = await db
    .select({
      id: chartOfAccounts.id,
      accountType: chartOfAccounts.accountType,
      isActive: chartOfAccounts.isActive,
      isGroup: chartOfAccounts.isGroup,
      currency: chartOfAccounts.currency,
    })
    .from(chartOfAccounts)
    .where(and(
      eq(chartOfAccounts.id, accountId),
      eq(chartOfAccounts.tenantId, tenantId),
    ))
    .limit(1)

  if (!account) return null
  if (account.accountType !== 'bank') return null
  if (!account.isActive || account.isGroup) return null
  // The money of a deposit lands on an account of its own currency: an account
  // of another currency never carries it.
  if (currency && account.currency !== currency) return null

  return account.id
}

/**
 * The account the mode of payment of KNET of the company points at (or null
 * when the company has no such mode of payment, or when it points at no
 * account at all).
 *
 * The row is READ here and never WRITTEN: a refusal never leaves a row
 * behind.
 *
 * @param db - The handle of the caller (a transaction of the company)
 * @param tenantId - The company of the mode of payment
 */
export async function readKnetModeAccountId(db: DbOrTx, tenantId: string, lock = false): Promise<string | null> {
  // Station 0189: the usage row (slot 12) precedes the mode row and the
  // accounts of the ledger (slot 13). The mode row is taken FOR NO KEY UPDATE
  // when the caller opts in: a later compare-and-set of the same row (group
  // or empty account) is then owned by this transaction, and two writers
  // never meet on a shared-to-update upgrade.
  if (lock) await lockTenantUsageForGL(db, tenantId)

  const query = db
    .select({ id: modesOfPayment.id, defaultAccountId: modesOfPayment.defaultAccountId })
    .from(modesOfPayment)
    .where(and(
      eq(modesOfPayment.tenantId, tenantId),
      eq(normalizedModeKey, KNET_METHOD_KEY),
      // A mode of payment the owner switched off is not a mapping any more:
      // the money of a KNET amount never lands on the account of a row that
      // is disabled, the way the mode of payment of any other method is
      // ignored when it is disabled (resolvePaymentAccountFromMode).
      eq(modesOfPayment.isEnabled, true),
    ))
    .orderBy(preferCanonicalKnet, asc(modesOfPayment.id))
  const [mode] = lock
    ? await query.for('no key update').limit(1)
    : await query.limit(1)

  return mode?.defaultAccountId ?? null
}

/**
 * The bank account of the company: the account of the mode of payment of a
 * bank transfer, else the default bank account of its accounting settings,
 * else any bank account of its chart of accounts (R36, P2-b).
 *
 * Every candidate is read as a bank account of the company (R36): the money
 * of a KNET amount is money of the bank, so a row that points at another kind
 * of account is not a candidate.
 */
export async function resolveBankAccountId(db: DbOrTx, tenantId: string, currency?: string): Promise<string | null> {
  const methodKey = 'bank_transfer'
  const [bankMode] = await db
    .select({ defaultAccountId: modesOfPayment.defaultAccountId })
    .from(modesOfPayment)
    .where(and(
      eq(modesOfPayment.tenantId, tenantId),
      eq(normalizedModeKey, methodKey),
      // A mode of payment the owner switched off is not a candidate: the bank
      // account of the company is looked for in its settings and in its chart
      // of accounts instead.
      eq(modesOfPayment.isEnabled, true),
    ))
    .orderBy(sql`(${modesOfPayment.methodKey} = ${methodKey}) desc`, asc(modesOfPayment.id))
    .limit(1)

  const bankModeAccountId = await readBankAccountId(db, tenantId, bankMode?.defaultAccountId, currency)
  if (bankModeAccountId) return bankModeAccountId

  const [settings] = await db
    .select({ bankAccountId: accountingSettings.defaultBankAccountId })
    .from(accountingSettings)
    .where(eq(accountingSettings.tenantId, tenantId))
    .limit(1)

  const settingsAccountId = await readBankAccountId(db, tenantId, settings?.bankAccountId, currency)
  if (settingsAccountId) return settingsAccountId

  return findAnyBankAccountId(db, tenantId, currency)
}

/**
 * Any bank account of the company (R36, P2-b).
 *
 * The money of a KNET amount is money of the bank, so the account it lands on
 * is an active account of the company, of the bank type, that is not a group
 * of accounts. The company is not required to keep its bank under the number
 * 1120: that number is the group of the banks of the default chart of
 * accounts, and a group never carries a voucher.
 *
 * The order is fixed (the number of the account, then its identifier), so
 * two postings of the same company always pick the same bank account.
 *
 * @param db - The handle of the caller (a transaction of the company)
 * @param tenantId - The company whose bank account is looked for
 * @returns The identifier of a bank account of the company, or null
 */
export async function findAnyBankAccountId(db: DbOrTx, tenantId: string, currency?: string): Promise<string | null> {
  const [bankAccount] = await db
    .select({ id: chartOfAccounts.id })
    .from(chartOfAccounts)
    .where(and(
      eq(chartOfAccounts.tenantId, tenantId),
      eq(chartOfAccounts.accountType, 'bank'),
      eq(chartOfAccounts.isActive, true),
      eq(chartOfAccounts.isGroup, false),
      currency ? eq(chartOfAccounts.currency, currency) : undefined,
    ))
    .orderBy(asc(chartOfAccounts.accountNumber), asc(chartOfAccounts.id))
    .limit(1)

  return bankAccount?.id ?? null
}

/**
 * The refusal of a mode of payment of KNET that points at an account that is
 * not a bank account of the company (R36).
 *
 * The money of a KNET amount is money of the bank, never money of the drawer.
 * A company that points its mode of payment of KNET at its cash account (or at
 * any account that is not a bank account) is refused with the code of the
 * refusal (GL_ACCOUNT_INVALID, 400): the mapping is never used.
 *
 * @param db - The handle of the caller (a transaction of the company)
 * @param tenantId - The company of the mode of payment
 * @param methodKey - The key of the method of the mode of payment
 * @param defaultAccountId - The account the mode of payment points at
 * @returns The refusal, or null when the mode of payment may be written
 */
export async function knetBankAccountRefusal(
  db: DbOrTx,
  tenantId: string,
  methodKey: string | null | undefined,
  defaultAccountId: string | null | undefined,
): Promise<GLAccountInvalidError | null> {
  if (!isKnet(methodKey)) return null

  // A mode of payment without an account is allowed: the money of the KNET
  // amounts lands on the default bank account of the company until the owner
  // chooses the account of the mode of payment.
  if (!defaultAccountId) return null

  const [account] = await db
    .select({
      id: chartOfAccounts.id,
      name: chartOfAccounts.name,
      accountType: chartOfAccounts.accountType,
      isActive: chartOfAccounts.isActive,
      isGroup: chartOfAccounts.isGroup,
    })
    .from(chartOfAccounts)
    .where(and(
      eq(chartOfAccounts.id, defaultAccountId),
      eq(chartOfAccounts.tenantId, tenantId),
    ))
    .limit(1)

  if (!account) {
    return knetAccountInvalid(
      'The account of the mode of payment of KNET is not an account of this company. Go to Settings → Accounting to choose the bank account of the company.',
    )
  }

  if (account.accountType !== 'bank') {
    return knetAccountInvalid(
      `The mode of payment of KNET cannot point at "${account.name}": the money of a KNET amount is money of the bank. Go to Settings → Accounting to choose the bank account of the company.`,
    )
  }

  if (!account.isActive || account.isGroup) {
    return knetAccountInvalid(
      `The bank account of the KNET payments ("${account.name}") cannot carry a voucher. Go to Settings → Accounting to choose another account.`,
    )
  }

  return null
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
 *
 * A mode of payment that the owner SWITCHED OFF is not a mapping: it never
 * takes control of the posting of a KNET amount, and it is never written
 * here. The money of a KNET amount then lands on the bank account of the
 * company, the way it lands on it when the company has no mode of payment
 * of KNET at all.
 */
export async function ensureKnetModeOfPayment(
  db: DbOrTx,
  tenantId: string,
  /**
   * The bank account the row must point at, when the caller resolved it.
   *
   * The caller that resolved the bank account of the company passes it here,
   * so the row of the mode of payment names the account the money actually
   * lands on, and not another bank account of the same company.
   */
  accountId?: string | null,
): Promise<string | null> {
  const [existing] = await db
    .select({ id: modesOfPayment.id, defaultAccountId: modesOfPayment.defaultAccountId })
    .from(modesOfPayment)
    .where(and(
      eq(modesOfPayment.tenantId, tenantId),
      eq(normalizedModeKey, KNET_METHOD_KEY),
      // A mode of payment the owner switched off is not a mapping (see
      // readKnetModeAccountId): it never takes control of the posting of a
      // KNET amount, and it is never written here.
      eq(modesOfPayment.isEnabled, true),
    ))
    .orderBy(preferCanonicalKnet, asc(modesOfPayment.id))
    .limit(1)

  if (existing) {
    if (existing.defaultAccountId) {
      // The row carries an account: it is kept when it can carry the money of
      // the bank, and it is validated (the money of a KNET amount is money
      // of the bank: an account of another company, an account that was
      // deactivated and a group of accounts never carry it).
      const usable = await readBankAccountId(db, tenantId, existing.defaultAccountId)
      if (usable) return usable

      // The row carries an account that cannot carry the money of the bank.
      // Only a GROUP of bank accounts (the 1120 group the old setup wrote) is
      // replaced with the bank account of the company; any other account
      // (cash, another type, another company, a deactivated account) is a
      // mapping the owner must fix, so it is refused and never overwritten.
      const [mapped] = await db
        .select({ accountType: chartOfAccounts.accountType, isGroup: chartOfAccounts.isGroup })
        .from(chartOfAccounts)
        .where(and(
          eq(chartOfAccounts.id, existing.defaultAccountId),
          eq(chartOfAccounts.tenantId, tenantId),
        ))
        .limit(1)
      if (!mapped || !mapped.isGroup || mapped.accountType !== 'bank') {
        throw knetAccountInvalid(
          'The mode of payment of KNET points at an account that is not a bank account. Go to Settings → Accounting to choose the bank account of the company.',
        )
      }

      // The write is a COMPARE AND SET (the row still carries the account it
      // carried), so a writer that changed the row in the meantime is never
      // overwritten.
      const resolvedAccountId = accountId ?? (await resolveBankAccountId(db, tenantId))
      if (!resolvedAccountId) return null

      // Station 0189: the usage row (slot 12) is held before the write, whose
      // account foreign key takes KEY SHARE on chart_of_accounts (slot 13).
      await lockTenantUsageForGL(db, tenantId)

      const replaced = await db
        .update(modesOfPayment)
        .set({ defaultAccountId: resolvedAccountId })
        .where(and(
          eq(modesOfPayment.tenantId, tenantId),
          eq(modesOfPayment.id, existing.id),
          eq(normalizedModeKey, KNET_METHOD_KEY),
          eq(modesOfPayment.defaultAccountId, existing.defaultAccountId),
        ))
        .returning({ defaultAccountId: modesOfPayment.defaultAccountId })

      if (replaced.length > 0) {
        return validatedBankAccountId(db, tenantId, replaced[0].defaultAccountId)
      }

      // The row was changed by somebody else between the read and the write:
      // the account it carries is read again, and it is validated.
      return readValidatedKnetAccount(db, tenantId)
    }

    // The row exists without an account: the company had no bank account when
    // it was written. The account is filled in now, when there is one.
    const resolvedAccountId = accountId ?? (await resolveBankAccountId(db, tenantId))
    if (!resolvedAccountId) return null

    // The write fills a row that still carries NO account (R36, fix round 2,
    // P3): a row that was filled by somebody else in the meantime keeps the
    // account it carries, so two postings of the same company never fight
    // over the account of the KNET money.
    // Station 0189: the usage row (slot 12) is held before the write, whose
    // account foreign key takes KEY SHARE on chart_of_accounts (slot 13).
    await lockTenantUsageForGL(db, tenantId)

    const filled = await db
      .update(modesOfPayment)
      .set({ defaultAccountId: resolvedAccountId })
      .where(and(
        eq(modesOfPayment.tenantId, tenantId),
        eq(modesOfPayment.id, existing.id),
        eq(normalizedModeKey, KNET_METHOD_KEY),
        isNull(modesOfPayment.defaultAccountId),
      ))
      .returning({ defaultAccountId: modesOfPayment.defaultAccountId })

    if (filled.length > 0) {
      return validatedBankAccountId(db, tenantId, filled[0].defaultAccountId)
    }

    // The row was filled by somebody else between the read and the write: the
    // account it carries is read again, and it is kept only when it is a bank
    // account of the company (the money of a KNET amount is money of the
    // bank).
    return readValidatedKnetAccount(db, tenantId)
  }

  const resolvedAccountId = accountId ?? (await resolveBankAccountId(db, tenantId))

  // A row whose key is KNET once normalised (` KNET `, `KNET`, `\u00A0knet`) IS
  // the row of KNET of the company. The read above only keeps the ENABLED rows,
  // and the unique index of the method is built on the RAW `method_key`, so an
  // insert would not conflict with a legacy row that was written with another
  // case or with spaces: it would create a SECOND, enabled KNET row next to the
  // row the owner switched off.
  //
  // The row that is switched off is read here, on the normalised key, so it is
  // found whatever it was written with. A row that is switched off is not a
  // mapping and is never written here: the money of the KNET amounts lands on
  // the bank account of the company, and the row of the owner is left alone.
  const [disabled] = await db
    .select({ id: modesOfPayment.id })
    .from(modesOfPayment)
    .where(and(
      eq(modesOfPayment.tenantId, tenantId),
      eq(normalizedModeKey, KNET_METHOD_KEY),
      eq(modesOfPayment.isEnabled, false),
    ))
    .orderBy(preferCanonicalKnet, asc(modesOfPayment.id))
    .limit(1)

  // Station 0189: the usage row (slot 12) is held before the write, whose
  // account foreign key takes KEY SHARE on chart_of_accounts (slot 13).
  if (!disabled) {
    await lockTenantUsageForGL(db, tenantId)
    await db.insert(modesOfPayment).values({
      tenantId,
      name: KNET_MODE_NAME,
      type: 'bank',
      methodKey: KNET_METHOD_KEY,
      defaultAccountId: resolvedAccountId,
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
  }

  // The write may have LOST the race (R36, fix round 4, P1): the row of the
  // company then carries the account of the writer that won it, and that
  // account is the one the money of the KNET amounts lands on. The row is
  // read again here, and the account it carries is validated: the caller
  // posts to the account of the row, never to the account it had picked
  // before the race.
  const currentAccountId = await readKnetModeAccountId(db, tenantId)
  if (currentAccountId) return validatedBankAccountId(db, tenantId, currentAccountId)

  // No ENABLED row carries the money of the bank: the row that owns the key
  // of the mode of payment of KNET is a row the owner SWITCHED OFF (the
  // write above changed nothing at all), or the row of the company was
  // written with no account.
  //
  // A row that is disabled is not a mapping: the money of the KNET amounts
  // lands on the bank account of the company (the one the caller resolved),
  // and never on the account of the disabled row. The disabled row is left
  // alone: the owner switched it off.
  if (!resolvedAccountId) return null

  return readBankAccountId(db, tenantId, resolvedAccountId)
}

/**
 * The account the row of the mode of payment of KNET carries, when that
 * account can carry the money of the bank.
 *
 * The row is read again (the write of the caller may have lost the race), and
 * the account it carries is kept only when it is an active account of the
 * company, of the bank type, that is not a group of accounts. Any other
 * account is refused with the typed error of the ledger.
 *
 * @param db - The handle of the caller (a transaction of the company)
 * @param tenantId - The company of the mode of payment
 * @returns The identifier of the bank account, or null when the row carries
 *   no account at all
 */
async function readValidatedKnetAccount(db: DbOrTx, tenantId: string): Promise<string | null> {
  const currentAccountId = await readKnetModeAccountId(db, tenantId)
  if (!currentAccountId) return null

  return validatedBankAccountId(db, tenantId, currentAccountId)
}

/**
 * The account, when it can carry the money of the bank, and the typed refusal
 * of the ledger when it cannot.
 *
 * @param db - The handle of the caller (a transaction of the company)
 * @param tenantId - The company of the account
 * @param accountId - The account to validate
 */
async function validatedBankAccountId(
  db: DbOrTx,
  tenantId: string,
  accountId: string,
): Promise<string> {
  const bankAccountId = await readBankAccountId(db, tenantId, accountId)
  if (!bankAccountId) {
    throw knetAccountInvalid(
      'The mode of payment of KNET points at an account that cannot carry the money of the bank. Go to Settings → Accounting to choose the bank account of the company.',
    )
  }

  return bankAccountId
}
