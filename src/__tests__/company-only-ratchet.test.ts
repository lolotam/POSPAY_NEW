/** @jest-environment node */

/**
 * Station 1.9c, part C (R-C2, section 4.5): the ratchet of the company-only
 * list.
 *
 * The list of the screens a branch-limited person may not open is generated
 * from the manifest and from the fetch calls of the page files, and committed.
 * This ratchet proves that:
 *   1. the committed list is what the generator produces right now;
 *   2. every company-only route of the manifest is either behind a listed
 *      screen (COMPANY_ONLY_API) or named in the explicit list below, so a new
 *      company-only route can never be added without a decision;
 *   3. every listed screen exists under src/app/c and its page mounts
 *      <CompanyScopeGuard>, so a screen can never be hidden without the guard
 *      that tells the person why.
 */

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { HANDLER_DISPOSITIONS } from '@/lib/branches/scope-coverage'
import {
  COMPANY_ONLY_API,
  COMPANY_ONLY_SCREENS,
  PARTLY_COMPANY_SCREENS,
} from '@/lib/navigation/company-only'

const REPO_ROOT = path.resolve(__dirname, '../..')
const PAGES_ROOT = path.join(REPO_ROOT, 'src', 'app', 'c', '[slug]')
const GENERATOR = path.join(REPO_ROOT, 'scripts', 'generate-company-only.mjs')

/**
 * The company-only route files that no fully company-only screen calls.
 *
 * A route is here for one of two reasons, and both are decisions:
 *   - it has no screen of its own (an API-only family: `bug-reports`,
 *     `cancellation-reasons`, `estimate-templates`, `print-settings`,
 *     `tenant`, `items/[id]/image`, `dealers/[id]/statement`, ...);
 *   - its screen also calls a route the person may use, so the screen stays
 *     visible and the refused action keeps its 403 (R-C7): `/items`,
 *     `/customers`, `/suppliers`, `/settings/staff`, ...
 */
const C_ROUTES_WITHOUT_A_COMPANY_ONLY_SCREEN: readonly string[] = [
  'src/app/api/accounting/bank-accounts/[id]/match-candidates/route.ts',
  'src/app/api/accounting/bank-accounts/[id]/transactions/[txnId]/match/route.ts',
  'src/app/api/accounting/dunnings/[id]/route.ts',
  'src/app/api/accounting/dunnings/route.ts',
  'src/app/api/accounting/payment-entries/outstanding-invoices/route.ts',
  'src/app/api/accounting/payment-entries/unallocated-payments/route.ts',
  'src/app/api/accounting/payment-reconciliation/allocate/route.ts',
  'src/app/api/accounting/payment-reconciliation/reconcile/route.ts',
  'src/app/api/accounting/payment-reconciliation/route.ts',
  'src/app/api/accounting/payment-reconciliation/supplier-options/route.ts',
  'src/app/api/accounting/payment-reconciliation/unreconcile/route.ts',
  'src/app/api/accounting/recurring-entries/[id]/generate/route.ts',
  'src/app/api/accounting/recurring-entries/[id]/route.ts',
  'src/app/api/activity-logs/route.ts',
  'src/app/api/ai/alerts/route.ts',
  'src/app/api/ai/chat/route.ts',
  'src/app/api/ai/insights/route.ts',
  'src/app/api/ai/rewrite-bug-report/route.ts',
  'src/app/api/ai/validate-action/route.ts',
  'src/app/api/audit/route.ts',
  'src/app/api/branches/[id]/assignments/route.ts',
  'src/app/api/branches/[id]/route.ts',
  'src/app/api/branches/route.ts',
  'src/app/api/bug-reports/route.ts',
  'src/app/api/cancellation-reasons/[id]/route.ts',
  'src/app/api/cancellation-reasons/route.ts',
  'src/app/api/categories/[id]/route.ts',
  'src/app/api/categories/route.ts',
  'src/app/api/collections/[id]/files/route.ts',
  'src/app/api/collections/[id]/route.ts',
  'src/app/api/collections/route.ts',
  'src/app/api/commission-payouts/[id]/route.ts',
  'src/app/api/commission-payouts/options/route.ts',
  'src/app/api/commission-payouts/route.ts',
  'src/app/api/commission-rates/[id]/route.ts',
  'src/app/api/commission-rates/matrix/route.ts',
  'src/app/api/commission-rates/route.ts',
  'src/app/api/commissions/calculate/route.ts',
  'src/app/api/customers/[id]/credit/route.ts',
  'src/app/api/customers/[id]/route.ts',
  'src/app/api/customers/route.ts',
  'src/app/api/dealer-allocations/[id]/route.ts',
  'src/app/api/dealer-payments/[id]/confirm/route.ts',
  'src/app/api/dealer-payments/[id]/route.ts',
  'src/app/api/dealers/[id]/balance/route.ts',
  'src/app/api/dealers/[id]/route.ts',
  'src/app/api/dealers/[id]/statement/route.ts',
  'src/app/api/employee-profiles/[id]/route.ts',
  'src/app/api/estimate-templates/[id]/route.ts',
  'src/app/api/estimate-templates/route.ts',
  'src/app/api/files/[id]/audit/route.ts',
  'src/app/api/files/[id]/versions/route.ts',
  'src/app/api/files/folder/route.ts',
  'src/app/api/files/search/route.ts',
  'src/app/api/financing-options/[id]/route.ts',
  'src/app/api/financing-options/route.ts',
  'src/app/api/gift-cards/[id]/activate/route.ts',
  'src/app/api/gift-cards/[id]/reload/route.ts',
  'src/app/api/gift-cards/[id]/route.ts',
  'src/app/api/gift-cards/route.ts',
  'src/app/api/import/execute/route.ts',
  'src/app/api/import/preview/route.ts',
  'src/app/api/inspection-templates/[id]/categories/route.ts',
  'src/app/api/inspection-templates/[id]/items/route.ts',
  'src/app/api/inspection-templates/[id]/route.ts',
  'src/app/api/inspection-templates/route.ts',
  'src/app/api/insurance-assessors/[id]/route.ts',
  'src/app/api/insurance-assessors/route.ts',
  'src/app/api/insurance-companies/[id]/route.ts',
  'src/app/api/insurance-companies/route.ts',
  'src/app/api/items/[id]/compatibility/route.ts',
  'src/app/api/items/[id]/cost-history/route.ts',
  'src/app/api/items/[id]/image/route.ts',
  'src/app/api/items/[id]/route.ts',
  'src/app/api/items/[id]/supplier-costs/route.ts',
  'src/app/api/items/route.ts',
  'src/app/api/label-settings/route.ts',
  'src/app/api/label-templates/[id]/route.ts',
  'src/app/api/label-templates/[id]/set-default/route.ts',
  'src/app/api/label-templates/route.ts',
  'src/app/api/labor-guides/[id]/route.ts',
  'src/app/api/labor-guides/route.ts',
  'src/app/api/letter-heads/[id]/route.ts',
  'src/app/api/letter-heads/[id]/set-default/route.ts',
  'src/app/api/letter-heads/route.ts',
  'src/app/api/loyalty-programs/[id]/route.ts',
  'src/app/api/loyalty-transactions/route.ts',
  'src/app/api/modifier-groups/[id]/items/route.ts',
  'src/app/api/modifier-groups/[id]/modifiers/[modifierId]/route.ts',
  'src/app/api/modifier-groups/[id]/modifiers/route.ts',
  'src/app/api/modifier-groups/[id]/route.ts',
  'src/app/api/modifier-groups/route.ts',
  'src/app/api/notification-logs/route.ts',
  'src/app/api/notification-templates/[id]/route.ts',
  'src/app/api/notification-templates/route.ts',
  'src/app/api/pos-profiles/route.ts',
  'src/app/api/print-settings/route.ts',
  'src/app/api/print-templates/[id]/route.ts',
  'src/app/api/print-templates/[id]/set-default/route.ts',
  'src/app/api/print-templates/route.ts',
  'src/app/api/purchase-requisitions/[id]/approve/route.ts',
  'src/app/api/purchase-requisitions/[id]/attachments/route.ts',
  'src/app/api/purchase-requisitions/[id]/convert-to-po/route.ts',
  'src/app/api/purchase-requisitions/[id]/items/route.ts',
  'src/app/api/purchase-requisitions/[id]/reject/route.ts',
  'src/app/api/purchase-requisitions/[id]/route.ts',
  'src/app/api/purchase-requisitions/[id]/submit/route.ts',
  'src/app/api/recipes/[id]/ingredients/[ingredientId]/route.ts',
  'src/app/api/recipes/[id]/ingredients/route.ts',
  'src/app/api/recipes/[id]/route.ts',
  'src/app/api/recipes/route.ts',
  'src/app/api/saved-reports/[id]/route.ts',
  'src/app/api/saved-reports/route.ts',
  'src/app/api/send-notification/route.ts',
  'src/app/api/service-type-groups/[id]/route.ts',
  'src/app/api/service-type-groups/route.ts',
  'src/app/api/service-types/[id]/route.ts',
  'src/app/api/service-types/route.ts',
  'src/app/api/settings/logo/route.ts',
  'src/app/api/settings/payment-connectors/[id]/credentials/route.ts',
  'src/app/api/settings/payment-connectors/[id]/mode/route.ts',
  'src/app/api/settings/payment-connectors/[id]/route.ts',
  'src/app/api/settings/payment-connectors/[id]/test/route.ts',
  'src/app/api/settings/payment-connectors/route.ts',
  'src/app/api/sms-settings/test/route.ts',
  'src/app/api/supplier-quotations/[id]/attachments/route.ts',
  'src/app/api/supplier-quotations/[id]/convert-to-po/route.ts',
  'src/app/api/supplier-quotations/[id]/items/route.ts',
  'src/app/api/supplier-quotations/[id]/route.ts',
  'src/app/api/supplier-quotations/route.ts',
  'src/app/api/suppliers/[id]/balance-history/route.ts',
  'src/app/api/suppliers/[id]/item-costs/route.ts',
  'src/app/api/suppliers/[id]/route.ts',
  'src/app/api/suppliers/route.ts',
  'src/app/api/tenant/route.ts',
  'src/app/api/users/[id]/route.ts',
  'src/app/api/users/[id]/scope/route.ts',
  'src/app/api/users/invites/[id]/resend/route.ts',
  'src/app/api/users/invites/route.ts',
  'src/app/api/users/route.ts',
  'src/app/api/vehicle-imports/[id]/calculate-tax/route.ts',
  'src/app/api/vehicle-imports/[id]/route.ts',
  'src/app/api/vehicle-makes/[id]/route.ts',
  'src/app/api/vehicle-makes/route.ts',
  'src/app/api/vehicle-models/[id]/route.ts',
  'src/app/api/vehicle-models/route.ts',
  'src/app/api/vehicles/[id]/route.ts',
  'src/app/api/vehicles/route.ts',
  'src/app/api/vehicle-types/[id]/diagram/route.ts',
  'src/app/api/vehicle-types/[id]/diagram-views/route.ts',
  'src/app/api/vehicle-types/[id]/route.ts',
  'src/app/api/vehicle-types/route.ts',
  'src/app/api/warehouses/route.ts',
  'src/app/api/waste-log/route.ts',
  'src/app/api/waste-log/summary/route.ts',
  'src/app/api/workspace/[key]/route.ts',
  'src/app/api/workspace/chart-data/route.ts',
  'src/app/api/workspace/number-card/route.ts',
  'src/app/api/workspace/quick-list/route.ts',
]

/** The route files of the manifest that carry at least one C handler. */
function companyOnlyRouteFiles(): string[] {
  const files = new Set<string>()
  for (const [key, entry] of Object.entries(HANDLER_DISPOSITIONS)) {
    if (entry.d !== 'C') continue
    files.add(key.split('#')[0])
  }
  return [...files].sort()
}

/** What the generator produces right now. */
function generated(): { screens: string[]; api: string[]; partly: string[] } {
  const output = execFileSync(process.execPath, [GENERATOR, '--print'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })
  return JSON.parse(output) as { screens: string[]; api: string[]; partly: string[] }
}

describe('Station 1.9c part C: the company-only list is generated and complete', () => {
  it('the committed screens and routes are what the generator produces', () => {
    const now = generated()

    expect([...COMPANY_ONLY_SCREENS]).toEqual(now.screens)
    expect([...COMPANY_ONLY_API]).toEqual(now.api)
    expect([...PARTLY_COMPANY_SCREENS]).toEqual(now.partly)
  })

  it('the generator lists at least one screen and one route', () => {
    expect(COMPANY_ONLY_SCREENS.length).toBeGreaterThan(0)
    expect(COMPANY_ONLY_API.length).toBeGreaterThan(0)
  })

  it('every company-only route is behind a listed screen or named in the explicit list', () => {
    const manifestFiles = companyOnlyRouteFiles()
    const behind = new Set(COMPANY_ONLY_API)
    const explicit = new Set(C_ROUTES_WITHOUT_A_COMPANY_ONLY_SCREEN)

    const unclassified = manifestFiles.filter((file) => !behind.has(file) && !explicit.has(file))
    expect(unclassified).toEqual([])

    // The explicit list only names company-only routes nothing listed calls.
    const stale = C_ROUTES_WITHOUT_A_COMPANY_ONLY_SCREEN.filter(
      (file) => !manifestFiles.includes(file) || behind.has(file)
    )
    expect(stale).toEqual([])
  })

  it('COMPANY_ONLY_API only names company-only routes', () => {
    const manifestFiles = new Set(companyOnlyRouteFiles())
    const notCompanyOnly = COMPANY_ONLY_API.filter((file) => !manifestFiles.has(file))
    expect(notCompanyOnly).toEqual([])
  })

  it('every listed screen exists under src/app/c', () => {
    const missing = COMPANY_ONLY_SCREENS.filter(
      (screen) => !fs.existsSync(path.join(PAGES_ROOT, screen, 'page.tsx'))
    )
    expect(missing).toEqual([])
  })

  it('the page of every listed screen mounts the guard', () => {
    const unguarded = COMPANY_ONLY_SCREENS.filter((screen) => {
      const source = fs.readFileSync(path.join(PAGES_ROOT, screen, 'page.tsx'), 'utf8')
      return !source.includes('CompanyScopeGuard')
    })
    expect(unguarded).toEqual([])
  })

  it('no listed screen is also a partly company-only screen', () => {
    const overlap = COMPANY_ONLY_SCREENS.filter((screen) => PARTLY_COMPANY_SCREENS.includes(screen))
    expect(overlap).toEqual([])
  })
})
