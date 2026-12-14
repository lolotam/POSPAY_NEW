'use client'

import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useState, useEffect, useCallback, use } from 'react'
import { useTranslations } from 'next-intl'
import { moneyInputStep, mulDivMoney, mulMoney } from '@/lib/money'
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
        toast.error('Recipe not found')
        router.push(`/c/${tenantSlug}/restaurant/recipes`)
      } else {
        toast.error('Failed to load recipe')
      }
    } catch (error) {
      console.error('Error fetching recipe:', error)
      toast.error('Failed to load recipe')
    } finally {
      setLoading(false)
    }
  }, [id, router, tenantSlug])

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

  function handleOpenEdit() {
    if (!recipe) return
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
    if (!editFormData.name.trim()) {
      toast.error('Recipe name is required')
      return
    }

    setSaving(true)
    try {
      const res = await fetch(`/api/recipes/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: editFormData.name.trim(),
          description: editFormData.description.trim() || null,
          yieldQuantity: parseFloat(editFormData.yieldQuantity) || 1,
          yieldUnit: editFormData.yieldUnit,
          preparationTime: editFormData.preparationTime ? parseInt(editFormData.preparationTime) : null,
          instructions: editFormData.instructions.trim() || null,
        }),
      })

      if (res.ok) {
        toast.success('Recipe updated')
        setShowEditModal(false)
        fetchRecipe()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to update recipe')
      }
    } catch (error) {
      console.error('Error updating recipe:', error)
      toast.error('Failed to update recipe')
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
      toast.error('Please select an item')
      return
    }
    if (!quantityIsValid) {
      toast.error('Quantity must be greater than 0')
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
        toast.success('Ingredient added')
        setShowIngredientModal(false)
        fetchRecipe()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to add ingredient')
      }
    } catch (error) {
      console.error('Error adding ingredient:', error)
      toast.error('Failed to add ingredient')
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
        toast.success('Ingredient removed')
        fetchRecipe()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to remove ingredient')
      }
    } catch (error) {
      console.error('Error deleting ingredient:', error)
      toast.error('Failed to remove ingredient')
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
    return <PageLoading text="Loading recipe..." />
  }

  if (!recipe) {
    return (
      <div className="flex items-center justify-center h-64">
        <p className="text-pp-fg-muted">Recipe not found</p>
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
            Restaurant
          </Link>
          <ChevronRight size={14} className="rtl:-scale-x-100" />
          <Link href={`/c/${tenantSlug}/restaurant/recipes`} className="hover:text-pp-accent">
            Recipes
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
              aria-label="Back to recipes"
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
            Edit Details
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
              Yield
            </div>
            <div className="text-lg font-semibold text-pp-fg">
              {recipe.yieldQuantity} {recipe.yieldUnit}
            </div>
          </div>

          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <div className="flex items-center gap-2 text-sm text-pp-fg-muted mb-1">
              <Clock size={14} />
              Prep Time
            </div>
            <div className="text-lg font-semibold text-pp-fg">
              {recipe.preparationTime ? `${recipe.preparationTime} min` : '--'}
            </div>
          </div>

          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <div className="flex items-center gap-2 text-sm text-pp-fg-muted mb-1">
              <DollarSign size={14} />
              Total Recipe Cost
            </div>
            <div className="text-lg font-semibold text-pp-fg tabular-nums">
              <bdi>{displayMoney(totalRecipeCost, currency, { symbol: true, locale: moneyLocale })}</bdi>
            </div>
          </div>

          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <div className="flex items-center gap-2 text-sm text-pp-fg-muted mb-1">
              <DollarSign size={14} />
              Food Cost %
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
                Menu price: <bdi>{displayMoney(menuItemPrice, currency, { symbol: true, locale: moneyLocale })}</bdi>
              </div>
            )}
          </div>
        </div>

        {/* Instructions */}
        {recipe.instructions && (
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <h3 className="text-sm font-medium text-pp-fg mb-2">Instructions</h3>
            <p className="text-sm text-pp-fg-soft whitespace-pre-wrap">{recipe.instructions}</p>
          </div>
        )}

        {/* Ingredients Table */}
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="px-4 py-3 border-b border-pp-border flex items-center justify-between gap-2">
            <h3 className="text-sm font-medium text-pp-fg">
              Ingredients ({recipe.ingredients.length})
            </h3>
            <button
              onClick={handleOpenAddIngredient}
              className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
            >
              <Plus size={14} />
              Add Ingredient
            </button>
          </div>

          {recipe.ingredients.length === 0 ? (
            <div className="p-8 text-center">
              <Package size={32} className="mx-auto text-pp-fg-muted mb-3" />
              <p className="text-sm text-pp-fg-muted mb-3">No ingredients added yet</p>
              <button
                onClick={handleOpenAddIngredient}
                className="min-h-[44px] xl:min-h-0 text-sm text-pp-accent hover:underline"
              >
                Add your first ingredient
              </button>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-xs sm:text-sm">
                  <caption className="sr-only">Recipe ingredients</caption>
                  <thead className="bg-pp-surface-2">
                    <tr>
                      <th scope="col" className="px-4 py-2.5 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                        Ingredient
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-end text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                        Quantity
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-center text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                        Unit
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-end text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                        Waste %
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-end text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                        Cost/Unit
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-end text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                        Total Cost
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-end text-xs font-medium text-pp-fg-muted uppercase tracking-wider w-16">
                        Actions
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
                          {ingredient.unit}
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
                        Total Recipe Cost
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
        title="Edit Recipe"
        size="lg"
        footer={
          <ModalFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setShowEditModal(false)}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-surface text-pp-fg-soft border border-pp-border hover:bg-pp-surface-2 active:bg-pp-surface-3 shadow-none"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="default"
              onClick={handleSaveRecipe}
              disabled={saving || !editFormData.name.trim()}
              className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm font-medium bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              <Save size={14} />
              {saving ? 'Saving...' : 'Save Changes'}
            </Button>
          </ModalFooter>
        }
      >
        <form onSubmit={handleSaveRecipe} className="space-y-4">
          <div>
            <FormLabel required>Recipe Name</FormLabel>
            <FormInput
              value={editFormData.name}
              onChange={(e) => setEditFormData(prev => ({ ...prev, name: e.target.value }))}
              placeholder="e.g., Margherita Pizza"
            />
          </div>

          <div>
            <FormLabel optional>Description</FormLabel>
            <FormTextarea
              value={editFormData.description}
              onChange={(e) => setEditFormData(prev => ({ ...prev, description: e.target.value }))}
              placeholder="Brief description of the recipe..."
              rows={2}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FormLabel required>Yield Quantity</FormLabel>
              <FormInput
                type="number"
                min="0.01"
                step="0.01"
                value={editFormData.yieldQuantity}
                onChange={(e) => setEditFormData(prev => ({ ...prev, yieldQuantity: e.target.value }))}
              />
            </div>
            <div>
              <FormLabel required>Yield Unit</FormLabel>
              <FormSelect
                value={editFormData.yieldUnit}
                onChange={(e) => setEditFormData(prev => ({ ...prev, yieldUnit: e.target.value }))}
              >
                {YIELD_UNITS.map(unit => (
                  <option key={unit} value={unit}>{unit}</option>
                ))}
              </FormSelect>
            </div>
          </div>

          <div>
            <FormLabel optional>Preparation Time (minutes)</FormLabel>
            <FormInput
              type="number"
              min="0"
              step="1"
              value={editFormData.preparationTime}
              onChange={(e) => setEditFormData(prev => ({ ...prev, preparationTime: e.target.value }))}
              placeholder="e.g., 30"
              leftIcon={<Clock size={14} />}
            />
          </div>

          <div>
            <FormLabel optional>Instructions</FormLabel>
            <FormTextarea
              value={editFormData.instructions}
              onChange={(e) => setEditFormData(prev => ({ ...prev, instructions: e.target.value }))}
              placeholder="Step-by-step preparation instructions..."
              rows={4}
            />
          </div>
        </form>
      </Modal>

      {/* Add Ingredient Modal */}
      <Modal
        isOpen={showIngredientModal}
        onClose={() => setShowIngredientModal(false)}
        title="Add Ingredient"
        size="md"
        footer={
          <ModalFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setShowIngredientModal(false)}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-surface text-pp-fg-soft border border-pp-border hover:bg-pp-surface-2 active:bg-pp-surface-3 shadow-none"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="default"
              onClick={handleAddIngredient}
              disabled={savingIngredient || !ingredientForm.ingredientItemId || !quantityIsValid || !wasteIsValid}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {savingIngredient ? 'Adding...' : 'Add Ingredient'}
            </Button>
          </ModalFooter>
        }
      >
        <form onSubmit={handleAddIngredient} className="space-y-4">
          {/* Item Search */}
          <div className="relative">
            <FormLabel required>Ingredient (Item)</FormLabel>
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
              placeholder="Search items..."
              autoComplete="off"
            />
            {ingredientForm.ingredientItemId && (
              <div className="mt-1 text-xs text-pp-success">
                Selected: {ingredientForm.itemName}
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
                        Cost: <bdi>{displayMoney(item.data.costPrice, currency, { symbol: true, locale: moneyLocale })}</bdi>
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
            {searchingItems && (
              <div className="absolute z-50 w-full mt-1 bg-pp-surface border border-pp-border-strong rounded-md shadow-pp-md p-3 text-center text-sm text-pp-fg-muted">
                Searching...
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FormLabel required>Quantity</FormLabel>
              <FormInput
                type="number"
                min="0.001"
                step="0.001"
                value={ingredientForm.quantity}
                onChange={(e) => setIngredientForm(prev => ({ ...prev, quantity: e.target.value }))}
                placeholder="0.00"
              />
            </div>
            <div>
              <FormLabel required>Unit</FormLabel>
              <FormSelect
                value={ingredientForm.unit}
                onChange={(e) => setIngredientForm(prev => ({ ...prev, unit: e.target.value }))}
              >
                {INGREDIENT_UNITS.map(unit => (
                  <option key={unit} value={unit}>{unit}</option>
                ))}
              </FormSelect>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FormLabel optional>Waste %</FormLabel>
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
                {wasteIsValid ? 'Percentage lost during preparation' : t('recipeWasteOutOfRange')}
              </p>
            </div>
            <div>
              <FormLabel required>Cost per Unit</FormLabel>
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
                <span>Base cost:</span>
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
                  <span>With waste ({ingredientForm.wastePercentage}%):</span>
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
        title="Remove Ingredient"
        message={t('recipeIngredient.removeConfirmation', { name: deleteConfirm.name })}
        confirmText="Remove"
        variant="danger"
      />
    </div>
  )
}
