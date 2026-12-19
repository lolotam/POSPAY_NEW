import { randomUUID } from 'node:crypto'
import { seedBookingCompany, seedBookingShift, reserveFixture, type FixtureQuery } from '../booking/test-support/fixtures'

async function seedDepositRegister(query: FixtureQuery, tenantId: string, branchId: string, userId: string, code: string) {
  const [warehouse, profileId, openingId] = [randomUUID(), randomUUID(), randomUUID()]
  await query(`INSERT INTO warehouses (id, tenant_id, branch_id, name, code) VALUES ($1,$2,$3,$4,$4)`,
    [warehouse, tenantId, branchId, code])
  await query(`INSERT INTO pos_profiles (id, tenant_id, branch_id, warehouse_id, name) VALUES ($1,$2,$3,$4,$5)`,
    [profileId, tenantId, branchId, warehouse, code])
  await query(`INSERT INTO pos_profile_users (tenant_id, pos_profile_id, user_id) VALUES ($1,$2,$3)`,
    [tenantId, profileId, userId])
  await query(`INSERT INTO pos_opening_entries (id, tenant_id, branch_id, pos_profile_id, warehouse_id, user_id, entry_number)
    VALUES ($1,$2,$3,$4,$5,$6,$7)`, [openingId, tenantId, branchId, profileId, warehouse, userId, code])
  await query(`INSERT INTO pos_opening_balances (tenant_id, opening_entry_id, payment_method, opening_amount)
    VALUES ($1,$2,'cash','20.000')`, [tenantId, openingId])
  return { openingId, profileId, branchId, tenantId, userId }
}

export async function seedDepositCompany(query: FixtureQuery, options: {
  country: 'KW' | 'SA'
  currency: 'KWD' | 'SAR'
  autoPost: boolean
}) {
  const company = await seedBookingCompany(query)
  const { tenantId, east, west, otherStaff, actor } = company
  await query('UPDATE tenants SET country = $2, currency = $3 WHERE id = $1',
    [tenantId, options.country, options.currency])
  await seedBookingShift(query, company)
  await seedBookingShift(query, company, { branchId: west, staffUserId: otherStaff })
  const appointment = await reserveFixture(query, company)
  const otherAppointment = await reserveFixture(query, company, { branch: west, staff: otherStaff })
  const register = await seedDepositRegister(query, tenantId, east, actor, 'east')
  const otherRegister = await seedDepositRegister(query, tenantId, west, otherStaff, 'west')
  const [cash, bank, advance] = [randomUUID(), randomUUID(), randomUUID()]
  await query(`INSERT INTO chart_of_accounts (id, tenant_id, account_number, name, root_type, account_type, currency)
    VALUES ($2,$1,'1000','Cash','asset','cash',$5), ($3,$1,'1010','Bank','asset','bank',$5),
      ($4,$1,'2000','Customer Advances','liability','payable',$5)`, [tenantId, cash, bank, advance, options.currency])
  await query(`INSERT INTO accounting_settings (tenant_id, default_cash_account_id, default_bank_account_id,
    default_advance_received_account_id, auto_post_sales) VALUES ($1,$2,$3,$4,$5)`,
  [tenantId, cash, bank, advance, String(options.autoPost)])
  await query(`INSERT INTO modes_of_payment (tenant_id, name, type, method_key, default_account_id)
    VALUES ($1,'Bank transfer','bank','bank_transfer',$2)`, [tenantId, bank])
  if (options.country === 'KW' && options.currency === 'KWD') {
    await query(`INSERT INTO modes_of_payment (tenant_id, name, type, method_key, default_account_id)
      VALUES ($1,'Wamd','bank','wamd',$2)`, [tenantId, bank])
  }
  return {
    ...company, appointment, otherAppointment, cash, bank, advance, register, otherRegister,
    revokeActor: () => query("UPDATE users SET role = 'report_user' WHERE tenant_id = $1 AND id = $2", [tenantId, actor]),
  }
}

export async function seedDepositTenants(query: FixtureQuery) {
  const eligible = await seedDepositCompany(query, { country: 'KW', currency: 'KWD', autoPost: true })
  const ineligible = await seedDepositCompany(query, { country: 'SA', currency: 'SAR', autoPost: false })
  return { eligible, ineligible }
}

export function expectExactDepositMoney(actual: string, expected: string) {
  expect(actual).toBe(expected)
}

/** The part of a SQL session the deposit fixtures need. */
export interface DepositSqlSession {
  query: (text: string, params?: unknown[]) => Promise<{ rows: unknown[] }>
}

/**
 * A deposit of a company that has collected money, built the way the
 * application builds it: the row is born empty, the event of the collection
 * carries the money, and the row is updated in the same transaction.
 *
 * The caller runs it inside a transaction: the guard of the deposit only
 * accepts a collection whose event belongs to the transaction of the update.
 */
export async function seedCollectedDeposit(session: DepositSqlSession, company: {
  tenantId: string
  appointmentId: string
  customerId: string
  actorId: string
  branchId: string
  currency: string
  openingId: string | null
}, options: {
  amount?: string
  method?: 'cash' | 'wamd' | 'online'
  depositId?: string
  gatewayTransactionId?: string | null
} = {}) {
  const depositId = options.depositId ?? randomUUID()
  const amount = options.amount ?? '2'
  const method = options.method ?? 'cash'
  await session.query(`INSERT INTO service_deposits (id, tenant_id, appointment_id, customer_id, quote_lines,
    quoted_total, agreed_amount, currency, state, created_by)
    VALUES ($1,$2,$3,$4,'[]',8,2,$5,'awaiting',$6)`,
  [depositId, company.tenantId, company.appointmentId, company.customerId, company.currency, company.actorId])
  await session.query(`INSERT INTO service_deposit_events (tenant_id, deposit_id, sequence, operation_id, kind,
    amount, currency, branch_id, actor_id, actor_kind, method, pos_opening_entry_id, posting_state, occurred_at,
    gateway_transaction_id)
    VALUES ($1,$2,1,gen_random_uuid(),'collect',$3,$4,$5,$6,'staff',$7,$8,'disabled',now(),$9)`,
  [company.tenantId, depositId, amount, company.currency, company.branchId, company.actorId, method,
    method === 'cash' ? company.openingId : null, options.gatewayTransactionId ?? null])
  await session.query(`UPDATE service_deposits SET collected=$3, collecting_branch_id=$2, state='held'
    WHERE id=$1`, [depositId, company.branchId, amount])
  return depositId
}

