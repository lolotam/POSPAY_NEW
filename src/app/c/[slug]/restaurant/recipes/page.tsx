'use client'

import { useTranslations } from 'next-intl'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useFormatting } from '@/hooks/useFormatting'
import { useState } from 'react'
import { compareMoney, mulDivMoney } from '@/lib/money'
import { displayMoney } from '@/lib/utils/money-values'
import { useRouter } from 'next/navigation'
import { Plus, ChefHat, Clock } from 'lucide-react'
import { usePaginatedData } from '@/hooks'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { Pagination } from '@/components/ui/pagination'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { FormInput, FormLabel, FormSelect, FormTextarea } from '@/components/ui/form-elements'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { EmptyState, Button } from '@/components/ui'
import { useCompany } from '@/components/providers/CompanyContextProvider'

// ============================================
// TYPES
// ============================================

interface Recipe {
  id: string
  name: string
  description: string | null
  yieldQuantity: string
  yieldUnit: string
  preparationTime: number | null
  instructions: string | null
  item: { name: string; sellingPrice: string | null } | null
  ingredients: { id: string }[]
  totalCost: string
  createdAt: string
}

interface RecipeFormData {
  name: string
  description: string
  yieldQuantity: string
  yieldUnit: string
  preparationTime: string
  instructions: string
}

const INITIAL_FORM_DATA: RecipeFormData = {
  name: '',
  description: '',
  yieldQuantity: '1',
  yieldUnit: 'serving',
  preparationTime: '',
  instructions: '',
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

// ============================================
// MAIN COMPONENT
// ============================================

export default function RecipesPage() {
  const moneyLocale = useMoneyLocale()
  const formatting = useFormatting()
  const t = useTranslations('restaurant')
  const tNav = useTranslations('nav')
  const router = useRouter()
  const { tenantSlug, currency } = useCompany()
  /** The label of a stored yield unit; the units that are symbols stay as they are. */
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
      default:
        return unit
    }
  }

  const [showCreateModal, setShowCreateModal] = useState(false)
  const [formData, setFormData] = useState<RecipeFormData>(INITIAL_FORM_DATA)
  const [saving, setSaving] = useState(false)

  const {
    data: recipeRows,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<Recipe>({
    endpoint: '/api/recipes',
    entityType: 'recipe',
    storageKey: 'recipes-page-size',
  })
  const recipes = recipeRows.map(recipe => {
    const price = recipe.item?.sellingPrice
    const foodCostPercent = price && compareMoney(price, '0', currency) > 0
      ? mulDivMoney(recipe.totalCost, '100', price, currency)
      : null
    return { ...recipe, foodCostPercent }
  })

  // ============================================
  // HANDLERS
  // ============================================

  function handleOpenCreate() {
    setFormData(INITIAL_FORM_DATA)
    setShowCreateModal(true)
  }

  function handleCloseCreate() {
    setShowCreateModal(false)
    setFormData(INITIAL_FORM_DATA)
  }

  async function handleCreateRecipe(e: React.FormEvent) {
    e.preventDefault()

    if (!formData.name.trim()) {
      toast.error(t('recipes.nameRequired'))
      return
    }

    setSaving(true)
    try {
      const res = await fetch('/api/recipes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formData.name.trim(),
          description: formData.description.trim() || null,
          yieldQuantity: parseFloat(formData.yieldQuantity) || 1,
          yieldUnit: formData.yieldUnit,
          preparationTime: formData.preparationTime ? parseInt(formData.preparationTime) : null,
          instructions: formData.instructions.trim() || null,
        }),
      })

      if (res.ok) {
        const recipe = await res.json()
        toast.success(t('recipes.created'))
        handleCloseCreate()
        refresh()
        // Navigate to the new recipe detail page
        router.push(`/c/${tenantSlug}/restaurant/recipes/${recipe.id}`)
      } else {
        const data = await res.json()
        toast.error(data.error || t('recipes.createFailed'))
      }
    } catch (error) {
      console.error('Error creating recipe:', error)
      toast.error(t('recipes.createFailed'))
    } finally {
      setSaving(false)
    }
  }

  function handleRowClick(recipe: Recipe) {
    router.push(`/c/${tenantSlug}/restaurant/recipes/${recipe.id}`)
  }

  // ============================================
  // RENDER
  // ============================================

  if (loading && recipes.length === 0) {
    return <PageLoading text={t('recipes.loading')} />
  }

  return (
    <ListPageLayout
      module={tNav('labels.restaurant')}
      moduleHref="/restaurant"
      title={tNav('labels.recipes')}
      actionButton={{ label: t('recipes.new'), onClick: handleOpenCreate }}
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('recipes.searchPlaceholder')}
    >
      <div className="flex-1 overflow-auto p-4">
        <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <caption className="sr-only">{t('recipes.caption')}</caption>
            <thead className="bg-pp-surface-2 table-sticky-header">
              <tr>
                <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                  {t('recipes.columns.name')}
                </th>
                <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                  {t('recipes.columns.menuItem')}
                </th>
                <th scope="col" className="px-4 py-3 text-center text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                  {t('recipes.columns.ingredients')}
                </th>
                <th scope="col" className="px-4 py-3 text-end text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                  {t('recipes.columns.foodCost')}
                </th>
                <th scope="col" className="px-4 py-3 text-center text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                  {t('recipes.columns.foodCostPercent')}
                </th>
                <th scope="col" className="px-4 py-3 text-center text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                  {t('recipes.columns.prepTime')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pp-border">
              {recipes.length === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <EmptyState
                      icon={<ChefHat size={24} />}
                      title={search ? t('recipes.empty.noMatch') : t('recipes.empty.title')}
                      description={search ? t('recipes.empty.adjust') : t('recipes.empty.hint')}
                      action={
                        !search && (
                          <Button
                            onClick={handleOpenCreate}
                            size="sm"
                            className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
                          >
                            <Plus size={16} className="me-1" />
                            {t('recipes.new')}
                          </Button>
                        )
                      }
                    />
                  </td>
                </tr>
              ) : (
                recipes.map((recipe) => (
                  <tr
                    key={recipe.id}
                    className="hover:bg-pp-surface-2 cursor-pointer transition-colors"
                    onClick={() => handleRowClick(recipe)}
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 bg-pp-accent-soft rounded-full flex items-center justify-center flex-shrink-0">
                          <ChefHat className="w-4 h-4 text-pp-accent" />
                        </div>
                        <div>
                          <div className="font-medium text-pp-fg">{recipe.name}</div>
                          {recipe.description && (
                            <div className="text-xs text-pp-fg-muted truncate max-w-xs">
                              {recipe.description}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-sm text-pp-fg-soft">
                      {recipe.item?.name || <span className="text-pp-fg-muted">{t('recipes.notLinked')}</span>}
                    </td>
                    <td className="px-4 py-3 text-center text-sm text-pp-fg-soft tabular-nums">
                      {formatting.formatCount(recipe.ingredients.length)}
                    </td>
                    <td className="px-4 py-3 text-end">
                      <span className="text-sm font-medium text-pp-fg tabular-nums">
                        {displayMoney(recipe.totalCost, currency, { symbol: true, locale: moneyLocale })}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center">
                      {recipe.foodCostPercent ? (
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium tabular-nums ${
                          parseFloat(recipe.foodCostPercent) <= 30
                            ? 'bg-pp-success-soft text-pp-success'
                            : parseFloat(recipe.foodCostPercent) <= 35
                            ? 'bg-pp-warning-soft text-pp-warning'
                            : 'bg-pp-danger-soft text-pp-danger'
                        }`}>
                          {formatting.formatPercent(recipe.foodCostPercent, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                        </span>
                      ) : (
                        <span className="text-xs text-pp-fg-muted">--</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-center text-sm text-pp-fg-soft">
                      {recipe.preparationTime ? (
                        <span className="inline-flex items-center gap-1">
                          <Clock size={14} className="text-pp-fg-muted" />
                          {t('recipes.minutes', { count: recipe.preparationTime, countText: formatting.formatCount(recipe.preparationTime) })}
                        </span>
                      ) : (
                        <span className="text-pp-fg-muted">--</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>

          <Pagination
            page={pagination.page}
            pageSize={pagination.pageSize}
            total={pagination.total}
            totalPages={pagination.totalPages}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            className="border-t border-pp-border px-4"
          />
        </div>
      </div>

      {/* Create Recipe Modal */}
      <Modal
        isOpen={showCreateModal}
        onClose={handleCloseCreate}
        title={t('recipes.new')}
        size="lg"
        footer={
          <ModalFooter>
            <Button
              type="button"
              variant="outline"
              onClick={handleCloseCreate}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium text-pp-fg-soft bg-pp-surface border border-pp-border-strong rounded-md hover:bg-pp-surface-2 active:bg-pp-surface-3 shadow-none transition-colors dark:bg-pp-surface dark:text-pp-fg-soft dark:border-pp-border-strong dark:hover:bg-pp-surface-2"
            >
              {t('recipes.form.cancel')}
            </Button>
            <Button
              type="button"
              onClick={handleCreateRecipe}
              variant="default"
              disabled={saving || !formData.name.trim()}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-primary text-pp-primary-fg rounded-md hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {saving ? t('recipes.creating') : t('recipes.create')}
            </Button>
          </ModalFooter>
        }
      >
        <form id="create-recipe-form" onSubmit={handleCreateRecipe} className="space-y-4">
          <div>
            <FormLabel required>{t('recipes.form.name')}</FormLabel>
            <FormInput
              value={formData.name}
              onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
              placeholder={t('recipes.form.namePlaceholder')}
              autoFocus
            />
          </div>

          <div>
            <FormLabel optional>{t('recipes.form.description')}</FormLabel>
            <FormTextarea
              value={formData.description}
              onChange={(e) => setFormData(prev => ({ ...prev, description: e.target.value }))}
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
                value={formData.yieldQuantity}
                onChange={(e) => setFormData(prev => ({ ...prev, yieldQuantity: e.target.value }))}
                placeholder="1"
              />
            </div>
            <div>
              <FormLabel required>{t('recipes.form.yieldUnit')}</FormLabel>
              <FormSelect
                value={formData.yieldUnit}
                onChange={(e) => setFormData(prev => ({ ...prev, yieldUnit: e.target.value }))}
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
              value={formData.preparationTime}
              onChange={(e) => setFormData(prev => ({ ...prev, preparationTime: e.target.value }))}
              placeholder={t('recipes.form.prepTimePlaceholder')}
              leftIcon={<Clock size={14} />}
            />
          </div>

          <div>
            <FormLabel optional>{t('recipes.form.instructions')}</FormLabel>
            <FormTextarea
              value={formData.instructions}
              onChange={(e) => setFormData(prev => ({ ...prev, instructions: e.target.value }))}
              placeholder={t('recipes.form.instructionsPlaceholder')}
              rows={4}
            />
          </div>
        </form>
      </Modal>
    </ListPageLayout>
  )
}
