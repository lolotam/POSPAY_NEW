/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'
import { cascadeDeleteTenant } from '../delete-tenant'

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
 * The subscription edges are excluded: the helper detaches them by UPDATE.
 */
const UNCOVERED_BASELINE = [
  'accounting_settings->tenants',
  'ai_alerts->tenants',
  'bank_accounts->tenants',
  'bank_transactions->tenants',
  'budget_items->tenants',
  'budgets->tenants',
  'cancellation_reasons->tenants',
  'chart_of_accounts->tenants',
  'cost_centers->tenants',
  'custom_roles->tenants',
  'dealers->tenants',
  'dealers->warehouses',
  'dunning_types->tenants',
  'financing_options->tenants',
  'fiscal_years->tenants',
  'gl_entries->tenants',
  'journal_entries->tenants',
  'journal_entry_items->tenants',
  'letter_heads->tenants',
  'loyalty_programs->tenants',
  'modes_of_payment->tenants',
  'modifier_group_items->tenants',
  'module_access->tenants',
  'payment_allocations->tenants',
  'payment_entries->tenants',
  'payment_entry_deductions->tenants',
  'payment_entry_references->tenants',
  'payment_ledger->tenants',
  'payment_requests->tenants',
  'payment_schedules->tenants',
  'payment_terms->tenants',
  'payment_terms_template_items->tenants',
  'payment_terms_templates->tenants',
  'payroll_runs->tenants',
  'period_closing_vouchers->tenants',
  'print_templates->tenants',
  'purchase_requisition_items->items',
  'purchase_requisition_items->suppliers',
  'purchase_requisition_items->tenants',
  'purchase_requisition_items->warehouses',
  'recipe_ingredients->items',
  'recipe_ingredients->tenants',
  'recipes->items',
  'recipes->tenants',
  'role_permission_overrides->tenants',
  'salary_components->tenants',
  'salary_slip_components->tenants',
  'salary_structure_components->tenants',
  'salary_structures->tenants',
  'sale_item_performers->tenants',
  'sale_item_performers->users',
  'supplier_quotation_items->items',
  'supplier_quotation_items->tenants',
  'tax_template_items->tenants',
  'tax_templates->tenants',
]

async function deleteOrder(tenantId: string) {
  statements.length = 0
  await cascadeDeleteTenant(tenantId)
  const order: string[] = []
  for (const text of statements) {
    const match = /^\s*delete\s+from\s+"?(\w+)"?/i.exec(text)
    if (match && !order.includes(match[1])) order.push(match[1])
  }
  return order
}

beforeAll(async () => { pg = await createMigratedPglite() }, 120000)
afterAll(async () => { await pg.close() })

it('freezes the uncovered foreign keys of the erasure helper', async () => {
  {
    const tenant = (await pg.query<{ id: string }>(
      "insert into tenants(name,slug,email) values ('Guard','guard-erasure','guard@example.test') returning id")).rows[0].id
    const order = await deleteOrder(tenant)
    expect(order.at(-1)).toBe('tenants')
    const at = new Map(order.map((table, index) => [table, index]))
    const edges = (await pg.query<{ child: string, parent: string }>(`
      select c.conrelid::regclass::text child, c.confrelid::regclass::text parent from pg_constraint c
      where c.contype='f' and not c.condeferrable and c.confdeltype in ('a','r') and c.conrelid<>c.confrelid`)).rows
    const uncovered = [...new Set(edges
      .filter(({ parent }) => at.has(parent) && parent !== 'subscriptions')
      .filter(({ child, parent }) => !(at.has(child) && at.get(child)! < at.get(parent)!))
      .map(({ child, parent }) => child + '->' + parent))].sort()
    expect(uncovered).toEqual(UNCOVERED_BASELINE)
  }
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
    const { a, b, a1, a2, cashier, foreign } = await seedRestaurantFixture(pg)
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
    const control = await snapshot(b.tenantId)
    const initial = await snapshot(a.tenantId)
    for (const table of covered) {
      expect(initial[table].length).toBeGreaterThan(0)
      if (table !== 'stock_transfers') expect(control[table].length).toBeGreaterThan(0)
    }
    await cascadeDeleteTenant(a.tenantId)
    for (const rows of Object.values(await snapshot(a.tenantId))) expect(rows).toHaveLength(0)
    expect((await pg.query('select 1 from tenants where id=$1', [a.tenantId])).rows).toHaveLength(0)
    expect(await snapshot(b.tenantId)).toEqual(control)
  }
}, 120000)
