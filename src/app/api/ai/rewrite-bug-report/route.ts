import { NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { generateText, isAIEnabledForTenant } from '@/lib/ai/gemini'
import { validateBody } from '@/lib/validation/helpers'
import { sanitizeErrorMessage, sanitizeUrl } from '@/lib/ai/error-sanitize'
import { rewriteBugReportSchema } from '@/lib/validation/schemas/ai'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { tenants } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'

export async function POST(request: Request) {
  const session = await authWithCompany()
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const permError = requirePermission(session, 'manageSettings')
  if (permError) return permError

  if (!isAIEnabledForTenant(session)) {
    return NextResponse.json({ error: 'AI features are not enabled for this company.' }, { status: 403 })
  }

  try {
    // Station 1.9b, disposition C (B7): the AI tools are company-wide (OD-3),
    // so a scoped person is refused before the request reaches the model.
    // The scope is loaded by this transaction and kept on the session.
    await withTenant(session, async () => {
      requireCompanyScreen(scopeOf(session))
    })

    const parsed = await validateBody(request, rewriteBugReportSchema)
    if (!parsed.success) return parsed.response
    const { title, description, severity, url } = parsed.data
    // SEC-AILOG (M5): what the person typed reaches the model only after the
    // sanitizer has cut its urls, its query text and its Postgres values.
    const safeTitle = sanitizeErrorMessage(title)
    const safeDescription = description ? sanitizeErrorMessage(description) : ''

    // Determine module from URL
    const urlPath = url ? new URL(url).pathname : ''
    const moduleHint = extractModuleFromUrl(urlPath)

    const systemPrompt = `You are a technical writer helping improve bug reports for a POS (Point of Sale) system.
Your job is to rewrite the user's bug report to be clearer, more structured, and more useful for developers.

Rules:
- Keep the improved title concise (under 80 characters) and actionable
- Structure the description with clear sections
- Be professional but clear
- If the URL suggests a specific module, mention it
- Auto-analyze the possible root cause based on the module and description
- Return ONLY valid JSON, no markdown fences`

    const userPrompt = `Rewrite this bug report:

Title: ${safeTitle}
Description: ${safeDescription || 'No description provided'}
Severity: ${severity}
Page URL: ${sanitizeUrl(url) || 'Unknown'}
Module: ${moduleHint}

Return a JSON object with exactly these fields:
{
  "improvedTitle": "concise actionable title",
  "improvedDescription": "## Steps to Reproduce\\n1. ...\\n\\n## Expected Behavior\\n...\\n\\n## Actual Behavior\\n...\\n\\n## Additional Context\\n...",
  "analysis": "Brief analysis of what might be causing this issue based on the module and description"
}`

    // SEC-AILOG (M7): the opt-in of the company is read again from the database
    // right before the model is called, inside a tenant transaction: the flag of
    // the session may be stale, and a read that fails refuses.
    let aiEnabledNow = false
    try {
      aiEnabledNow = await withTenant(session, async (db) => {
        const [tenant] = await db
          .select({ aiEnabled: tenants.aiEnabled })
          .from(tenants)
          .where(eq(tenants.id, session.user.tenantId))
          .limit(1)
        return tenant?.aiEnabled === true
      })
    } catch {
      aiEnabledNow = false
    }

    if (!aiEnabledNow) {
      return NextResponse.json({ error: 'AI features are not enabled for this company.' }, { status: 403 })
    }

    const result = await generateText(userPrompt, {
      systemPrompt,
      maxTokens: 1000,
      temperature: 0.3,
    })

    if (!result?.text) {
      return NextResponse.json({ error: 'AI service unavailable' }, { status: 503 })
    }

    // Parse the JSON response
    try {
      // Strip markdown code fences if present
      let jsonText = result.text.trim()
      if (jsonText.startsWith('```')) {
        jsonText = jsonText.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '')
      }
      const aiResult = JSON.parse(jsonText)
      return NextResponse.json({
        improvedTitle: aiResult.improvedTitle || safeTitle,
        improvedDescription: aiResult.improvedDescription || safeDescription,
        analysis: aiResult.analysis || '',
      })
    } catch {
      // If JSON parsing fails, return raw text as description improvement
      return NextResponse.json({
        improvedTitle: safeTitle,
        improvedDescription: result.text,
        analysis: '',
      })
    }
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    console.error('AI rewrite error:', error)
    return NextResponse.json({ error: 'Failed to rewrite bug report' }, { status: 500 })
  }
}

function extractModuleFromUrl(path: string): string {
  if (path.includes('/pos')) return 'POS / Point of Sale'
  if (path.includes('/sales')) return 'Sales'
  if (path.includes('/purchases')) return 'Purchases'
  if (path.includes('/inventory') || path.includes('/stock') || path.includes('/warehouses')) return 'Inventory / Stock'
  if (path.includes('/customers')) return 'Customers'
  if (path.includes('/suppliers')) return 'Suppliers'
  if (path.includes('/work-orders')) return 'Work Orders (Auto Service)'
  if (path.includes('/appointments')) return 'Appointments'
  if (path.includes('/estimates')) return 'Insurance Estimates'
  if (path.includes('/accounting')) return 'Accounting'
  if (path.includes('/settings')) return 'Settings'
  if (path.includes('/dashboard')) return 'Dashboard'
  if (path.includes('/setup')) return 'Setup Wizard'
  if (path.includes('/reports')) return 'Reports'
  if (path.includes('/restaurant') || path.includes('/tables') || path.includes('/reservations')) return 'Restaurant'
  if (path.includes('/loyalty')) return 'Loyalty Program'
  return 'Unknown module'
}
