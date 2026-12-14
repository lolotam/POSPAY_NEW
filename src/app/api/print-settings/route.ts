import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { settings } from '@/lib/db/schema'
import { and, eq, sql, or, isNull } from 'drizzle-orm'
import { DEFAULT_PRINT_SETTINGS, DocumentPrintSettings, PrintSettings, MAX_MARGIN, MAX_COPIES } from '@/lib/print/types'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation'
import { updatePrintSettingsSchema } from '@/lib/validation/schemas/users'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

const PRINT_SETTINGS_KEY = 'print_settings'
const SETTINGS_UPDATED_AT_HEADER = 'X-Settings-Updated-At'
const CONFLICT_MESSAGE = 'Print settings were changed by someone else. Reload to see the latest settings.'

type PartialPrintDocSettings = Partial<Omit<PrintSettings, 'margins'>> & {
  margins?: Partial<PrintSettings['margins']>
}
type PartialDocumentPrintSettings = Partial<Record<keyof DocumentPrintSettings, PartialPrintDocSettings>>

function jsonWithUpdatedAt(data: DocumentPrintSettings, updatedAt?: Date | string | null) {
  const response = NextResponse.json(data)
  response.headers.set(
    SETTINGS_UPDATED_AT_HEADER,
    updatedAt ? new Date(updatedAt).toISOString() : 'none'
  )
  return response
}

function mergeDocSettings(
  defaults: PrintSettings,
  stored?: PartialPrintDocSettings,
  incoming?: PartialPrintDocSettings
): PrintSettings {
  const mergedMargins = {
    ...defaults.margins,
    ...stored?.margins,
    ...incoming?.margins,
  }
  const merged: PrintSettings = {
    ...defaults,
    ...stored,
    ...incoming,
    margins: {
      top: Math.max(0, Math.min(MAX_MARGIN, mergedMargins.top)),
      right: Math.max(0, Math.min(MAX_MARGIN, mergedMargins.right)),
      bottom: Math.max(0, Math.min(MAX_MARGIN, mergedMargins.bottom)),
      left: Math.max(0, Math.min(MAX_MARGIN, mergedMargins.left)),
    },
  }
  return {
    ...merged,
    copies: Math.max(1, Math.min(MAX_COPIES, merged.copies || 1)),
  }
}

function mergeAllPrintSettings(
  stored?: PartialDocumentPrintSettings,
  incoming?: PartialDocumentPrintSettings
): DocumentPrintSettings {
  return {
    receipt: mergeDocSettings(DEFAULT_PRINT_SETTINGS.receipt, stored?.receipt, incoming?.receipt),
    work_order: mergeDocSettings(DEFAULT_PRINT_SETTINGS.work_order, stored?.work_order, incoming?.work_order),
    estimate: mergeDocSettings(DEFAULT_PRINT_SETTINGS.estimate, stored?.estimate, incoming?.estimate),
    invoice: mergeDocSettings(DEFAULT_PRINT_SETTINGS.invoice, stored?.invoice, incoming?.invoice),
    purchase_order: mergeDocSettings(DEFAULT_PRINT_SETTINGS.purchase_order, stored?.purchase_order, incoming?.purchase_order),
    purchase_invoice: mergeDocSettings(DEFAULT_PRINT_SETTINGS.purchase_invoice, stored?.purchase_invoice, incoming?.purchase_invoice),
    stock_transfer: mergeDocSettings(DEFAULT_PRINT_SETTINGS.stock_transfer, stored?.stock_transfer, incoming?.stock_transfer),
    sales_order: mergeDocSettings(DEFAULT_PRINT_SETTINGS.sales_order, stored?.sales_order, incoming?.sales_order),
  }
}

// GET print settings
export async function GET() {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      const result = await db.query.settings.findFirst({
        where: and(eq(settings.key, PRINT_SETTINGS_KEY),
          or(eq(settings.tenantId, session.user.tenantId), isNull(settings.tenantId))),
        orderBy: sql`${settings.tenantId} IS NULL`,
      })

      // Only expose updatedAt for the tenant's own row, not a shared fallback row
      const ownUpdatedAt = result?.tenantId === session.user.tenantId ? result.updatedAt : null

      if (result?.value) {
        try {
          const parsed = JSON.parse(result.value) as PartialDocumentPrintSettings
          // Merge per document with defaults so rows missing display fields heal on read
          return jsonWithUpdatedAt(mergeAllPrintSettings(parsed), ownUpdatedAt)
        } catch {
          return jsonWithUpdatedAt(DEFAULT_PRINT_SETTINGS, ownUpdatedAt)
        }
      }

      return jsonWithUpdatedAt(DEFAULT_PRINT_SETTINGS, ownUpdatedAt)
    })
  } catch (error) {
    logError('api/print-settings', error)
    return NextResponse.json({ error: 'Failed to fetch print settings' }, { status: 500 })
  }
}

// PUT update print settings
export async function PUT(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageSettings')
    if (permError) return permError

    // withTenant runs inside a single transaction, so the advisory lock and FOR UPDATE hold until commit
    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const parsed = await validateBody(request, updatePrintSettingsSchema)
      if (!parsed.success) return parsed.response
      const { expectedUpdatedAt, ...rawBody } = parsed.data
      const body = rawBody as PartialDocumentPrintSettings

      // Serialize concurrent first-save inserts for this tenant before checking existing row
      await db.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext('print_settings_' || ${session.user.tenantId}))`
      )

      // Own row only: RLS also exposes shared rows, which this tenant cannot update
      const [existing] = await db
        .select()
        .from(settings)
        .where(and(eq(settings.key, PRINT_SETTINGS_KEY), eq(settings.tenantId, session.user.tenantId)))
        .for('update')

      if (expectedUpdatedAt !== undefined) {
        if (expectedUpdatedAt === 'none') {
          if (existing) {
            return NextResponse.json(
              {
                error: CONFLICT_MESSAGE,
                updatedAt: new Date(existing.updatedAt).toISOString(),
              },
              { status: 409 }
            )
          }
        } else if (
          !existing ||
          new Date(existing.updatedAt).getTime() !== new Date(expectedUpdatedAt).getTime()
        ) {
          return NextResponse.json(
            {
              error: CONFLICT_MESSAGE,
              updatedAt: existing ? new Date(existing.updatedAt).toISOString() : null,
            },
            { status: 409 }
          )
        }
      }

      let storedSettings: PartialDocumentPrintSettings = {}
      if (existing?.value) {
        try {
          storedSettings = JSON.parse(existing.value) as PartialDocumentPrintSettings
        } catch {
          storedSettings = {}
        }
      }

      // Skip undefined keys so partial updates preserve stored document types
      const definedBody: PartialDocumentPrintSettings = {}
      for (const key of Object.keys(DEFAULT_PRINT_SETTINGS) as (keyof DocumentPrintSettings)[]) {
        if (body[key] !== undefined) {
          definedBody[key] = body[key]
        }
      }

      const newSettings = mergeAllPrintSettings(storedSettings, definedBody)

      // Advance updatedAt by at least 1ms so same-millisecond concurrent saves still conflict
      const nextUpdatedAt = existing
        ? new Date(Math.max(Date.now(), new Date(existing.updatedAt).getTime() + 1))
        : new Date()

      let savedUpdatedAt: Date
      if (existing) {
        const [updated] = await db.update(settings)
          .set({
            value: JSON.stringify(newSettings),
            updatedAt: nextUpdatedAt,
          })
          .where(eq(settings.id, existing.id))
          .returning({ updatedAt: settings.updatedAt })
        savedUpdatedAt = updated.updatedAt
      } else {
        const [inserted] = await db.insert(settings).values({
          tenantId: session.user.tenantId,
          key: PRINT_SETTINGS_KEY,
          value: JSON.stringify(newSettings),
          type: 'json',
          updatedAt: nextUpdatedAt,
        }).returning({ updatedAt: settings.updatedAt })
        savedUpdatedAt = inserted.updatedAt
      }

      // Broadcast settings update
      logAndBroadcast(session.user.tenantId, 'settings', 'updated', PRINT_SETTINGS_KEY)

      return jsonWithUpdatedAt(newSettings, savedUpdatedAt)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/print-settings', error)
    return NextResponse.json({ error: 'Failed to update print settings' }, { status: 500 })
  }
}
