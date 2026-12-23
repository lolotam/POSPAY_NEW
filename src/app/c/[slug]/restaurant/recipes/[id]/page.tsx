'use client'

import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useState, useEffect, useCallback, use } from 'react'
import { useTranslations } from 'next-intl'
import { compareMoneyExact, moneyInputStep, mulDivMoney, mulMoney } from '@/lib/money'
import { recipeLineCost, recipeTotalCost } from '@/lib/recipes/cost'
import { displayAmount, displayMoney, moneyText } from '@/lib/utils/money-values'
import { useFormatting } from '@/hooks/useFormatting'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  Home, ChevronRight, ArrowLeft, Plus, Pencil, Trash2,
  ChefHat, Clock, DollarSign, Save, Package
} from 'lucide-react'
import { useRealtimeData } from '@/hooks'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { Input } from '@ui-sdk/react/input'
import { Button } from '@/components/ui/button'
import { FormInput, FormLabel, FormSelect, FormTextarea } from '@/components/ui/form-elements'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { DocumentCommentsAndActivity } from '@/components/ui/document-comments'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { useCompany } from '@/components/providers/CompanyContextProvider'

// ============================================
// TYPES
// ============================================

/** The item an ingredient is priced from, as `GET /api/recipes/[id]` answers it. */
interface IngredientItem {
  id: string
  name: string
  costPrice: string
  unit?: string | null
}

/** A line of the recipe, as `GET /api/recipes/[id]` answers it. */
interface RecipeIngredient {
  id: string
  ingredientItemId: string
  quantity: string
  unit: string
  wastePercentage: string | null
  /** The exact stored base equivalent (station 6.1, FR-078); null on a legacy unresolved line. */
  baseQuantity?: string | null
  notes?: string | null
  sortOrder?: number | null
  ingredientItem?: IngredientItem | null
}

/** The item the recipe is cooked for, as the route answers it. */
interface RecipeMenuItem {
  id: string
  name: string
  sellingPrice: string
}

interface Recipe {
  id: string
  name: string
  description: string | null
  itemId: string | null
  item?: RecipeMenuItem | null
  yieldQuantity: string
  yieldUnit: string
  preparationTime: number | null
  instructions: string | null
  isActive?: boolean
  ingredients: RecipeIngredient[]
  /** The cost of the recipe, as the route computes it. */
  totalCost: string
  createdAt: string
  updatedAt: string | null
}

interface RecipeFormData {
  name: string
  description: string
  yieldQuantity: string
  yieldUnit: string
  preparationTime: string
  instructions: string
}

interface IngredientFormData {
  ingredientItemId: string
  itemName: string
  quantity: string
  unit: string
  wastePercentage: string
  costPerUnit: string
}

interface ItemOption {
  value: string
  label: string
  data?: {
    costPrice?: string
    unit?: string
  }
}

const YIELD_UNITS = [
  'serving',
  'portion',
  'batch',
  'piece',
  'kg',
  'g',
  'L',
  'mL',
  'cup',
  'dozen',
]

const INGREDIENT_UNITS = [
  'kg', 'g', 'mg', 'L', 'mL', 'piece', 'cup', 'tbsp', 'tsp', 'oz', 'lb', 'bunch', 'slice', 'sheet',
]

const INITIAL_INGREDIENT: IngredientFormData = {
  ingredientItemId: '',
  itemName: '',
  quantity: '',
  unit: 'g',
  wastePercentage: '0',
  costPerUnit: '',
}

// ============================================
// MAIN COMPONENT
// ============================================

export default function RecipeDetailPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const moneyLocale = useMoneyLocale()
  const { slug: _slug, id } = use(params)
  const router = useRouter()
  const { tenantSlug, currency } = useCompany()
  const formatting = useFormatting()
  /** The label of a stored unit; the units that are symbols stay as they are. */
  function unitLabel(unit: string): string {
    switch (unit) {
      case 'serving':
        return t('units.serving')
      case 'portion':
        return t('units.portion')
      case 'batch':
        return t('units.batch')
      case 'piece':
        return t('units.piece')
      case 'cup':
        return t('units.cup')
      case 'dozen':
        return t('units.dozen')
      case 'bunch':
        return t('units.bunch')
      case 'slice':
        return t('units.slice')
      case 'sheet':
        return t('units.sheet')
      case 'tbsp':
        return t('units.tbsp')
      case 'tsp':
        return t('units.tsp')
      default:
        return unit
    }
  }


  // Core data
  const [recipe, setRecipe] = useState<Recipe | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  // Edit recipe details modal
  const [showEditModal, setShowEditModal] = useState(false)
  const [editFormData, setEditFormData] = useState<RecipeFormData>({
    name: '',
    description: '',
    yieldQuantity: '1',
    yieldUnit: 'serving',
    preparationTime: '',
    instructions: '',
  })

  // Add ingredient modal
  const t = useTranslations('restaurant')
  const tNav = useTranslations('nav')
  const [showIngredientModal, setShowIngredientModal] = useState(false)
  const [ingredientForm, setIngredientForm] = useState<IngredientFormData>(INITIAL_INGREDIENT)
  const ingredientQuantity = Number(ingredientForm.quantity)
  const ingredientWaste = Number(ingredientForm.wastePercentage)
  const ingredientCost = Number(ingredientForm.costPerUnit)
  const wasteIsValid = Number.isFinite(ingredientWaste) && ingredientWaste >= 0 && ingredientWaste <= 100
  const quantityIsValid = Number.isFinite(ingredientQuantity) && ingredientQuantity > 0
  const canPreviewIngredient = quantityIsValid && wasteIsValid && ingredientForm.costPerUnit !== '' &&
    Number.isFinite(ingredientCost) && ingredientCost >= 0
  const [savingIngredient, setSavingIngredient] = useState(false)

  // Item search for ingredients
  const [itemSearchQuery, setItemSearchQuery] = useState('')
  const [itemSearchResults, setItemSearchResults] = useState<ItemOption[]>([])
  const [searchingItems, setSearchingItems] = useState(false)
  const [showItemDropdown, setShowItemDropdown] = useState(false)

  // Delete ingredient confirmation
  const [deleteConfirm, setDeleteConfirm] = useState<{ open: boolean; id: string | null; name: string }>({
    open: false, id: null, name: '',
  })

  // ============================================
  // FETCH DATA
  // ============================================

  const fetchRecipe = useCallback(async () => {
    try {
      const res = await fetch(`/api/recipes/${id}`)
      if (res.ok) {
        const data = await res.json()
        setRecipe(data)
      } else if (res.status === 404) {
        toast.error(t('recipes.notFound'))
        router.push(`/c/${tenantSlug}/restaurant/recipes`)
      } else {
        toast.error(t('recipes.loadFailed'))
      }
    } catch (error) {
      console.error('Error fetching recipe:', error)
      toast.error(t('recipes.loadFailed'))
    } finally {
      setLoading(false)
    }
  }, [id, router, tenantSlug, t])

  useEffect(() => {
    fetchRecipe()
  }, [fetchRecipe])

  // Real-time updates
  useRealtimeData(fetchRecipe, {
    entityType: 'recipe',
    refreshOnMount: false,
  })

  // ============================================
  // ITEM SEARCH
  // ============================================

  const searchItems = useCallback(async (query: string) => {
    if (!query.trim()) {
      setItemSearchResults([])
      return
    }
    setSearchingItems(true)
    try {
      const params = new URLSearchParams({ pageSize: '15', search: query })
      const res = await fetch(`/api/items?${params}`)
      if (res.ok) {
        const result = await res.json()
        const data = result.data || result
        setItemSearchResults(
          data.map((item: { id: string; name: string; costPrice?: string; unit?: string }) => ({
            value: item.id,
            label: item.name,
            data: { costPrice: item.costPrice, unit: item.unit },
          }))
        )
      }
    } catch (error) {
      console.error('Error searching items:', error)
    } finally {
      setSearchingItems(false)
    }
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => {
      if (itemSearchQuery) {
        searchItems(itemSearchQuery)
        setShowItemDropdown(true)
      } else {
        setItemSearchResults([])
        setShowItemDropdown(false)
      }
    }, 300)
    return () => clearTimeout(timer)
  }, [itemSearchQuery, searchItems])

  // ============================================
  // EDIT RECIPE HANDLERS
  // ============================================

  const [menuItemId, setMenuItemId] = useState<string | null>(null)
  const [menuQuery, setMenuQuery] = useState('')
  const [menuMatches, setMenuMatches] = useState<{ id: string; name: string }[]>([])

  useEffect(() => {
    if (!showEditModal || menuItemId || !menuQuery.trim()) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      const params = new URLSearchParams({ search: menuQuery.trim(), pageSize: '200', kind: 'product' })
      try {
        const response = await fetch(`/api/items?${params}`, { signal: controller.signal })
        if (!response.ok) throw new Error()
        const result = await response.json()
        const items: (RecipeMenuItem & { isGiftCard: boolean })[] = result.data ?? result
        if (!controller.signal.aborted) {
          setMenuMatches(items.filter(item => !item.isGiftCard && item.sellingPrice != null && compareMoneyExact(item.sellingPrice, '0') > 0))
        }
      } catch {
        if (!controller.signal.aborted) toast.error(t('recipes.menuItem.loadFailed'))
      }
    }, 250)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [showEditModal, menuItemId, menuQuery, t])

  function handleOpenEdit() {
    if (!recipe) return
    setMenuItemId(recipe.itemId)
    setMenuQuery(recipe.item?.name ?? '')
    setMenuMatches([])
    setEditFormData({
      name: recipe.name,
      description: recipe.description || '',
      yieldQuantity: recipe.yieldQuantity,
      yieldUnit: recipe.yieldUnit,
      preparationTime: recipe.preparationTime?.toString() || '',
      instructions: recipe.instructions || '',
    })
    setShowEditModal(true)
  }

  async function handleSaveRecipe(e: React.FormEvent) {
    e.preventDefault()
    if (menuQuery.trim() && !menuItemId) {
      toast.error(t('recipes.menuItem.select'))
      return
    }
    if (!editFormData.name.trim()) {
      toast.error(t('recipes.nameRequired'))
      return
    }

    setSaving(true)
    try {
      const res = await fetch(`/api/recipes/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: editFormData.name.trim(),
          itemId: menuItemId,
          description: editFormData.description.trim() || null,
          yieldQuantity: parseFloat(editFormData.yieldQuantity) || 1,
          yieldUnit: editFormData.yieldUnit,
          preparationTime: editFormData.preparationTime ? parseInt(editFormData.preparationTime) : null,
          instructions: editFormData.instructions.trim() || null,
        }),
      })

      if (res.ok) {
        toast.success(t('recipes.updated'))
        setShowEditModal(false)
        fetchRecipe()
      } else {
        const data = await res.json()
        toast.error(data.error || t('recipes.updateFailed'))
      }
    } catch (error) {
      console.error('Error updating recipe:', error)
      toast.error(t('recipes.updateFailed'))
    } finally {
      setSaving(false)
    }
  }

  // ============================================
  // INGREDIENT HANDLERS
  // ============================================

  function handleOpenAddIngredient() {
    setIngredientForm(INITIAL_INGREDIENT)
    setItemSearchQuery('')
    setItemSearchResults([])
    setShowItemDropdown(false)
    setShowIngredientModal(true)
  }

  function handleSelectItem(option: ItemOption) {
    setIngredientForm(prev => ({
      ...prev,
      ingredientItemId: option.value,
      itemName: option.label,
      costPerUnit: option.data?.costPrice || '',
      unit: option.data?.unit || prev.unit,
    }))
    setItemSearchQuery(option.label)
    setShowItemDropdown(false)
  }

  async function handleAddIngredient(e: React.FormEvent) {
    e.preventDefault()
    if (!ingredientForm.ingredientItemId) {
      toast.error(t('recipes.ingredient.selectItem'))
      return
    }
    if (!quantityIsValid) {
      toast.error(t('recipes.ingredient.quantityPositive'))
      return
    }

    if (!wasteIsValid) {
      toast.error(t('recipeWasteOutOfRange'))
      return
    }

    setSavingIngredient(true)
    try {
      const res = await fetch(`/api/recipes/${id}/ingredients`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // The body is the body of the schema of the route
        // (`addRecipeIngredientSchema`): the item is `ingredientItemId` and
        // the waste is `wastePercentage`. The route prices the line from the
        // cost price of the item itself, so no cost travels with the request.
        body: JSON.stringify({
          ingredientItemId: ingredientForm.ingredientItemId,
          quantity: ingredientQuantity,
          unit: ingredientForm.unit,
          wastePercentage: ingredientWaste,
        }),
      })

      if (res.ok) {
        toast.success(t('recipes.ingredient.added'))
        setShowIngredientModal(false)
        fetchRecipe()
      } else {
        const data = await res.json()
        toast.error(data.error || t('recipes.ingredient.addFailed'))
      }
    } catch (error) {
      console.error('Error adding ingredient:', error)
      toast.error(t('recipes.ingredient.addFailed'))
    } finally {
      setSavingIngredient(false)
    }
  }

  async function handleDeleteIngredient() {
    if (!deleteConfirm.id) return

    try {
      const res = await fetch(`/api/recipes/${id}/ingredients/${deleteConfirm.id}`, {
        method: 'DELETE',
      })
      if (res.ok) {
        toast.success(t('recipes.ingredient.removed'))
        fetchRecipe()
      } else {
        const data = await res.json()
        toast.error(data.error || t('recipes.ingredient.removeFailed'))
      }
    } catch (error) {
      console.error('Error deleting ingredient:', error)
      toast.error(t('recipes.ingredient.removeFailed'))
    } finally {
      setDeleteConfirm({ open: false, id: null, name: '' })
    }
  }

  // ============================================
  // COMPUTED VALUES
  // ============================================

  // The lines are priced by the shared cost of a recipe
  // (`src/lib/recipes/cost.ts`), the same module `GET /api/recipes/[id]`
  // reads, so the cost of the screen is the cost the route answers. The
  // screen never sums a `totalCost` of a line: the route writes that cost on
  // the recipe, not on the line.
  const costLines = (recipe?.ingredients ?? []).map((ingredient) => ({
    costPrice: ingredient.ingredientItem?.costPrice ?? '0',
    quantity: ingredient.quantity,
    wastePercent: ingredient.wastePercentage ?? '0',
    // A resolved line is priced on its exact base equivalent (station 6.1,
    // FR-078), the way `GET /api/recipes/[id]` prices it: 250 g at a cost
    // of 1.200 per kg costs 0.300, not 300.
    baseQuantity: ingredient.baseQuantity ?? null,
  }))
  const lineCosts = costLines.map((line) => recipeLineCost(line, currency))
  const totalRecipeCost = recipeTotalCost(costLines, currency)

  // The share of the price of the menu item the recipe costs, as one exact
  // step: `cost × 100 / price`. A price of zero has no share.
  const menuItemPrice = recipe?.item?.sellingPrice ?? null
  const foodCostPercent =
    menuItemPrice !== null && Number(menuItemPrice) > 0
      ? mulDivMoney(totalRecipeCost, '100', menuItemPrice, currency)
      : null
  const foodCostValue = foodCostPercent === null ? null : Number(foodCostPercent)

  // ============================================
  // RENDER
  // ============================================

  if (loading) {
    return <PageLoading text={t('recipes.detailLoading')} />
  }

  if (!recipe) {
    return (
      <div className="flex items-center justify-center h-64">
        <p className="text-pp-fg-muted">{t('recipes.notFound')}</p>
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
          <Link href={`/c/${tenantSlug}/restaurant/recipes`} className="hover:text-pp-accent">
            {tNav('labels.recipes')}
          </Link>
          <ChevronRight size={14} className="rtl:-scale-x-100" />
          <span className="text-pp-fg font-medium">{recipe.name}</span>
        </div>
      </div>

      {/* Title Bar */}
      <div className="px-4 py-3 bg-pp-surface border-b border-pp-border">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              onClick={() => router.push(`/c/${tenantSlug}/restaurant/recipes`)}
              className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-fg-muted hover:text-pp-fg hover:bg-pp-surface-2 rounded transition-colors"
              aria-label={t('recipes.back')}
            >
              <ArrowLeft size={18} className="rtl:-scale-x-100" />
            </button>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-pp-warning-soft rounded-full flex items-center justify-center shrink-0">
                <ChefHat className="w-5 h-5 text-pp-warning" />
              </div>
              <div>
                <h1 className="text-xl font-semibold text-pp-fg">{recipe.name}</h1>
                {recipe.description && (
                  <p className="text-sm text-pp-fg-muted">{recipe.description}</p>
                )}
              </div>
            </div>
          </div>
          <button
            onClick={handleOpenEdit}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-pp-fg-soft bg-pp-surface border border-pp-border-strong rounded hover:bg-pp-surface-2 transition-colors"
          >
            <Pencil size={14} />
            {t('recipes.editDetails')}
          </button>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-auto p-4 bg-pp-bg space-y-4">
        {/* Recipe Info Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <div className="flex items-center gap-2 text-sm text-pp-fg-muted mb-1">
              <Package size={14} />
              {t('recipes.yield')}
            </div>
            <div className="text-lg font-semibold text-pp-fg">
              {formatting.formatQuantity(recipe.yieldQuantity)} {unitLabel(recipe.yieldUnit)}
            </div>
          </div>

          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <div className="flex items-center gap-2 text-sm text-pp-fg-muted mb-1">
              <Clock size={14} />
              {t('recipes.columns.prepTime')}
            </div>
            <div className="text-lg font-semibold text-pp-fg">
              {recipe.preparationTime ? t('recipes.minutes', { count: recipe.preparationTime, countText: formatting.formatCount(recipe.preparationTime) }) : '--'}
            </div>
          </div>

          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <div className="flex items-center gap-2 text-sm text-pp-fg-muted mb-1">
              <DollarSign size={14} />
              {t('recipes.totalCost')}
            </div>
            <div className="text-lg font-semibold text-pp-fg tabular-nums">
              <bdi>{displayMoney(totalRecipeCost, currency, { symbol: true, locale: moneyLocale })}</bdi>
            </div>
          </div>

          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <div className="flex items-center gap-2 text-sm text-pp-fg-muted mb-1">
              <DollarSign size={14} />
              {t('recipes.columns.foodCostPercent')}
            </div>
            <div className="text-lg font-semibold tabular-nums">
              {foodCostValue !== null ? (
                <span className={
                  foodCostValue <= 30
                    ? 'text-pp-success'
                    : foodCostValue <= 35
                    ? 'text-pp-warning'
                    : 'text-pp-danger'
                }>
                  {formatting.formatPercent(foodCostPercent, { maximumFractionDigits: 1 })}
                </span>
              ) : (
                <span className="text-pp-fg-muted">--</span>
              )}
            </div>
            {menuItemPrice !== null && (
              <div className="text-xs text-pp-fg-muted mt-1">
                {t('recipes.menuPrice')} <bdi>{displayMoney(menuItemPrice, currency, { symbol: true, locale: moneyLocale })}</bdi>
              </div>
            )}
          </div>
        </div>

        {/* Instructions */}
        {recipe.instructions && (
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <h3 className="text-sm font-medium text-pp-fg mb-2">{t('recipes.form.instructions')}</h3>
            <p className="text-sm text-pp-fg-soft whitespace-pre-wrap">{recipe.instructions}</p>
          </div>
        )}

        {/* Ingredients Table */}
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="px-4 py-3 border-b border-pp-border flex items-center justify-between gap-2">
            <h3 className="text-sm font-medium text-pp-fg">
              {t('recipes.ingredientsTitle', { count: recipe.ingredients.length, countText: formatting.formatCount(recipe.ingredients.length) })}
            </h3>
            <button
              onClick={handleOpenAddIngredient}
              className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
            >
              <Plus size={14} />
              {t('recipes.ingredient.add')}
            </button>
          </div>

          {recipe.ingredients.length === 0 ? (
            <div className="p-8 text-center">
              <Package size={32} className="mx-auto text-pp-fg-muted mb-3" />
              <p className="text-sm text-pp-fg-muted mb-3">{t('recipes.ingredient.empty')}</p>
              <button
                onClick={handleOpenAddIngredient}
                className="min-h-[44px] xl:min-h-0 text-sm text-pp-accent hover:underline"
              >
                {t('recipes.ingredient.addFirst')}
              </button>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-xs sm:text-sm">
                  <caption className="sr-only">{t('recipes.ingredientsCaption')}</caption>
                  <thead className="bg-pp-surface-2">
                    <tr>
                      <th scope="col" className="px-4 py-2.5 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                        {t('recipes.columns.ingredient')}
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-end text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                        {t('recipes.columns.quantity')}
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-center text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                        {t('recipes.columns.unit')}
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-end text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                        {t('recipes.columns.waste')}
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-end text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                        {t('recipes.columns.costPerUnit')}
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-end text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                        {t('recipes.columns.totalCost')}
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-end text-xs font-medium text-pp-fg-muted uppercase tracking-wider w-16">
                        {t('recipes.columns.actions')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-pp-border">
                    {recipe.ingredients.map((ingredient, index) => (
                      <tr key={ingredient.id} className="hover:bg-pp-surface-2">
                        <td className="px-4 py-2.5 text-xs sm:text-sm font-medium text-pp-fg">
                          {ingredient.ingredientItem?.name ?? t('recipeIngredient.unknownItem')}
                        </td>
                        <td className="px-4 py-2.5 text-xs sm:text-sm text-pp-fg-soft text-end tabular-nums">
                          {formatting.formatQuantity(ingredient.quantity, { maximumFractionDigits: 4 })}
                        </td>
                        <td className="px-4 py-2.5 text-xs sm:text-sm text-pp-fg-soft text-center">
                          {unitLabel(ingredient.unit)}
                        </td>
                        <td className="px-4 py-2.5 text-xs sm:text-sm text-pp-fg-soft text-end tabular-nums">
                          {formatting.formatPercent(ingredient.wastePercentage ?? '0', { maximumFractionDigits: 2 })}
                        </td>
                        <td className="px-4 py-2.5 text-xs sm:text-sm text-pp-fg-soft text-end tabular-nums">
                          <bdi>{displayMoney(ingredient.ingredientItem?.costPrice ?? '0', currency, { symbol: true, locale: moneyLocale })}</bdi>
                        </td>
                        <td className="px-4 py-2.5 text-xs sm:text-sm font-medium text-pp-fg text-end tabular-nums">
                          <bdi>{displayMoney(lineCosts[index], currency, { symbol: true, locale: moneyLocale })}</bdi>
                        </td>
                        <td className="px-4 py-2.5 text-end">
                          <button
                            onClick={() => setDeleteConfirm({
                              open: true,
                              id: ingredient.id,
                              name: ingredient.ingredientItem?.name ?? t('recipeIngredient.fallbackName'),
                            })}
                            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 text-pp-fg-muted hover:text-pp-danger hover:bg-pp-danger-soft rounded transition-colors"
                            aria-label={t('recipeIngredient.removeLabel', {
                              name: ingredient.ingredientItem?.name ?? t('recipeIngredient.fallbackName'),
                            })}
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-pp-surface-2 border-t-2 border-pp-border-strong">
                      <td colSpan={5} className="px-4 py-2.5 text-xs sm:text-sm font-semibold text-pp-fg text-end">
                        {t('recipes.totalCost')}
                      </td>
                      <td className="px-4 py-2.5 text-xs sm:text-sm font-bold text-pp-fg text-end tabular-nums">
                        <bdi>{displayMoney(totalRecipeCost, currency, { symbol: true, locale: moneyLocale })}</bdi>
                      </td>
                      <td></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </>
          )}
        </div>
      </div>

      <DocumentCommentsAndActivity
        documentType="recipe"
        documentId={id}
        entityType="recipe"
      />

      {/* Edit Recipe Modal */}
      <Modal
        isOpen={showEditModal}
        onClose={() => setShowEditModal(false)}
        title={t('recipes.edit')}
        size="lg"
        footer={
          <ModalFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setShowEditModal(false)}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-surface text-pp-fg-soft border border-pp-border hover:bg-pp-surface-2 active:bg-pp-surface-3 shadow-none"
            >
              {t('recipes.form.cancel')}
            </Button>
            <Button
              type="button"
              variant="default"
              onClick={handleSaveRecipe}
              disabled={saving || !editFormData.name.trim() || (!!menuQuery.trim() && !menuItemId)}
              className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm font-medium bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              <Save size={14} />
              {saving ? t('recipes.saving') : t('recipes.saveChanges')}
            </Button>
          </ModalFooter>
        }
      >
        <form onSubmit={handleSaveRecipe} className="space-y-4">
          <div>
            <label>
              {t('recipes.columns.menuItem')}
              <Input
                className="mt-1 block min-h-[44px] w-full rounded border border-pp-border bg-pp-surface px-3 text-start"
                placeholder={t('recipes.menuItem.search')}
                value={menuQuery}
                onValueChange={value => {
                  setMenuQuery(value)
                  setMenuItemId(null)
                  setMenuMatches([])
                }}
              />
            </label>
            {menuItemId && <p className="mt-1 text-sm">{t('recipes.menuItem.selected', { name: menuQuery })}</p>}
            <div className="max-h-44 overflow-y-auto">
              {menuMatches.map(item => (
                <Button variant="ghost" key={item.id} type="button"
                  className="block min-h-[44px] w-full px-3 text-start hover:bg-pp-surface-2"
                  onClick={() => {
                    setMenuItemId(item.id)
                    setMenuQuery(item.name)
                    setMenuMatches([])
                  }}
                >
                  {item.name}
                </Button>
              ))}
            </div>
          </div>
          <div>
            <FormLabel required>{t('recipes.form.name')}</FormLabel>
            <FormInput
              value={editFormData.name}
              onChange={(e) => setEditFormData(prev => ({ ...prev, name: e.target.value }))}
              placeholder={t('recipes.form.namePlaceholder')}
            />
          </div>

          <div>
            <FormLabel optional>{t('recipes.form.description')}</FormLabel>
            <FormTextarea
              value={editFormData.description}
              onChange={(e) => setEditFormData(prev => ({ ...prev, description: e.target.value }))}
              placeholder={t('recipes.form.descriptionPlaceholder')}
              rows={2}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FormLabel required>{t('recipes.form.yieldQuantity')}</FormLabel>
              <FormInput
                type="number"
                min="0.01"
                step="0.01"
                value={editFormData.yieldQuantity}
                onChange={(e) => setEditFormData(prev => ({ ...prev, yieldQuantity: e.target.value }))}
              />
            </div>
            <div>
              <FormLabel required>{t('recipes.form.yieldUnit')}</FormLabel>
              <FormSelect
                value={editFormData.yieldUnit}
                onChange={(e) => setEditFormData(prev => ({ ...prev, yieldUnit: e.target.value }))}
              >
                {YIELD_UNITS.map(unit => (
                  <option key={unit} value={unit}>{unitLabel(unit)}</option>
                ))}
              </FormSelect>
            </div>
          </div>

          <div>
            <FormLabel optional>{t('recipes.form.prepTime')}</FormLabel>
            <FormInput
              type="number"
              min="0"
              step="1"
              value={editFormData.preparationTime}
              onChange={(e) => setEditFormData(prev => ({ ...prev, preparationTime: e.target.value }))}
              placeholder={t('recipes.form.prepTimePlaceholder')}
              leftIcon={<Clock size={14} />}
            />
          </div>

          <div>
            <FormLabel optional>{t('recipes.form.instructions')}</FormLabel>
            <FormTextarea
              value={editFormData.instructions}
              onChange={(e) => setEditFormData(prev => ({ ...prev, instructions: e.target.value }))}
              placeholder={t('recipes.form.instructionsPlaceholder')}
              rows={4}
            />
          </div>
        </form>
      </Modal>

      {/* Add Ingredient Modal */}
      <Modal
        isOpen={showIngredientModal}
        onClose={() => setShowIngredientModal(false)}
        title={t('recipes.ingredient.add')}
        size="md"
        footer={
          <ModalFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setShowIngredientModal(false)}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-surface text-pp-fg-soft border border-pp-border hover:bg-pp-surface-2 active:bg-pp-surface-3 shadow-none"
            >
              {t('recipes.form.cancel')}
            </Button>
            <Button
              type="button"
              variant="default"
              onClick={handleAddIngredient}
              disabled={savingIngredient || !ingredientForm.ingredientItemId || !quantityIsValid || !wasteIsValid}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {savingIngredient ? t('recipes.ingredient.adding') : t('recipes.ingredient.add')}
            </Button>
          </ModalFooter>
        }
      >
        <form onSubmit={handleAddIngredient} className="space-y-4">
          {/* Item Search */}
          <div className="relative">
            <FormLabel required>{t('recipes.ingredient.itemLabel')}</FormLabel>
            <FormInput
              value={itemSearchQuery}
              onChange={(e) => {
                setItemSearchQuery(e.target.value)
                if (!e.target.value) {
                  setIngredientForm(prev => ({ ...prev, ingredientItemId: '', itemName: '' }))
                }
              }}
              onFocus={() => {
                if (itemSearchResults.length > 0) setShowItemDropdown(true)
              }}
              placeholder={t('recipes.ingredient.searchPlaceholder')}
              autoComplete="off"
            />
            {ingredientForm.ingredientItemId && (
              <div className="mt-1 text-xs text-pp-success">
                {t('recipes.ingredient.selected', { name: ingredientForm.itemName })}
              </div>
            )}
            {showItemDropdown && itemSearchResults.length > 0 && (
              <div className="absolute z-50 w-full mt-1 bg-pp-surface border border-pp-border-strong rounded-md shadow-pp-md max-h-48 overflow-y-auto">
                {itemSearchResults.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-start text-sm hover:bg-pp-surface-2 transition-colors"
                    onClick={() => handleSelectItem(item)}
                  >
                    <span className="text-pp-fg">{item.label}</span>
                    {item.data?.costPrice && (
                      <span className="ms-2 text-xs text-pp-fg-muted tabular-nums">
                        {t('recipes.ingredient.costLabel')}: <bdi>{displayMoney(item.data.costPrice, currency, { symbol: true, locale: moneyLocale })}</bdi>
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
            {searchingItems && (
              <div className="absolute z-50 w-full mt-1 bg-pp-surface border border-pp-border-strong rounded-md shadow-pp-md p-3 text-center text-sm text-pp-fg-muted">
                {t('recipes.ingredient.searching')}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FormLabel required>{t('recipes.ingredient.quantity')}</FormLabel>
              <FormInput
                type="number"
                min="0.001"
                step="0.001"
                value={ingredientForm.quantity}
                onChange={(e) => setIngredientForm(prev => ({ ...prev, quantity: e.target.value }))}
                placeholder={t('waste.form.quantityPlaceholder')}
              />
            </div>
            <div>
              <FormLabel required>{t('recipes.ingredient.unit')}</FormLabel>
              <FormSelect
                value={ingredientForm.unit}
                onChange={(e) => setIngredientForm(prev => ({ ...prev, unit: e.target.value }))}
              >
                {INGREDIENT_UNITS.map(unit => (
                  <option key={unit} value={unit}>{unitLabel(unit)}</option>
                ))}
              </FormSelect>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FormLabel optional>{t('recipes.ingredient.waste')}</FormLabel>
              <FormInput
                type="number"
                min="0"
                max="100"
                step="0.1"
                value={ingredientForm.wastePercentage}
                onChange={(e) => setIngredientForm(prev => ({ ...prev, wastePercentage: e.target.value }))}
                placeholder="0"
              />
              <p className="mt-1 text-xs text-pp-fg-muted">
                {wasteIsValid ? t('recipes.ingredient.wasteHint') : t('recipeWasteOutOfRange')}
              </p>
            </div>
            <div>
              <FormLabel required>{t('recipes.ingredient.costPerUnit')}</FormLabel>
              <FormInput
                type="number"
                min="0"
                step={moneyInputStep(currency)}
                value={ingredientForm.costPerUnit}
                readOnly
                placeholder={moneyText(0, currency)}
                leftIcon={<DollarSign size={14} />}
              />
              <p className="mt-1 text-xs text-pp-fg-muted">
                {t('recipeIngredient.costHint')}
              </p>
            </div>
          </div>

          {/* Preview total.
              The lines are priced by the shared cost of a recipe
              (`src/lib/recipes/cost.ts`), the same module the route of the
              recipe reads, so the preview and the answer of the route are the
              same number. A waste of 100% never breaks the screen. */}
          {canPreviewIngredient && (
            <div className="bg-pp-surface-2 rounded-md p-3 text-sm">
              <div className="flex justify-between text-pp-fg-soft">
                <span>{t('recipes.ingredient.baseCost')}</span>
                <span className="tabular-nums">
                  <bdi>
                    {displayMoney(
                      mulMoney(
                        displayAmount(ingredientCost),
                        displayAmount(ingredientQuantity),
                        currency,
                      ),
                      currency,
                      { symbol: true, locale: moneyLocale },
                    )}
                  </bdi>
                </span>
              </div>
              {ingredientWaste > 0 && (
                <div className="flex justify-between text-pp-fg-soft mt-1">
                  <span>{t('recipes.ingredient.withWaste', { percent: formatting.formatPercent(ingredientForm.wastePercentage, { maximumFractionDigits: 2 }) })}</span>
                  <span className="font-medium text-pp-fg tabular-nums">
                    <bdi>
                      {displayMoney(
                        recipeLineCost(
                          {
                            costPrice: displayAmount(ingredientCost),
                            quantity: displayAmount(ingredientQuantity),
                            wastePercent: displayAmount(ingredientWaste),
                          },
                          currency,
                        ),
                        currency,
                        { symbol: true, locale: moneyLocale },
                      )}
                    </bdi>
                  </span>
                </div>
              )}
            </div>
          )}
        </form>
      </Modal>

      {/* Delete Ingredient Confirmation */}
      <ConfirmModal
        isOpen={deleteConfirm.open}
        onClose={() => setDeleteConfirm({ open: false, id: null, name: '' })}
        onConfirm={handleDeleteIngredient}
        title={t('recipes.ingredient.remove')}
        message={t('recipeIngredient.removeConfirmation', { name: deleteConfirm.name })}
        confirmText={t('recipes.ingredient.removeConfirm')}
        variant="danger"
      />
    </div>
  )
}
