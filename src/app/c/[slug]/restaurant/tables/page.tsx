'use client'

import { useState, useEffect, useCallback } from 'react'
import { Edit, Users, Loader2, Link2, Unlink, UserCheck, Check, X, ChevronDown } from 'lucide-react'
import { usePaginatedData, useRealtimeData } from '@/hooks'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Pagination } from '@/components/ui/pagination'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { FormInput, FormLabel } from '@/components/ui/form-elements'
import { toast } from '@/components/ui/toast'

interface Table {
  id: string
  name: string
  area: string | null
  capacity: number
  status: string
  isActive: boolean
  serverId: string | null
  tableGroupId: string | null
}

interface TableGroupMember {
  id: string
  tableId: string
  table: Table
}

interface ServerInfo {
  id: string
  fullName: string
  role: string
}

interface TableGroup {
  id: string
  name: string
  combinedCapacity: number
  status: string
  serverId: string | null
  notes: string | null
  createdAt: string
  server: ServerInfo | null
  members: TableGroupMember[]
}

const statusColors: Record<string, string> = {
  available: 'bg-pp-success-soft text-pp-success',
  occupied: 'bg-pp-danger-soft text-pp-danger',
  reserved: 'bg-pp-warning-soft text-pp-warning',
  unavailable: 'bg-pp-surface-2 text-pp-fg-soft',
}

const statusLabels: Record<string, string> = {
  available: 'Available',
  occupied: 'Occupied',
  reserved: 'Reserved',
  unavailable: 'Unavailable',
}

export default function RestaurantTablesPage() {
  const [statusFilter, setStatusFilter] = useState('')
  const [showFormModal, setShowFormModal] = useState(false)
  const [editingTable, setEditingTable] = useState<Table | null>(null)
  const [formData, setFormData] = useState({
    name: '',
    area: '',
    capacity: 4,
  })
  const [saving, setSaving] = useState(false)

  // Merge mode state
  const [mergeMode, setMergeMode] = useState(false)
  const [selectedTableIds, setSelectedTableIds] = useState<string[]>([])
  const [showMergeModal, setShowMergeModal] = useState(false)
  const [mergeFormData, setMergeFormData] = useState({
    name: '',
    serverId: '',
    notes: '',
  })
  const [merging, setMerging] = useState(false)

  // Table groups state
  const [tableGroups, setTableGroups] = useState<TableGroup[]>([])
  const [splitting, setSplitting] = useState<string | null>(null)

  // Server assignment state
  const [servers, setServers] = useState<ServerInfo[]>([])
  const [assigningServer, setAssigningServer] = useState<string | null>(null)
  const [serverDropdownOpen, setServerDropdownOpen] = useState<string | null>(null)

  // Paginated tables data
  const {
    data: tables,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<Table>({
    endpoint: '/api/restaurant-tables',
    entityType: 'table',
    storageKey: 'restaurant-tables-page-size',
    additionalParams: statusFilter ? { status: statusFilter } : {},
  })

  // Fetch table groups
  const fetchGroups = useCallback(async () => {
    try {
      const res = await fetch('/api/restaurant-tables/groups')
      if (res.ok) {
        const data = await res.json()
        setTableGroups(data)
      }
    } catch {
      // silently fail
    }
  }, [])

  // Fetch eligible servers
  const fetchServers = useCallback(async () => {
    try {
      const res = await fetch('/api/restaurant-tables/server-assignments')
      if (res.ok) {
        const data = await res.json()
        setServers(data.servers || [])
      }
    } catch {
      // silently fail
    }
  }, [])

  // Real-time updates for table groups
  useRealtimeData(fetchGroups, { entityType: 'table-group' })

  // Initial data load
  useEffect(() => {
    fetchGroups()
    fetchServers()
  }, [fetchGroups, fetchServers])

  // Reset form when modal opens/closes
  useEffect(() => {
    if (showFormModal) {
      if (editingTable) {
        setFormData({
          name: editingTable.name,
          area: editingTable.area || '',
          capacity: editingTable.capacity,
        })
      } else {
        setFormData({
          name: '',
          area: '',
          capacity: 4,
        })
      }
    }
  }, [showFormModal, editingTable])

  // Handle form submit
  async function handleSubmit() {
    if (!formData.name.trim()) {
      toast.error('Table name is required')
      return
    }

    setSaving(true)
    try {
      const url = editingTable
        ? `/api/restaurant-tables/${editingTable.id}`
        : '/api/restaurant-tables'

      const res = await fetch(url, {
        method: editingTable ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formData.name.trim(),
          area: formData.area.trim() || null,
          capacity: formData.capacity,
        }),
      })

      if (!res.ok) {
        const error = await res.json()
        throw new Error(error.error || 'Failed to save table')
      }

      toast.success(editingTable ? 'Table updated' : 'Table created')
      setShowFormModal(false)
      setEditingTable(null)
      refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to save table')
    } finally {
      setSaving(false)
    }
  }

  // Handle edit click
  function handleEditClick(table: Table, e: React.MouseEvent) {
    e.stopPropagation()
    setEditingTable(table)
    setShowFormModal(true)
  }

  // Toggle table selection for merge
  function toggleTableSelection(tableId: string) {
    setSelectedTableIds((prev) =>
      prev.includes(tableId)
        ? prev.filter((id) => id !== tableId)
        : [...prev, tableId]
    )
  }

  // Handle merge confirmation
  async function handleMerge() {
    if (selectedTableIds.length < 2) {
      toast.error('Select at least 2 tables to merge')
      return
    }

    setMerging(true)
    try {
      const res = await fetch('/api/restaurant-tables/merge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tableIds: selectedTableIds,
          name: mergeFormData.name.trim() || undefined,
          serverId: mergeFormData.serverId || undefined,
          notes: mergeFormData.notes.trim() || undefined,
        }),
      })

      if (!res.ok) {
        const error = await res.json()
        throw new Error(error.error || 'Failed to merge tables')
      }

      toast.success('Tables merged successfully')
      setShowMergeModal(false)
      setMergeMode(false)
      setSelectedTableIds([])
      setMergeFormData({ name: '', serverId: '', notes: '' })
      refresh()
      fetchGroups()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to merge tables')
    } finally {
      setMerging(false)
    }
  }

  // Handle split (disband group)
  async function handleSplit(groupId: string) {
    setSplitting(groupId)
    try {
      const res = await fetch(`/api/restaurant-tables/merge/${groupId}`, {
        method: 'DELETE',
      })

      if (!res.ok) {
        const error = await res.json()
        throw new Error(error.error || 'Failed to split tables')
      }

      toast.success('Table group disbanded')
      refresh()
      fetchGroups()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to split tables')
    } finally {
      setSplitting(null)
    }
  }

  // Handle server assignment
  async function handleAssignServer(tableId: string, serverId: string | null) {
    setAssigningServer(tableId)
    try {
      const res = await fetch(`/api/restaurant-tables/${tableId}/assign-server`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serverId }),
      })

      if (!res.ok) {
        const error = await res.json()
        throw new Error(error.error || 'Failed to assign server')
      }

      toast.success(serverId ? 'Server assigned' : 'Server unassigned')
      refresh()
      setServerDropdownOpen(null)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to assign server')
    } finally {
      setAssigningServer(null)
    }
  }

  // Get table group info for a table
  function getTableGroup(tableGroupId: string | null): TableGroup | undefined {
    if (!tableGroupId) return undefined
    return tableGroups.find((g) => g.id === tableGroupId)
  }

  // Get group mate names for a table
  function getGroupMateNames(table: Table): string[] {
    const group = getTableGroup(table.tableGroupId)
    if (!group) return []
    return group.members
      .filter((m) => m.tableId !== table.id)
      .map((m) => m.table.name)
  }

  // Get server name for a table
  function getServerName(serverId: string | null): string | null {
    if (!serverId) return null
    const server = servers.find((s) => s.id === serverId)
    return server?.fullName || null
  }

  // Check if a table can be selected for merge (not already in a group and not unavailable)
  function canSelectForMerge(table: Table): boolean {
    return !table.tableGroupId && table.status !== 'unavailable'
  }

  if (loading && tables.length === 0) {
    return <PageLoading text="Loading tables..." />
  }

  return (
    <>
      <ListPageLayout
        module="Restaurant"
        moduleHref="/restaurant"
        title="Tables"
        actionContent={
          <div className="flex flex-wrap items-center gap-2">
            {mergeMode ? (
              <>
                <span className="text-sm text-pp-fg-soft">
                  {selectedTableIds.length} selected
                </span>
                <button
                  onClick={() => {
                    if (selectedTableIds.length < 2) {
                      toast.error('Select at least 2 tables to merge')
                      return
                    }
                    setShowMergeModal(true)
                  }}
                  disabled={selectedTableIds.length < 2}
                  className="min-h-[44px] xl:min-h-0 inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Link2 size={16} />
                  Merge ({selectedTableIds.length})
                </button>
                <button
                  onClick={() => {
                    setMergeMode(false)
                    setSelectedTableIds([])
                  }}
                  className="min-h-[44px] xl:min-h-0 inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-pp-fg-soft bg-pp-surface-2 hover:bg-pp-surface-3 rounded transition-colors"
                >
                  <X size={16} />
                  Cancel
                </button>
              </>
            ) : (
              <>
                <button
                  onClick={() => setMergeMode(true)}
                  className="min-h-[44px] xl:min-h-0 inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-pp-info bg-pp-info-soft hover:bg-pp-surface-3 rounded transition-colors"
                >
                  <Link2 size={16} />
                  Merge Tables
                </button>
                <button
                  onClick={() => {
                    setEditingTable(null)
                    setShowFormModal(true)
                  }}
                  className="min-h-[44px] xl:min-h-0 inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover rounded transition-colors"
                >
                  New Table
                </button>
              </>
            )}
          </div>
        }
        search={search}
        setSearch={setSearch}
        onRefresh={() => {
          refresh()
          fetchGroups()
          fetchServers()
        }}
        searchPlaceholder="Search tables..."
        filterContent={
          <>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm border border-pp-border-strong rounded focus:outline-none focus:ring-1 focus:ring-pp-ring bg-pp-surface text-pp-fg"
            >
              <option value="">All Statuses</option>
              {Object.entries(statusLabels).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
            {statusFilter && (
              <button onClick={() => setStatusFilter('')} className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 flex items-center justify-center text-xs text-pp-fg-muted hover:text-pp-danger px-2 py-1.5">
                <X size={14} />
              </button>
            )}
          </>
        }
      >
        {/* Active Table Groups Banner */}
        {tableGroups.length > 0 && !mergeMode && (
          <div className="px-4 pt-4">
            <div className="mb-4">
              <h3 className="text-sm font-semibold text-pp-fg-soft mb-2 flex items-center gap-1.5">
                <Link2 size={14} className="text-pp-info" />
                Merged Table Groups
              </h3>
              <div className="space-y-2">
                {tableGroups.map((group) => (
                  <div
                    key={group.id}
                    className="flex flex-wrap items-center justify-between gap-2 bg-pp-info-soft border border-pp-info/30 rounded px-3 py-2"
                  >
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-pp-fg truncate">
                          {group.name}
                        </span>
                        <span className="text-xs text-pp-info">
                          ({group.combinedCapacity} seats)
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 mt-0.5">
                        <span className="text-xs text-pp-fg-soft">
                          Tables: {group.members.map((m) => m.table.name).join(', ')}
                        </span>
                        {group.server && (
                          <span className="text-xs text-pp-info flex items-center gap-1">
                            <UserCheck size={12} />
                            {group.server.fullName}
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      onClick={() => handleSplit(group.id)}
                      disabled={splitting === group.id}
                      className="ms-2 min-h-[44px] xl:min-h-0 inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-pp-danger bg-pp-danger-soft hover:bg-pp-danger/20 rounded-md transition-colors disabled:opacity-50"
                    >
                      {splitting === group.id ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <Unlink size={12} />
                      )}
                      Split
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Merge mode instructions */}
        {mergeMode && (
          <div className="mx-4 mt-4 bg-pp-info-soft border border-pp-info/30 rounded px-3 py-2">
            <p className="text-sm text-pp-info">
              Select 2 or more tables to merge into a group. Tables already in a group or marked as unavailable cannot be selected.
            </p>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 p-4">
          {tables.length === 0 ? (
            <div className="col-span-full text-center py-8 text-pp-fg-muted">
              {search || statusFilter
                ? 'No tables match your filters'
                : 'No tables yet. Create your first table!'}
            </div>
          ) : (
            tables.map((table) => {
              const isSelected = selectedTableIds.includes(table.id)
              const canSelect = canSelectForMerge(table)
              const groupMateNames = getGroupMateNames(table)
              const serverName = getServerName(table.serverId)

              return (
                <div
                  key={table.id}
                  onClick={() => {
                    if (mergeMode && canSelect) {
                      toggleTableSelection(table.id)
                    }
                  }}
                  className={`
                    bg-pp-surface rounded border p-4 transition-all relative
                    ${mergeMode && canSelect ? 'cursor-pointer hover:shadow-pp-md' : 'hover:shadow-pp-md'}
                    ${mergeMode && !canSelect ? 'opacity-50 cursor-not-allowed' : ''}
                    ${isSelected ? 'ring-2 ring-pp-ring border-pp-accent' : 'border-pp-border'}
                    ${table.tableGroupId ? 'border-s-4 border-s-pp-info' : ''}
                  `}
                >
                  {/* Selection checkbox in merge mode */}
                  {mergeMode && canSelect && (
                    <div className="absolute top-2 end-2">
                      <div
                        className={`w-5 h-5 rounded border-2 flex items-center justify-center transition-colors ${
                          isSelected
                            ? 'bg-pp-accent border-pp-accent text-pp-accent-fg'
                            : 'border-pp-border-strong'
                        }`}
                      >
                        {isSelected && <Check size={12} />}
                      </div>
                    </div>
                  )}

                  <div className="flex items-start justify-between mb-2">
                    <div className="flex-1 min-w-0">
                      <h3 className="font-semibold text-pp-fg truncate">{table.name}</h3>
                      {table.area && (
                        <p className="text-sm text-pp-fg-muted">{table.area}</p>
                      )}
                    </div>
                    {!mergeMode && (
                      <button
                        onClick={(e) => handleEditClick(table, e)}
                        className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 flex items-center justify-center p-1.5 text-pp-fg-muted hover:text-pp-fg-soft hover:bg-pp-surface-2 rounded transition-colors"
                      >
                        <Edit size={16} />
                      </button>
                    )}
                  </div>

                  {/* Merged badge */}
                  {groupMateNames.length > 0 && (
                    <div className="mb-2 flex items-center gap-1 text-xs text-pp-info bg-pp-info-soft rounded px-2 py-1">
                      <Link2 size={12} />
                      <span className="truncate">Merged with: {groupMateNames.join(', ')}</span>
                    </div>
                  )}

                  {/* Server assignment */}
                  {!mergeMode && (
                    <div className="mb-2 relative">
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          setServerDropdownOpen(
                            serverDropdownOpen === table.id ? null : table.id
                          )
                        }}
                        disabled={assigningServer === table.id}
                        className={`
                          min-h-[44px] xl:min-h-0 w-full text-start flex items-center gap-1.5 px-2 py-1 text-xs rounded border transition-colors
                          ${serverName
                            ? 'bg-pp-accent-soft border-pp-accent/30 text-pp-accent-soft-fg'
                            : 'bg-pp-surface-2 border-pp-border text-pp-fg-muted hover:border-pp-accent'
                          }
                        `}
                      >
                        {assigningServer === table.id ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : (
                          <UserCheck size={12} />
                        )}
                        <span className="flex-1 truncate">
                          {serverName || 'Assign server...'}
                        </span>
                        <ChevronDown size={12} />
                      </button>

                      {/* Server dropdown */}
                      {serverDropdownOpen === table.id && (
                        <>
                          <div
                            className="fixed inset-0 z-10"
                            onClick={(e) => {
                              e.stopPropagation()
                              setServerDropdownOpen(null)
                            }}
                          />
                          <div className="absolute top-full start-0 end-0 mt-1 bg-pp-surface border border-pp-border rounded shadow-pp-md z-20 max-h-48 overflow-y-auto">
                            {table.serverId && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleAssignServer(table.id, null)
                                }}
                                className="min-h-[44px] xl:min-h-0 w-full text-start px-3 py-2 text-xs text-pp-danger hover:bg-pp-danger-soft border-b border-pp-border"
                              >
                                Unassign server
                              </button>
                            )}
                            {servers.length === 0 ? (
                              <div className="px-3 py-2 text-xs text-pp-fg-muted">
                                No eligible servers found
                              </div>
                            ) : (
                              servers.map((server) => (
                                <button
                                  key={server.id}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    handleAssignServer(table.id, server.id)
                                  }}
                                  className={`
                                    min-h-[44px] xl:min-h-0 w-full text-start px-3 py-2 text-xs hover:bg-pp-surface-2 flex items-center justify-between
                                    ${table.serverId === server.id ? 'bg-pp-accent-soft text-pp-accent-soft-fg' : 'text-pp-fg-soft'}
                                  `}
                                >
                                  <span>{server.fullName}</span>
                                  <span className="text-pp-fg-muted capitalize">{server.role}</span>
                                </button>
                              ))
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1 text-pp-fg-soft">
                      <Users size={16} />
                      <span className="text-sm">{table.capacity} seats</span>
                    </div>
                    <span className={`px-2 py-1 text-xs font-medium rounded-full ${statusColors[table.status]}`}>
                      {statusLabels[table.status]}
                    </span>
                  </div>
                </div>
              )
            })
          )}
        </div>

        <Pagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          totalPages={pagination.totalPages}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          className="border-t border-pp-border px-4 bg-pp-surface"
        />
      </ListPageLayout>

      {/* Form Modal (Create/Edit Table) */}
      <Modal
        isOpen={showFormModal}
        onClose={() => {
          setShowFormModal(false)
          setEditingTable(null)
        }}
        title={editingTable ? 'Edit Table' : 'New Table'}
        size="md"
        footer={
          <ModalFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setShowFormModal(false)
                setEditingTable(null)
              }}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium text-pp-fg-soft bg-pp-surface border border-pp-border-strong hover:bg-pp-surface-2 active:bg-pp-surface-3 shadow-none rounded transition-colors dark:bg-pp-surface dark:text-pp-fg-soft dark:border-pp-border-strong dark:hover:bg-pp-surface-2"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="default"
              onClick={handleSubmit}
              disabled={saving}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover rounded transition-colors disabled:opacity-50"
            >
              {saving ? (
                <span className="flex items-center gap-2">
                  <Loader2 size={16} className="animate-spin" />
                  Saving...
                </span>
              ) : editingTable ? 'Update Table' : 'Create Table'}
            </Button>
          </ModalFooter>
        }
      >
        <div className="space-y-4">
          <div>
            <FormLabel required>Table Name</FormLabel>
            <FormInput
              type="text"
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              placeholder="e.g., Table 1, Booth A"
            />
          </div>

          <div>
            <FormLabel optional>Area / Section</FormLabel>
            <FormInput
              type="text"
              value={formData.area}
              onChange={(e) => setFormData({ ...formData, area: e.target.value })}
              placeholder="e.g., Main Hall, Patio, VIP"
            />
          </div>

          <div>
            <FormLabel>Seating Capacity</FormLabel>
            <FormInput
              type="number"
              min={1}
              max={50}
              value={formData.capacity}
              onChange={(e) => setFormData({ ...formData, capacity: parseInt(e.target.value) || 4 })}
            />
          </div>
        </div>
      </Modal>

      {/* Merge Modal */}
      <Modal
        isOpen={showMergeModal}
        onClose={() => {
          setShowMergeModal(false)
          setMergeFormData({ name: '', serverId: '', notes: '' })
        }}
        title="Merge Tables"
        size="md"
        footer={
          <ModalFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setShowMergeModal(false)
                setMergeFormData({ name: '', serverId: '', notes: '' })
              }}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium text-pp-fg-soft bg-pp-surface border border-pp-border-strong hover:bg-pp-surface-2 active:bg-pp-surface-3 shadow-none rounded transition-colors dark:bg-pp-surface dark:text-pp-fg-soft dark:border-pp-border-strong dark:hover:bg-pp-surface-2"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="default"
              onClick={handleMerge}
              disabled={merging}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover rounded transition-colors disabled:opacity-50"
            >
              {merging ? (
                <span className="flex items-center gap-2">
                  <Loader2 size={16} className="animate-spin" />
                  Merging...
                </span>
              ) : (
                <span className="flex items-center gap-2">
                  <Link2 size={16} />
                  Merge Tables
                </span>
              )}
            </Button>
          </ModalFooter>
        }
      >
        <div className="space-y-4">
          {/* Selected tables summary */}
          <div>
            <FormLabel>Selected Tables</FormLabel>
            <div className="flex flex-wrap gap-2 mt-1">
              {selectedTableIds.map((id) => {
                const table = tables.find((t) => t.id === id)
                return table ? (
                  <span
                    key={id}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-sm bg-pp-info-soft text-pp-info rounded-md"
                  >
                    {table.name}
                    <span className="text-pp-fg-muted text-xs">({table.capacity} seats)</span>
                  </span>
                ) : null
              })}
            </div>
            <p className="text-xs text-pp-fg-muted mt-1">
              Combined capacity:{' '}
              {tables
                .filter((t) => selectedTableIds.includes(t.id))
                .reduce((sum, t) => sum + t.capacity, 0)}{' '}
              seats
            </p>
          </div>

          <div>
            <FormLabel optional>Group Name</FormLabel>
            <FormInput
              type="text"
              value={mergeFormData.name}
              onChange={(e) =>
                setMergeFormData({ ...mergeFormData, name: e.target.value })
              }
              placeholder="Auto-generated if empty"
            />
          </div>

          <div>
            <FormLabel optional>Assign Server</FormLabel>
            <select
              value={mergeFormData.serverId}
              onChange={(e) =>
                setMergeFormData({ ...mergeFormData, serverId: e.target.value })
              }
              className="min-h-[44px] xl:min-h-0 w-full h-9 px-2.5 py-1.5 text-sm rounded-md border bg-pp-surface border-pp-border-strong text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
            >
              <option value="">No server assigned</option>
              {servers.map((server) => (
                <option key={server.id} value={server.id}>
                  {server.fullName} ({server.role})
                </option>
              ))}
            </select>
          </div>

          <div>
            <FormLabel optional>Notes</FormLabel>
            <textarea
              value={mergeFormData.notes}
              onChange={(e) =>
                setMergeFormData({ ...mergeFormData, notes: e.target.value })
              }
              placeholder="e.g., Large party, VIP event"
              rows={2}
              className="w-full px-2.5 py-1.5 text-sm rounded-md border bg-pp-surface border-pp-border-strong text-pp-fg placeholder:text-pp-fg-muted focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
            />
          </div>
        </div>
      </Modal>
    </>
  )
}
