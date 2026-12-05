import { redirect } from 'next/navigation'
import { validateAdminSession } from '@/lib/admin'
import { listAdminCompanies } from '@/lib/admin/companies'
import { db } from '@/lib/db'
import { tenants } from '@/lib/db/schema'
import { getCurrentPlan } from '@/lib/billing/plan'
import CompaniesClient, { type CompanyListItem } from './CompaniesClient'

export const dynamic = 'force-dynamic'

async function safeQuery<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    console.warn('[AdminCompanies] Query failed:', (e as Error).message?.slice(0, 120))
    return fallback
  }
}

export default async function AdminCompaniesPage() {
  const session = await validateAdminSession()

  if (!session) {
    redirect('/sys-control/login')
  }

  const [companies, plan, overrides] = await Promise.all([
    listAdminCompanies(),
    safeQuery(() => getCurrentPlan(), null),
    safeQuery(
      () => db.select({
        id: tenants.id,
        fileStorageCapOverrideBytes: tenants.fileStorageCapOverrideBytes,
      }).from(tenants),
      []
    ),
  ])

  const overrideByTenant = new Map(overrides.map((row) => [row.id, row.fileStorageCapOverrideBytes]))
  const initialCompanies: CompanyListItem[] = companies.map((company) => ({
    id: company.id,
    name: company.name,
    slug: company.slug,
    tenantStatus: company.tenantStatus,
    plan: company.plan,
    planExpiresAt: company.planExpiresAt ? company.planExpiresAt.toISOString() : null,
    createdAt: company.createdAt.toISOString(),
    subscriptionStatus: company.subscriptionStatus,
    trialEndsAt: company.trialEndsAt ? company.trialEndsAt.toISOString() : null,
    currentPeriodEnd: company.currentPeriodEnd ? company.currentPeriodEnd.toISOString() : null,
    fileStorageCapOverrideBytes: overrideByTenant.get(company.id) ?? null,
  }))

  const renderedAtMs = new Date().getTime()

  return (
    <CompaniesClient
      initialCompanies={initialCompanies}
      defaultFileCapBytes={plan?.fileStorageCapBytes ?? null}
      renderedAtMs={renderedAtMs}
    />
  )
}
