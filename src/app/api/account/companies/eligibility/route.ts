import { NextResponse } from 'next/server'
import { accountAuth } from '@/lib/auth/account-auth'
import { readCompanyEligibility } from '@/lib/billing/read-company-eligibility'

export async function GET() {
  try {
    const session = await accountAuth()
    const accountId = session?.user?.accountId
    if (!accountId) {
      return NextResponse.json({ error: 'Unauthorized' }, {
        status: 401,
        headers: { 'Cache-Control': 'private, no-store' },
      })
    }

    const result = await readCompanyEligibility(accountId)
    if (result.status !== 200) {
      return NextResponse.json({ error: result.status === 404 ? 'Account not found' : 'Unauthorized' }, {
        status: result.status,
        headers: { 'Cache-Control': 'private, no-store' },
      })
    }

    return NextResponse.json(result.eligibility, {
      headers: { 'Cache-Control': 'private, no-store' },
    })
  } catch {
    // FR-017 (P2): the eligibility read stays read-only even when it fails. A raw
    // exception can carry PII, and the shared logger persists to `ai_error_logs`,
    // so this route answers with a fixed diagnostic — no caught error, no extra
    // arguments, no persistence — and the generic private 500 below.
    console.error('[api/account/companies/eligibility] read failed')
    return NextResponse.json({ error: 'Failed to load eligibility. Please try again.' }, {
      status: 500,
      headers: { 'Cache-Control': 'private, no-store' },
    })
  }
}
