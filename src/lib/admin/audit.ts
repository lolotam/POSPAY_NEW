import { db } from '@/lib/db'
import { adminAuditLogs } from '@/lib/db/schema'
import { headers } from 'next/headers'
import { getClientIp } from '@/lib/http/client-ip'

type AuditAction = 'login' | 'logout' | 'view' | 'create' | 'update' | 'delete' | 'approve' | 'reject' | 'extend'

interface AuditLogParams {
  superAdminId: string
  action: AuditAction
  resource: string
  resourceId?: string
  details?: Record<string, unknown>
}

/**
 * Log an admin action to the audit log
 */
export async function logAdminAction({
  superAdminId,
  action,
  resource,
  resourceId,
  details = {},
}: AuditLogParams): Promise<void> {
  try {
    const headersList = await headers()
    const ipAddress = getClientIp((name) => headersList.get(name)) || 'unknown'
    const userAgent = headersList.get('user-agent') || undefined

    await db.insert(adminAuditLogs).values({
      superAdminId,
      action,
      resource,
      resourceId: resourceId || null,
      details,
      ipAddress,
      userAgent,
    })
  } catch (error) {
    // Don't throw - audit logging should not break the main operation
    console.error('Failed to log admin action:', error)
  }
}

/**
 * Helper functions for common audit actions
 */
export const adminAudit = {
  login: (superAdminId: string) =>
    logAdminAction({ superAdminId, action: 'login', resource: 'session' }),

  logout: (superAdminId: string) =>
    logAdminAction({ superAdminId, action: 'logout', resource: 'session' }),

  view: (superAdminId: string, resource: string, resourceId?: string) =>
    logAdminAction({ superAdminId, action: 'view', resource, resourceId }),

  create: (superAdminId: string, resource: string, resourceId: string, details?: Record<string, unknown>) =>
    logAdminAction({ superAdminId, action: 'create', resource, resourceId, details }),

  update: (superAdminId: string, resource: string, resourceId: string, details?: Record<string, unknown>) =>
    logAdminAction({ superAdminId, action: 'update', resource, resourceId, details }),

  delete: (superAdminId: string, resource: string, resourceId: string, details?: Record<string, unknown>) =>
    logAdminAction({ superAdminId, action: 'delete', resource, resourceId, details }),

  approve: (superAdminId: string, resource: string, resourceId: string, details?: Record<string, unknown>) =>
    logAdminAction({ superAdminId, action: 'approve', resource, resourceId, details }),

  reject: (superAdminId: string, resource: string, resourceId: string, details?: Record<string, unknown>) =>
    logAdminAction({ superAdminId, action: 'reject', resource, resourceId, details }),

  extend: (superAdminId: string, resource: string, resourceId: string, details?: Record<string, unknown>) =>
    logAdminAction({ superAdminId, action: 'extend', resource, resourceId, details }),
}
