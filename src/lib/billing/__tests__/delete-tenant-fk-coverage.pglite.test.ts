/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'
import { cascadeDeleteTenant, CrossTenantFileLinkError } from '../delete-tenant'

let pg: PGlite
const statements: string[] = []
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/pool', () => {
  const recording = () => {
    const pool = pgliteAsPool(pg)
    return {
      ...pool,
      connect: async () => {
        const client = await pool.connect()
        const query = client.query.bind(client)
        client.query = ((text: unknown, values?: unknown[]) => {
          statements.push(typeof text === 'string' ? text : String((text as { text?: string })?.text ?? ''))
          return query(text as string, values)
        }) as typeof client.query
        return client
      },
    }
  }
  return {
    getSharedPool: () => {
      const pool = recording()
      return { ...pool, query: async (q: string, values?: unknown[]) => (await pool.connect()).query(q, values) }
    },
    getTenantPool: () => recording(),
    closeSharedPool: jest.fn(),
  }
})

/**
 * Foreign keys (child->parent) that cascadeDeleteTenant does not cover yet:
 * the child is NOT deferrable, NO ACTION or RESTRICT, and no step of the
 * helper removes it before its parent. A tenant with a row in one of these
 * children cannot be erased by the helper. The list may only SHRINK: a new
 * table with such a foreign key fails this test until the helper deletes it.
 * The generic erasure (and the immutable ledgers) belong to the platform
 * ticket; the live erasure path is the DELETE of src/app/api/account/companies.
 * Guarded tables (sale_item_performers) are listed on purpose and never deleted here.
 * Each entry is child.constraint->parent. The four subscription references the
 * helper detaches by UPDATE are excluded by constraint name.
 */
const UNCOVERED_BASELINE = [
  'accounting_settings.accounting_settings_tenant_id_fkey->tenants',
  'ai_alerts.ai_alerts_tenant_id_fkey->tenants',
  'bank_accounts.bank_accounts_tenant_id_fkey->tenants',
  'bank_transactions.bank_transactions_tenant_id_fkey->tenants',
  'budget_items.budget_items_tenant_id_fk->tenants',
  'budgets.budgets_tenant_id_fkey->tenants',
  'cancellation_reasons.cancellation_reasons_tenant_id_fkey->tenants',
  'chart_of_accounts.chart_of_accounts_tenant_id_fkey->tenants',
  'cost_centers.cost_centers_tenant_id_fkey->tenants',
  'custom_roles.custom_roles_tenant_id_fkey->tenants',
  'dunning_types.dunning_types_tenant_id_fkey->tenants',
  'financing_options.financing_options_tenant_id_fkey->tenants',
  'fiscal_years.fiscal_years_tenant_id_fkey->tenants',
  'gl_entries.gl_entries_tenant_id_fkey->tenants',
  'journal_entries.journal_entries_tenant_id_fkey->tenants',
  'journal_entry_items.journal_entry_items_tenant_id_fk->tenants',
  'letter_heads.letter_heads_tenant_id_fkey->tenants',
  'loyalty_programs.loyalty_programs_tenant_id_fkey->tenants',
  'modes_of_payment.modes_of_payment_tenant_id_fkey->tenants',
  'module_access.module_access_tenant_id_fkey->tenants',
  'payment_allocations.payment_allocations_tenant_id_fkey->tenants',
  'payment_entries.payment_entries_tenant_id_fkey->tenants',
  'payment_entry_deductions.payment_entry_deductions_tenant_id_fk->tenants',
  'payment_entry_references.payment_entry_references_tenant_id_fk->tenants',
  'payment_ledger.payment_ledger_tenant_id_fkey->tenants',
  'payment_requests.payment_requests_tenant_id_fkey->tenants',
  'payment_schedules.payment_schedules_tenant_id_fkey->tenants',
  'payment_terms.payment_terms_tenant_id_fkey->tenants',
  'payment_terms_template_items.payment_terms_template_items_tenant_id_fk->tenants',
  'payment_terms_templates.payment_terms_templates_tenant_id_fkey->tenants',
  'payroll_runs.payroll_runs_tenant_id_fkey->tenants',
  'period_closing_vouchers.period_closing_vouchers_tenant_id_fkey->tenants',
  // DT-OFFLINE-CREDIT: tenant erasure fails closed (RESTRICT, full rollback) for tenants with offline credit allocations; follow-up ticket
  'pos_offline_credit_allocations.offline_credit_archiver_fk->users',
  'pos_offline_credit_allocations.offline_credit_customer_fk->customers',
  'pos_offline_credit_allocations.offline_credit_device_fk->pos_offline_devices',
  'pos_offline_credit_allocations.offline_credit_grant_fk->pos_offline_grants',
  'pos_offline_credit_allocations.offline_credit_tenant_fk->tenants',
  'pos_offline_credit_allocations.offline_credit_user_fk->users',
  // DT-OFFLINE-CREDIT: immutable decisions retain their tenant actor.
  'pos_offline_credit_decisions.offline_credit_decision_actor_fk->users',
  'print_templates.print_templates_tenant_id_fkey->tenants',
  'recipe_ingredients.recipe_ingredients_ingredient_item_id_fkey->items',
  'recipe_ingredients.recipe_ingredients_tenant_id_fkey->tenants',
  'recipes.recipes_item_id_fkey->items',
  'recipes.recipes_tenant_id_fkey->tenants',
  'role_permission_overrides.role_permission_overrides_tenant_id_fkey->tenants',
  'salary_components.salary_components_tenant_id_fkey->tenants',
  'salary_structure_components.salary_structure_components_tenant_id_fkey->tenants',
  'salary_structures.salary_structures_tenant_id_fkey->tenants',
  'tax_template_items.tax_template_items_tenant_id_fk->tenants',
  'tax_templates.tax_templates_tenant_id_fkey->tenants',
]

// The four references the helper detaches by UPDATE before it deletes the subscriptions.
const DETACHED_SUBSCRIPTION_FKS = new Set([
  'payment_deposits_subscription_id_subscriptions_id_fk',
  'credit_transactions_subscription_id_subscriptions_id_fk',
  'payhere_transactions_subscription_id_fkey',
  'gateway_transactions_subscription_id_subscriptions_id_fk',
])

async function deleteOrder(tenantId: string) {
  statements.length = 0
  await cascadeDeleteTenant(tenantId)
  const order: string[] = []
  let contextAt = -1
  let firstDeleteAt = -1
  for (const [index, text] of statements.entries()) {
    if (contextAt < 0 && /set_config\('app\.tenant_id'/.test(text)) contextAt = index
    const match = /^\s*delete\s+from\s+((?:"[^"]+"|[\w$]+)(?:\.(?:"[^"]+"|[\w$]+))?)/i.exec(text)
    if (!match) continue
    if (firstDeleteAt < 0) firstDeleteAt = index
    // The target is resolved by the catalogue, so a quoted, upper-case or
    // schema-qualified name maps to the real table; an unknown target fails.
    const table = (await pg.query<{ name: string | null }>('select to_regclass($1)::text as name', [match[1]])).rows[0].name
    if (!table) throw new Error('Unresolved delete target: ' + match[1])
    if (!order.includes(table)) order.push(table)
  }
  return { order, contextAt, firstDeleteAt }
}

beforeAll(async () => { pg = await createMigratedPglite() }, 120000)
afterAll(async () => { await pg.close() })

it('freezes the uncovered foreign keys of the erasure helper', async () => {
  const tenant = (await pg.query<{ id: string }>(
    "insert into tenants(name,slug,email) values ('Guard','guard-erasure','guard@example.test') returning id")).rows[0].id
  const { order, contextAt, firstDeleteAt } = await deleteOrder(tenant)
  expect(order.at(-1)).toBe('tenants')
  expect(order).toContain('restaurant_bill_part_lines')
  expect(order).toContain('restaurant_bill_parts')
  expect(order.indexOf('restaurant_bill_part_lines')).toBeLessThan(order.indexOf('restaurant_bill_parts'))
  expect(order.indexOf('restaurant_bill_parts')).toBeLessThan(order.indexOf('restaurant_orders'))
  // The context of the company is set inside the transaction before the first delete.
  expect(contextAt).toBeGreaterThanOrEqual(0)
  expect(contextAt).toBeLessThan(firstDeleteAt)
  const edges = (await pg.query<{ child: string, parent: string, name: string, rule: string }>(`
    select c.conrelid::regclass::text child, c.confrelid::regclass::text parent, c.conname name, c.confdeltype rule
    from pg_constraint c where c.contype='f' and c.conrelid<>c.confrelid and not c.condeferrable`)).rows
  // A table is removed when the helper deletes it, or when ON DELETE CASCADE
  // removes it together with a removed parent (at the position of that parent).
  // Known limit: a cascade through a NULLABLE column removes only the rows that
  // name the parent; the guard counts the whole table as removed.
  const at = new Map(order.map((table, index) => [table, index]))
  const cascaded = new Set<string>()
  for (let grew = true; grew;) {
    grew = false
    for (const { child, parent, rule } of edges) {
      if (rule === 'c' && at.has(parent) && !(at.has(child) && at.get(child)! <= at.get(parent)!)) {
        at.set(child, at.get(parent)!)
        cascaded.add(child)
        grew = true
      }
    }
  }
  // Rows removed by the same statement (a cascade) are checked at the end of
  // that statement, so a cascaded child at the position of its parent is fine.
  const removedBefore = (child: string, parent: string) =>
    at.has(child) && (at.get(child)! < at.get(parent)! || (cascaded.has(child) && at.get(child) === at.get(parent)))
  const uncovered = edges
    .filter(({ rule }) => rule === 'a' || rule === 'r')
    .filter(({ parent, name }) => at.has(parent) && !DETACHED_SUBSCRIPTION_FKS.has(name))
    .filter(({ child, parent }) => !removedBefore(child, parent))
    .map(({ child, parent, name }) => child + '.' + name + '->' + parent).sort()
  // Both directions fail: a new gap, and a gap that was closed without
  // removing it here, so the list only shrinks and every change is recorded.
  expect(uncovered).toEqual(UNCOVERED_BASELINE)
}, 120000)

const covered = ['pos_profiles', 'pos_profile_users', 'pos_profile_payment_methods', 'pos_profile_item_groups',
  'pos_opening_entries', 'pos_opening_balances', 'pos_closing_entries', 'pos_closing_reconciliation',
  'files', 'employee_profiles', 'workspace_configs', 'staff_chat_conversations', 'saved_reports', 'stock_transfers',
  'warehouses', 'users', 'branches', 'account_tenants']

async function snapshot(tenantId: string) {
  const state: Record<string, unknown[]> = {}
  for (const table of covered) {
    state[table] = (await pg.query('select * from ' + table + ' where tenant_id=$1 order by id', [tenantId])).rows
  }
  return state
}

it('erases a tenant with register shifts, profiles and staff-owned rows, and only that tenant', async () => {
  {
    const { a, b, a1, a2, b1, cashier, foreign } = await seedRestaurantFixture(pg)
    await pg.exec(`
      insert into accounts(email,full_name,password_hash) select email,name,'fixture' from tenants where slug in ('kitchen-a','kitchen-b');
      insert into account_tenants(account_id,tenant_id) select a.id,t.id from accounts a join tenants t on t.email=a.email;
      insert into categories(tenant_id,name) select distinct tenant_id,'Meals' from pos_profiles;
      insert into pos_profile_item_groups(tenant_id,pos_profile_id,category_id)
        select p.tenant_id,p.id,c.id from pos_profiles p join categories c on c.tenant_id=p.tenant_id;
      update pos_opening_entries set status='closed';
      insert into pos_closing_entries(tenant_id,branch_id,entry_number,opening_entry_id,pos_profile_id,user_id,opening_time,status,submitted_by)
        select tenant_id,branch_id,entry_number,id,pos_profile_id,user_id,opening_time,'submitted',user_id from pos_opening_entries;
      insert into pos_closing_reconciliation(tenant_id,closing_entry_id,payment_method)
        select tenant_id,id,'cash' from pos_closing_entries;
    `)
    for (const [tenantId, user] of [[a.tenantId, cashier], [b.tenantId, foreign]]) {
      await pg.query("insert into files(tenant_id,file_name,file_url,file_size,file_type,uploaded_by) values ($1,'menu.pdf','private/x',10,'application/pdf',$2)", [tenantId, user])
      await pg.query('insert into employee_profiles(tenant_id,user_id) values ($1,$2)', [tenantId, user])
      await pg.query("insert into workspace_configs(tenant_id,user_id,workspace_key,blocks) values ($1,$2,'home','[]')", [tenantId, user])
      await pg.query('insert into staff_chat_conversations(tenant_id,created_by) values ($1,$2)', [tenantId, user])
      await pg.query("insert into saved_reports(tenant_id,name,report_type,filters,created_by) values ($1,'Daily','sales','{}',$2)", [tenantId, user])
    }
    await pg.query(`insert into stock_transfers(tenant_id,transfer_no,from_warehouse_id,to_warehouse_id,from_branch_id,to_branch_id,requested_by)
      values ($1,'TR-1',$2,$3,$4,$5,$6)`, [a.tenantId, a1.warehouseId, a2.warehouseId, a1.branchId, a2.branchId, cashier])
    await pg.query(`insert into stock_transfers(tenant_id,transfer_no,from_warehouse_id,to_warehouse_id,from_branch_id,to_branch_id,requested_by)
      values ($1,'TR-1',$2,$3,$4,$5,$6)`, [b.tenantId, b1.warehouseId, b1.warehouseId, b1.branchId, b1.branchId, foreign])
    const control = await snapshot(b.tenantId)
    const initial = await snapshot(a.tenantId)
    for (const table of covered) {
      expect(initial[table].length).toBeGreaterThan(0)
      expect(control[table].length).toBeGreaterThan(0)
    }
    await cascadeDeleteTenant(a.tenantId)
    for (const rows of Object.values(await snapshot(a.tenantId))) expect(rows).toHaveLength(0)
    expect((await pg.query('select 1 from tenants where id=$1', [a.tenantId])).rows).toHaveLength(0)
    expect(await snapshot(b.tenantId)).toEqual(control)
  }
}, 120000)

it('refuses to erase a company whose file is linked from another company', async () => {
  const [x, y] = (await pg.query<{ id: string }>(`insert into tenants(name,slug,email) values
    ('Files X','files-x','x@example.test'),('Files Y','files-y','y@example.test') returning id`)).rows.map(row => row.id)
  const file = (await pg.query<{ id: string }>(`insert into files(tenant_id,file_name,file_url,file_size,file_type)
    values ($1,'logo.png','private/x',10,'image/png') returning id`, [x])).rows[0].id
  const copy = (await pg.query<{ id: string }>(`insert into files(tenant_id,file_name,file_url,file_size,file_type,original_file_id)
    values ($1,'logo-copy.png','private/y',10,'image/png',$2) returning id`, [y, file])).rows[0].id
  await expect(cascadeDeleteTenant(x)).rejects.toBeInstanceOf(CrossTenantFileLinkError)
  expect((await pg.query('select original_file_id from files where id=$1', [copy])).rows).toEqual([{ original_file_id: file }])
  expect((await pg.query('select 1 from tenants where id=$1', [x])).rows).toHaveLength(1)
  await pg.query('update files set original_file_id=null where id=$1', [copy])
  const collection = (await pg.query<{ id: string }>("insert into collections(tenant_id,name) values ($1,'Shared') returning id", [y])).rows[0].id
  await pg.query('insert into collection_files(collection_id,file_id) values ($1,$2)', [collection, file])
  await expect(cascadeDeleteTenant(x)).rejects.toBeInstanceOf(CrossTenantFileLinkError)
  expect((await pg.query('select 1 from collection_files where collection_id=$1', [collection])).rows).toHaveLength(1)
  await pg.query('delete from collection_files where collection_id=$1', [collection])
  const folder = (await pg.query<{ id: string }>("insert into files(tenant_id,file_name,file_url,is_folder) values ($1,'Docs','private/d',true) returning id", [x])).rows[0].id
  await pg.query('update files set folder_id=$1 where id=$2', [folder, copy])
  await expect(cascadeDeleteTenant(x)).rejects.toBeInstanceOf(CrossTenantFileLinkError)
  expect((await pg.query('select folder_id from files where id=$1', [copy])).rows).toEqual([{ folder_id: folder }])
}, 120000)
