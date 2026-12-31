'use client'

import { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react'
import { useSession } from 'next-auth/react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog'
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import {
  Check,
  ChevronDown,
  Clock,
  Edit2,
  Eye,
  EyeOff,
  Loader2,
  Mail,
  RefreshCw,
  ShieldX,
  Trash2,
  Warehouse,
  X,
} from 'lucide-react'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { useEffectivePermissions } from '@/hooks/useEffectivePermissions'
import { toast } from '@/components/ui/toast'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { hierarchyStyles } from '@/components/settings/hierarchy-shared'
import { canModifyUser, type UserRole } from '@/lib/auth/roles'
import { errorContractHeaders } from '@/lib/errors/contract'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { cn } from '@/lib/utils'
import UserScopeSection from './UserScopeSection'

interface User {
  id: string
  email: string
  fullName: string
  role: UserRole
  isActive: boolean
  lastLoginAt: string | null
  createdAt: string
  updatedAt: string
}

interface PendingInvite {
  id: string
  email: string
  role: string
  expiresAt: string
  createdAt: string
  status: 'pending' | 'expired'
}

interface WarehouseOption {
  id: string
  name: string
  code: string
  isDefault: boolean
}

interface UserWarehouseAssignment {
  id: string
  warehouseId: string
  isActive: boolean
  warehouse: WarehouseOption
}

const roleColors: Record<string, string> = {
  owner: 'bg-pp-accent-soft text-pp-accent-soft-fg',
  manager: 'bg-pp-info-soft text-pp-info',
  cashier: 'bg-pp-success-soft text-pp-success',
  technician: 'bg-pp-warning-soft text-pp-warning',
  chef: 'bg-pp-danger-soft text-pp-danger',
  waiter: 'bg-pp-success-soft text-pp-success',
  system_manager: 'bg-pp-surface-2 text-pp-fg-soft',
  accounts_manager: 'bg-pp-info-soft text-pp-info',
  sales_manager: 'bg-pp-success-soft text-pp-success',
  purchase_manager: 'bg-pp-warning-soft text-pp-warning',
  hr_manager: 'bg-pp-accent-soft text-pp-accent-soft-fg',
  stock_manager: 'bg-pp-info-soft text-pp-info',
  pos_user: 'bg-pp-success-soft text-pp-success',
  report_user: 'bg-pp-info-soft text-pp-info',
  dealer_sales: 'bg-pp-warning-soft text-pp-warning',
}

/**
 * The display label of every built-in role. The role id itself is the value
 * that is sent to the server, so only the label is translated.
 */
const ROLE_LABEL_KEYS = {
  owner: 'staff.roles.owner',
  manager: 'staff.roles.manager',
  cashier: 'staff.roles.cashier',
  technician: 'staff.roles.technician',
  chef: 'staff.roles.chef',
  waiter: 'staff.roles.waiter',
  system_manager: 'staff.roles.system_manager',
  accounts_manager: 'staff.roles.accounts_manager',
  sales_manager: 'staff.roles.sales_manager',
  purchase_manager: 'staff.roles.purchase_manager',
  hr_manager: 'staff.roles.hr_manager',
  stock_manager: 'staff.roles.stock_manager',
  pos_user: 'staff.roles.pos_user',
  report_user: 'staff.roles.report_user',
  dealer_sales: 'staff.roles.dealer_sales',
} as const

/**
 * The identity that owns the staff reads on the screen.
 *
 * The person, the tenant and the membership (role, custom role, account and
 * session version) own the grants: a read started for one identity may never
 * publish into the screen of another one. No credential is ever part of the key.
 */
function staffIdentity(user: unknown): { id: string; tenantId: string } | null {
  if (!user || typeof user !== 'object') return null
  const record = user as Record<string, unknown>
  const id = typeof record.id === 'string' ? record.id : ''
  const tenantId = typeof record.tenantId === 'string' ? record.tenantId : ''
  return id && tenantId ? { id, tenantId } : null
}

function staffReaderKey(user: unknown): string {
  if (!user || typeof user !== 'object') return 'anonymous'
  const record = user as Record<string, unknown>
  return JSON.stringify([
    typeof record.id === 'string' ? record.id : null,
    typeof record.tenantId === 'string' ? record.tenantId : null,
    typeof record.role === 'string' ? record.role : '',
    typeof record.customRoleId === 'string' ? record.customRoleId : '',
    typeof record.accountId === 'string' ? record.accountId : '',
    typeof record.sessionVersion === 'number' ? record.sessionVersion : null,
  ])
}

export default function StaffPage() {
  const { data: session, status: sessionStatus } = useSession()
  const t = useTranslations('settings')
  const {
    permissions,
    loading: permissionsLoading,
    hasPermission: hasEffectivePermission,
    stale: permissionsStale,
  } = useEffectivePermissions(true)
  const permissionsPending =
    sessionStatus === 'loading' || permissionsLoading || permissionsStale || !permissions
  const canManageUsers = !permissionsPending && hasEffectivePermission('manageUsers')
  // Reads mount only for an authenticated identity with a non-empty user id
  // and tenant id; anything else stays blank, never denied content.
  const identity = sessionStatus === 'authenticated' ? staffIdentity(session?.user) : null

  if (permissionsPending || !identity) {
    return null
  }

  if (!canManageUsers) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[400px] gap-4 px-4">
        <ShieldX size={48} className="text-pp-fg-muted" aria-hidden="true" />
        <h2 className="text-xl font-semibold text-pp-fg-soft">{t('common.accessDeniedTitle')}</h2>
        <p className="text-pp-fg-muted text-center max-w-md">{t('staff.accessDenied')}</p>
      </div>
    )
  }

  // The granted view holds the protected data and the drafts. It unmounts the
  // moment the grant is gone or the identity changes, so no retired read can
  // publish into the next grant and no draft survives the revocation.
  return <StaffContent key={staffReaderKey(session?.user)} />
}

function StaffContent() {
  const { data: session } = useSession()
  const t = useTranslations('settings')
  const { describe, describeStatus, describeNetwork } = useErrorDisplay()

  // Per-endpoint generations: a new request retires the previous one of the
  // same endpoint, so a late answer never replaces the newest one.
  const usersGenerationRef = useRef(0)
  const invitesGenerationRef = useRef(0)
  // View ownership. Set on layout mount so a retained callback that fires
  // after unmount finds it retired before it can start a read; retired
  // synchronously in the same commit's cleanup so a read resolving in the
  // commit/passive-effect gap still finds a retired generation. Ordering only.
  const activeRef = useRef(false)

  useLayoutEffect(() => {
    activeRef.current = true
    return () => {
      activeRef.current = false
      usersGenerationRef.current += 1
      invitesGenerationRef.current += 1
    }
  }, [])

  const [users, setUsers] = useState<User[]>([])
  const [pendingInvites, setPendingInvites] = useState<PendingInvite[]>([])
  const [loading, setLoading] = useState(true)
  const [showInactive, setShowInactive] = useState(false)
  const [showModal, setShowModal] = useState(false)
  const [editingUser, setEditingUser] = useState<User | null>(null)
  const [formData, setFormData] = useState({
    fullName: '',
    email: '',
    password: '',
    role: 'cashier' as UserRole,
  })
  const [submitting, setSubmitting] = useState(false)
  const [toggling, setToggling] = useState<string | null>(null)
  const [resending, setResending] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState<string | null>(null)
  const [revoking, setRevoking] = useState<string | null>(null)

  // Warehouse assignment state
  const [showWarehouseModal, setShowWarehouseModal] = useState(false)
  const [warehouseModalUser, setWarehouseModalUser] = useState<User | null>(null)
  const [allWarehouses, setAllWarehouses] = useState<WarehouseOption[]>([])
  const [, setUserAssignments] = useState<UserWarehouseAssignment[]>([])
  const [selectedWarehouseIds, setSelectedWarehouseIds] = useState<Set<string>>(new Set())
  const [loadingWarehouses, setLoadingWarehouses] = useState(false)
  const [savingWarehouses, setSavingWarehouses] = useState(false)

  /**
   * The failure of a request is read through the error contract, so the user
   * never reads the English sentence of the server.
   */
  const describeFailure = useCallback(
    async (res: Response): Promise<string> => {
      const body = await res.json().catch(() => null)
      const descriptor = resolveErrorDescriptor(body)
      return descriptor ? describe(descriptor) : describeStatus(res.status)
    },
    [describe, describeStatus]
  )

  const fetchUsers = useCallback(async () => {
    // A retained callback may invoke this after unmount: refuse to start so
    // its generation never becomes current.
    if (!activeRef.current) return
    const generation = usersGenerationRef.current + 1
    usersGenerationRef.current = generation
    const current = () => activeRef.current && generation === usersGenerationRef.current
    try {
      const res = await fetch('/api/users', { headers: errorContractHeaders() })
      if (!current()) return
      if (res.ok) {
        const data = await res.json()
        if (!current()) return
        setUsers(data)
      } else {
        const message = await describeFailure(res)
        if (!current()) return
        setUsers([])
        toast.error(message)
      }
    } catch (err) {
      if (!current()) return
      console.error('Error fetching users:', err)
      setUsers([])
      toast.error(describeNetwork())
    } finally {
      if (current()) setLoading(false)
    }
  }, [describeFailure, describeNetwork])

  const fetchInvites = useCallback(async () => {
    if (!activeRef.current) return
    const generation = invitesGenerationRef.current + 1
    invitesGenerationRef.current = generation
    const current = () => activeRef.current && generation === invitesGenerationRef.current
    try {
      const res = await fetch('/api/users/invites', { headers: errorContractHeaders() })
      if (!current()) return
      if (res.ok) {
        const data = await res.json()
        if (!current()) return
        setPendingInvites(data.filter((i: PendingInvite) => i.status === 'pending'))
      } else {
        setPendingInvites([])
      }
    } catch (err) {
      if (!current()) return
      console.error('Error fetching invites:', err)
      setPendingInvites([])
    }
  }, [])

  useRealtimeData(fetchUsers, { entityType: 'user', enabled: true, refreshOnMount: false })

  useEffect(() => {
    fetchUsers()
    fetchInvites()
  }, [fetchUsers, fetchInvites])

  /** The translated label of a role id, or null when the role is unknown. */
  const roleLabel = (role: string): string | null => {
    const key = ROLE_LABEL_KEYS[role as keyof typeof ROLE_LABEL_KEYS]
    return key ? t(key) : null
  }

  /** The roles the form may offer, in the order of the screen. */
  const roleItems = useMemo(() => {
    const actorRole = session?.user?.role || ''
    const items: Array<{ value: string; label: string }> = []
    if (editingUser?.role === 'owner') {
      items.push({ value: 'owner', label: t('staff.roles.owner') })
    }
    if (canModifyUser(actorRole, 'manager', 'manager')) {
      items.push({ value: 'manager', label: t('staff.roles.manager') })
    }
    items.push(
      { value: 'cashier', label: t('staff.roles.cashier') },
      { value: 'technician', label: t('staff.roles.technician') },
      { value: 'chef', label: t('staff.roles.chef') },
      { value: 'waiter', label: t('staff.roles.waiter') }
    )
    if (canModifyUser(actorRole, 'system_manager', 'system_manager')) {
      items.push({ value: 'system_manager', label: t('staff.roles.system_manager') })
    }
    if (canModifyUser(actorRole, 'accounts_manager', 'accounts_manager')) {
      items.push({ value: 'accounts_manager', label: t('staff.roles.accounts_manager') })
    }
    if (canModifyUser(actorRole, 'sales_manager', 'sales_manager')) {
      items.push({ value: 'sales_manager', label: t('staff.roles.sales_manager') })
    }
    if (canModifyUser(actorRole, 'purchase_manager', 'purchase_manager')) {
      items.push({ value: 'purchase_manager', label: t('staff.roles.purchase_manager') })
    }
    if (canModifyUser(actorRole, 'hr_manager', 'hr_manager')) {
      items.push({ value: 'hr_manager', label: t('staff.roles.hr_manager') })
    }
    if (canModifyUser(actorRole, 'stock_manager', 'stock_manager')) {
      items.push({ value: 'stock_manager', label: t('staff.roles.stock_manager') })
    }
    items.push(
      { value: 'pos_user', label: t('staff.roles.pos_user') },
      { value: 'report_user', label: t('staff.roles.report_user') },
      { value: 'dealer_sales', label: t('staff.roles.dealer_sales') }
    )
    return items
  }, [editingUser, session?.user?.role, t])

  /** The options of the filter of the list. */
  const filterItems = useMemo(
    () => [
      { value: 'active', label: t('staff.filters.activeOnly') },
      { value: 'all', label: t('staff.filters.showInactive') },
    ],
    [t]
  )

  const handleScopeSaved = useCallback((savedUserId: string, updatedAt: string) => {
    setEditingUser((current) =>
      current && current.id === savedUserId ? { ...current, updatedAt } : current
    )
    setUsers((current) =>
      current.map((u) => (u.id === savedUserId ? { ...u, updatedAt } : u))
    )
  }, [])

  const filteredUsers = showInactive ? users : users.filter(u => u.isActive)

  function openCreateModal() {
    setEditingUser(null)
    setFormData({ fullName: '', email: '', password: '', role: 'cashier' })
    setShowModal(true)
  }

  function openEditModal(user: User) {
    setEditingUser(user)
    setFormData({
      fullName: user.fullName,
      email: user.email,
      password: '',
      role: user.role,
    })
    setShowModal(true)
  }

  function closeModal() {
    setShowModal(false)
    setEditingUser(null)
    setFormData({ fullName: '', email: '', password: '', role: 'cashier' })
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    if (editingUser) {
      // Edit mode — existing validation
      if (!formData.fullName.trim()) {
        toast.error(t('staff.validation.fullNameRequired'))
        return
      }
      if (!formData.email.trim()) {
        toast.error(t('staff.validation.emailRequired'))
        return
      }
      if (formData.password && formData.password.length < 8) {
        toast.error(t('staff.validation.passwordTooShort'))
        return
      }
    } else {
      // Create mode — only email + role required
      if (!formData.email.trim()) {
        toast.error(t('staff.validation.emailRequired'))
        return
      }
    }

    setSubmitting(true)

    try {
      if (editingUser) {
        // Update existing user
        const updateData: Record<string, unknown> = {
          fullName: formData.fullName,
          email: formData.email,
          role: formData.role,
          expectedUpdatedAt: editingUser.updatedAt,
        }
        if (formData.password) {
          updateData.password = formData.password
        }

        const res = await fetch(`/api/users/${editingUser.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
          body: JSON.stringify(updateData),
        })

        if (res.status === 409) {
          toast.error(await describeFailure(res))
          return
        }

        if (res.ok) {
          toast.success(t('staff.toasts.updated'))
          closeModal()
          fetchUsers()
        } else {
          toast.error(await describeFailure(res))
        }
      } else {
        // Add or invite new user
        const res = await fetch('/api/users', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
          body: JSON.stringify({
            email: formData.email,
            role: formData.role,
          }),
        })

        if (res.ok) {
          const data = await res.json()
          if (data.mode === 'added') {
            toast.success(t('staff.toasts.added'))
            fetchUsers()
          } else if (data.mode === 'invited') {
            toast.success(t('staff.toasts.invitationSent', { email: formData.email }))
            fetchInvites()
          }
          closeModal()
        } else {
          toast.error(await describeFailure(res))
        }
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setSubmitting(false)
    }
  }

  async function toggleUserStatus(user: User) {
    if (user.id === session?.user?.id) {
      toast.error(t('staff.toasts.ownStatus'))
      return
    }

    setToggling(user.id)
    try {
      const res = await fetch(`/api/users/${user.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: JSON.stringify({
          isActive: !user.isActive,
          expectedUpdatedAt: user.updatedAt,
        }),
      })

      if (res.status === 409) {
        toast.error(await describeFailure(res))
        return
      }

      if (res.ok) {
        toast.success(
          user.isActive ? t('staff.toasts.deactivated') : t('staff.toasts.activated')
        )
        fetchUsers()
      } else {
        toast.error(await describeFailure(res))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setToggling(null)
    }
  }

  async function revokeSessions(user: User) {
    setRevoking(user.id)
    try {
      const res = await fetch(`/api/users/${user.id}/revoke-sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: '{}',
      })

      if (res.ok) {
        toast.success(t('staff.toasts.sessionsRevoked'))
      } else {
        toast.error(await describeFailure(res))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setRevoking(null)
    }
  }

  async function handleResendInvite(invite: PendingInvite) {
    setResending(invite.id)
    try {
      const res = await fetch(`/api/users/invites/${invite.id}/resend`, {
        method: 'POST',
        headers: errorContractHeaders(),
      })

      if (res.ok) {
        toast.success(t('staff.toasts.invitationResent', { email: invite.email }))
        fetchInvites()
      } else {
        toast.error(await describeFailure(res))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setResending(null)
    }
  }

  async function handleCancelInvite(invite: PendingInvite) {
    setCancelling(invite.id)
    try {
      const res = await fetch(`/api/users/invites?id=${invite.id}`, {
        method: 'DELETE',
        headers: errorContractHeaders(),
      })

      if (res.ok) {
        toast.success(t('staff.toasts.invitationCancelled'))
        fetchInvites()
      } else {
        toast.error(await describeFailure(res))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setCancelling(null)
    }
  }

  function formatDate(dateString: string | null) {
    if (!dateString) return '-'
    return new Date(dateString).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    })
  }

  function formatDateTime(dateString: string | null) {
    if (!dateString) return '-'
    return new Date(dateString).toLocaleString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  }

  // Warehouse assignment functions
  async function openWarehouseModal(user: User) {
    setWarehouseModalUser(user)
    setShowWarehouseModal(true)
    setLoadingWarehouses(true)

    try {
      // Fetch all warehouses and user's current assignments in parallel
      const [warehousesRes, assignmentsRes] = await Promise.all([
        fetch('/api/warehouses?all=true', { headers: errorContractHeaders() }),
        fetch(`/api/users/${user.id}/warehouses`, { headers: errorContractHeaders() }),
      ])

      if (warehousesRes.ok) {
        const warehouses = await warehousesRes.json()
        setAllWarehouses(Array.isArray(warehouses) ? warehouses : warehouses.data || [])
      }

      if (assignmentsRes.ok) {
        const data = await assignmentsRes.json()
        const assignments = data.assignments || []
        setUserAssignments(assignments)
        setSelectedWarehouseIds(new Set(assignments.map((a: UserWarehouseAssignment) => a.warehouseId)))
      }
    } catch (err) {
      console.error('Error fetching warehouse data:', err)
      toast.error(describeNetwork())
    } finally {
      setLoadingWarehouses(false)
    }
  }

  function closeWarehouseModal() {
    setShowWarehouseModal(false)
    setWarehouseModalUser(null)
    setAllWarehouses([])
    setUserAssignments([])
    setSelectedWarehouseIds(new Set())
  }

  function toggleWarehouseSelection(warehouseId: string) {
    const newSelected = new Set(selectedWarehouseIds)
    if (newSelected.has(warehouseId)) {
      newSelected.delete(warehouseId)
    } else {
      newSelected.add(warehouseId)
    }
    setSelectedWarehouseIds(newSelected)
  }

  async function saveWarehouseAssignments() {
    if (!warehouseModalUser) return

    setSavingWarehouses(true)
    try {
      const res = await fetch(`/api/users/${warehouseModalUser.id}/warehouses`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: JSON.stringify({
          warehouseIds: Array.from(selectedWarehouseIds),
        }),
      })

      if (res.ok) {
        toast.success(t('staff.toasts.warehousesUpdated'))
        closeWarehouseModal()
      } else {
        toast.error(await describeFailure(res))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setSavingWarehouses(false)
    }
  }

  function handleRefresh() {
    fetchUsers()
    fetchInvites()
  }

  return (
    <>
    <ListPageLayout
      module={t('nav.settings')}
      moduleHref="/settings"
      title={t('staff.title')}
      actionButton={{ label: t('staff.add'), onClick: openCreateModal }}
      onRefresh={handleRefresh}
      filterContent={
        <Select
          items={filterItems}
          value={showInactive ? 'all' : 'active'}
          onValueChange={(nextValue) => setShowInactive(nextValue === 'all')}
          aria-label={t('staff.filters.ariaLabel')}
        >
          <SelectTrigger className={hierarchyStyles.selectTrigger}>
            <SelectValue />
            <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
          </SelectTrigger>
          <SelectContent className={hierarchyStyles.selectContent}>
            {filterItems.map((item) => (
              <SelectItem
                key={item.value}
                value={item.value}
                label={item.label}
                className={hierarchyStyles.selectItem}
              >
                <span className="flex-1 truncate">{item.label}</span>
                <SelectItemIndicator className="text-pp-accent">
                  <Check className="size-4" aria-hidden="true" />
                </SelectItemIndicator>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
    >
      {/* Pending Invitations */}
      {pendingInvites.length > 0 && (
        <div className="bg-pp-warning-soft border border-pp-warning/30 rounded-md overflow-hidden mb-4">
          <div className="px-4 py-3 border-b border-pp-warning/30 flex items-center gap-3">
            <div className="w-8 h-8 shrink-0 bg-pp-surface rounded flex items-center justify-center">
              <Clock size={16} className="text-pp-warning" aria-hidden="true" />
            </div>
            <div>
              <h3 className="font-semibold text-pp-fg text-sm">{t('staff.invites.title')}</h3>
              <p className="text-xs text-pp-warning">
                {t('staff.invites.awaiting', {
                  count: pendingInvites.length,
                  countText: String(pendingInvites.length),
                })}
              </p>
            </div>
          </div>
          <div className="divide-y divide-pp-warning/30">
            {pendingInvites.map((invite) => (
              <div key={invite.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 shrink-0 bg-pp-surface rounded flex items-center justify-center">
                    <Mail size={14} className="text-pp-warning" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="font-medium text-pp-fg text-sm truncate"><bdi dir="ltr">{invite.email}</bdi></p>
                    <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                      <span className={`px-2 py-0.5 rounded text-xs font-medium ${roleColors[invite.role] || 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                        {roleLabel(invite.role) ?? <bdi dir="ltr">{invite.role}</bdi>}
                      </span>
                      <span className="text-xs text-pp-warning">
                        {t('staff.invites.expires', { date: formatDate(invite.expiresAt) })}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 self-end sm:self-center shrink-0">
                  <Button
                    type="button"
                    data-variant="secondary"
                    pendingAnnouncement=""
                    disabled={resending === invite.id}
                    onClick={() => {
                      void handleResendInvite(invite)
                    }}
                    className={hierarchyStyles.rowActionButton}
                    title={t('staff.invites.resend')}
                    aria-label={t('staff.invites.resend')}
                  >
                    {resending === invite.id ? (
                      <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <RefreshCw size={14} aria-hidden="true" />
                    )}
                  </Button>
                  <Button
                    type="button"
                    data-variant="secondary"
                    pendingAnnouncement=""
                    disabled={cancelling === invite.id}
                    onClick={() => {
                      void handleCancelInvite(invite)
                    }}
                    className={hierarchyStyles.rowDangerButton}
                    title={t('staff.invites.cancel')}
                    aria-label={t('staff.invites.cancel')}
                  >
                    {cancelling === invite.id ? (
                      <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Trash2 size={14} aria-hidden="true" />
                    )}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Table */}
      <div className="bg-pp-surface rounded-md border border-pp-border shadow-pp-xs overflow-hidden flex-1 overflow-auto">
        {loading ? (
          <div className="p-8 text-center text-pp-fg-muted" role="status" aria-label={t('common.loading')}>
            {t('common.loading')}
          </div>
        ) : filteredUsers.length === 0 ? (
          <div className="p-8 text-center text-pp-fg-muted">
            {showInactive ? t('staff.emptyTitle') : t('staff.emptyActiveTitle')}
          </div>
        ) : (
          <div
            role="region"
            aria-label={t('staff.tableCaption')}
            tabIndex={0}
            className={cn(hierarchyStyles.tableContainer, 'border-0 shadow-none rounded-none')}
          >
          <table className="w-full min-w-[720px] text-pp-xs sm:text-pp-sm">
            <caption className="sr-only">{t('staff.tableCaption')}</caption>
            <thead className="bg-pp-surface-2 border-b border-pp-border table-sticky-header">
              <tr>
                <th scope="col" className="px-4 py-3 text-start text-pp-2xs sm:text-pp-sm font-medium text-pp-fg-muted whitespace-nowrap">
                  {t('staff.columns.name')}
                </th>
                <th scope="col" className="px-4 py-3 text-start text-pp-2xs sm:text-pp-sm font-medium text-pp-fg-muted whitespace-nowrap">
                  {t('staff.columns.email')}
                </th>
                <th scope="col" className="px-4 py-3 text-start text-pp-2xs sm:text-pp-sm font-medium text-pp-fg-muted whitespace-nowrap">
                  {t('staff.columns.role')}
                </th>
                <th scope="col" className="px-4 py-3 text-start text-pp-2xs sm:text-pp-sm font-medium text-pp-fg-muted whitespace-nowrap">
                  {t('staff.columns.lastLogin')}
                </th>
                <th scope="col" className="px-4 py-3 text-start text-pp-2xs sm:text-pp-sm font-medium text-pp-fg-muted whitespace-nowrap">
                  {t('staff.columns.status')}
                </th>
                <th scope="col" className="px-4 py-3 text-start text-pp-2xs sm:text-pp-sm font-medium text-pp-fg-muted whitespace-nowrap">
                  {t('staff.columns.warehouses')}
                </th>
                <th scope="col" className="px-4 py-3 text-end text-pp-2xs sm:text-pp-sm font-medium text-pp-fg-muted whitespace-nowrap">
                  {t('staff.columns.actions')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pp-border">
              {filteredUsers.map((user) => (
                <tr key={user.id} className={!user.isActive ? 'bg-pp-surface-2 opacity-75' : 'hover:bg-pp-surface-2'}>
                  <td className="px-4 py-3 text-pp-xs sm:text-pp-sm">
                    <div className="font-medium text-pp-fg">
                      {user.fullName}
                      {user.id === session?.user?.id && (
                        <span className="ms-2 text-pp-xs text-pp-fg-muted">{t('staff.you')}</span>
                      )}
                    </div>
                    <div className="text-pp-xs text-pp-fg-muted">
                      {t('staff.joined', { date: formatDate(user.createdAt) })}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-pp-xs sm:text-pp-sm text-pp-fg-soft whitespace-nowrap">
                    <bdi dir="ltr">{user.email}</bdi>
                  </td>
                  <td className="px-4 py-3 text-pp-xs sm:text-pp-sm whitespace-nowrap">
                    <span className={`px-2 py-1 rounded text-xs font-medium ${roleColors[user.role] || 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                      {roleLabel(user.role) ?? <bdi dir="ltr">{user.role}</bdi>}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-pp-xs sm:text-pp-sm text-pp-fg-soft whitespace-nowrap">
                    {formatDateTime(user.lastLoginAt)}
                  </td>
                  <td className="px-4 py-3 text-pp-xs sm:text-pp-sm whitespace-nowrap">
                    {user.isActive ? (
                      <span className="px-2 py-1 rounded text-xs font-medium bg-pp-success-soft text-pp-success">
                        {t('common.active')}
                      </span>
                    ) : (
                      <span className="px-2 py-1 rounded text-xs font-medium bg-pp-surface-2 text-pp-fg-soft">
                        {t('common.inactive')}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-pp-xs sm:text-pp-sm whitespace-nowrap">
                    <Button
                      type="button"
                      data-variant="secondary"
                      pendingAnnouncement=""
                      onClick={() => {
                        void openWarehouseModal(user)
                      }}
                      className={hierarchyStyles.rowActionButton}
                    >
                      <Warehouse size={14} aria-hidden="true" />
                      <span>{t('staff.manageWarehouses')}</span>
                    </Button>
                  </td>
                  <td className="px-4 py-3 text-end">
                    <div className="flex items-center justify-end gap-2">
                      {user.id !== session?.user?.id && canModifyUser(session?.user?.role || '', user.role) && (
                        <Button
                          type="button"
                          data-variant="secondary"
                          pendingAnnouncement=""
                          disabled={toggling === user.id}
                          onClick={() => {
                            void toggleUserStatus(user)
                          }}
                          className={hierarchyStyles.rowActionButton}
                          title={user.isActive ? t('staff.actions.deactivate') : t('staff.actions.activate')}
                          aria-label={user.isActive ? t('staff.actions.deactivate') : t('staff.actions.activate')}
                        >
                          {toggling === user.id ? (
                            <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                          ) : user.isActive ? (
                            <EyeOff size={16} aria-hidden="true" />
                          ) : (
                            <Eye size={16} aria-hidden="true" />
                          )}
                        </Button>
                      )}
                      {canModifyUser(session?.user?.role || '', user.role) && (
                        <Button
                          type="button"
                          data-variant="secondary"
                          pendingAnnouncement=""
                          onClick={() => openEditModal(user)}
                          className={hierarchyStyles.rowActionButton}
                          title={t('staff.actions.edit')}
                          aria-label={t('staff.actions.edit')}
                        >
                          <Edit2 size={16} aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </div>
    </ListPageLayout>

    {/* Create/Edit Modal */}
      <Dialog
        open={showModal}
        modal
        dismissible={!submitting}
        closeOnOutsidePress={false}
        onOpenChange={(nextOpen, details) => {
          if (!nextOpen) {
            if (submitting) {
              details.cancel()
              return
            }
            closeModal()
          }
        }}
      >
        <DialogBackdrop className={hierarchyStyles.dialogBackdrop} />
        <DialogContent className={cn(hierarchyStyles.dialogContent, 'max-w-[540px]')}>
          <div className="flex items-center justify-between gap-3 border-b border-pp-border pb-3">
            <DialogTitle className="m-0 text-start text-pp-lg font-semibold text-pp-fg">
              {editingUser ? t('staff.editTitle') : t('staff.addTitle')}
            </DialogTitle>
            <DialogClose
              disabled={submitting}
              aria-label={t('common.closeDialog')}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[var(--pp-radius-md)] text-pp-fg-muted transition-colors hover:bg-pp-surface-2 hover:text-pp-fg disabled:opacity-50"
            >
              <X className="size-4" aria-hidden="true" />
            </DialogClose>
          </div>

          <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
            {editingUser ? (
              <>
                {/* Edit mode — full form */}
                <Field name="fullName" className={hierarchyStyles.field}>
                  <FieldLabel className={hierarchyStyles.fieldLabel}>
                    {t('staff.fields.fullName')} <span className="text-pp-danger" aria-hidden="true">*</span>
                  </FieldLabel>
                  <Input
                    type="text"
                    value={formData.fullName}
                    onValueChange={(value) => setFormData({ ...formData, fullName: value })}
                    className={hierarchyStyles.input}
                    required
                  />
                </Field>
                <Field name="email" className={hierarchyStyles.field}>
                  <FieldLabel className={hierarchyStyles.fieldLabel}>
                    {t('staff.fields.email')} <span className="text-pp-danger" aria-hidden="true">*</span>
                  </FieldLabel>
                  <Input
                    type="email"
                    value={formData.email}
                    onValueChange={(value) => setFormData({ ...formData, email: value })}
                    className={hierarchyStyles.input}
                    required
                  />
                </Field>
                <Field name="password" className={hierarchyStyles.field}>
                  <FieldLabel className={hierarchyStyles.fieldLabel}>
                    {t('staff.fields.password')}
                  </FieldLabel>
                  <Input
                    type="password"
                    value={formData.password}
                    onValueChange={(value) => setFormData({ ...formData, password: value })}
                    className={hierarchyStyles.input}
                    minLength={8}
                    placeholder={t('staff.fields.passwordPlaceholder')}
                  />
                  <FieldDescription className={hierarchyStyles.fieldDescription}>
                    {t('staff.fields.passwordHint')}
                  </FieldDescription>
                </Field>
              </>
            ) : (
              <>
                {/* Add mode — email + role only */}
                <Field name="email" className={hierarchyStyles.field}>
                  <FieldLabel className={hierarchyStyles.fieldLabel}>
                    {t('staff.fields.email')} <span className="text-pp-danger" aria-hidden="true">*</span>
                  </FieldLabel>
                  <Input
                    type="email"
                    value={formData.email}
                    onValueChange={(value) => setFormData({ ...formData, email: value })}
                    className={hierarchyStyles.input}
                    placeholder={t('staff.fields.emailPlaceholder')}
                    required
                  />
                </Field>
                <div className="p-3 bg-pp-info-soft border border-pp-info/20 rounded">
                  <p className="text-sm text-pp-info">{t('staff.fields.addHint')}</p>
                </div>
              </>
            )}
            <Field name="role" className={hierarchyStyles.field}>
              <FieldLabel className={hierarchyStyles.fieldLabel}>
                {t('staff.fields.role')} <span className="text-pp-danger" aria-hidden="true">*</span>
              </FieldLabel>
              <Select
                items={roleItems}
                value={formData.role}
                onValueChange={(nextValue) => {
                  if (nextValue) {
                    setFormData({ ...formData, role: nextValue as UserRole })
                  }
                }}
                disabled={editingUser?.id === session?.user?.id || editingUser?.role === 'owner'}
              >
                <SelectTrigger className={hierarchyStyles.selectTrigger} aria-required="true">
                  <SelectValue placeholder={t('staff.fields.role')} />
                  <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
                </SelectTrigger>
                <SelectContent className={hierarchyStyles.selectContent}>
                  {roleItems.map((item) => (
                    <SelectItem
                      key={item.value}
                      value={item.value}
                      label={item.label}
                      className={hierarchyStyles.selectItem}
                    >
                      <span className="flex-1 truncate">{item.label}</span>
                      <SelectItemIndicator className="text-pp-accent">
                        <Check className="size-4" aria-hidden="true" />
                      </SelectItemIndicator>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {editingUser?.id === session?.user?.id && (
                <p className="text-xs text-pp-warning mt-1">{t('staff.fields.ownRoleWarning')}</p>
              )}
            </Field>

            {/* Station 1.9: the branches this person may work in. The owner is
                always company scope, and nobody changes their own scope. */}
            {editingUser && editingUser.role !== 'owner' && editingUser.id !== session?.user?.id && (
              <UserScopeSection
                key={editingUser.id}
                userId={editingUser.id}
                expectedUpdatedAt={editingUser.updatedAt}
                onScopeSaved={handleScopeSaved}
              />
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-pp-border pt-4">
              {editingUser && (
                <Button
                  type="button"
                  data-variant="secondary"
                  pendingAnnouncement=""
                  disabled={submitting || revoking === editingUser.id}
                  onClick={() => {
                    void revokeSessions(editingUser)
                  }}
                  className={cn(hierarchyStyles.secondaryButton, 'me-auto')}
                >
                  {revoking === editingUser.id ? (
                    <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <ShieldX size={16} aria-hidden="true" />
                  )}
                  <span>{t('staff.actions.revokeSessions')}</span>
                </Button>
              )}
              <DialogClose
                disabled={submitting}
                render={
                  <Button
                    type="button"
                    data-variant="secondary"
                    pendingAnnouncement=""
                    disabled={submitting}
                    className={hierarchyStyles.secondaryButton}
                  />
                }
              >
                {t('common.cancel')}
              </DialogClose>
              <Button
                type="submit"
                data-variant="primary"
                pendingAnnouncement=""
                disabled={submitting}
                aria-busy={submitting || undefined}
                className={hierarchyStyles.primaryButton}
              >
                {submitting && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                <span>{editingUser ? t('staff.actions.update') : t('staff.actions.add')}</span>
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Warehouse Assignment Modal */}
      <Dialog
        open={showWarehouseModal && !!warehouseModalUser}
        modal
        dismissible={!savingWarehouses}
        closeOnOutsidePress={false}
        onOpenChange={(nextOpen, details) => {
          if (!nextOpen) {
            if (savingWarehouses) {
              details.cancel()
              return
            }
            closeWarehouseModal()
          }
        }}
      >
        <DialogBackdrop className={hierarchyStyles.dialogBackdrop} />
        <DialogContent className={cn(hierarchyStyles.dialogContent, 'max-w-[540px]')}>
          <div className="flex items-start justify-between gap-3 border-b border-pp-border pb-3">
            <div className="min-w-0">
              <DialogTitle className="m-0 text-start text-pp-lg font-semibold text-pp-fg">
                {t('staff.warehouses.title')}
              </DialogTitle>
              {warehouseModalUser && (
                <DialogDescription className="mt-1 text-start text-pp-xs text-pp-fg-muted">
                  {warehouseModalUser.fullName}
                </DialogDescription>
              )}
            </div>
            <DialogClose
              disabled={savingWarehouses}
              aria-label={t('common.closeDialog')}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[var(--pp-radius-md)] text-pp-fg-muted transition-colors hover:bg-pp-surface-2 hover:text-pp-fg disabled:opacity-50"
            >
              <X className="size-4" aria-hidden="true" />
            </DialogClose>
          </div>

          <div className="flex flex-col gap-4">
            {warehouseModalUser && (
              <div>
                {loadingWarehouses ? (
                  <div
                    className="flex items-center justify-center py-8"
                    role="status"
                    aria-label={t('common.loading')}
                  >
                    <Loader2 size={24} className="animate-spin text-pp-fg-muted" aria-hidden="true" />
                  </div>
                ) : warehouseModalUser.role === 'owner' ? (
                  <div className="text-center py-8">
                    <div className="w-16 h-16 bg-pp-accent-soft rounded-full flex items-center justify-center mx-auto mb-4">
                      <Warehouse size={28} className="text-pp-accent" aria-hidden="true" />
                    </div>
                    <p className="font-medium text-pp-fg">{t('staff.warehouses.fullAccessTitle')}</p>
                    <p className="text-sm text-pp-fg-muted mt-1">
                      {t('staff.warehouses.fullAccessDescription')}
                    </p>
                    <div className="mt-4 space-y-1">
                      {allWarehouses.map((warehouse) => (
                        <div key={warehouse.id} className="flex items-center justify-center gap-2 text-sm text-pp-fg-soft">
                          <Check size={14} className="text-pp-success" aria-hidden="true" />
                          <span>{warehouse.name}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : allWarehouses.length === 0 ? (
                  <div className="text-center py-8 text-pp-fg-muted">
                    <Warehouse size={32} className="mx-auto mb-2 opacity-50" aria-hidden="true" />
                    <p>{t('staff.warehouses.emptyTitle')}</p>
                    <p className="text-sm">{t('staff.warehouses.emptyDescription')}</p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <p className="text-sm text-pp-fg-soft mb-3">
                      {t('staff.warehouses.selectPrompt')}
                    </p>
                    {allWarehouses.map((warehouse) => {
                      const isSelected = selectedWarehouseIds.has(warehouse.id)
                      return (
                        <label
                          key={warehouse.id}
                          className={cn(
                            'flex min-h-[44px] w-full cursor-pointer items-center gap-3 rounded border p-3 text-start transition-colors',
                            isSelected
                              ? 'border-pp-accent bg-pp-accent-soft'
                              : 'border-pp-border hover:border-pp-border-strong'
                          )}
                        >
                          <Checkbox
                            checked={isSelected}
                            onCheckedChange={() => toggleWarehouseSelection(warehouse.id)}
                            className={cn(hierarchyStyles.checkbox, 'shrink-0')}
                          >
                            <CheckboxIndicator>
                              <Check size={14} className="text-pp-primary-fg" aria-hidden="true" />
                            </CheckboxIndicator>
                          </Checkbox>
                          <div className="flex-1 min-w-0">
                            <div className="font-medium text-pp-fg truncate">{warehouse.name}</div>
                            <div className="text-sm text-pp-fg-muted"><bdi dir="ltr">{warehouse.code}</bdi></div>
                          </div>
                          {warehouse.isDefault && (
                            <span className="text-xs bg-pp-surface-2 text-pp-fg-soft px-2 py-0.5 rounded shrink-0">
                              {t('common.default')}
                            </span>
                          )}
                        </label>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between items-center gap-2 border-t border-pp-border pt-4">
              {warehouseModalUser && (
                warehouseModalUser.role === 'owner' ? (
                  <div className="text-sm text-pp-accent">
                    {t('staff.warehouses.ownerAutoAccess')}
                  </div>
                ) : (
                  <div className="text-sm text-pp-fg-muted">
                    {t('staff.warehouses.selectedCount', {
                      count: selectedWarehouseIds.size,
                      countText: String(selectedWarehouseIds.size),
                    })}
                  </div>
                )
              )}
              <div className="flex gap-2">
                <DialogClose
                  disabled={savingWarehouses}
                  render={
                    <Button
                      type="button"
                      data-variant="secondary"
                      pendingAnnouncement=""
                      disabled={savingWarehouses}
                      className={hierarchyStyles.secondaryButton}
                    />
                  }
                >
                  {warehouseModalUser?.role === 'owner' ? t('common.close') : t('common.cancel')}
                </DialogClose>
                {warehouseModalUser?.role !== 'owner' && (
                  <Button
                    type="button"
                    data-variant="primary"
                    pendingAnnouncement=""
                    disabled={savingWarehouses}
                    aria-busy={savingWarehouses || undefined}
                    onClick={() => {
                      void saveWarehouseAssignments()
                    }}
                    className={hierarchyStyles.primaryButton}
                  >
                    {savingWarehouses && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                    <span>{t('common.save')}</span>
                  </Button>
                )}
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
