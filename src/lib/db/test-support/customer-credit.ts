import { commands } from './offline-commands'
import { withAuthTenantTransaction } from '@/lib/db/with-auth-tenant'
import type { TenantDb } from '@/lib/db/tenant-context'
import { sql } from 'drizzle-orm'

export async function asActor<T>(fn: (db: TenantDb) => Promise<T>) {
  return withAuthTenantTransaction(async (_, db) => {
    const role = await db.execute(sql`select current_user as actor`)
    expect(role.rows[0].actor).toBe('app_user')
    return fn(db)
  })
}

export async function customerFixture() {
  const f = await commands()
  const { pg, a, a1, a2, b, b1, cashier, deviceId, grantId } = f
  const tenantId = a.tenantId
  const customerId = crypto.randomUUID()
  const foreignId = crypto.randomUUID()
  const work = crypto.randomUUID()
  const order = crypto.randomUUID()
  const vehicleInventoryId = crypto.randomUUID()
  await pg.query(`insert into customers(tenant_id,id,name,balance,credit_limit)
    values ($1,$2,'Buyer',9,100),($3,$4,'Unrelated',0,0)`, [tenantId,customerId,b.tenantId,foreignId])
  await pg.query(`insert into sales(tenant_id,branch_id,invoice_no,customer_id,subtotal,total,paid_amount,status)
    values ($1,$2,'A1',$3,40,40,0,'pending'),($1,$4,'A2',$3,20,20,0,'pending'),
    ($5,$6,'B1',$7,8,8,0,'pending')`, [tenantId,a1.branchId,customerId,a2.branchId,b.tenantId,b1.branchId,foreignId])
  await pg.query(`insert into sales_orders(tenant_id,id,order_no,warehouse_id,customer_id,status,total,credit_held,credit_currency)
    values($1,$2,'SO',$3,$4,'confirmed',15,15,'KWD')`, [tenantId,order,a2.warehouseId,customerId])
  await pg.query(`insert into work_orders(tenant_id,id,order_no,branch_id,warehouse_id,customer_id,status,total,credit_held,credit_currency)
    values($1,$2,'WO',$3,$4,$5,'confirmed',10,10,'KWD')`, [tenantId,work,a2.branchId,a2.warehouseId,customerId])
  await pg.query(`insert into warehouse_stock(tenant_id,warehouse_id,item_id,current_stock) values($1,$2,$3,6)
    on conflict(warehouse_id,item_id,tenant_id) do update set current_stock=6`, [tenantId,a1.warehouseId,f.line.itemId])
  await pg.query(`insert into vehicle_inventory(tenant_id,id,warehouse_id,asking_price) values($1,$2,$3,30)`,
    [tenantId,vehicleInventoryId,a1.warehouseId])
  await pg.query(`with d as (update pos_offline_devices set active_generation_id=gen_random_uuid(),active_device_cap=10
    where tenant_id=$1 and id=$2 returning *)
    insert into pos_offline_credit_allocations(tenant_id,branch_id,device_id,generation_id,grant_id,customer_id,
      settings_revision,currency,customer_cap,device_cap,assigned_amount,assigned_by)
    select tenant_id,branch_id,id,active_generation_id,$3,$4,0,'KWD',10,10,10,$5 from d`,
    [tenantId,deviceId,grantId,customerId,cashier])
  async function effects() {
    const tables = ['sales','sales_orders','work_orders','payments','warehouse_stock','stock_movements',
      'pos_offline_credit_allocations','document_counters','gl_entries','customers','customer_credit_transactions',
      'vehicle_inventory','vehicle_sale_details','pos_opening_entries','customer_order_operations']
    return Promise.all(tables.map(async table => (await pg.query(
      `select to_jsonb(t) as row from ${table} t where tenant_id in ($1,$2) order by to_jsonb(t)::text`,
      [tenantId,b.tenantId])).rows))
  }
  return { ...f, tenantId, customerId, foreignId, work, order, vehicleInventoryId, effects }
}

export async function policyFixture() {
  const f = await commands()
  const { pg, a, a1, a2, b, deviceId, grantId } = f
  const tenantId = a.tenantId
  const tenantBId = b.tenantId
  const policyCustomerId = crypto.randomUUID()
  const archiveCustomerId = crypto.randomUUID()
  const policyInvoiceId = crypto.randomUUID()
  const policyPaymentId = crypto.randomUUID()
  const policyPaymentReversalId = crypto.randomUUID()
  const policyAdvanceId = crypto.randomUUID()
  const standaloneJournalId = crypto.randomUUID()
  const policyTagId = crypto.randomUUID()
  const revokedRoleId = crypto.randomUUID()
  const receivableAccountId = crypto.randomUUID()
  const incomeAccountId = crypto.randomUUID()

  const createActor = async (
    name: string,
    role: string,
    options: { customRoleId?: string; accessMode?: string; branchId?: string } = {},
  ) => {
    const id = crypto.randomUUID()
    await pg.query(`insert into users(tenant_id,id,full_name,email,password_hash,role,access_mode,custom_role_id)
      values($1,$2,$3,$4,'fixture',$5,$6,$7)`, [
      tenantId, id, name,
      `${name.toLowerCase().replace(/[^a-z0-9]/g, '')}-${id.slice(0, 8)}@policy.test`,
      role, options.accessMode ?? 'company', options.customRoleId ?? null,
    ])
    if (options.branchId) {
      await pg.query(`insert into user_scopes(id,tenant_id,user_id,branch_id) values(gen_random_uuid(),$1,$2,$3)`,
        [tenantId, id, options.branchId])
    }
    return id
  }

  await pg.query(`insert into custom_roles(id,tenant_id,name,slug,base_role,is_active)
    values($1,$2,'Revoked manager',$3,'manager',true)`,
    [revokedRoleId, tenantId, `revoked-${revokedRoleId.slice(0, 8)}`])
  const policyManager = await createActor('Policy Manager', 'manager')
  const revokedManager = await createActor('Revoked Manager', 'manager', { customRoleId: revokedRoleId })
  const policyCashier = await createActor('Policy Cashier', 'cashier')
  const scopedCashier = await createActor('Scoped Cashier', 'cashier', {
    accessMode: 'scoped', branchId: a1.branchId,
  })
  const foreignActor = crypto.randomUUID()
  await pg.query(`insert into users(tenant_id,id,full_name,email,password_hash,role,access_mode)
    values($1,$2,'Foreign Policy Manager',$3,'fixture','manager','company')`,
    [tenantBId, foreignActor, `foreign-policy-${foreignActor.slice(0, 8)}@policy.test`])
  await pg.query(`insert into role_permission_overrides(tenant_id,custom_role_id,permission_key,is_granted,updated_by)
    values($1,$2,'manageCustomerCredit',false,$3)`,
    [tenantId, revokedRoleId, policyManager])

  await pg.query(`insert into customers(tenant_id,id,name,credit_limit)
    values($1,$2,'Policy Buyer',100),($1,$3,'Archive Candidate',null)`,
    [tenantId, policyCustomerId, archiveCustomerId])

  // AC-11a fixture: invoice total 80.000. The 30.000 allocated payment row and
  // its opposite reversal sibling net to zero, so posted debt starts at 80.000
  // and moves 80 -> 50 -> 80 when each row is voided in the test sequence.
  await pg.query(`insert into sales(tenant_id,id,branch_id,invoice_no,customer_id,subtotal,total,paid_amount,status)
    values($1,$2,$3,'POL-80',$4,80,80,0,'pending')`,
    [tenantId, policyInvoiceId, a1.branchId, policyCustomerId])
  await pg.query(`insert into payments(tenant_id,id,branch_id,sale_id,amount,applied_amount,method,reference,received_by)
    values($1,$2,$3,$4,30,30,'cash','POL-ALLOCATE',$5),
           ($1,$6,$3,$4,-30,-30,'cash','POL-REVERSAL',$5)`, [
    tenantId, policyPaymentId, a1.branchId, policyInvoiceId, policyManager, policyPaymentReversalId,
  ])

  // Unrelated unapplied customer advance (7.000) and standalone AR journal (4.000):
  // both are accounting rows with no reference to the policy invoice, so neither
  // may enter posted debt D.
  await pg.query(`insert into payment_entries(id,tenant_id,entry_number,payment_type,posting_date,party_type,party_id,
    party_name,paid_amount,received_amount,total_allocated_amount,unallocated_amount,status,submitted_at,submitted_by,created_by)
    values($1,$2,'POL-ADV-7','receive','2026-12-20','customer',$3,'Policy Buyer',7,7,0,7,'submitted',now(),$4,$4)`,
    [policyAdvanceId, tenantId, policyCustomerId, policyManager])
  await pg.query(`insert into chart_of_accounts(id,tenant_id,name,account_number,root_type,account_type,currency)
    values($1,$2,'Accounts Receivable','1100','asset','receivable','KWD'),
           ($3,$2,'Sales Revenue','4100','income','income_account','KWD')`,
    [receivableAccountId, tenantId, incomeAccountId])
  await pg.query(`insert into journal_entries(id,tenant_id,entry_number,entry_type,posting_date,total_debit,total_credit,
    status,remarks,submitted_at,submitted_by,created_by)
    values($1,$2,'POL-AR-4','journal','2026-12-20',4,4,'submitted','Standalone AR journal',now(),$3,$3)`,
    [standaloneJournalId, tenantId, policyManager])
  await pg.query(`insert into journal_entry_items(id,tenant_id,journal_entry_id,account_id,debit,credit,party_type,party_id,remarks)
    values(gen_random_uuid(),$1,$2,$3,4,0,'customer',$5,'Standalone AR'),
           (gen_random_uuid(),$1,$2,$4,0,4,null,null,'Standalone AR counter')`,
    [tenantId, standaloneJournalId, receivableAccountId, incomeAccountId, policyCustomerId])

  await pg.query(`insert into customer_tags(tenant_id,id,name,name_key)
    values($1,$2,'Policy Tag',normalize(casefold('Policy Tag' COLLATE "pg_unicode_fast"),NFC))`,
    [tenantId, policyTagId])
  await pg.query(`insert into customer_tag_links(tenant_id,customer_id,tag_id) values($1,$2,$3)`,
    [tenantId, archiveCustomerId, policyTagId])

  async function effects() {
    const tables = ['sales','sales_orders','work_orders','payments','warehouse_stock','stock_movements',
      'pos_offline_credit_allocations','document_counters','gl_entries','customers','customer_credit_transactions',
      'vehicle_inventory','vehicle_sale_details','pos_opening_entries','customer_order_operations',
      'customer_policy_events','customer_tag_links','customer_tags','customer_source_reviews',
      'pos_offline_policy_receipts','pos_offline_reviews','pos_offline_action_events','service_deposit_events',
      'payment_entries','payment_entry_references','journal_entries','journal_entry_items','chart_of_accounts']
    return Promise.all(tables.map(async table => (await pg.query(
      `select to_jsonb(t) as row from ${table} t where tenant_id in ($1,$2) order by to_jsonb(t)::text`,
      [tenantId, tenantBId])).rows))
  }

  return {
    ...f, tenantId, tenantBId, tenantIdB: tenantBId,
    policyCustomerId, policyCustomer: policyCustomerId, archiveCustomerId,
    policyInvoiceId, policyPaymentId, policyPaymentReversalId,
    policyAdvanceId, standaloneJournalId, policyTagId,
    receivableAccountId, incomeAccountId, revokedRoleId,
    policyManager, revokedManager, policyCashier, scopedCashier, scopedCashierBranchId: a1.branchId,
    foreignActor, deviceId, grantId, branchA1: a1.branchId, branchA2: a2.branchId, effects,
  }
}
