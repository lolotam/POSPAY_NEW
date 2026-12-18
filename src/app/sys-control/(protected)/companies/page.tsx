import { getTranslations } from 'next-intl/server'
import { redirect } from 'next/navigation'
import { validateAdminSession } from '@/lib/admin'
import { listAdminCompanies } from '@/lib/admin/companies'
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

  const [companies, plan] = await Promise.all([
    listAdminCompanies(),
    safeQuery(() => getCurrentPlan(), null),
  ])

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
    fileStorageCapOverrideBytes: company.fileStorageCapOverrideBytes,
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

export async function generateMetadata() {
  const t = await getTranslations('sysControl')
  return { title: t('companies') }
}
