'use client'

import { useTranslations } from 'next-intl'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useFormatting } from '@/hooks/useFormatting'
import { useState } from 'react'
import { moneyInputStep } from '@/lib/money'
import { displayMoney, moneyText } from '@/lib/utils/money-values'
import { useRouter } from 'next/navigation'
import {
  Plus, Edit, Trash2, Check, X,
  ChevronDown, ChevronUp, Settings, Tag, Package,
} from 'lucide-react'
import { usePaginatedData } from '@/hooks'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { Pagination } from '@/components/ui/pagination'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { FormInput, FormLabel, FormTextarea } from '@/components/ui/form-elements'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { EmptyState, Button } from '@/components/ui'
import { useCompany } from '@/components/providers/CompanyContextProvider'

// ============================================
// TYPES
// ============================================

interface ModifierGroupListItem {
  id: string
  name: string
  description: string | null
  minSelections: number | null
  maxSelections: number | null
  isRequired: boolean
  isActive: boolean
  sortOrder: number | null
  modifierCount: number
  itemCount: number
  createdAt: string
  updatedAt: string | null
}

interface Modifier {
  id: string
  groupId: string
  name: string
  description: string | null
  price: string
  sku: string | null
  isDefault: boolean
  isActive: boolean
  allergens: string[] | null
  calories: number | null
  sortOrder: number | null
  createdAt: string
  updatedAt: string | null
}

interface GroupFormData {
  name: string
  description: string
  minSelections: string
  maxSelections: string
  isRequired: boolean
}

interface ModifierFormData {
  name: string
  description: string
  price: string
  sku: string
  isDefault: boolean
  allergens: string[]
  calories: string
}

const INITIAL_GROUP_FORM: GroupFormData = {
  name: '',
  description: '',
  minSelections: '0',
  maxSelections: '',
  isRequired: false,
}

const INITIAL_MODIFIER_FORM: ModifierFormData = {
  name: '',
  description: '',
  price: '0',
  sku: '',
  isDefault: false,
  allergens: [],
  calories: '',
}

const COMMON_ALLERGENS = [
  'Dairy', 'Eggs', 'Fish', 'Shellfish', 'Tree Nuts',
  'Peanuts', 'Wheat', 'Soy', 'Sesame',
]

// ============================================
// MAIN COMPONENT
// ============================================

export default function ModifierGroupsPage() {
  const moneyLocale = useMoneyLocale()
  const formatting = useFormatting()
  const t = useTranslations('restaurant')
  const tNav = useTranslations('nav')
  const router = useRouter()
  const { tenantSlug, currency } = useCompany()

  // State for expanded groups
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set())
  const [groupModifiers, setGroupModifiers] = useState<Record<string, Modifier[]>>({})
  const [loadingModifiers, setLoadingModifiers] = useState<Set<string>>(new Set())

  // Group modal state
  const [showGroupModal, setShowGroupModal] = useState(false)
  const [editingGroup, setEditingGroup] = useState<ModifierGroupListItem | null>(null)
  const [groupFormData, setGroupFormData] = useState<GroupFormData>(INITIAL_GROUP_FORM)
  const [savingGroup, setSavingGroup] = useState(false)

  // Modifier modal state
  const [showModifierModal, setShowModifierModal] = useState(false)
  const [editingModifier, setEditingModifier] = useState<Modifier | null>(null)
  const [modifierGroupId, setModifierGroupId] = useState<string | null>(null)
  const [modifierFormData, setModifierFormData] = useState<ModifierFormData>(INITIAL_MODIFIER_FORM)
  const [savingModifier, setSavingModifier] = useState(false)

  // Delete state
  const [deleteGroupConfirm, setDeleteGroupConfirm] = useState<{ open: boolean; id: string | null; name: string }>({ open: false, id: null, name: '' })
  const [deleteModifierConfirm, setDeleteModifierConfirm] = useState<{ open: boolean; id: string | null; groupId: string | null; name: string }>({ open: false, id: null, groupId: null, name: '' })

  // Active filter
  const [activeFilter, setActiveFilter] = useState<string>('')

  // Paginated data
  const {
    data: groups,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<ModifierGroupListItem>({
    endpoint: '/api/modifier-groups',
    entityType: 'modifier-group',
    storageKey: 'modifier-groups-page-size',
    additionalParams: activeFilter ? { isActive: activeFilter } : undefined,
  })

  // ============================================
  // EXPAND/COLLAPSE GROUP
  // ============================================

  async function toggleExpand(groupId: string) {
    const newExpanded = new Set(expandedGroups)
    if (newExpanded.has(groupId)) {
      newExpanded.delete(groupId)
    } else {
      newExpanded.add(groupId)
      // Load modifiers if not already loaded
      if (!groupModifiers[groupId]) {
        await fetchModifiers(groupId)
      }
    }
    setExpandedGroups(newExpanded)
  }

  async function fetchModifiers(groupId: string) {
    setLoadingModifiers((prev) => new Set([...prev, groupId]))
    try {
      const res = await fetch(`/api/modifier-groups/${groupId}/modifiers`)
      if (res.ok) {
        const data = await res.json()
        setGroupModifiers((prev) => ({ ...prev, [groupId]: data }))
      } else {
        toast.error(t('modifiers.messages.loadFailed'))
      }
    } catch {
      toast.error(t('modifiers.messages.loadFailed'))
    } finally {
      setLoadingModifiers((prev) => {
        const next = new Set(prev)
        next.delete(groupId)
        return next
      })
    }
  }

  // ============================================
  // GROUP HANDLERS
  // ============================================

  function handleOpenCreateGroup() {
    setEditingGroup(null)
    setGroupFormData(INITIAL_GROUP_FORM)
    setShowGroupModal(true)
  }

  function handleEditGroup(group: ModifierGroupListItem) {
    setEditingGroup(group)
    setGroupFormData({
      name: group.name,
      description: group.description || '',
      minSelections: String(group.minSelections ?? 0),
      maxSelections: group.maxSelections !== null ? String(group.maxSelections) : '',
      isRequired: group.isRequired,
    })
    setShowGroupModal(true)
  }

  function handleCloseGroupModal() {
    setShowGroupModal(false)
    setEditingGroup(null)
    setGroupFormData(INITIAL_GROUP_FORM)
  }

  async function handleSaveGroup(e: React.FormEvent) {
    e.preventDefault()

    if (!groupFormData.name.trim()) {
      toast.error(t('modifiers.messages.groupNameRequired'))
      return
    }

    setSavingGroup(true)
    try {
      const url = editingGroup
        ? `/api/modifier-groups/${editingGroup.id}`
        : '/api/modifier-groups'
      const method = editingGroup ? 'PUT' : 'POST'

      const payload = {
        name: groupFormData.name.trim(),
        description: groupFormData.description.trim() || null,
        minSelections: parseInt(groupFormData.minSelections) || 0,
        maxSelections: groupFormData.maxSelections ? parseInt(groupFormData.maxSelections) : null,
        isRequired: groupFormData.isRequired,
      }

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      if (res.ok) {
        toast.success(editingGroup ? t('modifiers.messages.groupUpdated') : t('modifiers.messages.groupCreated'))
        handleCloseGroupModal()
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || t('modifiers.messages.groupSaveFailed'))
      }
    } catch {
      toast.error(t('modifiers.messages.groupSaveFailed'))
    } finally {
      setSavingGroup(false)
    }
  }

  async function handleDeleteGroup() {
    if (!deleteGroupConfirm.id) return

    try {
      const res = await fetch(`/api/modifier-groups/${deleteGroupConfirm.id}`, { method: 'DELETE' })
      if (res.ok) {
        toast.success(t('modifiers.messages.groupDeleted'))
        refresh()
        // Clean up local state
        setExpandedGroups((prev) => {
          const next = new Set(prev)
          next.delete(deleteGroupConfirm.id!)
          return next
        })
        setGroupModifiers((prev) => {
          const next = { ...prev }
          delete next[deleteGroupConfirm.id!]
          return next
        })
      } else {
        const data = await res.json()
        toast.error(data.error || t('modifiers.messages.groupDeleteFailed'))
      }
    } catch {
      toast.error(t('modifiers.messages.groupDeleteFailed'))
    } finally {
      setDeleteGroupConfirm({ open: false, id: null, name: '' })
    }
  }

  async function handleToggleGroupActive(group: ModifierGroupListItem) {
    try {
      const res = await fetch(`/api/modifier-groups/${group.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...group,
          isActive: !group.isActive,
        }),
      })

      if (res.ok) {
        toast.success(group.isActive ? t('modifiers.messages.groupDeactivated') : t('modifiers.messages.groupActivated'))
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || t('modifiers.messages.groupUpdateFailed'))
      }
    } catch {
      toast.error(t('modifiers.messages.groupUpdateFailed'))
    }
  }

  // ============================================
  // MODIFIER HANDLERS
  // ============================================

  function handleOpenCreateModifier(groupId: string) {
    setEditingModifier(null)
    setModifierGroupId(groupId)
    setModifierFormData(INITIAL_MODIFIER_FORM)
    setShowModifierModal(true)
  }

  function handleEditModifier(modifier: Modifier) {
    setEditingModifier(modifier)
    setModifierGroupId(modifier.groupId)
    setModifierFormData({
      name: modifier.name,
      description: modifier.description || '',
      price: moneyText(parseFloat(modifier.price), currency),
      sku: modifier.sku || '',
      isDefault: modifier.isDefault,
      allergens: modifier.allergens || [],
      calories: modifier.calories !== null ? String(modifier.calories) : '',
    })
    setShowModifierModal(true)
  }

  function handleCloseModifierModal() {
    setShowModifierModal(false)
    setEditingModifier(null)
    setModifierGroupId(null)
    setModifierFormData(INITIAL_MODIFIER_FORM)
  }

  async function handleSaveModifier(e: React.FormEvent) {
    e.preventDefault()

    if (!modifierFormData.name.trim()) {
      toast.error(t('modifiers.messages.modifierNameRequired'))
      return
    }

    if (!modifierGroupId) return

    setSavingModifier(true)
    try {
      const url = editingModifier
        ? `/api/modifier-groups/${modifierGroupId}/modifiers/${editingModifier.id}`
        : `/api/modifier-groups/${modifierGroupId}/modifiers`
      const method = editingModifier ? 'PUT' : 'POST'

      const payload = {
        name: modifierFormData.name.trim(),
        description: modifierFormData.description.trim() || null,
        price: parseFloat(modifierFormData.price) || 0,
        sku: modifierFormData.sku.trim() || null,
        isDefault: modifierFormData.isDefault,
        allergens: modifierFormData.allergens.length > 0 ? modifierFormData.allergens : null,
        calories: modifierFormData.calories ? parseInt(modifierFormData.calories) : null,
      }

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      if (res.ok) {
        toast.success(editingModifier ? t('modifiers.messages.modifierUpdated') : t('modifiers.messages.modifierAdded'))
        handleCloseModifierModal()
        // Refresh modifiers for this group
        await fetchModifiers(modifierGroupId)
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || t('modifiers.messages.modifierSaveFailed'))
      }
    } catch {
      toast.error(t('modifiers.messages.modifierSaveFailed'))
    } finally {
      setSavingModifier(false)
    }
  }

  async function handleDeleteModifier() {
    if (!deleteModifierConfirm.id || !deleteModifierConfirm.groupId) return

    const groupId = deleteModifierConfirm.groupId
    try {
      const res = await fetch(`/api/modifier-groups/${groupId}/modifiers/${deleteModifierConfirm.id}`, {
        method: 'DELETE',
      })
      if (res.ok) {
        toast.success(t('modifiers.messages.modifierDeleted'))
        await fetchModifiers(groupId)
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || t('modifiers.messages.modifierDeleteFailed'))
      }
    } catch {
      toast.error(t('modifiers.messages.modifierDeleteFailed'))
    } finally {
      setDeleteModifierConfirm({ open: false, id: null, groupId: null, name: '' })
    }
  }

  async function handleMoveModifier(groupId: string, modifierId: string, direction: 'up' | 'down') {
    const mods = groupModifiers[groupId]
    if (!mods) return

    const index = mods.findIndex((m) => m.id === modifierId)
    if (index === -1) return
    if (direction === 'up' && index === 0) return
    if (direction === 'down' && index === mods.length - 1) return

    const swapIndex = direction === 'up' ? index - 1 : index + 1
    const currentMod = mods[index]
    const swapMod = mods[swapIndex]

    // Optimistically update UI
    const newMods = [...mods]
    newMods[index] = swapMod
    newMods[swapIndex] = currentMod
    setGroupModifiers((prev) => ({ ...prev, [groupId]: newMods }))

    // Update sort orders on server
    try {
      await Promise.all([
        fetch(`/api/modifier-groups/${groupId}/modifiers/${currentMod.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...currentMod, sortOrder: swapMod.sortOrder ?? swapIndex }),
        }),
        fetch(`/api/modifier-groups/${groupId}/modifiers/${swapMod.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...swapMod, sortOrder: currentMod.sortOrder ?? index }),
        }),
      ])
    } catch {
      // Revert on error
      await fetchModifiers(groupId)
      toast.error(t('modifiers.messages.reorderFailed'))
    }
  }

  /** The label of a stored allergen; the stored value itself stays English. */
  function allergenLabel(allergen: string): string {
    switch (allergen) {
      case 'Dairy':
        return t('modifiers.allergens.dairy')
      case 'Eggs':
        return t('modifiers.allergens.eggs')
      case 'Fish':
        return t('modifiers.allergens.fish')
      case 'Shellfish':
        return t('modifiers.allergens.shellfish')
      case 'Tree Nuts':
        return t('modifiers.allergens.treeNuts')
      case 'Peanuts':
        return t('modifiers.allergens.peanuts')
      case 'Wheat':
        return t('modifiers.allergens.wheat')
      case 'Soy':
        return t('modifiers.allergens.soy')
      case 'Sesame':
        return t('modifiers.allergens.sesame')
      default:
        return allergen
    }
  }
  function toggleAllergen(allergen: string) {
    setModifierFormData((prev) => {
      const current = prev.allergens
      if (current.includes(allergen)) {
        return { ...prev, allergens: current.filter((a) => a !== allergen) }
      }
      return { ...prev, allergens: [...current, allergen] }
    })
  }

  // ============================================
  // RENDER
  // ============================================

  if (loading && groups.length === 0) {
    return <PageLoading text={t('modifiers.loading')} />
  }

  return (
    <ListPageLayout
      module={tNav('labels.restaurant')}
      moduleHref="/restaurant"
      title={t('modifiers.pageTitle')}
      actionButton={{ label: t('modifiers.newGroup'), onClick: handleOpenCreateGroup }}
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('modifiers.searchPlaceholder')}
      filterContent={
        <>
          <select
            value={activeFilter}
            onChange={(e) => setActiveFilter(e.target.value)}
            className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm bg-pp-surface text-pp-fg border border-pp-border-strong rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
          >
            <option value="">{t('modifiers.filterAll')}</option>
            <option value="true">{t('modifiers.filterActive')}</option>
            <option value="false">{t('modifiers.filterInactive')}</option>
          </select>
          {activeFilter && (
            <button onClick={() => setActiveFilter('')} className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center text-xs text-pp-fg-muted hover:text-pp-danger px-2 py-1.5">
              <X size={14} />
            </button>
          )}
        </>
      }
    >
      <div className="flex-1 overflow-auto p-4">
        {groups.length === 0 ? (
          <EmptyState
            icon={<Settings size={24} />}
            title={search ? t('modifiers.empty.noMatch') : t('modifiers.empty.title')}
            description={
              search
                ? t('modifiers.empty.adjust')
                : t('modifiers.empty.hint')
            }
            action={
              !search && (
                <Button onClick={handleOpenCreateGroup} size="sm" className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover">
                  <Plus size={16} className="me-1" />
                  {t('modifiers.newGroup')}
                </Button>
              )
            }
          />
        ) : (
          <div className="space-y-3">
            {groups.map((group) => (
              <div
                key={group.id}
                className="bg-pp-surface rounded border border-pp-border overflow-hidden"
              >
                {/* Group Header */}
                <div
                  className="px-4 py-3 flex items-center justify-between gap-2 cursor-pointer hover:bg-pp-surface-2 transition-colors"
                  onClick={() => toggleExpand(group.id)}
                >
                  <div className="flex items-center gap-3 flex-1 min-w-0">
                    <div className="w-9 h-9 bg-pp-info-soft rounded-full flex items-center justify-center flex-shrink-0">
                      <Settings className="w-4 h-4 text-pp-info" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-pp-fg truncate">
                          {group.name}
                        </span>
                        {group.isRequired && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium bg-pp-danger-soft text-pp-danger">
                            {t('modifiers.required')}
                          </span>
                        )}
                        {!group.isActive && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium bg-pp-surface-2 text-pp-fg-soft">
                            {t('modifiers.inactive')}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center flex-wrap gap-3 text-xs text-pp-fg-muted mt-0.5">
                        {group.description && (
                          <span className="truncate max-w-xs">{group.description}</span>
                        )}
                        <span className="flex items-center gap-1 flex-shrink-0">
                          <Tag size={12} />
                          {t('modifiers.modifierCount', { count: group.modifierCount, countText: formatting.formatCount(group.modifierCount) })}
                        </span>
                        <span className="flex items-center gap-1 flex-shrink-0">
                          <Package size={12} />
                          {t('modifiers.itemCount', { count: group.itemCount, countText: formatting.formatCount(group.itemCount) })}
                        </span>
                        {(group.minSelections !== null && group.minSelections !== undefined) && (
                          <span className="flex-shrink-0">
                            {t('modifiers.selectRange', { range: `${formatting.formatCount(group.minSelections)}${group.maxSelections !== null ? `\u2013${formatting.formatCount(group.maxSelections)}` : '+'}` })}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 flex-shrink-0">
                    <button
                      onClick={(e) => { e.stopPropagation(); handleEditGroup(group) }}
                      className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-fg-muted hover:text-pp-accent hover:bg-pp-accent-soft rounded transition-colors"
                      title={t('modifiers.editGroupTitle')}
                    >
                      <Edit size={15} />
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); handleToggleGroupActive(group) }}
                      className={`min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 rounded transition-colors ${
                        group.isActive
                          ? 'text-pp-success hover:text-pp-fg-muted hover:bg-pp-surface-2'
                          : 'text-pp-fg-muted hover:text-pp-success hover:bg-pp-success-soft'
                      }`}
                      title={group.isActive ? t('modifiers.deactivate') : t('modifiers.activate')}
                    >
                      {group.isActive ? <Check size={15} /> : <X size={15} />}
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation()
                        setDeleteGroupConfirm({ open: true, id: group.id, name: group.name })
                      }}
                      className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-fg-muted hover:text-pp-danger hover:bg-pp-danger-soft rounded transition-colors"
                      title={t('modifiers.deleteGroupTitle')}
                    >
                      <Trash2 size={15} />
                    </button>
                    {expandedGroups.has(group.id) ? (
                      <ChevronUp size={18} className="text-pp-fg-muted ms-1" />
                    ) : (
                      <ChevronDown size={18} className="text-pp-fg-muted ms-1" />
                    )}
                  </div>
                </div>

                {/* Expanded Modifiers */}
                {expandedGroups.has(group.id) && (
                  <div className="border-t border-pp-border bg-pp-surface-2">
                    <div className="px-4 py-2 flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                        {t('modifiers.section')}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => router.push(`/c/${tenantSlug}/restaurant/modifiers/${group.id}`)}
                          className="min-h-[44px] xl:min-h-0 text-xs text-pp-accent hover:underline"
                        >
                          {t('modifiers.fullDetails')}
                        </button>
                        <button
                          onClick={() => handleOpenCreateModifier(group.id)}
                          className="min-h-[44px] xl:min-h-0 flex items-center gap-1 px-2 py-1 text-xs font-medium text-pp-accent hover:bg-pp-accent-soft rounded transition-colors"
                        >
                          <Plus size={14} />
                          {t('modifiers.addModifier')}
                        </button>
                      </div>
                    </div>

                    {loadingModifiers.has(group.id) ? (
                      <div className="px-4 py-6 text-center text-sm text-pp-fg-muted">
                        {t('modifiers.loadingItems')}
                      </div>
                    ) : !groupModifiers[group.id] || groupModifiers[group.id].length === 0 ? (
                      <div className="px-4 py-6 text-center text-sm text-pp-fg-muted">
                        {t('modifiers.noModifiersYet')}
                      </div>
                    ) : (
                      <div className="divide-y divide-pp-border">
                        {groupModifiers[group.id].map((modifier, idx) => (
                          <div
                            key={modifier.id}
                            className="px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-pp-surface transition-colors"
                          >
                            <div className="flex items-center gap-3 flex-1 min-w-0">
                              {/* Sort arrows */}
                              <div className="flex gap-1 xl:flex-col xl:gap-0.5 flex-shrink-0">
                                <button
                                  onClick={() => handleMoveModifier(group.id, modifier.id, 'up')}
                                  disabled={idx === 0}
                                  className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-0.5 text-pp-fg-muted hover:text-pp-fg-soft disabled:opacity-30 disabled:cursor-not-allowed"
                                >
                                  <ChevronUp size={12} />
                                </button>
                                <button
                                  onClick={() => handleMoveModifier(group.id, modifier.id, 'down')}
                                  disabled={idx === groupModifiers[group.id].length - 1}
                                  className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-0.5 text-pp-fg-muted hover:text-pp-fg-soft disabled:opacity-30 disabled:cursor-not-allowed"
                                >
                                  <ChevronDown size={12} />
                                </button>
                              </div>

                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-sm font-medium text-pp-fg">
                                    {modifier.name}
                                  </span>
                                  {modifier.isDefault && (
                                    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium bg-pp-info-soft text-pp-info">
                                      {t('modifiers.default')}
                                    </span>
                                  )}
                                  {!modifier.isActive && (
                                    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium bg-pp-surface-2 text-pp-fg-soft">
                                      {t('modifiers.inactive')}
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center flex-wrap gap-3 text-xs text-pp-fg-muted mt-0.5">
                                  {parseFloat(modifier.price) > 0 && (
                                    <span className="font-medium text-pp-success tabular-nums">
                                      <bdi>+{displayMoney(modifier.price, currency, { symbol: true, locale: moneyLocale })}</bdi>
                                    </span>
                                  )}
                                  {modifier.allergens && modifier.allergens.length > 0 && (
                                    <span className="text-pp-warning">
                                      {modifier.allergens.map(allergenLabel).join(', ')}
                                    </span>
                                  )}
                                  {modifier.calories !== null && (
                                    <span>{t('modifiers.calories', { count: modifier.calories, countText: formatting.formatCount(modifier.calories) })}</span>
                                  )}
                                  {modifier.sku && (
                                    <span>{t('modifiers.sku')} <bdi dir="ltr">{modifier.sku}</bdi></span>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1 flex-shrink-0">
                              <button
                                onClick={() => handleEditModifier(modifier)}
                                className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-fg-muted hover:text-pp-accent hover:bg-pp-accent-soft rounded transition-colors"
                                title={t('modifiers.editModifierTitle')}
                              >
                                <Edit size={14} />
                              </button>
                              <button
                                onClick={() =>
                                  setDeleteModifierConfirm({
                                    open: true,
                                    id: modifier.id,
                                    groupId: group.id,
                                    name: modifier.name,
                                  })
                                }
                                className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-fg-muted hover:text-pp-danger hover:bg-pp-danger-soft rounded transition-colors"
                                title={t('modifiers.deleteModifierTitle')}
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}

            {/* Pagination */}
            <div className="bg-pp-surface rounded border border-pp-border">
              <Pagination
                page={pagination.page}
                pageSize={pagination.pageSize}
                total={pagination.total}
                totalPages={pagination.totalPages}
                onPageChange={setPage}
                onPageSizeChange={setPageSize}
                className="px-4"
              />
            </div>
          </div>
        )}
      </div>

      {/* Create/Edit Group Modal */}
      <Modal
        isOpen={showGroupModal}
        onClose={handleCloseGroupModal}
        title={editingGroup ? t('modifiers.editGroup') : t('modifiers.newGroup')}
        size="lg"
        footer={
          <ModalFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={handleCloseGroupModal}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-surface text-pp-fg-soft border border-pp-border hover:bg-pp-surface-2 active:bg-pp-surface-3 shadow-none"
            >
              {t('modifiers.cancel')}
            </Button>
            <Button
              type="button"
              variant="default"
              onClick={handleSaveGroup}
              disabled={savingGroup || !groupFormData.name.trim()}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {savingGroup ? t('modifiers.saving') : editingGroup ? t('modifiers.updateGroup') : t('modifiers.createGroup')}
            </Button>
          </ModalFooter>
        }
      >
        <form onSubmit={handleSaveGroup} className="space-y-4">
          <div>
            <FormLabel required>{t('modifiers.groupForm.name')}</FormLabel>
            <FormInput
              value={groupFormData.name}
              onChange={(e) => setGroupFormData((prev) => ({ ...prev, name: e.target.value }))}
              placeholder={t('modifiers.groupForm.namePlaceholder')}
              autoFocus
            />
          </div>

          <div>
            <FormLabel optional>{t('modifiers.groupForm.description')}</FormLabel>
            <FormTextarea
              value={groupFormData.description}
              onChange={(e) => setGroupFormData((prev) => ({ ...prev, description: e.target.value }))}
              placeholder={t('modifiers.groupForm.descriptionPlaceholder')}
              rows={2}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FormLabel optional>{t('modifiers.groupForm.min')}</FormLabel>
              <FormInput
                type="number"
                min="0"
                step="1"
                value={groupFormData.minSelections}
                onChange={(e) => setGroupFormData((prev) => ({ ...prev, minSelections: e.target.value }))}
                placeholder="0"
              />
              <p className="text-xs text-pp-fg-muted mt-1">
                {t('modifiers.groupForm.minHint')}
              </p>
            </div>
            <div>
              <FormLabel optional>{t('modifiers.groupForm.max')}</FormLabel>
              <FormInput
                type="number"
                min="0"
                step="1"
                value={groupFormData.maxSelections}
                onChange={(e) => setGroupFormData((prev) => ({ ...prev, maxSelections: e.target.value }))}
                placeholder={t('modifiers.groupForm.noLimit')}
              />
              <p className="text-xs text-pp-fg-muted mt-1">
                {t('modifiers.groupForm.maxHint')}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              id="isRequired"
              checked={groupFormData.isRequired}
              onChange={(e) => setGroupFormData((prev) => ({ ...prev, isRequired: e.target.checked }))}
              className="w-4 h-4 text-pp-accent border-pp-border-strong rounded focus:ring-pp-ring"
            />
            <label htmlFor="isRequired" className="min-h-[44px] xl:min-h-0 flex items-center text-sm text-pp-fg-soft">
              {t('modifiers.groupForm.requiredHint')}
            </label>
          </div>
        </form>
      </Modal>

      {/* Create/Edit Modifier Modal */}
      <Modal
        isOpen={showModifierModal}
        onClose={handleCloseModifierModal}
        title={editingModifier ? t('modifiers.editModifier') : t('modifiers.addModifier')}
        size="lg"
        footer={
          <ModalFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={handleCloseModifierModal}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-surface text-pp-fg-soft border border-pp-border hover:bg-pp-surface-2 active:bg-pp-surface-3 shadow-none"
            >
              {t('modifiers.cancel')}
            </Button>
            <Button
              type="button"
              variant="default"
              onClick={handleSaveModifier}
              disabled={savingModifier || !modifierFormData.name.trim()}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {savingModifier ? t('modifiers.saving') : editingModifier ? t('modifiers.updateModifier') : t('modifiers.addModifier')}
            </Button>
          </ModalFooter>
        }
      >
        <form onSubmit={handleSaveModifier} className="space-y-4">
          <div>
            <FormLabel required>{t('modifiers.modifierForm.name')}</FormLabel>
            <FormInput
              value={modifierFormData.name}
              onChange={(e) => setModifierFormData((prev) => ({ ...prev, name: e.target.value }))}
              placeholder={t('modifiers.modifierForm.namePlaceholder')}
              autoFocus
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FormLabel optional>{t('modifiers.modifierForm.price')}</FormLabel>
              <FormInput
                type="number"
                min="0"
                step={moneyInputStep(currency)}
                value={modifierFormData.price}
                onChange={(e) => setModifierFormData((prev) => ({ ...prev, price: e.target.value }))}
                placeholder={moneyText(0, currency)}
              />
              <p className="text-xs text-pp-fg-muted mt-1">
                {t('modifiers.modifierForm.priceHint')}
              </p>
            </div>
            <div>
              <FormLabel optional>{t('modifiers.modifierForm.sku')}</FormLabel>
              <FormInput
                value={modifierFormData.sku}
                onChange={(e) => setModifierFormData((prev) => ({ ...prev, sku: e.target.value }))}
                placeholder={t('modifiers.modifierForm.skuPlaceholder')}
              />
            </div>
          </div>

          <div>
            <FormLabel optional>{t('modifiers.modifierForm.description')}</FormLabel>
            <FormTextarea
              value={modifierFormData.description}
              onChange={(e) => setModifierFormData((prev) => ({ ...prev, description: e.target.value }))}
              placeholder={t('modifiers.modifierForm.descriptionPlaceholder')}
              rows={2}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FormLabel optional>{t('modifiers.modifierForm.calories')}</FormLabel>
              <FormInput
                type="number"
                min="0"
                step="1"
                value={modifierFormData.calories}
                onChange={(e) => setModifierFormData((prev) => ({ ...prev, calories: e.target.value }))}
                placeholder={t('modifiers.modifierForm.caloriesPlaceholder')}
              />
            </div>
            <div className="flex items-end pb-1">
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="isDefault"
                  checked={modifierFormData.isDefault}
                  onChange={(e) => setModifierFormData((prev) => ({ ...prev, isDefault: e.target.checked }))}
                  className="w-4 h-4 text-pp-accent border-pp-border-strong rounded focus:ring-pp-ring"
                />
                <label htmlFor="isDefault" className="min-h-[44px] xl:min-h-0 flex items-center text-sm text-pp-fg-soft">
                  {t('modifiers.modifierForm.defaultLabel')}
                </label>
              </div>
            </div>
          </div>

          <div>
            <FormLabel optional>{t('modifiers.modifierForm.allergens')}</FormLabel>
            <div className="flex flex-wrap gap-2 mt-1">
              {COMMON_ALLERGENS.map((allergen) => (
                <button
                  key={allergen}
                  type="button"
                  onClick={() => toggleAllergen(allergen)}
                  className={`min-h-[44px] xl:min-h-0 px-2.5 py-1 text-xs font-medium rounded-full border transition-colors ${
                    modifierFormData.allergens.includes(allergen)
                      ? 'bg-pp-warning-soft text-pp-warning border-pp-warning'
                      : 'bg-pp-surface text-pp-fg-soft border-pp-border-strong hover:bg-pp-surface-2'
                  }`}
                >
                  {modifierFormData.allergens.includes(allergen) && (
                    <Check size={12} className="inline me-1" />
                  )}
                  {allergenLabel(allergen)}
                </button>
              ))}
            </div>
          </div>
        </form>
      </Modal>

      {/* Delete Group Confirm */}
      <ConfirmModal
        isOpen={deleteGroupConfirm.open}
        onClose={() => setDeleteGroupConfirm({ open: false, id: null, name: '' })}
        onConfirm={handleDeleteGroup}
        title={t('modifiers.deleteConfirm.groupTitle')}
        message={t('modifiers.deleteConfirm.message', { name: deleteGroupConfirm.name })}
        variant="danger"
        confirmText={t('modifiers.deleteConfirm.confirm')}
      />

      {/* Delete Modifier Confirm */}
      <ConfirmModal
        isOpen={deleteModifierConfirm.open}
        onClose={() => setDeleteModifierConfirm({ open: false, id: null, groupId: null, name: '' })}
        onConfirm={handleDeleteModifier}
        title={t('modifiers.deleteConfirm.modifierTitle')}
        message={t('modifiers.deleteConfirm.message', { name: deleteModifierConfirm.name })}
        variant="danger"
        confirmText={t('modifiers.deleteConfirm.confirm')}
      />
    </ListPageLayout>
  )
}
