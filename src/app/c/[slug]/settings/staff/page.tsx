'use client'

import { useState, useEffect, useCallback } from 'react'
import { useSession } from 'next-auth/react'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { toast } from '@/components/ui/toast'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Edit2, Eye, EyeOff, Loader2, Warehouse, Check, Clock, Mail, RefreshCw, Trash2 } from 'lucide-react'
import { hasPermission, canModifyUser, type UserRole } from '@/lib/auth/roles'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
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

export default function StaffPage() {
  const { data: session } = useSession()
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

  // Warehouse assignment state
  const [showWarehouseModal, setShowWarehouseModal] = useState(false)
  const [warehouseModalUser, setWarehouseModalUser] = useState<User | null>(null)
  const [allWarehouses, setAllWarehouses] = useState<WarehouseOption[]>([])
  const [, setUserAssignments] = useState<UserWarehouseAssignment[]>([])
  const [selectedWarehouseIds, setSelectedWarehouseIds] = useState<Set<string>>(new Set())
  const [loadingWarehouses, setLoadingWarehouses] = useState(false)
  const [savingWarehouses, setSavingWarehouses] = useState(false)

  const fetchUsers = useCallback(async () => {
    try {
      const res = await fetch('/api/users')
      if (res.ok) {
        const data = await res.json()
        setUsers(data)
      } else {
        toast.error('Failed to load staff members')
      }
    } catch (err) {
      console.error('Error fetching users:', err)
      toast.error('Failed to load staff members')
    } finally {
      setLoading(false)
    }
  }, [])

  const fetchInvites = useCallback(async () => {
    try {
      const res = await fetch('/api/users/invites')
      if (res.ok) {
        const data = await res.json()
        setPendingInvites(data.filter((i: PendingInvite) => i.status === 'pending'))
      }
    } catch (err) {
      console.error('Error fetching invites:', err)
    }
  }, [])

  // Real-time updates via WebSocket
  useRealtimeData(fetchUsers, { entityType: 'user', refreshOnMount: false })

  useEffect(() => {
    fetchUsers()
    fetchInvites()
  }, [fetchUsers, fetchInvites])

  // Check permission
  if (session && !hasPermission(session.user.role, 'manageUsers')) {
    return (
      <div className="p-8 text-center">
        <p className="text-pp-fg-muted">You do not have permission to access this page.</p>
      </div>
    )
  }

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
        toast.error('Full name is required')
        return
      }
      if (!formData.email.trim()) {
        toast.error('Email is required')
        return
      }
      if (formData.password && formData.password.length < 8) {
        toast.error('Password must be at least 8 characters')
        return
      }
    } else {
      // Create mode — only email + role required
      if (!formData.email.trim()) {
        toast.error('Email is required')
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
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updateData),
        })

        if (res.status === 409) {
          toast.error('User was modified by another user. Please refresh.')
          return
        }

        if (res.ok) {
          toast.success('Staff member updated')
          closeModal()
          fetchUsers()
        } else {
          const data = await res.json()
          toast.error(data.error || 'Failed to update')
        }
      } else {
        // Add or invite new user
        const res = await fetch('/api/users', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: formData.email,
            role: formData.role,
          }),
        })

        if (res.ok) {
          const data = await res.json()
          if (data.mode === 'added') {
            toast.success('Staff member added successfully')
            fetchUsers()
          } else if (data.mode === 'invited') {
            toast.success(`Invitation sent to ${formData.email}`)
            fetchInvites()
          }
          closeModal()
        } else {
          const data = await res.json()
          toast.error(data.error || 'Failed to add staff member')
        }
      }
    } catch {
      toast.error('Error saving staff member')
    } finally {
      setSubmitting(false)
    }
  }

  async function toggleUserStatus(user: User) {
    if (user.id === session?.user?.id) {
      toast.error('You cannot change your own status')
      return
    }

    setToggling(user.id)
    try {
      const res = await fetch(`/api/users/${user.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          isActive: !user.isActive,
          expectedUpdatedAt: user.updatedAt,
        }),
      })

      if (res.status === 409) {
        toast.error('User was modified by another user. Please refresh.')
        return
      }

      if (res.ok) {
        toast.success(user.isActive ? 'Staff member deactivated' : 'Staff member activated')
        fetchUsers()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to update status')
      }
    } catch {
      toast.error('Error updating status')
    } finally {
      setToggling(null)
    }
  }

  async function handleResendInvite(invite: PendingInvite) {
    setResending(invite.id)
    try {
      const res = await fetch(`/api/users/invites/${invite.id}/resend`, {
        method: 'POST',
      })

      if (res.ok) {
        toast.success(`Invitation resent to ${invite.email}`)
        fetchInvites()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to resend invite')
      }
    } catch {
      toast.error('Error resending invite')
    } finally {
      setResending(null)
    }
  }

  async function handleCancelInvite(invite: PendingInvite) {
    setCancelling(invite.id)
    try {
      const res = await fetch(`/api/users/invites?id=${invite.id}`, {
        method: 'DELETE',
      })

      if (res.ok) {
        toast.success('Invitation cancelled')
        fetchInvites()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to cancel invite')
      }
    } catch {
      toast.error('Error cancelling invite')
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
        fetch('/api/warehouses?all=true'),
        fetch(`/api/users/${user.id}/warehouses`),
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
      toast.error('Failed to load warehouse data')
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
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          warehouseIds: Array.from(selectedWarehouseIds),
        }),
      })

      if (res.ok) {
        toast.success('Warehouse assignments updated')
        closeWarehouseModal()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to update warehouse assignments')
      }
    } catch {
      toast.error('Error saving warehouse assignments')
    } finally {
      setSavingWarehouses(false)
    }
  }

  function handleRefresh() {
    fetchUsers()
    fetchInvites()
  }

  return (
    <PermissionGuard permission="manageUsers">
    <ListPageLayout
      module="Settings"
      moduleHref="/settings"
      title="Staff"
      actionButton={{ label: 'Add Staff Member', onClick: openCreateModal }}
      onRefresh={handleRefresh}
      filterContent={
        <>
          <select
            value={showInactive ? 'all' : 'active'}
            onChange={(e) => setShowInactive(e.target.value === 'all')}
            className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-accent"
          >
            <option value="active">Active Only</option>
            <option value="all">Show Inactive</option>
          </select>
        </>
      }
    >
      {/* Pending Invitations */}
      {pendingInvites.length > 0 && (
        <div className="bg-pp-warning-soft border border-pp-warning/30 rounded-md overflow-hidden mb-4">
          <div className="px-4 py-3 border-b border-pp-warning/30 flex items-center gap-3">
            <div className="w-8 h-8 shrink-0 bg-pp-surface rounded flex items-center justify-center">
              <Clock size={16} className="text-pp-warning" />
            </div>
            <div>
              <h3 className="font-semibold text-pp-fg text-sm">Pending Invitations</h3>
              <p className="text-xs text-pp-warning">{pendingInvites.length} invitation{pendingInvites.length > 1 ? 's' : ''} awaiting response</p>
            </div>
          </div>
          <div className="divide-y divide-pp-warning/30">
            {pendingInvites.map((invite) => (
              <div key={invite.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 shrink-0 bg-pp-surface rounded flex items-center justify-center">
                    <Mail size={14} className="text-pp-warning" />
                  </div>
                  <div className="min-w-0">
                    <p className="font-medium text-pp-fg text-sm truncate"><bdi dir="ltr">{invite.email}</bdi></p>
                    <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                      <span className={`px-2 py-0.5 rounded text-xs font-medium capitalize ${roleColors[invite.role] || 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                        {invite.role}
                      </span>
                      <span className="text-xs text-pp-warning">
                        Expires {formatDate(invite.expiresAt)}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 self-end sm:self-center shrink-0">
                  <button
                    type="button"
                    onClick={() => handleResendInvite(invite)}
                    disabled={resending === invite.id}
                    className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-warning hover:bg-pp-surface rounded transition-colors disabled:opacity-50"
                    title="Resend invitation"
                    aria-label="Resend invitation"
                  >
                    {resending === invite.id ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <RefreshCw size={14} />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCancelInvite(invite)}
                    disabled={cancelling === invite.id}
                    className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-danger hover:bg-pp-danger-soft rounded transition-colors disabled:opacity-50"
                    title="Cancel invitation"
                    aria-label="Cancel invitation"
                  >
                    {cancelling === invite.id ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Trash2 size={14} />
                    )}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Table */}
      <div className="bg-pp-surface rounded-md border border-pp-border shadow-pp-xs overflow-hidden flex-1 overflow-auto">
        {loading ? (
          <div className="p-8 text-center text-pp-fg-muted">Loading...</div>
        ) : filteredUsers.length === 0 ? (
          <div className="p-8 text-center text-pp-fg-muted">
            {showInactive ? 'No staff members found' : 'No active staff members'}
          </div>
        ) : (
          <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead className="bg-pp-surface-2 border-b border-pp-border table-sticky-header">
              <tr>
                <th className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Name</th>
                <th className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Email</th>
                <th className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Role</th>
                <th className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Last Login</th>
                <th className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Status</th>
                <th className="px-4 py-3 text-start text-xs sm:text-sm font-medium text-pp-fg-muted">Warehouses</th>
                <th className="px-4 py-3 text-end text-xs sm:text-sm font-medium text-pp-fg-muted">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pp-border">
              {filteredUsers.map((user) => (
                <tr key={user.id} className={!user.isActive ? 'bg-pp-surface-2 opacity-75' : 'hover:bg-pp-surface-2'}>
                  <td className="px-4 py-3">
                    <div className="font-medium text-pp-fg">
                      {user.fullName}
                      {user.id === session?.user?.id && (
                        <span className="ms-2 text-xs text-pp-fg-muted">(You)</span>
                      )}
                    </div>
                    <div className="text-xs text-pp-fg-muted">
                      Joined {formatDate(user.createdAt)}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs sm:text-sm text-pp-fg-soft">
                    <bdi dir="ltr">{user.email}</bdi>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-1 rounded text-xs font-medium capitalize ${roleColors[user.role] || 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                      {user.role}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs sm:text-sm text-pp-fg-soft">
                    {formatDateTime(user.lastLoginAt)}
                  </td>
                  <td className="px-4 py-3">
                    {user.isActive ? (
                      <span className="px-2 py-1 rounded text-xs font-medium bg-pp-success-soft text-pp-success">
                        Active
                      </span>
                    ) : (
                      <span className="px-2 py-1 rounded text-xs font-medium bg-pp-surface-2 text-pp-fg-soft">
                        Inactive
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => openWarehouseModal(user)}
                      className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-2 py-1 text-sm text-pp-accent hover:bg-pp-accent-soft rounded transition-colors"
                    >
                      <Warehouse size={14} />
                      Manage
                    </button>
                  </td>
                  <td className="px-4 py-3 text-end">
                    <div className="flex items-center justify-end gap-2">
                      {user.id !== session?.user?.id && canModifyUser(session?.user?.role || '', user.role) && (
                        <button
                          type="button"
                          onClick={() => toggleUserStatus(user)}
                          disabled={toggling === user.id}
                          className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-fg-muted hover:bg-pp-surface-2 rounded"
                          title={user.isActive ? 'Deactivate' : 'Activate'}
                          aria-label={user.isActive ? 'Deactivate' : 'Activate'}
                        >
                          {toggling === user.id ? (
                            <Loader2 size={16} className="animate-spin" />
                          ) : user.isActive ? (
                            <EyeOff size={16} />
                          ) : (
                            <Eye size={16} />
                          )}
                        </button>
                      )}
                      {canModifyUser(session?.user?.role || '', user.role) && (
                        <button
                          type="button"
                          onClick={() => openEditModal(user)}
                          className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-fg-muted hover:bg-pp-surface-2 rounded"
                          title="Edit"
                          aria-label="Edit"
                        >
                          <Edit2 size={16} />
                        </button>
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
      <Modal
        isOpen={showModal}
        onClose={() => { if (!submitting) closeModal() }}
        title={editingUser ? 'Edit Staff Member' : 'Add Staff Member'}
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={closeModal}
              disabled={submitting}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border-pp-border-strong bg-pp-surface text-pp-fg hover:bg-pp-surface-2 shadow-none active:bg-pp-surface-3 dark:bg-pp-surface dark:text-pp-fg dark:border-pp-border-strong dark:hover:bg-pp-surface-2 rounded"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="staff-form"
              disabled={submitting}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
            >
              {submitting && <Loader2 size={16} className="animate-spin" />}
              {editingUser ? 'Update' : 'Add'}
            </Button>
          </div>
        }
      >
        <form id="staff-form" onSubmit={handleSubmit} className="space-y-4">
          {editingUser ? (
            <>
              {/* Edit mode — full form */}
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  Full Name *
                </label>
                <Input
                  type="text"
                  value={formData.fullName}
                  onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
                  className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted rounded focus-visible:ring-pp-ring focus-visible:border-pp-accent"
                  required
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  Email *
                </label>
                <Input
                  type="email"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted rounded focus-visible:ring-pp-ring focus-visible:border-pp-accent"
                  required
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  Password (leave blank to keep current)
                </label>
                <Input
                  type="password"
                  value={formData.password}
                  onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                  className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted rounded focus-visible:ring-pp-ring focus-visible:border-pp-accent"
                  minLength={8}
                  placeholder="Leave blank to keep current"
                />
                <p className="text-xs text-pp-fg-muted mt-1">Minimum 8 characters</p>
              </div>
            </>
          ) : (
            <>
              {/* Add mode — email + role only */}
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  Email *
                </label>
                <Input
                  type="email"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted rounded focus-visible:ring-pp-ring focus-visible:border-pp-accent"
                  placeholder="colleague@example.com"
                  required
                />
              </div>
              <div className="p-3 bg-pp-info-soft border border-pp-info/20 rounded">
                <p className="text-sm text-pp-info">
                  If this person already has an account, they&apos;ll be added immediately. Otherwise, an invitation email will be sent.
                </p>
              </div>
            </>
          )}
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              Role *
            </label>
            <select
              value={formData.role}
              onChange={(e) => setFormData({ ...formData, role: e.target.value as typeof formData.role })}
              className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
              disabled={editingUser?.id === session?.user?.id || editingUser?.role === 'owner'}
            >
              {/* Owner role cannot be created/changed via POS - only through account dashboard */}
              {editingUser?.role === 'owner' && <option value="owner">Owner</option>}
              {/* Only show roles the current user is allowed to assign */}
              {canModifyUser(session?.user?.role || '', 'manager', 'manager') && (
                <option value="manager">Manager</option>
              )}
              <option value="cashier">Cashier</option>
              <option value="technician">Technician</option>
              <option value="chef">Chef</option>
              <option value="waiter">Waiter</option>
              {canModifyUser(session?.user?.role || '', 'system_manager', 'system_manager') && (
                <option value="system_manager">System Manager</option>
              )}
              {canModifyUser(session?.user?.role || '', 'accounts_manager', 'accounts_manager') && (
                <option value="accounts_manager">Accounts Manager</option>
              )}
              {canModifyUser(session?.user?.role || '', 'sales_manager', 'sales_manager') && (
                <option value="sales_manager">Sales Manager</option>
              )}
              {canModifyUser(session?.user?.role || '', 'purchase_manager', 'purchase_manager') && (
                <option value="purchase_manager">Purchase Manager</option>
              )}
              {canModifyUser(session?.user?.role || '', 'hr_manager', 'hr_manager') && (
                <option value="hr_manager">HR Manager</option>
              )}
              {canModifyUser(session?.user?.role || '', 'stock_manager', 'stock_manager') && (
                <option value="stock_manager">Stock Manager</option>
              )}
              <option value="pos_user">POS User</option>
              <option value="report_user">Report User</option>
              <option value="dealer_sales">Dealer Sales</option>
            </select>
            {editingUser?.id === session?.user?.id && (
              <p className="text-xs text-pp-warning mt-1">You cannot change your own role</p>
            )}
          </div>

          {/* Station 1.9: the branches this person may work in. The owner is
              always company scope, and nobody changes their own scope. */}
          {editingUser && editingUser.role !== 'owner' && editingUser.id !== session?.user?.id && (
            <UserScopeSection key={editingUser.id} userId={editingUser.id} />
          )}
        </form>
      </Modal>

      {/* Warehouse Assignment Modal */}
      <Modal
        isOpen={showWarehouseModal && !!warehouseModalUser}
        onClose={() => { if (!savingWarehouses) closeWarehouseModal() }}
        title={
          <div>
            <div>Warehouse Access</div>
            {warehouseModalUser && (
              <div className="text-sm font-normal text-pp-fg-muted">{warehouseModalUser.fullName}</div>
            )}
          </div>
        }
        size="sm"
        footer={
          warehouseModalUser && (
            <div className="flex flex-wrap justify-between items-center gap-2">
              {warehouseModalUser.role === 'owner' ? (
                <div className="text-sm text-pp-accent">
                  Owner has automatic access
                </div>
              ) : (
                <div className="text-sm text-pp-fg-muted">
                  {selectedWarehouseIds.size} warehouse{selectedWarehouseIds.size !== 1 ? 's' : ''} selected
                </div>
              )}
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={closeWarehouseModal}
                  disabled={savingWarehouses}
                  className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border-pp-border-strong bg-pp-surface text-pp-fg hover:bg-pp-surface-2 shadow-none active:bg-pp-surface-3 dark:bg-pp-surface dark:text-pp-fg dark:border-pp-border-strong dark:hover:bg-pp-surface-2 rounded"
                >
                  {warehouseModalUser.role === 'owner' ? 'Close' : 'Cancel'}
                </Button>
                {warehouseModalUser.role !== 'owner' && (
                  <Button
                    type="button"
                    onClick={saveWarehouseAssignments}
                    disabled={savingWarehouses}
                    className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
                  >
                    {savingWarehouses && <Loader2 size={16} className="animate-spin" />}
                    Save
                  </Button>
                )}
              </div>
            </div>
          )
        }
      >
        {warehouseModalUser && (
          <div>
            {loadingWarehouses ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 size={24} className="animate-spin text-pp-fg-muted" />
              </div>
            ) : warehouseModalUser.role === 'owner' ? (
              <div className="text-center py-8">
                <div className="w-16 h-16 bg-pp-accent-soft rounded-full flex items-center justify-center mx-auto mb-4">
                  <Warehouse size={28} className="text-pp-accent" />
                </div>
                <p className="font-medium text-pp-fg">Full Access</p>
                <p className="text-sm text-pp-fg-muted mt-1">
                  Owners automatically have access to all warehouses.
                </p>
                <div className="mt-4 space-y-1">
                  {allWarehouses.map((warehouse) => (
                    <div key={warehouse.id} className="flex items-center justify-center gap-2 text-sm text-pp-fg-soft">
                      <Check size={14} className="text-pp-success" />
                      <span>{warehouse.name}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : allWarehouses.length === 0 ? (
              <div className="text-center py-8 text-pp-fg-muted">
                <Warehouse size={32} className="mx-auto mb-2 opacity-50" />
                <p>No warehouses found.</p>
                <p className="text-sm">Create warehouses in Settings first.</p>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-sm text-pp-fg-soft mb-3">
                  Select warehouses this user can access:
                </p>
                {allWarehouses.map((warehouse) => {
                  const isSelected = selectedWarehouseIds.has(warehouse.id)
                  return (
                    <button
                      type="button"
                      key={warehouse.id}
                      onClick={() => toggleWarehouseSelection(warehouse.id)}
                      className={`min-h-[44px] w-full p-3 rounded border text-start flex items-center gap-3 transition-colors ${
                        isSelected
                          ? 'border-pp-accent bg-pp-accent-soft'
                          : 'border-pp-border hover:border-pp-border-strong'
                      }`}
                    >
                      <div className={`w-5 h-5 shrink-0 rounded border flex items-center justify-center ${
                        isSelected
                          ? 'bg-pp-accent border-pp-accent'
                          : 'border-pp-border-strong'
                      }`}>
                        {isSelected && <Check size={14} className="text-pp-primary-fg" />}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="font-medium text-pp-fg truncate">{warehouse.name}</div>
                        <div className="text-sm text-pp-fg-muted"><bdi dir="ltr">{warehouse.code}</bdi></div>
                      </div>
                      {warehouse.isDefault && (
                        <span className="text-xs bg-pp-surface-2 text-pp-fg-soft px-2 py-0.5 rounded shrink-0">
                          Default
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </Modal>
    </PermissionGuard>
  )
}
