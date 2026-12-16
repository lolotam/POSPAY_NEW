/**
 * Seeds the isolated fixture of the salon commission statement (station 4.6).
 *
 * The fixture is one salon company with a commission manager, an accounting
 * payer and one performer, and the real ledger evidence of station 4.5: the
 * earnings are posted through the writer of the station, so the statements the
 * screens show are built from the same evidence a production company has.
 *
 * The ledger of the commission is append only: an entry is never removed, and a
 * statement that was prepared is never removed either. The script therefore adds
 * a fresh set of events every time it runs, and the browser test finds the
 * events of the last run waiting to be claimed.
 *
 * Everything runs in one transaction: a fixture that fails leaves the database
 * as it was. The script may run again: the rows that are already there are
 * never written twice.
 *
 * The connection and the password of the people come from the environment:
 * no URL and no password is written to a file.
 *
 * Usage:
 *   $env:DATABASE_URL = 'postgresql://...'
 *   $env:E2E_SALON_PASSWORD = '...'
 *   npx tsx e2e/scripts/seed-salon-station.ts
 */

import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { utcPostgresConfig } from '../../src/lib/db/utc-postgres.cjs'
import bcrypt from 'bcryptjs'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { postSalonCommission } from '@/lib/commissions/posting'

/**
 * The value of an environment variable the fixture needs.
 *
 * The value is read here and not in the body of the script: the narrowing of
 * the value belongs to this function, and the body of the script receives a
 * value it can use.
 */
function requiredEnv(name: string): string {
  const value = process.env[name] ?? ''
  if (value === '') {
    console.error('Error: ' + name + ' must be set.')
    process.exit(1)
  }
  return value
}

const databaseUrl = requiredEnv('DATABASE_URL')

const password = requiredEnv('E2E_SALON_PASSWORD')

const tenantSlug = process.env.E2E_SALON_TENANT_SLUG ?? 'salon-46-e2e'
const eventCount = Number(process.env.E2E_SALON_EVENTS ?? '3')
const statementMonth = process.env.E2E_SALON_MONTH ?? '2026-11'

const ids = {
  tenant: 'e2e00000-0000-4000-8000-000000000001',
  activity: 'e2e00000-0000-4000-8000-000000000002',
  branch: 'e2e00000-0000-4000-8000-000000000003',
  warehouse: 'e2e00000-0000-4000-8000-000000000004',
  item: 'e2e00000-0000-4000-8000-000000000005',
  plan: 'e2e00000-0000-4000-8000-000000000006',
  manager: 'e2e00000-0000-4000-8000-000000000007',
  accountant: 'e2e00000-0000-4000-8000-000000000008',
  stylist: 'e2e00000-0000-4000-8000-000000000009',
} as const

const emails = {
  manager: 'manager@salon46-e2e.test',
  accountant: 'accountant@salon46-e2e.test',
  stylist: 'stylist@salon46-e2e.test',
} as const

const PLAN_BODY = JSON.stringify({
  base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
  tiers: { enabled: false },
  package_sale: { enabled: false },
  commissionableLines: 'services',
})

const { Pool } = pg
const pool = new Pool(utcPostgresConfig(databaseUrl))

/** The database of the fixture: the script never prepares another one. */
function databaseNameOf(url: string): string {
  try {
    const name = new URL(url).pathname.replace(/^\//, '');
    return name.split('?')[0] ?? '';
  } catch {
    return '';
  }
}

async function main() {
  const databaseName = databaseNameOf(databaseUrl);
  if (!databaseName.includes('salon46')) {
    console.error(
      'Error: this script only prepares the isolated fixture of the station.' +
        ' The database of the connection is not the one of the fixture.',
    );
    process.exit(1);
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // The rows are written as the application role, inside the context of the
    // company of the fixture: the policies of the rows are the ones a
    // production company runs under.
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [ids.tenant]);
    await client.query("SELECT set_config('app.branch_ids', $1, true)", ['*']);
    // The company itself is a global row: it is written by the login, the way
    // the registration writes it.
    await seedTenant(client);

    await client.query('SET LOCAL ROLE app_user');

    await seedMasters(client, passwordHash);

    const db = drizzle(client, { schema });

    await postEarnings(client, db as never, eventCount);

    await client.query('COMMIT');

    console.log('The fixture of the station is ready:');
    console.log('  tenant slug: ' + tenantSlug);
    console.log('  manager: ' + emails.manager);
    console.log('  accountant: ' + emails.accountant);
    console.log('  events of ' + statementMonth + ': ' + eventCount);
  } catch (error) {
    await client.query('ROLLBACK');
    const failure = error as {
      message?: string;
      detail?: string;
      routine?: string;
      constraint?: string;
    };
    console.error('The fixture failed: ' + (failure.message ?? String(error)));
    if (failure.detail) console.error('  detail: ' + failure.detail);
    if (failure.constraint) console.error('  constraint: ' + failure.constraint);
    if (failure.routine) console.error('  routine: ' + failure.routine);
    process.exitCode = 1;
  } finally {
    client.release();
  }
}

/** Writes the company of the fixture: a global row, written by the login. */
async function seedTenant(client: pg.PoolClient): Promise<void> {
  await client.query(
    'INSERT INTO public.tenants (id, name, slug, email, business_type, currency, tax_rate,' +
      ' tax_inclusive, timezone) VALUES ($1, $2, $3, $4, $5, $6, 0, false, $7)' +
      ' ON CONFLICT DO NOTHING',
    [ids.tenant, 'Salon 4.6 E2E', tenantSlug, 'owner@salon46-e2e.test', 'salon', 'KWD', 'Asia/Kuwait'],
  );

  // The company of the fixture is ready to be used: the workspace of a company
  // that never finished its setup sends every page to the wizard.
  await client.query(
    'UPDATE public.tenants SET setup_completed_at = COALESCE(setup_completed_at, $2)' +
      ' WHERE id = $1',
    [ids.tenant, '2026-01-01T00:00:00.000Z'],
  );

  await provisionActivation(client);
}

/**
 * Writes the activation record of the company, the way the trusted
 * provisioning operation writes it.
 *
 * The record belongs to the login role, never to the application role: the
 * policy of the table grants the application role the reading only, so a
 * checkout can never create the record of its company. The login role of the
 * production deployment carries that power because it bypasses the row level
 * security; the fixture database cannot give the bypass attribute to the role
 * of the fixture, so the same power is given with a policy of its own.
 */
async function provisionActivation(client: pg.PoolClient): Promise<void> {
  await client.query(
    'DROP POLICY IF EXISTS fixture_trusted_activation_write' +
      ' ON public.salon_commission_activations',
  );
  // A policy is not a statement that takes parameters: the company of the
  // fixture is written in the statement itself.
  await client.query(
    'CREATE POLICY fixture_trusted_activation_write ON public.salon_commission_activations' +
      ' FOR INSERT TO CURRENT_USER WITH CHECK (tenant_id = \'' +
      ids.tenant +
      '\'::uuid)',
  );
  await client.query(
    'INSERT INTO public.salon_commission_activations (tenant_id, epoch, activated_at,' +
      " writer_version, pool_zone) VALUES ($1, 1, '2026-01-01T00:00:00.000Z', 'salon-4-5/1'," +
      " 'Asia/Kuwait') ON CONFLICT (tenant_id) DO NOTHING",
    [ids.tenant],
  );
}

/** Writes the people, the places and the rules of commission of the company. */
async function seedMasters(client: pg.PoolClient, passwordHash: string): Promise<void> {
  await client.query(
    'INSERT INTO public.activities (id, tenant_id, name, business_type, is_default, is_active)' +
      ' VALUES ($1, $2, $3, $4, true, true) ON CONFLICT DO NOTHING',
    [ids.activity, ids.tenant, 'Salon', 'salon'],
  );
  await client.query(
    'INSERT INTO public.branches (id, tenant_id, activity_id, name, code, is_default, is_active,' +
      ' timezone) VALUES ($1, $2, $3, $4, $5, true, true, $6) ON CONFLICT DO NOTHING',
    [ids.branch, ids.tenant, ids.activity, 'Kuwait branch', 'KW', 'Asia/Kuwait'],
  );
  await client.query(
    'INSERT INTO public.warehouses (id, tenant_id, branch_id, name, code, is_default, is_active)' +
      ' VALUES ($1, $2, $3, $4, $5, true, true) ON CONFLICT DO NOTHING',
    [ids.warehouse, ids.tenant, ids.branch, 'WH Kuwait', 'WH-KW'],
  );
  await client.query(
    'INSERT INTO public.items (id, tenant_id, name, selling_price, cost_price, kind, duration_minutes,' +
      ' track_stock, track_batches, track_serial_numbers)' +
      " VALUES ($1, $2, 'Blowout', '100.000', '0', 'service', 30, false, false, false)" +
      ' ON CONFLICT DO NOTHING',
    [ids.item, ids.tenant],
  );
  await client.query(
    'INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role, access_mode,' +
      ' is_active) VALUES' +
      " ($1, $3, $4, $5, 'Commission manager', 'sales_manager', 'company', true)," +
      " ($2, $3, $6, $5, 'Accounting payer', 'accounts_manager', 'company', true)," +
      " ($7, $3, $8, $5, 'Stylist One', 'cashier', 'company', true)" +
      ' ON CONFLICT DO NOTHING',
    [
      ids.manager,
      ids.accountant,
      ids.tenant,
      emails.manager,
      passwordHash,
      emails.accountant,
      ids.stylist,
      emails.stylist,
    ],
  );
  await client.query(
    'INSERT INTO public.commission_plans (id, tenant_id, name, plan) VALUES ($1, $2, $3, $4)' +
      ' ON CONFLICT DO NOTHING',
    [ids.plan, ids.tenant, 'Salon plan', PLAN_BODY],
  );
  await client.query(
    'INSERT INTO public.commission_plan_versions (id, tenant_id, plan_id, user_id, version,' +
      ' effective_from, plan) VALUES ($1, $2, $3, $4, 1, $5, $6) ON CONFLICT DO NOTHING',
    [randomUUID(), ids.tenant, ids.plan, ids.stylist, '2020-01-01', PLAN_BODY],
  );
  await client.query(
    'INSERT INTO public.accounting_settings (id, tenant_id, auto_post_sales, auto_post_purchases)' +
      ' VALUES ($1, $2, false, false) ON CONFLICT DO NOTHING',
    [randomUUID(), ids.tenant],
  );
}

/**
 * Posts the earnings of the fixture through the writer of station 4.5.
 *
 * The number of the invoice continues the series of the company, so a run
 * that follows another one never writes the same invoice twice.
 */
async function postEarnings(
  client: pg.PoolClient,
  db: never,
  count: number,
): Promise<void> {
  const counted = await client.query(
    'SELECT count(*)::int AS rows FROM public.sales WHERE tenant_id = $1',
    [ids.tenant],
  );
  const first = Number(counted.rows[0]?.rows ?? 0);

  for (let index = 0; index < count; index += 1) {
    const saleId = randomUUID();
    const lineId = randomUUID();
    const gross = (100 + index).toFixed(3);
    const invoiceNo = 'INV-' + String(first + index + 1).padStart(6, '0');

    await client.query(
      'INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, subtotal, discount_amount,' +
        ' tax_amount, total, paid_amount, status, is_return, salon_posting_epoch,' +
        " salon_posting_writer, salon_commission_owner) VALUES ($1, $2, $3, $4, $5, '0.000'," +
        " '0.000', $5, $5, 'completed', false, 1, 'pos', 'salon_v1')",
      [saleId, ids.tenant, invoiceNo, ids.branch, gross],
    );
    await client.query(
      'INSERT INTO public.sale_items (id, tenant_id, sale_id, item_id, item_name, quantity,' +
        " unit_price, total) VALUES ($1, $2, $3, $4, 'Blowout', '1.000', $5, $5)",
      [lineId, ids.tenant, saleId, ids.item, gross],
    );
    await client.query(
      'INSERT INTO public.sale_item_performers (tenant_id, sale_item_id, user_id, share_bps)' +
      ' VALUES ($1, $2, $3, 10000)',
      [ids.tenant, lineId, ids.stylist],
    );

    await postSalonCommission(db, {
      tenantId: ids.tenant,
      saleId,
      currency: 'KWD',
      invoiceDiscount: '0.000',
      loyaltyRedeemed: '0.000',
      operationInstant: statementMonth + '-10T09:00:00.000Z',
      lines: [
        {
          lineId,
          ordinal: 0,
          gross,
          quantity: '1.000',
          taxFacts: { kind: 'none' as const },
          clientTax: null,
        },
      ],
    });

    const expected = JSON.stringify([{ userId: ids.stylist, shareBps: 10000 }]);
    await client.query(
      'UPDATE public.sale_items SET salon_commission_expected_count = 1,' +
        ' salon_commission_expected_staff = $3::jsonb WHERE id = $1 AND tenant_id = $2',
      [lineId, ids.tenant, expected],
    );
  }
}

main()
  .catch((error) => {
    console.error('Error:', error);
    process.exit(1);
  })
  .finally(() => pool.end());
