import bcrypt from 'bcryptjs'
import type { PGlite } from '@electric-sql/pglite'

export const MOBILE_HOST = 'api.pospay.test'
export const WEB_HOST = 'alpha.pospay.test'
export const PASSWORD = 'Mobile-fixture-password-037!'

export const STAFF = {
  id: '37000000-0000-4000-8000-000000000001',
  email: 'cashier@mobile-fixture.test',
  userId: '37000000-0000-4000-8000-000000000011',
}
export const OWNER = {
  id: '37000000-0000-4000-8000-000000000002',
  email: 'owner@mobile-fixture.test',
  userId: '37000000-0000-4000-8000-000000000012',
}
export const PLATFORM_EMAIL = 'platform@mobile-fixture.test'
export const LEGACY_EMAIL = 'legacy@mobile-fixture.test'

export const ALPHA = {
  id: '37000000-0000-4000-8000-000000000021',
  branchId: '37000000-0000-4000-8000-000000000041',
  branchName: 'Alpha Main',
  otherBranchId: '37000000-0000-4000-8000-000000000042',
  inactiveBranchId: '37000000-0000-4000-8000-000000000043',
}
export const BETA = {
  id: '37000000-0000-4000-8000-000000000022',
  branchId: '37000000-0000-4000-8000-000000000044',
  branchName: 'Beta Main',
}

const ALPHA_ACTIVITY = '37000000-0000-4000-8000-000000000031'
const BETA_ACTIVITY = '37000000-0000-4000-8000-000000000032'
const PLATFORM_ACCOUNT = '37000000-0000-4000-8000-000000000003'

export async function seedMobileFoundation(db: PGlite) {
  const hash = await bcrypt.hash(PASSWORD, 4)
  await db.transaction(async (tx) => {
    await tx.query(
      `INSERT INTO accounts (id, email, password_hash, full_name, language, is_super_admin)
       VALUES ($1, $2, $7, 'Fixture Cashier', 'ar', false),
              ($3, $4, $7, 'Fixture Owner', 'en', false),
              ($5, $6, $7, 'Platform Fixture', 'en', true)`,
      [STAFF.id, STAFF.email, OWNER.id, OWNER.email, PLATFORM_ACCOUNT, PLATFORM_EMAIL, hash],
    )
    await tx.query(
      `INSERT INTO tenants (id, name, slug, email, country, currency, business_type, plan_expires_at)
       VALUES ($1, 'Alpha Fixture', 'alpha-fixture', 'alpha@mobile-fixture.test', 'KW', 'KWD',
               'retail', now() + interval '30 days'),
              ($2, 'Beta Fixture', 'beta-fixture', 'beta@mobile-fixture.test', 'SA', 'SAR',
               'restaurant', now() + interval '30 days')`,
      [ALPHA.id, BETA.id],
    )
    await tx.query(
      `INSERT INTO activities (id, tenant_id, name, name_ar, business_type, is_default)
       VALUES ($1, $2, 'Retail', 'تجزئة', 'retail', true),
              ($3, $4, 'Restaurant', 'مطعم', 'restaurant', true)`,
      [ALPHA_ACTIVITY, ALPHA.id, BETA_ACTIVITY, BETA.id],
    )
    await tx.query(
      `INSERT INTO branches (id, tenant_id, activity_id, name, name_ar, code, is_default, is_active)
       VALUES ($1, $2, $3, $4, 'الفرع الرئيسي', 'MAIN', true, true),
              ($5, $2, $3, 'Alpha Other', 'الفرع الثاني', 'OTHER', false, true),
              ($6, $2, $3, 'Alpha Closed', 'الفرع المغلق', 'CLOSED', false, false),
              ($7, $8, $9, $10, 'الفرع الرئيسي', 'MAIN', true, true)`,
      [ALPHA.branchId, ALPHA.id, ALPHA_ACTIVITY, ALPHA.branchName,
        ALPHA.otherBranchId, ALPHA.inactiveBranchId,
        BETA.branchId, BETA.id, BETA_ACTIVITY, BETA.branchName],
    )
    await tx.query(
      `INSERT INTO account_tenants (account_id, tenant_id, role, is_owner, accepted_at)
       VALUES ($1, $2, 'cashier', false, now()), ($3, $4, 'owner', true, now())`,
      [STAFF.id, ALPHA.id, OWNER.id, BETA.id],
    )
    await tx.query(
      `INSERT INTO users (id, account_id, tenant_id, email, password_hash, full_name, role, access_mode, session_version)
       VALUES ($1, $2, $3, $4, '', 'Fixture Cashier', 'cashier', 'scoped', 4),
              ($5, $6, $7, $8, '', 'Fixture Owner', 'owner', 'company', 0),
              (gen_random_uuid(), NULL, $3, $9, $10, 'Legacy Fixture', 'cashier', 'scoped', 0)`,
      [STAFF.userId, STAFF.id, ALPHA.id, STAFF.email, OWNER.userId, OWNER.id, BETA.id, OWNER.email, LEGACY_EMAIL, hash],
    )
    await tx.query('INSERT INTO user_scopes (tenant_id, user_id, branch_id) VALUES ($1, $2, $3)',
      [ALPHA.id, STAFF.userId, ALPHA.branchId])
  })
}
