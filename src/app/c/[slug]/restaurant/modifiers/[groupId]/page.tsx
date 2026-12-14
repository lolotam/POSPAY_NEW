'use client'

import { useTranslations } from 'next-intl'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useFormatting } from '@/hooks/useFormatting'
import { useState, useEffect, useCallback, use } from 'react'
import { moneyInputStep } from '@/lib/money'
import { displayMoney, moneyText } from '@/lib/utils/money-values'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  Home, ChevronRight, ArrowLeft, Plus, Edit, Trash2,
  ChevronDown, ChevronUp, Check, X, Tag, Package, Save,
} from 'lucide-react'
import { useRealtimeData } from '@/hooks'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { FormInput, FormLabel, FormTextarea } from '@/components/ui/form-elements'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { AsyncCreatableSelect } from '@/components/ui/async-creatable-select'
import { useCompany } from '@/components/providers/CompanyContextProvider'

// ============================================
// TYPES
// ============================================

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

interface ModifierGroup {
  id: string
  name: string
  description: string | null
  minSelections: number | null
  maxSelections: number | null
  isRequired: boolean
  isActive: boolean
  sortOrder: number | null
  modifiers: Modifier[]
  itemCount: number
  createdAt: string
  updatedAt: string | null
}

interface AssociatedItem {
  associationId: string
  itemId: string
  name: string
  sku: string | null
  sellingPrice: string
  isActive: boolean
  imageUrl: string | null
  createdAt: string
}

interface GroupFormData {
  name: string
  description: string
  minSelections: string
  maxSelections: string
  isRequired: boolean
  isActive: boolean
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

export default function ModifierGroupDetailPage({
  params,
}: {
  params: Promise<{ slug: string; groupId: string }>
}) {
  const moneyLocale = useMoneyLocale()
  const formatting = useFormatting()
  const t = useTranslations('restaurant')
  const tNav = useTranslations('nav')
  const { groupId } = use(params)
  const router = useRouter()
  const { tenantSlug, currency } = useCompany()

  // Group data
  const [group, setGroup] = useState<ModifierGroup | null>(null)
  const [associatedItems, setAssociatedItems] = useState<AssociatedItem[]>([])
  const [loadingGroup, setLoadingGroup] = useState(true)
  const [loadingItems, setLoadingItems] = useState(true)

  // Group editing
  const [editingGroupInfo, setEditingGroupInfo] = useState(false)
  const [groupFormData, setGroupFormData] = useState<GroupFormData>({
    name: '',
    description: '',
    minSelections: '0',
    maxSelections: '',
    isRequired: false,
    isActive: true,
  })
  const [savingGroup, setSavingGroup] = useState(false)

  // Modifier modal
  const [showModifierModal, setShowModifierModal] = useState(false)
  const [editingModifier, setEditingModifier] = useState<Modifier | null>(null)
  const [modifierFormData, setModifierFormData] = useState<ModifierFormData>(INITIAL_MODIFIER_FORM)
  const [savingModifier, setSavingModifier] = useState(false)

  // Delete state
  const [deleteModifierConfirm, setDeleteModifierConfirm] = useState<{ open: boolean; id: string | null; name: string }>({
    open: false, id: null, name: '',
  })

  // Item association
  const [addingItem, setAddingItem] = useState(false)
  const [selectedItemId, setSelectedItemId] = useState('')

  // ============================================
  // FETCH DATA
  // ============================================

  const fetchGroup = useCallback(async () => {
    try {
      const res = await fetch(`/api/modifier-groups/${groupId}`)
      if (res.ok) {
        const data = await res.json()
        setGroup(data)
        setGroupFormData({
          name: data.name,
          description: data.description || '',
          minSelections: String(data.minSelections ?? 0),
          maxSelections: data.maxSelections !== null ? String(data.maxSelections) : '',
          isRequired: data.isRequired,
          isActive: data.isActive,
        })
      } else if (res.status === 404) {
        toast.error(t('modifiers.messages.groupNotFound'))
        router.push(`/c/${tenantSlug}/restaurant/modifiers`)
      }
    } catch {
      toast.error(t('modifiers.messages.groupLoadFailed'))
    } finally {
      setLoadingGroup(false)
    }
  }, [groupId, tenantSlug, router, t])

  const fetchAssociatedItems = useCallback(async () => {
    try {
      const res = await fetch(`/api/modifier-groups/${groupId}/items`)
      if (res.ok) {
        const data = await res.json()
        setAssociatedItems(data)
      }
    } catch {
      console.error('Failed to load associated items')
    } finally {
      setLoadingItems(false)
    }
  }, [groupId])

  useEffect(() => {
    fetchGroup()
    fetchAssociatedItems()
  }, [fetchGroup, fetchAssociatedItems])

  // Real-time updates
  useRealtimeData(fetchGroup, { entityType: 'modifier-group' })

  // ============================================
  // GROUP HANDLERS
  // ============================================

  function handleStartEditGroup() {
    if (!group) return
    setGroupFormData({
      name: group.name,
      description: group.description || '',
      minSelections: String(group.minSelections ?? 0),
      maxSelections: group.maxSelections !== null ? String(group.maxSelections) : '',
      isRequired: group.isRequired,
      isActive: group.isActive,
    })
    setEditingGroupInfo(true)
  }

  function handleCancelEditGroup() {
    setEditingGroupInfo(false)
    if (group) {
      setGroupFormData({
        name: group.name,
        description: group.description || '',
        minSelections: String(group.minSelections ?? 0),
        maxSelections: group.maxSelections !== null ? String(group.maxSelections) : '',
        isRequired: group.isRequired,
        isActive: group.isActive,
      })
    }
  }

  async function handleSaveGroup() {
    if (!groupFormData.name.trim()) {
      toast.error(t('modifiers.messages.groupNameRequired'))
      return
    }

    setSavingGroup(true)
    try {
      const res = await fetch(`/api/modifier-groups/${groupId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: groupFormData.name.trim(),
          description: groupFormData.description.trim() || null,
          minSelections: parseInt(groupFormData.minSelections) || 0,
          maxSelections: groupFormData.maxSelections ? parseInt(groupFormData.maxSelections) : null,
          isRequired: groupFormData.isRequired,
          isActive: groupFormData.isActive,
        }),
      })

      if (res.ok) {
        toast.success(t('modifiers.messages.groupUpdated'))
        setEditingGroupInfo(false)
        fetchGroup()
      } else {
        const data = await res.json()
        toast.error(data.error || t('modifiers.messages.groupUpdateFailed'))
      }
    } catch {
      toast.error(t('modifiers.messages.groupUpdateFailed'))
    } finally {
      setSavingGroup(false)
    }
  }

  // ============================================
  // MODIFIER HANDLERS
  // ============================================

  function handleOpenCreateModifier() {
    setEditingModifier(null)
    setModifierFormData(INITIAL_MODIFIER_FORM)
    setShowModifierModal(true)
  }

  function handleEditModifier(modifier: Modifier) {
    setEditingModifier(modifier)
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
    setModifierFormData(INITIAL_MODIFIER_FORM)
  }

  async function handleSaveModifier(e: React.FormEvent) {
    e.preventDefault()

    if (!modifierFormData.name.trim()) {
      toast.error(t('modifiers.messages.modifierNameRequired'))
      return
    }

    setSavingModifier(true)
    try {
      const url = editingModifier
        ? `/api/modifier-groups/${groupId}/modifiers/${editingModifier.id}`
        : `/api/modifier-groups/${groupId}/modifiers`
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
        fetchGroup()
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
    if (!deleteModifierConfirm.id) return

    try {
      const res = await fetch(`/api/modifier-groups/${groupId}/modifiers/${deleteModifierConfirm.id}`, {
        method: 'DELETE',
      })
      if (res.ok) {
        toast.success(t('modifiers.messages.modifierDeleted'))
        fetchGroup()
      } else {
        const data = await res.json()
        toast.error(data.error || t('modifiers.messages.modifierDeleteFailed'))
      }
    } catch {
      toast.error(t('modifiers.messages.modifierDeleteFailed'))
    } finally {
      setDeleteModifierConfirm({ open: false, id: null, name: '' })
    }
  }

  async function handleMoveModifier(modifierId: string, direction: 'up' | 'down') {
    if (!group) return
    const mods = group.modifiers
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
    setGroup((prev) => prev ? { ...prev, modifiers: newMods } : null)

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
      fetchGroup()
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
  // ITEM ASSOCIATION HANDLERS
  // ============================================

  async function searchItems(searchText: string) {
    const params = new URLSearchParams({ pageSize: '15' })
    if (searchText) params.set('search', searchText)
    const res = await fetch(`/api/items?${params}`)
    const result = await res.json()
    const data = result.data || result
    return data.map((item: { id: string; name: string; sellingPrice: string }) => ({
      value: item.id,
      label: item.name,
      data: { sellingPrice: item.sellingPrice },
    }))
  }

  async function handleAddItem() {
    if (!selectedItemId) {
      toast.error(t('modifiers.messages.itemSelect'))
      return
    }

    // Check if already associated
    if (associatedItems.some((a) => a.itemId === selectedItemId)) {
      toast.error(t('modifiers.messages.itemAlreadyAssociated'))
      return
    }

    setAddingItem(true)
    try {
      const currentItemIds = associatedItems.map((a) => a.itemId)
      const newItemIds = [...currentItemIds, selectedItemId]

      const res = await fetch(`/api/modifier-groups/${groupId}/items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemIds: newItemIds }),
      })

      if (res.ok) {
        toast.success(t('modifiers.messages.itemAssociated'))
        setSelectedItemId('')
        fetchAssociatedItems()
        fetchGroup()
      } else {
        const data = await res.json()
        toast.error(data.error || t('modifiers.messages.itemAddFailed'))
      }
    } catch {
      toast.error(t('modifiers.messages.itemAddFailed'))
    } finally {
      setAddingItem(false)
    }
  }

  async function handleRemoveItem(itemId: string) {
    try {
      const currentItemIds = associatedItems.map((a) => a.itemId).filter((id) => id !== itemId)

      const res = await fetch(`/api/modifier-groups/${groupId}/items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemIds: currentItemIds }),
      })

      if (res.ok) {
        toast.success(t('modifiers.messages.itemRemoved'))
        fetchAssociatedItems()
        fetchGroup()
      } else {
        const data = await res.json()
        toast.error(data.error || t('modifiers.messages.itemRemoveFailed'))
      }
    } catch {
      toast.error(t('modifiers.messages.itemRemoveFailed'))
    }
  }

  // ============================================
  // RENDER
  // ============================================

  if (loadingGroup) {
    return <PageLoading text={t('modifiers.loadingItems')} />
  }

  if (!group) {
    return (
      <div className="p-8 text-center text-pp-fg-muted">
        {t('modifiers.messages.groupNotFound')}.
      </div>
    )
  }

  return (
    <div className="h-full flex flex-col -m-5">
      {/* Breadcrumb */}
      <div className="px-4 py-2 bg-pp-surface-2 border-b border-pp-border text-sm">
        <div className="flex items-center flex-wrap gap-2 text-pp-fg-muted">
          <Link href={`/c/${tenantSlug}/dashboard`} className="hover:text-pp-accent">
            <Home size={14} />
          </Link>
          <ChevronRight size={14} className="rtl:-scale-x-100" />
          <Link href={`/c/${tenantSlug}/restaurant`} className="hover:text-pp-accent">
            {tNav('labels.restaurant')}
          </Link>
          <ChevronRight size={14} className="rtl:-scale-x-100" />
          <Link href={`/c/${tenantSlug}/restaurant/modifiers`} className="hover:text-pp-accent">
            {tNav('labels.modifiers')}
          </Link>
          <ChevronRight size={14} className="rtl:-scale-x-100" />
          <span className="text-pp-fg font-medium truncate">{group.name}</span>
        </div>
      </div>

      {/* Header */}
      <div className="px-4 py-3 bg-pp-surface border-b border-pp-border">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => router.push(`/c/${tenantSlug}/restaurant/modifiers`)}
              className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 flex items-center justify-center p-1.5 text-pp-fg-muted hover:text-pp-fg hover:bg-pp-surface-2 rounded transition-colors"
            >
              <ArrowLeft size={20} className="rtl:-scale-x-100" />
            </button>
            <div className="min-w-0">
              <h1 className="text-xl font-semibold text-pp-fg truncate">{group.name}</h1>
              <div className="flex items-center flex-wrap gap-2 mt-0.5">
                {group.isRequired && (
                  <span className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium bg-pp-danger-soft text-pp-danger">
                    {t('modifiers.required')}
                  </span>
                )}
                {group.isActive ? (
                  <span className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium bg-pp-success-soft text-pp-success">
                    {t('modifiers.active')}
                  </span>
                ) : (
                  <span className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium bg-pp-surface-2 text-pp-fg-soft">
                    {t('modifiers.inactive')}
                  </span>
                )}
                <span className="text-xs text-pp-fg-muted">
                  {t('modifiers.selectRange', { range: `${formatting.formatCount(group.minSelections ?? 0)}${group.maxSelections !== null ? `\u2013${formatting.formatCount(group.maxSelections)}` : '+'}` })}
                </span>
              </div>
            </div>
          </div>
          <button
            onClick={handleStartEditGroup}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-pp-fg-soft bg-pp-surface border border-pp-border-strong rounded hover:bg-pp-surface-2 transition-colors"
          >
            <Edit size={16} />
            {t('modifiers.editGroupInfo')}
          </button>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-auto bg-pp-bg p-4">
        <div className="max-w-4xl mx-auto space-y-6">
          {/* Group Info (editable) */}
          {editingGroupInfo && (
            <div className="bg-pp-surface rounded border border-pp-border p-4">
              <h2 className="text-lg font-semibold text-pp-fg mb-4">{t('modifiers.editGroupInfo')}</h2>
              <div className="space-y-4">
                <div>
                  <FormLabel required>{t('modifiers.groupForm.name')}</FormLabel>
                  <FormInput
                    value={groupFormData.name}
                    onChange={(e) => setGroupFormData((prev) => ({ ...prev, name: e.target.value }))}
                    placeholder={t('modifiers.groupNamePlaceholder')}
                    autoFocus
                  />
                </div>
                <div>
                  <FormLabel optional>{t('modifiers.groupForm.description')}</FormLabel>
                  <FormTextarea
                    value={groupFormData.description}
                    onChange={(e) => setGroupFormData((prev) => ({ ...prev, description: e.target.value }))}
                    placeholder={t('modifiers.groupDescriptionPlaceholder')}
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
                    />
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
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      id="editIsRequired"
                      checked={groupFormData.isRequired}
                      onChange={(e) => setGroupFormData((prev) => ({ ...prev, isRequired: e.target.checked }))}
                      className="w-4 h-4 accent-pp-primary border-pp-border-strong rounded focus:ring-pp-ring"
                    />
                    <label htmlFor="editIsRequired" className="min-h-[44px] xl:min-h-0 flex items-center text-sm text-pp-fg-soft">
                      {t('modifiers.required')}
                    </label>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      id="editIsActive"
                      checked={groupFormData.isActive}
                      onChange={(e) => setGroupFormData((prev) => ({ ...prev, isActive: e.target.checked }))}
                      className="w-4 h-4 accent-pp-primary border-pp-border-strong rounded focus:ring-pp-ring"
                    />
                    <label htmlFor="editIsActive" className="min-h-[44px] xl:min-h-0 flex items-center text-sm text-pp-fg-soft">
                      {t('modifiers.active')}
                    </label>
                  </div>
                </div>
                <div className="flex items-center gap-2 pt-2">
                  <button
                    onClick={handleSaveGroup}
                    disabled={savingGroup || !groupFormData.name.trim()}
                    className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm font-medium bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  >
                    <Save size={16} />
                    {savingGroup ? t('modifiers.saving') : t('modifiers.saveChanges')}
                  </button>
                  <button
                    onClick={handleCancelEditGroup}
                    className="min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium text-pp-fg-soft hover:bg-pp-surface-2 rounded transition-colors"
                  >
                    {t('modifiers.cancel')}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Group Description (read-only when not editing) */}
          {!editingGroupInfo && group.description && (
            <div className="bg-pp-surface rounded border border-pp-border p-4">
              <p className="text-sm text-pp-fg-soft">{group.description}</p>
            </div>
          )}

          {/* Modifiers Section */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Tag size={16} className="text-pp-info" />
                <h2 className="text-lg font-semibold text-pp-fg">
                  {t('modifiers.sectionTitle', { count: group.modifiers.length, countText: formatting.formatCount(group.modifiers.length) })}
                </h2>
              </div>
              <button
                onClick={handleOpenCreateModifier}
                className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover transition-colors"
              >
                <Plus size={16} />
                {t('modifiers.addModifier')}
              </button>
            </div>

            {group.modifiers.length === 0 ? (
              <div className="px-4 py-8 text-center text-sm text-pp-fg-muted">
                {t('modifiers.noModifiersYet')}
              </div>
            ) : (
              <div className="divide-y divide-pp-border">
                {group.modifiers.map((modifier, idx) => (
                  <div
                    key={modifier.id}
                    className="px-4 py-3 flex items-center justify-between gap-2 hover:bg-pp-surface-2 transition-colors"
                  >
                    <div className="flex items-center gap-3 flex-1 min-w-0">
                      {/* Sort arrows */}
                      <div className="flex flex-col gap-0.5 flex-shrink-0">
                        <button
                          onClick={() => handleMoveModifier(modifier.id, 'up')}
                          disabled={idx === 0}
                          className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 flex items-center justify-center p-0.5 text-pp-fg-muted hover:text-pp-fg-soft disabled:opacity-30 disabled:cursor-not-allowed"
                          title={t('modifiers.moveUp')}
                        >
                          <ChevronUp size={14} />
                        </button>
                        <button
                          onClick={() => handleMoveModifier(modifier.id, 'down')}
                          disabled={idx === group.modifiers.length - 1}
                          className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 flex items-center justify-center p-0.5 text-pp-fg-muted hover:text-pp-fg-soft disabled:opacity-30 disabled:cursor-not-allowed"
                          title={t('modifiers.moveDown')}
                        >
                          <ChevronDown size={14} />
                        </button>
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-medium text-pp-fg">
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
                        <div className="flex items-center flex-wrap gap-x-4 gap-y-1 text-sm text-pp-fg-muted mt-0.5">
                          <span className={`font-medium tabular-nums ${parseFloat(modifier.price) > 0 ? 'text-pp-success' : ''}`}>
                            {parseFloat(modifier.price) > 0 ? `+${displayMoney(modifier.price, currency, { symbol: true, locale: moneyLocale })}` : t('modifiers.noExtraCharge')}
                          </span>
                          {modifier.description && (
                            <span className="truncate max-w-xs">{modifier.description}</span>
                          )}
                        </div>
                        <div className="flex items-center flex-wrap gap-3 text-xs text-pp-fg-muted mt-1">
                          {modifier.allergens && modifier.allergens.length > 0 && (
                            <span className="text-pp-warning">
                              {t('modifiers.allergensLabel', { list: modifier.allergens.map(allergenLabel).join(', ') })}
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
                        className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 flex items-center justify-center p-1.5 text-pp-fg-muted hover:text-pp-accent hover:bg-pp-accent-soft rounded transition-colors"
                        title={t('modifiers.editModifierTitle')}
                      >
                        <Edit size={15} />
                      </button>
                      <button
                        onClick={() =>
                          setDeleteModifierConfirm({ open: true, id: modifier.id, name: modifier.name })
                        }
                        className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 flex items-center justify-center p-1.5 text-pp-fg-muted hover:text-pp-danger hover:bg-pp-danger-soft rounded transition-colors"
                        title={t('modifiers.deleteModifierTitle')}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Associated Menu Items Section */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <div className="px-4 py-3 border-b border-pp-border">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Package size={16} className="text-pp-info" />
                  <h2 className="text-lg font-semibold text-pp-fg">
                    {t('modifiers.associatedTitle', { count: associatedItems.length, countText: formatting.formatCount(associatedItems.length) })}
                  </h2>
                </div>
              </div>
              <p className="text-xs text-pp-fg-muted mt-1">
                {t('modifiers.associatedHint')}
              </p>
            </div>

            {/* Add Item */}
            <div className="px-4 py-3 border-b border-pp-border bg-pp-surface-2">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <div className="flex-1 min-w-0">
                  <AsyncCreatableSelect
                    fetchOptions={searchItems}
                    cacheKey="modifier-group-items"
                    value={selectedItemId}
                    onChange={(value) => setSelectedItemId(value)}
                    placeholder={t('modifiers.searchAssociate')}
                  />
                </div>
                <button
                  onClick={handleAddItem}
                  disabled={!selectedItemId || addingItem}
                  className="min-h-[44px] xl:min-h-0 flex items-center justify-center gap-1.5 px-3 py-2 text-sm font-medium bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  <Plus size={16} />
                  {addingItem ? t('modifiers.adding') : t('modifiers.add')}
                </button>
              </div>
            </div>

            {loadingItems ? (
              <div className="px-4 py-6 text-center text-sm text-pp-fg-muted">
                {t('modifiers.loadingAssociated')}
              </div>
            ) : associatedItems.length === 0 ? (
              <div className="px-4 py-8 text-center text-sm text-pp-fg-muted">
                {t('modifiers.noAssociatedItems')}
              </div>
            ) : (
              <div className="divide-y divide-pp-border">
                {associatedItems.map((item) => (
                  <div
                    key={item.itemId}
                    className="px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-pp-surface-2 transition-colors"
                  >
                    <div className="flex items-center gap-3 flex-1 min-w-0">
                      <div className="w-8 h-8 bg-pp-info-soft rounded flex items-center justify-center flex-shrink-0">
                        <Package className="w-4 h-4 text-pp-info" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium text-pp-fg truncate">
                            {item.name}
                          </span>
                          {!item.isActive && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium bg-pp-surface-2 text-pp-fg-soft">
                              {t('modifiers.inactive')}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 text-xs text-pp-fg-muted">
                          {item.sku && <span>{t('modifiers.sku')} <bdi dir="ltr">{item.sku}</bdi></span>}
                          <span className="tabular-nums">{displayMoney(item.sellingPrice, currency, { symbol: true, locale: moneyLocale })}</span>
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={() => handleRemoveItem(item.itemId)}
                      className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 flex items-center justify-center p-1.5 text-pp-fg-muted hover:text-pp-danger hover:bg-pp-danger-soft rounded transition-colors"
                      title={t('modifiers.removeAssociation')}
                    >
                      <X size={15} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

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
              variant="outline"
              onClick={handleCloseModifierModal}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium text-pp-fg-soft bg-pp-surface border border-pp-border-strong rounded-md hover:bg-pp-surface-2 active:bg-pp-surface-3 shadow-none transition-colors dark:bg-pp-surface dark:text-pp-fg-soft dark:border-pp-border-strong dark:hover:bg-pp-surface-2"
            >
              {t('modifiers.cancel')}
            </Button>
            <Button
              type="button"
              onClick={handleSaveModifier}
              variant="default"
              disabled={savingModifier || !modifierFormData.name.trim()}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-primary text-pp-primary-fg rounded-md hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {savingModifier ? t('modifiers.saving') : editingModifier ? t('modifiers.updateModifier') : t('modifiers.addModifier')}
            </Button>
          </ModalFooter>
        }
      >
        <form id="modifier-detail-form" onSubmit={handleSaveModifier} className="space-y-4">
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
                  id="detailIsDefault"
                  checked={modifierFormData.isDefault}
                  onChange={(e) => setModifierFormData((prev) => ({ ...prev, isDefault: e.target.checked }))}
                  className="w-4 h-4 accent-pp-primary border-pp-border-strong rounded focus:ring-pp-ring"
                />
                <label htmlFor="detailIsDefault" className="min-h-[44px] xl:min-h-0 flex items-center text-sm text-pp-fg-soft">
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

      {/* Delete Modifier Confirm */}
      <ConfirmModal
        isOpen={deleteModifierConfirm.open}
        onClose={() => setDeleteModifierConfirm({ open: false, id: null, name: '' })}
        onConfirm={handleDeleteModifier}
        title={t('modifiers.deleteConfirm.modifierTitle')}
        message={t('modifiers.deleteConfirm.message', { name: deleteModifierConfirm.name })}
        variant="danger"
        confirmText={t('modifiers.deleteConfirm.confirm')}
      />
    </div>
  )
}
