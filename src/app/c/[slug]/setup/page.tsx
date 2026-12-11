import { db } from '@/lib/db'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { SetupWizard } from './_components/SetupWizard'
import { SetupCompletePage } from './_components/SetupCompletePage'
import { eq } from 'drizzle-orm'
import { tenants } from '@/lib/db/schema'

interface PageProps {
  params: Promise<{ slug: string }>
}

export default async function SetupPage({ params }: PageProps) {
  try {
    const { slug } = await params

    const tenant = await db.query.tenants.findFirst({
      where: eq(tenants.slug, slug),
      columns: {
        id: true,
        setupCompletedAt: true
      }
    })

    // Show friendly "already complete" page if setup is done
    if (tenant?.setupCompletedAt) {
      return (
        <CompanyScopeGuard>
          <SetupCompletePage slug={slug} />
        </CompanyScopeGuard>
      )
    }

    return (
      <CompanyScopeGuard>
        <SetupWizard companySlug={slug} />
      </CompanyScopeGuard>
    )
  } catch (error) {
    console.error('Setup page error:', error)
    // Return a basic error UI that won't crash
    return (
      <CompanyScopeGuard>
        <div className="min-h-dvh flex items-center justify-center bg-pp-surface-2">
          <div className="text-center p-8 max-w-md">
            <h1 className="text-2xl font-bold text-pp-fg mb-4">
              Setup Error
            </h1>
            <p className="text-pp-fg-soft mb-6">
              Unable to load setup wizard. Please check your database connection and try again.
            </p>
            <div className="text-xs text-pp-fg-muted bg-pp-surface border border-pp-border p-4 rounded font-mono">
              {error instanceof Error ? error.message : 'Unknown error'}
            </div>
          </div>
        </div>
      </CompanyScopeGuard>
    )
  }
}
