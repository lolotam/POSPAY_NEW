import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { settings } from '@/lib/db/schema'
import { and, eq, sql } from 'drizzle-orm'
import { DEFAULT_PRINT_SETTINGS, DocumentPrintSettings, PrintSettings, MAX_MARGIN, MAX_COPIES } from '@/lib/print/types'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation'
import { updatePrintSettingsSchema } from '@/lib/validation/schemas/users'

const PRINT_SETTINGS_KEY = 'print_settings'
const SETTINGS_UPDATED_AT_HEADER = 'X-Settings-Updated-At'
const CONFLICT_MESSAGE = 'Print settings were changed by someone else. Reload to see the latest settings.'

function jsonWithUpdatedAt(data: DocumentPrintSettings, updatedAt?: Date | string | null) {
  const response = NextResponse.json(data)
  if (updatedAt) {
    response.headers.set(SETTINGS_UPDATED_AT_HEADER, new Date(updatedAt).toISOString())
  }
  return response
}

// GET print settings
export async function GET() {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Execute with RLS tenant context
    return await withTenant(session.user.tenantId, async (db) => {
      const result = await db.query.settings.findFirst({
        where: eq(settings.key, PRINT_SETTINGS_KEY),
        orderBy: sql`${settings.tenantId} IS NULL`,
      })

      // Only expose updatedAt for the tenant's own row, not a shared fallback row
      const ownUpdatedAt = result?.tenantId === session.user.tenantId ? result.updatedAt : null

      if (result?.value) {
        try {
          const parsed = JSON.parse(result.value) as DocumentPrintSettings
          // Merge with defaults to ensure all fields exist
          return jsonWithUpdatedAt({
            ...DEFAULT_PRINT_SETTINGS,
            ...parsed,
          }, ownUpdatedAt)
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

    const parsed = await validateBody(request, updatePrintSettingsSchema)
    if (!parsed.success) return parsed.response
    const { expectedUpdatedAt, ...rawBody } = parsed.data
    const body = rawBody as Partial<DocumentPrintSettings>

    // Validate and clamp settings
    function validateSettings(s: PrintSettings): PrintSettings {
      return {
        ...s,
        copies: Math.max(1, Math.min(MAX_COPIES, s.copies || 1)),
        margins: {
          top: Math.max(0, Math.min(MAX_MARGIN, s.margins?.top ?? 10)),
          right: Math.max(0, Math.min(MAX_MARGIN, s.margins?.right ?? 10)),
          bottom: Math.max(0, Math.min(MAX_MARGIN, s.margins?.bottom ?? 10)),
          left: Math.max(0, Math.min(MAX_MARGIN, s.margins?.left ?? 10)),
        },
      }
    }

    // withTenant runs inside a single transaction, so FOR UPDATE holds the row lock until commit
    return await withTenant(session.user.tenantId, async (db) => {
      // Own row only: RLS also exposes shared rows, which this tenant cannot update
      const [existing] = await db
        .select()
        .from(settings)
        .where(and(eq(settings.key, PRINT_SETTINGS_KEY), eq(settings.tenantId, session.user.tenantId)))
        .for('update')

      if (existing && expectedUpdatedAt) {
        const clientTime = new Date(expectedUpdatedAt).getTime()
        const serverTime = new Date(existing.updatedAt).getTime()
        if (serverTime > clientTime) {
          return NextResponse.json(
            {
              error: CONFLICT_MESSAGE,
              updatedAt: new Date(existing.updatedAt).toISOString(),
            },
            { status: 409 }
          )
        }
      }

      let storedSettings: Partial<DocumentPrintSettings> = {}
      if (existing?.value) {
        try {
          storedSettings = JSON.parse(existing.value) as Partial<DocumentPrintSettings>
        } catch {
          storedSettings = {}
        }
      }

      // Skip undefined keys so partial updates preserve stored document types
      const definedBody: Partial<DocumentPrintSettings> = {}
      for (const key of Object.keys(DEFAULT_PRINT_SETTINGS) as (keyof DocumentPrintSettings)[]) {
        if (body[key] !== undefined) {
          definedBody[key] = body[key]
        }
      }

      // Merge defaults, stored row, and request updates before clamping each document type
      const merged = { ...DEFAULT_PRINT_SETTINGS, ...storedSettings, ...definedBody }
      const newSettings: DocumentPrintSettings = {
        receipt: validateSettings(merged.receipt),
        work_order: validateSettings(merged.work_order),
        estimate: validateSettings(merged.estimate),
        invoice: validateSettings(merged.invoice),
        purchase_order: validateSettings(merged.purchase_order),
        purchase_invoice: validateSettings(merged.purchase_invoice),
        stock_transfer: validateSettings(merged.stock_transfer),
        sales_order: validateSettings(merged.sales_order),
      }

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
    logError('api/print-settings', error)
    return NextResponse.json({ error: 'Failed to update print settings' }, { status: 500 })
  }
}
