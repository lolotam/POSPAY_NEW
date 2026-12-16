'use client'

import { useTranslations } from 'next-intl'
import { useSession } from 'next-auth/react'
import { hasPermission, type Permission } from '@/lib/auth/roles'
import { ShieldX } from 'lucide-react'

interface PermissionGuardProps {
  permission: Permission
  children: React.ReactNode
  fallback?: React.ReactNode
}

function DefaultFallback() {
  const t = useTranslations('auth')
  return (
    <div className="flex flex-col items-center justify-center min-h-[400px] gap-4 px-4">
      <ShieldX size={48} className="text-pp-fg-muted" />
      <h2 className="text-xl font-semibold text-pp-fg-soft">{t('permissionGuard.denied')}</h2>
      <p className="text-pp-fg-muted text-center max-w-md">
        {t('permissionGuard.description')}
      </p>
    </div>
  )
}

/**
 * Wraps children with a permission check.
 * Shows "Access Denied" fallback when user lacks the required permission.
 */
export function PermissionGuard({ permission, children, fallback }: PermissionGuardProps) {
  const { data: session, status } = useSession()

  if (status === 'loading') {
    return null
  }

  const role = session?.user?.role
  if (!role || !hasPermission(role, permission)) {
    return <>{fallback || <DefaultFallback />}</>
  }

  return <>{children}</>
}
