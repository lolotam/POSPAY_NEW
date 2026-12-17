'use client'

import { invalidateServiceAppointmentNavigation } from '@/components/appointments/navigation'
import { useState, useEffect, useCallback, useId, useMemo, useRef } from 'react'
import { moneyInputStep } from '@/lib/money'
import { useFormatting } from '@/hooks/useFormatting'
import { useCurrency } from '@/hooks/useCurrency'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { CreatableSelect } from '@/components/ui/creatable-select'
import { AsyncCreatableSelect, type AsyncSelectOption } from '@/components/ui/async-creatable-select'
import { FormInput, FormSelect, FormLabel } from '@/components/ui/form-elements'
import { CategoryModal } from './CategoryModal'
import { SupplierModal } from './SupplierModal'
import { toast } from '@/components/ui/toast'
import { isValidPositiveNumber } from '@/lib/utils/validation'
import { Package, Tag, DollarSign, Boxes, Truck, Ruler, Leaf, Snowflake, Car, Plus, X, Loader2, Upload, Image as ImageIcon, History, ArrowRight } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { Pagination } from '@/components/ui/pagination'
import { useSmartWarnings } from '@/hooks'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { SmartWarningBanner } from '@/components/ai/SmartWarningBanner'
import { VehicleMakeModal } from './VehicleMakeModal'
import { VehicleModelModal } from './VehicleModelModal'

const BUSINESS_TYPES = ['retail', 'restaurant', 'supermarket', 'auto_service', 'dealership', 'salon'] as const

type BusinessType = (typeof BUSINESS_TYPES)[number]

/** The terminology map falls back to retail, so the terms do the same. */
function resolveBusinessType(value: string | null | undefined): BusinessType {
  return (BUSINESS_TYPES as readonly string[]).includes(value ?? '')
    ? (value as BusinessType)
    : 'retail'
}

/**
 * The kind of a NEW item of the company (salon station 4.2).
 *
 * A salon sells services, so a new item of a salon opens as a service and not
 * as a product. Every other company opens as a product.
 */
function defaultItemKind(businessType?: string | null): 'product' | 'service' {
  return businessType === 'salon' ? 'service' : 'product'
}

/**
 * The flags of the stock of an item, by its kind (salon station 4.2).
 *
 * A service is something the company performs and not a good it keeps, so it
 * never tracks stock, batches or serial numbers. The API refuses a service
 * that carries one of those flags, so the form never sends one: the flags
 * follow the kind of the item, on the opening of the form and on every reset
 * of it.
 */
function stockFlagsOfKind(kind: 'product' | 'service'): {
  trackStock: boolean
  trackBatches: boolean
  trackSerialNumbers: boolean
} {
  if (kind === 'service') {
    return { trackStock: false, trackBatches: false, trackSerialNumbers: false }
  }
  return { trackStock: true, trackBatches: false, trackSerialNumbers: false }
}

type TabType = 'basic' | 'pricing' | 'inventory' | 'supplier' | 'physical' | 'dietary' | 'freshness' | 'fits' | 'cost_tracking'

interface VehicleMake {
  id: string
  name: string
}

interface VehicleModel {
  id: string
  name: string
  makeId: string
}

interface CompatibilityEntry {
  id: string
  itemId: string
  makeId: string | null
  modelId: string | null
  yearFrom: number | null
  yearTo: number | null
  makeName: string | null
  modelName: string | null
}

interface Category {
  id: string
  name: string
}

interface Item {
  id: string
  name: string
  sku: string | null
  barcode: string | null
  categoryId: string | null
  costPrice: string
  sellingPrice: string
  currentStock: string
  minStock: string
  unit: string
  isActive: boolean
  trackStock: boolean
  trackBatches: boolean
  trackSerialNumbers: boolean
  // Salon station 4.2: a product is a good the company keeps, a service is
  // something the company performs and lasts a number of minutes.
  kind?: 'product' | 'service'
  durationMinutes?: number | null
  // Auto parts fields
  oemPartNumber: string | null
  alternatePartNumbers: string[] | null
  brand: string | null
  condition: 'new' | 'refurbished' | 'used' | null
  supplierId: string | null
  supplierPartNumber: string | null
  leadTimeDays: number | null
  weight: string | null
  dimensions: string | null
  warrantyMonths: number | null
  imageUrl: string | null
  supersededBy: string | null
  // Restaurant fields
  preparationTime: number | null
  allergens: string[] | null
  calories: number | null
  isVegetarian: boolean
  isVegan: boolean
  isGlutenFree: boolean
  spiceLevel: string | null
  availableFrom: string | null
  availableTo: string | null
  // Supermarket fields
  pluCode: string | null
  shelfLifeDays: number | null
  storageTemp: string | null
  expiryDate: string | null
  // Gift card
  isGiftCard: boolean
  // Tax template
  taxTemplateId: string | null
}

interface ItemFormModalProps {
  isOpen: boolean
  onClose: () => void
  onSaved: (item: { id: string }) => void
  editItem?: Item | null
}

export function ItemFormModal({ isOpen, onClose, onSaved, editItem }: ItemFormModalProps) {
  const { currency } = useCurrency()
  const formatting = useFormatting()
  const formId = useId()
  const t = useTranslations('inventory')
  const tCommon = useTranslations('common')
  const tUi = useTranslations('ui')
  const tc = useTranslations('catalog')
  const company = useCompanyOptional()
  const businessType = company?.businessType
  const isAutoService = businessType === 'auto_service' || businessType === 'dealership'
  const isRestaurant = businessType === 'restaurant'
  const isSupermarket = businessType === 'supermarket'
  const businessKey = resolveBusinessType(businessType)
  const itemTerm = t(`business.${businessKey}.item`)
  const categoryTerm = t(`business.${businessKey}.category`)
  const categoryPlaceholder = t(`business.${businessKey}.categoryPlaceholder`)
  const newItemTerm = t(`business.${businessKey}.newItem`)
  const editItemTerm = t(`business.${businessKey}.editItem`)

  /** The cost source is data; its caption is translated, unknown sources keep the raw value. */
  function costSourceLabel(source: string): string {
    const known: Record<string, string> = {
      purchase: t('items.costSources.purchase'),
      purchase_cancellation: t('items.costSources.purchase_cancellation'),
      manual_adjustment: t('items.costSources.manual_adjustment'),
    }
    return known[source] ?? source.replace(/_/g, ' ')
  }
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const priceWarnings = useSmartWarnings('price_change')
  const [warningBypassed, setWarningBypassed] = useState(false)
  const [activeTab, setActiveTab] = useState<TabType>('basic')
  const [categories, setCategories] = useState<Category[]>([])
  // The supplier the item carries. The picker searches the server, so the
  // option of the current supplier is loaded by id: it may be outside the
  // first 50 suppliers of the company, or no longer active.
  const [selectedSupplier, setSelectedSupplier] = useState<AsyncSelectOption | null>(null)
  const [showCategoryModal, setShowCategoryModal] = useState(false)
  const [showSupplierModal, setShowSupplierModal] = useState(false)
  const [pendingCategoryName, setPendingCategoryName] = useState('')
  const [pendingSupplierName, setPendingSupplierName] = useState('')

  // Compatibility (Fits) state
  const [compatEntries, setCompatEntries] = useState<CompatibilityEntry[]>([])
  const [compatLoading, setCompatLoading] = useState(false)
  const [showAddCompat, setShowAddCompat] = useState(false)
  const [compatMakes, setCompatMakes] = useState<VehicleMake[]>([])
  const [compatModels, setCompatModels] = useState<VehicleModel[]>([])
  const [compatForm, setCompatForm] = useState({ makeId: '', modelId: '', yearFrom: '', yearTo: '' })
  const [compatSaving, setCompatSaving] = useState(false)
  const [showMakeModal, setShowMakeModal] = useState(false)
  const [showModelModal, setShowModelModal] = useState(false)
  const [pendingMakeName, setPendingMakeName] = useState('')
  const [pendingModelName, setPendingModelName] = useState('')

  // Supplier Pricing / Cost History state
  interface SupplierCostRow { id: string; supplierName: string; lastCostPrice: string; totalPurchasedQty: string; lastPurchaseDate: string | null; lastPurchaseNo: string | null }
  interface CostHistoryRow { id: string; supplierName: string | null; source: string; previousCostPrice: string; newCostPrice: string; purchasePrice: string | null; quantity: string | null; stockBefore: string | null; stockAfter: string | null; referenceNo: string | null; createdByName: string | null; createdAt: string }
  const [supplierCosts, setSupplierCosts] = useState<SupplierCostRow[]>([])
  const [supplierCostsLoading, setSupplierCostsLoading] = useState(false)
  const [costHistory, setCostHistory] = useState<CostHistoryRow[]>([])
  const [costHistoryLoading, setCostHistoryLoading] = useState(false)
  const [costHistoryPage, setCostHistoryPage] = useState(1)
  const [costHistoryTotal, setCostHistoryTotal] = useState(0)
  const costHistoryPageSize = 10

  // Salon station 4.2: the stock flags of the product, kept while the form
  // shows a service, so that switching back to a product restores them.
  const productStockFlagsRef = useRef<{
    trackStock: boolean
    trackBatches: boolean
    trackSerialNumbers: boolean
  } | null>(null)

  // Image upload state
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [imagePreview, setImagePreview] = useState<string | null>(null)
  const [imageUploading, setImageUploading] = useState(false)
  const imageInputRef = useRef<HTMLInputElement>(null)

  // Salon station 4.2: a salon sells services, so a new item of a salon
  // opens as a service, and a service never tracks a stock.
  const initialKind = defaultItemKind(businessType)
  const initialStockFlags = stockFlagsOfKind(initialKind)

  const [formData, setFormData] = useState({
    name: '',
    sku: '',
    barcode: '',
    categoryId: '',
    costPrice: '',
    sellingPrice: '',
    unit: 'pcs',
    trackStock: initialStockFlags.trackStock,
    trackBatches: initialStockFlags.trackBatches,
    trackSerialNumbers: initialStockFlags.trackSerialNumbers,
    kind: initialKind,
    durationMinutes: '',
    // Auto parts fields
    oemPartNumber: '',
    alternatePartNumbers: '',
    brand: '',
    condition: 'new' as 'new' | 'refurbished' | 'used',
    supplierId: '',
    supplierPartNumber: '',
    leadTimeDays: '',
    weight: '',
    dimensions: '',
    warrantyMonths: '',
    imageUrl: '',
    supersededBy: '',
    // Restaurant fields
    preparationTime: '',
    allergens: '' as string, // comma-separated
    calories: '',
    isVegetarian: false,
    isVegan: false,
    isGlutenFree: false,
    spiceLevel: '',
    availableFrom: '',
    availableTo: '',
    // Supermarket fields
    pluCode: '',
    shelfLifeDays: '',
    storageTemp: '',
    expiryDate: '',
    // Gift card
    isGiftCard: false,
    // Tax template
    taxTemplateId: '',
  })

  const [taxTemplates, setTaxTemplates] = useState<{ id: string; name: string }[]>([])

  const fetchCategories = useCallback(async () => {
    try {
      const res = await fetch('/api/categories?all=true')
      if (res.ok) {
        const data = await res.json()
        setCategories(data)
      }
    } catch (error) {
      console.error('Error fetching categories:', error)
    }
  }, [])

  // The supplier picker searches the server: a company with more than 50
  // suppliers reaches the others by name.
  const searchSuppliers = useCallback(async (search: string): Promise<AsyncSelectOption[]> => {
    try {
      const params = new URLSearchParams()
      if (search) params.set('search', search)
      const res = await fetch(`/api/suppliers/options?${params}`)
      if (!res.ok) return []
      const data = await res.json()
      const list = Array.isArray(data) ? data : data.data || []
      return list.map((s: { id: string; name: string }) => ({ value: s.id, label: s.name }))
    } catch (error) {
      console.error('Error fetching suppliers:', error)
      return []
    }
  }, [])

  // The supplier an item already carries, loaded by id.
  const fetchSelectedSupplier = useCallback(async (supplierId: string) => {
    try {
      const res = await fetch(`/api/suppliers/options?id=${encodeURIComponent(supplierId)}`)
      if (!res.ok) return
      const data = await res.json()
      const first = Array.isArray(data) ? data[0] : null
      setSelectedSupplier(first ? { value: first.id, label: first.name } : null)
    } catch (error) {
      console.error('Error fetching the supplier of the item:', error)
    }
  }, [])

  const fetchTaxTemplates = useCallback(async () => {
    try {
      const res = await fetch('/api/accounting/tax-templates?all=true')
      if (res.ok) {
        const data = await res.json()
        const list = Array.isArray(data) ? data : data.data || []
        setTaxTemplates(list.filter((t: { isActive: boolean }) => t.isActive))
      }
    } catch {
      // Tax templates are optional - fail silently
    }
  }, [])

  const fetchCompatibility = useCallback(async (itemId: string) => {
    try {
      setCompatLoading(true)
      const res = await fetch(`/api/items/${itemId}/compatibility`)
      if (res.ok) {
        const data = await res.json()
        setCompatEntries(data)
      }
    } catch (err) {
      console.error('Error fetching compatibility:', err)
    } finally {
      setCompatLoading(false)
    }
  }, [])

  const fetchMakes = useCallback(async () => {
    try {
      const res = await fetch('/api/vehicle-makes?all=true')
      if (res.ok) {
        const data = await res.json()
        setCompatMakes(Array.isArray(data) ? data : [])
      }
    } catch (err) {
      console.error('Error fetching makes:', err)
    }
  }, [])

  const fetchModels = useCallback(async (makeId: string) => {
    try {
      const res = await fetch(`/api/vehicle-models?makeId=${makeId}`)
      if (res.ok) {
        const data = await res.json()
        setCompatModels(Array.isArray(data) ? data : [])
      }
    } catch (err) {
      console.error('Error fetching models:', err)
    }
  }, [])

  const fetchSupplierCosts = useCallback(async (itemId: string) => {
    setSupplierCostsLoading(true)
    try {
      const res = await fetch(`/api/items/${itemId}/supplier-costs`)
      if (res.ok) setSupplierCosts(await res.json())
    } catch { /* ignore */ }
    setSupplierCostsLoading(false)
  }, [])

  const fetchCostHistory = useCallback(async (itemId: string, page: number) => {
    setCostHistoryLoading(true)
    try {
      const res = await fetch(`/api/items/${itemId}/cost-history?page=${page}&pageSize=${costHistoryPageSize}`)
      if (res.ok) {
        const json = await res.json()
        setCostHistory(json.data)
        setCostHistoryTotal(json.pagination.total)
      }
    } catch { /* ignore */ }
    setCostHistoryLoading(false)
  }, [costHistoryPageSize])

  useEffect(() => {
    if (isOpen) {
      fetchCategories()
      fetchTaxTemplates()
      if (editItem?.supplierId) {
        fetchSelectedSupplier(editItem.supplierId)
      } else {
        setSelectedSupplier(null)
      }
      if (editItem) {
        setFormData({
          name: editItem.name,
          sku: editItem.sku || '',
          barcode: editItem.barcode || '',
          categoryId: editItem.categoryId || '',
          costPrice: editItem.costPrice,
          sellingPrice: editItem.sellingPrice,
          unit: editItem.unit,
          trackStock: editItem.trackStock,
          trackBatches: editItem.trackBatches || false,
          trackSerialNumbers: editItem.trackSerialNumbers || false,
          // Salon station 4.2
          kind: editItem.kind || 'product',
          durationMinutes: editItem.durationMinutes?.toString() || '',
          oemPartNumber: editItem.oemPartNumber || '',
          alternatePartNumbers: editItem.alternatePartNumbers?.join(', ') || '',
          brand: editItem.brand || '',
          condition: editItem.condition || 'new',
          supplierId: editItem.supplierId || '',
          supplierPartNumber: editItem.supplierPartNumber || '',
          leadTimeDays: editItem.leadTimeDays?.toString() || '',
          weight: editItem.weight || '',
          dimensions: editItem.dimensions || '',
          warrantyMonths: editItem.warrantyMonths?.toString() || '',
          imageUrl: editItem.imageUrl || '',
          supersededBy: editItem.supersededBy || '',
          // Restaurant fields
          preparationTime: editItem.preparationTime?.toString() || '',
          allergens: editItem.allergens?.join(', ') || '',
          calories: editItem.calories?.toString() || '',
          isVegetarian: editItem.isVegetarian || false,
          isVegan: editItem.isVegan || false,
          isGlutenFree: editItem.isGlutenFree || false,
          spiceLevel: editItem.spiceLevel || '',
          availableFrom: editItem.availableFrom || '',
          availableTo: editItem.availableTo || '',
          // Supermarket fields
          pluCode: editItem.pluCode || '',
          shelfLifeDays: editItem.shelfLifeDays?.toString() || '',
          storageTemp: editItem.storageTemp || '',
          expiryDate: editItem.expiryDate || '',
          // Gift card
          isGiftCard: editItem.isGiftCard || false,
          // Tax template
          taxTemplateId: editItem.taxTemplateId || '',
        })
        // Set image preview from existing URL
        setImagePreview(editItem.imageUrl || null)
        setImageFile(null)
        productStockFlagsRef.current = null
        // Fetch compatibility data and makes for auto_service/dealership
        if (isAutoService) {
          fetchCompatibility(editItem.id)
          fetchMakes()
        }
      } else {
        resetForm()
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, editItem, fetchCategories, fetchSelectedSupplier, fetchTaxTemplates, isAutoService, fetchCompatibility, fetchMakes])

  // Fetch supplier costs & history when the cost_tracking tab is activated
  useEffect(() => {
    if (activeTab === 'cost_tracking' && editItem) {
      fetchSupplierCosts(editItem.id)
      fetchCostHistory(editItem.id, costHistoryPage)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, editItem, costHistoryPage])

  function resetForm() {
    // Revoke object URL to prevent memory leak
    if (imagePreview && imagePreview.startsWith('blob:')) {
      URL.revokeObjectURL(imagePreview)
    }
    // Salon station 4.2: the kind of a new item follows the business type of
    // the company, and the flags of the stock follow the kind of the item: a
    // service never tracks a stock, so the payload the API accepts is the one
    // the form sends.
    const kind = defaultItemKind(businessType)
    const stockFlags = stockFlagsOfKind(kind)
    setFormData({
      name: '',
      sku: '',
      barcode: '',
      categoryId: '',
      costPrice: '',
      sellingPrice: '',
      unit: 'pcs',
      trackStock: stockFlags.trackStock,
      trackBatches: stockFlags.trackBatches,
      trackSerialNumbers: stockFlags.trackSerialNumbers,
      kind,
      durationMinutes: '',
      oemPartNumber: '',
      alternatePartNumbers: '',
      brand: '',
      condition: 'new',
      supplierId: '',
      supplierPartNumber: '',
      leadTimeDays: '',
      weight: '',
      dimensions: '',
      warrantyMonths: '',
      imageUrl: '',
      supersededBy: '',
      preparationTime: '',
      allergens: '',
      calories: '',
      isVegetarian: false,
      isVegan: false,
      isGlutenFree: false,
      spiceLevel: '',
      availableFrom: '',
      availableTo: '',
      pluCode: '',
      shelfLifeDays: '',
      storageTemp: '',
      expiryDate: '',
      isGiftCard: false,
      taxTemplateId: '',
    })
    setActiveTab('basic')
    setError('')
    setCompatEntries([])
    setShowAddCompat(false)
    setCompatForm({ makeId: '', modelId: '', yearFrom: '', yearTo: '' })
    setCompatModels([])
    setImageFile(null)
    setImagePreview(null)
    productStockFlagsRef.current = null
  }

  // Image upload helpers
  function handleImageSelect(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return
    const file = fileList[0]
    const allowedTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp']
    if (!allowedTypes.includes(file.type)) {
      toast.error(tUi('logoUpload.invalidType'))
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error(tUi('logoUpload.fileTooLarge', { maxSizeMB: 5 }))
      return
    }
    setImageFile(file)
    // Revoke previous object URL to prevent memory leak
    if (imagePreview && imagePreview.startsWith('blob:')) {
      URL.revokeObjectURL(imagePreview)
    }
    const url = URL.createObjectURL(file)
    setImagePreview(url)
  }

  function handleImageDrop(e: React.DragEvent) {
    e.preventDefault()
    handleImageSelect(e.dataTransfer.files)
  }

  async function uploadItemImage(itemId: string) {
    if (!imageFile) return
    setImageUploading(true)
    try {
      const fd = new FormData()
      fd.append('image', imageFile)
      const res = await fetch(`/api/items/${itemId}/image`, { method: 'POST', body: fd })
      if (!res.ok) {
        const err = await res.json()
        toast.error(err.error || t('items.uploadImageFailed'))
      } else {
        const data = await res.json()
        setFormData(prev => ({ ...prev, imageUrl: data.imageUrl }))
        setImageFile(null)
      }
    } catch {
      toast.error(t('items.uploadImageFailed'))
    } finally {
      setImageUploading(false)
    }
  }

  async function removeItemImage(itemId: string) {
    setImageUploading(true)
    try {
      const res = await fetch(`/api/items/${itemId}/image`, { method: 'DELETE' })
      if (res.ok) {
        setFormData(prev => ({ ...prev, imageUrl: '' }))
        setImagePreview(null)
        toast.success(t('items.imageRemoved'))
      }
    } catch {
      toast.error(t('items.removeImageFailed'))
    } finally {
      setImageUploading(false)
    }
  }

  const tabs = useMemo(() => {
    const base: { key: TabType; label: string; icon: React.ReactNode }[] = [
      { key: 'basic', label: t('items.tabs.basic'), icon: <Tag size={16} /> },
      { key: 'pricing', label: t('items.tabs.pricing'), icon: <DollarSign size={16} /> },
      { key: 'inventory', label: t('items.tabs.inventory'), icon: <Boxes size={16} /> },
    ]
    if (isAutoService || !businessType) {
      base.push({ key: 'supplier', label: t('items.tabs.supplier'), icon: <Truck size={16} /> })
      base.push({ key: 'physical', label: t('items.tabs.physical'), icon: <Ruler size={16} /> })
      base.push({ key: 'fits', label: t('items.tabs.fits'), icon: <Car size={16} /> })
    }
    if (isRestaurant) {
      base.push({ key: 'dietary', label: t('items.tabs.dietary'), icon: <Leaf size={16} /> })
    }
    if (isSupermarket) {
      base.push({ key: 'freshness', label: t('items.tabs.freshness'), icon: <Snowflake size={16} /> })
    }
    if (editItem) {
      base.push({ key: 'cost_tracking', label: t('items.tabs.costTracking'), icon: <History size={16} /> })
    }
    return base
  }, [isAutoService, isRestaurant, isSupermarket, businessType, editItem, t])

  function handleClose() {
    resetForm()
    onClose()
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    // Validate numeric fields
    if (formData.sellingPrice && !isValidPositiveNumber(formData.sellingPrice)) {
      setError(t('items.sellingPriceInvalid'))
      return
    }
    if (formData.costPrice && !isValidPositiveNumber(formData.costPrice)) {
      setError(t('items.costPriceInvalid'))
      return
    }

    // Salon station 4.2: a service always states how long it takes, and the
    // duration is a whole number of minutes.
    if (formData.kind === 'service') {
      const duration = Number(formData.durationMinutes)
      if (!Number.isInteger(duration) || duration < 1 || duration > 1440) {
        setError(tc('errors.durationRequired'))
        return
      }
    }

    // AI Smart Warnings for price changes on existing items
    if (editItem && !warningBypassed) {
      const oldCost = parseFloat(editItem.costPrice || '0')
      const oldSelling = parseFloat(editItem.sellingPrice || '0')
      const newCost = parseFloat(formData.costPrice) || 0
      const newSelling = parseFloat(formData.sellingPrice) || 0

      if (oldCost !== newCost || oldSelling !== newSelling) {
        const w = await priceWarnings.checkWarnings({
          itemId: editItem.id,
          itemName: formData.name,
          newSellingPrice: newSelling,
          newCostPrice: newCost,
        })
        if (w.length > 0) return
      }
    }
    setWarningBypassed(false)

    setSaving(true)
    setError('')

    try {
      const url = editItem ? `/api/items/${editItem.id}` : '/api/items'
      const method = editItem ? 'PUT' : 'POST'

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...formData,
          categoryId: formData.categoryId || null,
          costPrice: parseFloat(formData.costPrice) || 0,
          sellingPrice: parseFloat(formData.sellingPrice) || 0,
          trackStock: formData.trackStock,
          trackBatches: formData.trackBatches,
          trackSerialNumbers: formData.trackSerialNumbers,
          // Salon station 4.2: the kind of the item and the duration of a
          // service. A product never carries a duration, so the field is left
          // out of the request for it.
          kind: formData.kind,
          durationMinutes: formData.kind === 'service' ? Number(formData.durationMinutes) : undefined,
          oemPartNumber: formData.oemPartNumber || null,
          alternatePartNumbers: formData.alternatePartNumbers
            ? formData.alternatePartNumbers.split(',').map(s => s.trim()).filter(Boolean)
            : null,
          brand: formData.brand || null,
          condition: formData.condition || 'new',
          supplierId: formData.supplierId || null,
          supplierPartNumber: formData.supplierPartNumber || null,
          leadTimeDays: formData.leadTimeDays ? parseInt(formData.leadTimeDays) : null,
          weight: formData.weight ? parseFloat(formData.weight) : null,
          dimensions: formData.dimensions || null,
          warrantyMonths: formData.warrantyMonths ? parseInt(formData.warrantyMonths) : null,
          imageUrl: formData.imageUrl || null,
          supersededBy: formData.supersededBy || null,
          // Restaurant fields
          preparationTime: formData.preparationTime ? parseInt(formData.preparationTime) : null,
          allergens: formData.allergens
            ? formData.allergens.split(',').map(s => s.trim()).filter(Boolean)
            : null,
          calories: formData.calories ? parseInt(formData.calories) : null,
          isVegetarian: formData.isVegetarian,
          isVegan: formData.isVegan,
          isGlutenFree: formData.isGlutenFree,
          spiceLevel: formData.spiceLevel || null,
          availableFrom: formData.availableFrom || null,
          availableTo: formData.availableTo || null,
          // Supermarket fields
          pluCode: formData.pluCode || null,
          shelfLifeDays: formData.shelfLifeDays ? parseInt(formData.shelfLifeDays) : null,
          storageTemp: formData.storageTemp || null,
          expiryDate: formData.expiryDate || null,
          // Gift card
          isGiftCard: formData.isGiftCard,
          // Tax template
          taxTemplateId: formData.taxTemplateId || null,
        }),
      })

      if (res.ok) {
        const item = await res.json()
        // Upload image if a file was selected
        if (imageFile && item.id) {
          await uploadItemImage(item.id)
        }
        toast.success(editItem ? t('items.updatedSuccess', { item: itemTerm }) : t('items.createdSuccess', { item: itemTerm }))
        invalidateServiceAppointmentNavigation()
        onSaved(item)
        handleClose()
      } else {
        const data = await res.json()
        setError(data.error || t('items.saveFailed', { item: itemTerm.toLowerCase() }))
      }
    } catch {
      setError(t('items.saveFailed', { item: itemTerm.toLowerCase() }))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <Modal isOpen={isOpen} onClose={handleClose} title={editItem ? editItemTerm : newItemTerm} size="2xl">
        <form id="item-form" onSubmit={handleSubmit} className="flex flex-col h-full">
          {error && (
            <div className="p-3 mb-4 bg-pp-danger-soft text-pp-danger rounded text-sm">
              {error}
            </div>
          )}

          {/* Tabs */}
          <div className="flex gap-1 mb-4 border-b overflow-x-auto">
            {tabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={`min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-2 text-sm font-medium border-b-2 transition whitespace-nowrap ${
                  activeTab === tab.key
                    ? 'border-pp-primary text-pp-primary'
                    : 'border-transparent text-pp-fg-muted hover:text-pp-fg-soft'
                }`}
              >
                {tab.icon}
                {tab.label}
              </button>
            ))}
          </div>

          {/* Tab Content */}
          <div className="flex-1 overflow-y-auto min-h-[300px] max-h-[50dvh] space-y-4">
            {/* Basic Tab */}
            {activeTab === 'basic' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  <div className="md:col-span-2">
                    <FormLabel htmlFor={`${formId}-fieldName`} required>{t('items.fieldName')}</FormLabel>
                    <FormInput
                      id={`${formId}-fieldName`}
                      type="text"
                      value={formData.name}
                      onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                      required
                      autoFocus
                    />
                  </div>
                  <div>
                    <FormLabel htmlFor={`${formId}-fieldSku`}>{t('items.fieldSku')}</FormLabel>
                    <FormInput
                      id={`${formId}-fieldSku`}
                      type="text"
                      value={formData.sku}
                      onChange={(e) => setFormData({ ...formData, sku: e.target.value })}
                    />
                  </div>
                  <div>
                    <FormLabel htmlFor={`${formId}-barcode`}>{t('common.barcode')}</FormLabel>
                    <FormInput
                      id={`${formId}-barcode`}
                      type="text"
                      value={formData.barcode}
                      onChange={(e) => setFormData({ ...formData, barcode: e.target.value })}
                    />
                  </div>
                </div>

                {/* Salon station 4.2: the kind of the item and the duration of a service */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <span className="mb-1 block text-sm font-medium">{tc('kind.label')}</span>
                    <SegmentedControl
                      aria-label={tc('kind.label')}
                      value={formData.kind}
                      onValueChange={(value) => {
                        const kind = value === 'service' ? 'service' : 'product'

                        if (kind === 'service') {
                          // The flags of the product are kept, so switching
                          // back to a product restores them.
                          productStockFlagsRef.current = {
                            trackStock: formData.trackStock,
                            trackBatches: formData.trackBatches,
                            trackSerialNumbers: formData.trackSerialNumbers,
                          }
                          setFormData({
                            ...formData,
                            kind,
                            // A service is never stock-tracked.
                            trackStock: false,
                            trackBatches: false,
                            trackSerialNumbers: false,
                          })
                          return
                        }

                        const restored = productStockFlagsRef.current ?? {
                          trackStock: editItem?.trackStock ?? true,
                          trackBatches: editItem?.trackBatches ?? false,
                          trackSerialNumbers: editItem?.trackSerialNumbers ?? false,
                        }
                        productStockFlagsRef.current = null
                        setFormData({
                          ...formData,
                          kind,
                          durationMinutes: '',
                          ...restored,
                        })
                      }}
                      className="w-full min-h-[44px] xl:min-h-0"
                    >
                      <SegmentedControlIndicator />
                      <SegmentedControlItem value="product" className="max-xl:min-h-[44px]">
                        {tc('kind.product')}
                      </SegmentedControlItem>
                      <SegmentedControlItem value="service" className="max-xl:min-h-[44px]">
                        {tc('kind.service')}
                      </SegmentedControlItem>
                    </SegmentedControl>
                  </div>
                  {formData.kind === 'service' && (
                    <Field name="durationMinutes">
                      <FieldLabel htmlFor={`${formId}-duration-minutes`}>{tc('duration.label')}</FieldLabel>
                      <Input
                        id={`${formId}-duration-minutes`}
                        type="number"
                        step={1}
                        min={1}
                        max={1440}
                        required
                        value={formData.durationMinutes}
                        onValueChange={(value) => setFormData({ ...formData, durationMinutes: value })}
                        placeholder={tc('duration.placeholder')}
                        className="min-h-[44px] xl:min-h-0"
                      />
                    </Field>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  <div>
                    <FormLabel htmlFor={`${formId}-category`}>{categoryTerm}</FormLabel>
                    <CreatableSelect
                      inputId={`${formId}-category`}
                      options={categories.map(c => ({ value: c.id, label: c.name }))}
                      value={formData.categoryId}
                      onChange={(value) => setFormData({ ...formData, categoryId: value })}
                      onCreateNew={(name) => {
                        setPendingCategoryName(name)
                        setShowCategoryModal(true)
                      }}
                      placeholder={categoryPlaceholder}
                      createLabel={t('items.addCategory', { category: categoryTerm.toLowerCase() })}
                    />
                  </div>
                  {(isAutoService || !businessType) && (
                    <div>
                      <FormLabel htmlFor={`${formId}-fieldBrand`}>{t('items.fieldBrand')}</FormLabel>
                      <FormInput
                        id={`${formId}-fieldBrand`}
                        type="text"
                        value={formData.brand}
                        onChange={(e) => setFormData({ ...formData, brand: e.target.value })}
                      />
                    </div>
                  )}
                  {(isAutoService || !businessType) && (
                    <div>
                      <FormLabel htmlFor={`${formId}-fieldCondition`}>{t('items.fieldCondition')}</FormLabel>
                      <FormSelect
                        id={`${formId}-fieldCondition`}
                        value={formData.condition}
                        onChange={(e) => setFormData({ ...formData, condition: e.target.value as 'new' | 'refurbished' | 'used' })}
                      >
                        <option value="new">{t('items.conditionNew')}</option>
                        <option value="refurbished">{t('items.conditionRefurbished')}</option>
                        <option value="used">{t('items.conditionUsed')}</option>
                      </FormSelect>
                    </div>
                  )}
                  {(isAutoService || !businessType) && (
                    <div>
                      <FormLabel htmlFor={`${formId}-fieldWarrantyMonths`}>{t('items.fieldWarrantyMonths')}</FormLabel>
                      <FormInput
                        id={`${formId}-fieldWarrantyMonths`}
                        type="number"
                        value={formData.warrantyMonths}
                        onChange={(e) => setFormData({ ...formData, warrantyMonths: e.target.value })}
                      />
                    </div>
                  )}
                  {isSupermarket && (
                    <div>
                      <FormLabel htmlFor={`${formId}-fieldPluCode`}>{t('items.fieldPluCode')}</FormLabel>
                      <FormInput
                        id={`${formId}-fieldPluCode`}
                        type="text"
                        value={formData.pluCode}
                        onChange={(e) => setFormData({ ...formData, pluCode: e.target.value })}
                        placeholder={t('items.pluPlaceholder')}
                      />
                    </div>
                  )}
                </div>

                {/* Part Numbers - auto_service only */}
                {(isAutoService || !businessType) && (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <FormLabel htmlFor={`${formId}-fieldOemPartNumber`}>{t('items.fieldOemPartNumber')}</FormLabel>
                      <FormInput
                        id={`${formId}-fieldOemPartNumber`}
                        type="text"
                        value={formData.oemPartNumber}
                        onChange={(e) => setFormData({ ...formData, oemPartNumber: e.target.value })}
                        placeholder={t('items.oemPlaceholder')}
                      />
                    </div>
                    <div className="md:col-span-2">
                      <FormLabel htmlFor={`${formId}-fieldAlternatePartNumbers`}>{t('items.fieldAlternatePartNumbers')}</FormLabel>
                      <FormInput
                        id={`${formId}-fieldAlternatePartNumbers`}
                        type="text"
                        value={formData.alternatePartNumbers}
                        onChange={(e) => setFormData({ ...formData, alternatePartNumbers: e.target.value })}
                        placeholder={t('items.alternatePlaceholder')}
                      />
                    </div>
                  </div>
                )}

                {/* Options */}
                <div className="flex flex-wrap gap-6 pt-4 border-t">
                  {/* Salon station 4.2: a service is never stock-tracked, so the
                      stock options are not offered for it. */}
                  {formData.kind === 'product' && (
                  <>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!formData.trackStock}
                      onChange={(e) => setFormData({ ...formData, trackStock: !e.target.checked })}
                      className="w-4 h-4 rounded border-pp-border text-pp-primary focus:ring-pp-ring"
                      disabled={editItem !== null}
                    />
                    <span className="text-sm font-medium">
                      <Package size={16} className="inline me-1" />
                      {t('items.optionNonInventory')}
                    </span>
                  </label>
                  {formData.trackStock && (
                    <>
                      <label className={`flex items-center gap-2 ${editItem !== null ? 'opacity-60' : 'cursor-pointer'}`}>
                        <input
                          type="checkbox"
                          checked={formData.trackBatches}
                          onChange={(e) => setFormData({ ...formData, trackBatches: e.target.checked })}
                          className="w-4 h-4 rounded border-pp-border text-pp-primary focus:ring-pp-ring"
                          disabled={editItem !== null}
                        />
                        <span className="text-sm font-medium">
                          {t('items.optionTrackBatches')}
                        </span>
                      </label>
                      <label className={`flex items-center gap-2 ${editItem !== null ? 'opacity-60' : 'cursor-pointer'}`}>
                        <input
                          type="checkbox"
                          checked={formData.trackSerialNumbers}
                          onChange={(e) => setFormData({ ...formData, trackSerialNumbers: e.target.checked })}
                          className="w-4 h-4 rounded border-pp-border text-pp-primary focus:ring-pp-ring"
                          disabled={editItem !== null}
                        />
                        <span className="text-sm font-medium">
                          {t('items.optionTrackSerials')}
                        </span>
                      </label>
                    </>
                  )}
                  </>
                  )}
                  <label className={`flex items-center gap-2 ${editItem !== null ? 'opacity-60' : 'cursor-pointer'}`}>
                    <input
                      type="checkbox"
                      checked={formData.isGiftCard}
                      onChange={(e) => setFormData({ ...formData, isGiftCard: e.target.checked })}
                      className="w-4 h-4 rounded border-pp-border text-pp-primary focus:ring-pp-ring"
                      disabled={editItem !== null}
                    />
                    <span className="text-sm font-medium">
                      {t('items.optionGiftCard')}
                    </span>
                  </label>
                </div>

                {/* Image Upload */}
                <div className="pt-4 border-t">
                  <FormLabel htmlFor={`${formId}-image`}>{t('items.productImage')}</FormLabel>
                  <div className="flex flex-col sm:flex-row items-start gap-4 mt-1">
                    {/* Preview */}
                    <div className="flex-shrink-0 w-24 h-24 border-2 border-dashed border-pp-border rounded-lg flex items-center justify-center bg-pp-surface-2 overflow-hidden">
                      {(imagePreview || formData.imageUrl) ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={imagePreview || formData.imageUrl}
                          alt={t('items.imageAlt')}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <ImageIcon size={28} className="text-pp-fg-muted" />
                      )}
                    </div>
                    {/* Controls */}
                    <div className="flex-1 min-w-0">
                      <div
                        className="border-2 border-dashed border-pp-border rounded-lg p-3 text-center cursor-pointer hover:border-pp-border-strong transition-colors"
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={handleImageDrop}
                        onClick={() => imageInputRef.current?.click()}
                      >
                        <Upload size={20} className="mx-auto mb-1 text-pp-fg-muted" />
                        <p className="text-xs text-pp-fg-soft">
                          {t('items.imageDropHint')}
                        </p>
                        <p className="text-xs text-pp-fg-muted mt-0.5">{tUi('logoUpload.dropzoneFormats', { maxSizeMB: 5 })}</p>
                        <input
                          ref={imageInputRef}
                          id={`${formId}-image`}
                          type="file"
                          accept="image/png,image/jpeg,image/jpg,image/webp"
                          className="hidden"
                          onChange={(e) => handleImageSelect(e.target.files)}
                        />
                      </div>
                      <div className="flex items-center gap-2 mt-2">
                        {imageFile && (
                          <span className="text-xs text-pp-primary truncate">
                            {imageFile.name}
                          </span>
                        )}
                        {imageFile && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => { setImageFile(null); setImagePreview(null) }}
                            className="h-auto min-h-[44px] xl:min-h-0 px-2 py-1 text-xs text-pp-danger hover:text-pp-danger hover:bg-pp-danger-soft dark:hover:bg-pp-danger-soft dark:hover:text-pp-danger"
                          >
                            <X size={12} /> {t('items.imageClear')}
                          </Button>
                        )}
                        {!imageFile && formData.imageUrl && editItem && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => removeItemImage(editItem.id)}
                            disabled={imageUploading}
                            className="h-auto min-h-[44px] xl:min-h-0 px-2 py-1 text-xs text-pp-danger hover:text-pp-danger hover:bg-pp-danger-soft dark:hover:bg-pp-danger-soft dark:hover:text-pp-danger"
                          >
                            {imageUploading ? <Loader2 size={12} className="animate-spin" /> : <X size={12} />}
                            {t('items.imageRemove')}
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Pricing Tab */}
            {activeTab === 'pricing' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <FormLabel htmlFor={`${formId}-fieldCostPrice`}>{t('items.fieldCostPrice')}</FormLabel>
                  <FormInput
                    id={`${formId}-fieldCostPrice`}
                    type="number"
                    step={moneyInputStep(currency)}
                    value={formData.costPrice}
                    onChange={(e) => setFormData({ ...formData, costPrice: e.target.value })}
                    disabled={editItem !== null}
                  />
                </div>
                <div>
                  <FormLabel htmlFor={`${formId}-fieldSellingPrice`} required>{t('items.fieldSellingPrice')}</FormLabel>
                  <FormInput
                    id={`${formId}-fieldSellingPrice`}
                    type="number"
                    step={moneyInputStep(currency)}
                    value={formData.sellingPrice}
                    onChange={(e) => setFormData({ ...formData, sellingPrice: e.target.value })}
                    required
                  />
                </div>
                {formData.costPrice && formData.sellingPrice && (
                  <div className="md:col-span-2 p-3 bg-pp-surface-2 rounded">
                    <div className="flex justify-between text-sm">
                      <span className="text-pp-fg-muted">{t('items.margin')}</span>
                      <span className="font-medium">
                        {parseFloat(formData.sellingPrice) > 0
                          ? formatting.formatPercent((parseFloat(formData.sellingPrice) - parseFloat(formData.costPrice)) / parseFloat(formData.sellingPrice), { ratio: true, minimumFractionDigits: 1, maximumFractionDigits: 1 })
                          : formatting.formatPercent(0, { minimumFractionDigits: 1 })}
                      </span>
                    </div>
                    <div className="flex justify-between text-sm mt-1">
                      <span className="text-pp-fg-muted">{t('items.markup')}</span>
                      <span className="font-medium">
                        {parseFloat(formData.costPrice) > 0
                          ? formatting.formatPercent((parseFloat(formData.sellingPrice) - parseFloat(formData.costPrice)) / parseFloat(formData.costPrice), { ratio: true, minimumFractionDigits: 1, maximumFractionDigits: 1 })
                          : '–'}
                      </span>
                    </div>
                  </div>
                )}
                <div className="md:col-span-2">
                  <FormLabel htmlFor={`${formId}-fieldTaxTemplate`}>{t('items.fieldTaxTemplate')}</FormLabel>
                  <FormSelect
                    id={`${formId}-fieldTaxTemplate`}
                    value={formData.taxTemplateId}
                    onChange={(e) => setFormData({ ...formData, taxTemplateId: e.target.value })}
                  >
                    <option value="">{t('items.taxTemplateDefault')}</option>
                    {taxTemplates.map((tt) => (
                      <option key={tt.id} value={tt.id}>{tt.name}</option>
                    ))}
                  </FormSelect>
                  <p className="text-xs text-pp-fg-muted mt-1">
                    {t('items.taxTemplateHint')}
                  </p>
                </div>
              </div>
            )}

            {/* Inventory Tab */}
            {activeTab === 'inventory' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <FormLabel htmlFor={`${formId}-fieldUnit`}>{t('items.fieldUnit')}</FormLabel>
                    <FormSelect
                      id={`${formId}-fieldUnit`}
                      value={formData.unit}
                      onChange={(e) => setFormData({ ...formData, unit: e.target.value })}
                    >
                      <option value="pcs">{t('items.unitPieces')}</option>
                      <option value="kg">{t('items.unitKilograms')}</option>
                      <option value="g">{t('items.unitGrams')}</option>
                      <option value="l">{t('items.unitLiters')}</option>
                      <option value="ml">{t('items.unitMilliliters')}</option>
                      <option value="m">{t('items.unitMeters')}</option>
                      <option value="box">{t('items.unitBox')}</option>
                      <option value="pack">{t('items.unitPack')}</option>
                      {formData.unit === 'doz' && <option value="doz">{t('items.unitDozen')}</option>}
                    </FormSelect>
                  </div>
                </div>
                <div className="p-3 bg-pp-info-soft rounded text-sm text-pp-primary">
                  {t('items.stockPerWarehouseHint')}
                </div>
              </div>
            )}

            {/* Supplier Tab */}
            {activeTab === 'supplier' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <FormLabel htmlFor={`${formId}-fieldSupplier`}>{t('items.fieldSupplier')}</FormLabel>
                  <AsyncCreatableSelect
                    inputId={`${formId}-fieldSupplier`}
                    fetchOptions={searchSuppliers}
                    cacheKey="item-form-suppliers"
                    value={formData.supplierId}
                    onChange={(value, option) => {
                      setSelectedSupplier(option)
                      setFormData(prev => ({ ...prev, supplierId: value }))
                    }}
                    onCreateNew={(name) => {
                      setPendingSupplierName(name)
                      setShowSupplierModal(true)
                    }}
                    placeholder={t('items.selectSupplier')}
                    createLabel={t('items.addSupplier')}
                    selectedOption={selectedSupplier}
                  />
                </div>
                <div>
                  <FormLabel htmlFor={`${formId}-fieldSupplierPartNumber`}>{t('items.fieldSupplierPartNumber')}</FormLabel>
                  <FormInput
                    id={`${formId}-fieldSupplierPartNumber`}
                    type="text"
                    value={formData.supplierPartNumber}
                    onChange={(e) => setFormData({ ...formData, supplierPartNumber: e.target.value })}
                  />
                </div>
                <div>
                  <FormLabel htmlFor={`${formId}-fieldLeadTime`}>{t('items.fieldLeadTime')}</FormLabel>
                  <FormInput
                    id={`${formId}-fieldLeadTime`}
                    type="number"
                    value={formData.leadTimeDays}
                    onChange={(e) => setFormData({ ...formData, leadTimeDays: e.target.value })}
                  />
                </div>
              </div>
            )}

            {/* Physical Tab */}
            {activeTab === 'physical' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <FormLabel htmlFor={`${formId}-fieldWeight`}>{t('items.fieldWeight')}</FormLabel>
                  <FormInput
                    id={`${formId}-fieldWeight`}
                    type="number"
                    step="0.001"
                    value={formData.weight}
                    onChange={(e) => setFormData({ ...formData, weight: e.target.value })}
                  />
                </div>
                <div>
                  <FormLabel htmlFor={`${formId}-fieldDimensions`}>{t('items.fieldDimensions')}</FormLabel>
                  <FormInput
                    id={`${formId}-fieldDimensions`}
                    type="text"
                    value={formData.dimensions}
                    onChange={(e) => setFormData({ ...formData, dimensions: e.target.value })}
                    placeholder={t('items.dimensionsPlaceholder')}
                  />
                </div>
              </div>
            )}

            {/* Dietary Tab (Restaurant) */}
            {activeTab === 'dietary' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <FormLabel htmlFor={`${formId}-fieldPreparationTime`}>{t('items.fieldPreparationTime')}</FormLabel>
                    <FormInput
                      id={`${formId}-fieldPreparationTime`}
                      type="number"
                      value={formData.preparationTime}
                      onChange={(e) => setFormData({ ...formData, preparationTime: e.target.value })}
                      placeholder={t('items.exampleFifteen')}
                    />
                  </div>
                  <div>
                    <FormLabel htmlFor={`${formId}-fieldCalories`}>{t('items.fieldCalories')}</FormLabel>
                    <FormInput
                      id={`${formId}-fieldCalories`}
                      type="number"
                      value={formData.calories}
                      onChange={(e) => setFormData({ ...formData, calories: e.target.value })}
                      placeholder={t('items.caloriesPlaceholder')}
                    />
                  </div>
                  <div>
                    <FormLabel htmlFor={`${formId}-fieldSpiceLevel`}>{t('items.fieldSpiceLevel')}</FormLabel>
                    <FormSelect
                      id={`${formId}-fieldSpiceLevel`}
                      value={formData.spiceLevel}
                      onChange={(e) => setFormData({ ...formData, spiceLevel: e.target.value })}
                    >
                      <option value="">{t('items.spiceNone')}</option>
                      <option value="mild">{t('items.spiceMild')}</option>
                      <option value="medium">{t('items.spiceMedium')}</option>
                      <option value="hot">{t('items.spiceHot')}</option>
                      <option value="extra_hot">{t('items.spiceExtraHot')}</option>
                    </FormSelect>
                  </div>
                </div>
                <div>
                  <FormLabel htmlFor={`${formId}-fieldAllergens`}>{t('items.fieldAllergens')}</FormLabel>
                  <FormInput
                    id={`${formId}-fieldAllergens`}
                    type="text"
                    value={formData.allergens}
                    onChange={(e) => setFormData({ ...formData, allergens: e.target.value })}
                    placeholder={t('items.allergensPlaceholder')}
                  />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <FormLabel htmlFor={`${formId}-fieldAvailableFrom`}>{t('items.fieldAvailableFrom')}</FormLabel>
                    <FormInput
                      id={`${formId}-fieldAvailableFrom`}
                      type="time"
                      value={formData.availableFrom}
                      onChange={(e) => setFormData({ ...formData, availableFrom: e.target.value })}
                    />
                  </div>
                  <div>
                    <FormLabel htmlFor={`${formId}-fieldAvailableTo`}>{t('items.fieldAvailableTo')}</FormLabel>
                    <FormInput
                      id={`${formId}-fieldAvailableTo`}
                      type="time"
                      value={formData.availableTo}
                      onChange={(e) => setFormData({ ...formData, availableTo: e.target.value })}
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-6 pt-4 border-t">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formData.isVegetarian}
                      onChange={(e) => setFormData({ ...formData, isVegetarian: e.target.checked })}
                      className="w-4 h-4 rounded border-pp-border text-pp-success focus:ring-pp-ring"
                    />
                    <span className="text-sm font-medium">{t('items.optionVegetarian')}</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formData.isVegan}
                      onChange={(e) => setFormData({ ...formData, isVegan: e.target.checked })}
                      className="w-4 h-4 rounded border-pp-border text-pp-success focus:ring-pp-ring"
                    />
                    <span className="text-sm font-medium">{t('items.optionVegan')}</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formData.isGlutenFree}
                      onChange={(e) => setFormData({ ...formData, isGlutenFree: e.target.checked })}
                      className="w-4 h-4 rounded border-pp-border text-pp-success focus:ring-pp-ring"
                    />
                    <span className="text-sm font-medium">{t('items.optionGlutenFree')}</span>
                  </label>
                </div>
              </div>
            )}

            {/* Freshness Tab (Supermarket) */}
            {activeTab === 'freshness' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <FormLabel htmlFor={`${formId}-fieldPluCode-2`}>{t('items.fieldPluCode')}</FormLabel>
                  <FormInput
                    id={`${formId}-fieldPluCode-2`}
                    type="text"
                    value={formData.pluCode}
                    onChange={(e) => setFormData({ ...formData, pluCode: e.target.value })}
                    placeholder={t('items.pluPlaceholder')}
                  />
                </div>
                <div>
                  <FormLabel htmlFor={`${formId}-fieldShelfLife`}>{t('items.fieldShelfLife')}</FormLabel>
                  <FormInput
                    id={`${formId}-fieldShelfLife`}
                    type="number"
                    value={formData.shelfLifeDays}
                    onChange={(e) => setFormData({ ...formData, shelfLifeDays: e.target.value })}
                  />
                </div>
                <div>
                  <FormLabel htmlFor={`${formId}-fieldStorageTemperature`}>{t('items.fieldStorageTemperature')}</FormLabel>
                  <FormSelect
                    id={`${formId}-fieldStorageTemperature`}
                    value={formData.storageTemp}
                    onChange={(e) => setFormData({ ...formData, storageTemp: e.target.value })}
                  >
                    <option value="">{tUi('select.selectPlaceholder')}</option>
                    <option value="ambient">{t('items.storageAmbient')}</option>
                    <option value="chilled">{t('items.storageChilled')}</option>
                    <option value="frozen">{t('items.storageFrozen')}</option>
                  </FormSelect>
                </div>
                <div>
                  <FormLabel htmlFor={`${formId}-fieldExpiryDate`}>{t('items.fieldExpiryDate')}</FormLabel>
                  <FormInput
                    id={`${formId}-fieldExpiryDate`}
                    type="date"
                    value={formData.expiryDate}
                    onChange={(e) => setFormData({ ...formData, expiryDate: e.target.value })}
                  />
                </div>
              </div>
            )}

            {/* Fits Tab (Auto Service / Dealership) */}
            {activeTab === 'fits' && (
              <div className="space-y-4">
                {!editItem ? (
                  <div className="p-4 bg-pp-info-soft rounded text-sm text-pp-primary">
                    {t('items.saveItemFirst')}
                  </div>
                ) : (
                  <>
                    {/* Existing entries */}
                    {compatLoading ? (
                      <div className="flex items-center gap-2 text-sm text-pp-fg-muted py-4">
                        <Loader2 size={16} className="animate-spin" /> {tUi('loading.default')}
                      </div>
                    ) : compatEntries.length === 0 && !showAddCompat ? (
                      <div className="p-4 text-center text-sm text-pp-fg-muted">
                        {t('items.noCompatibleModels')}
                      </div>
                    ) : (
                      <div className="border border-pp-border rounded overflow-x-auto">
                        <table className="w-full text-xs md:text-sm">
                          <thead className="bg-pp-surface-2">
                            <tr>
                              <th className="px-3 py-2 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('items.fieldMake')}</th>
                              <th className="px-3 py-2 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('items.fieldModel')}</th>
                              <th className="px-3 py-2 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('items.fieldYears')}</th>
                              <th className="px-3 py-2 w-10"></th>
                            </tr>
                          </thead>
                          <tbody>
                            {compatEntries.map(entry => (
                              <tr key={entry.id} className="border-t border-pp-border">
                                <td className="px-3 py-2 text-pp-fg">{entry.makeName || '—'}</td>
                                <td className="px-3 py-2 text-pp-fg-soft">{entry.modelName || t('items.allModels')}</td>
                                <td className="px-3 py-2 text-pp-fg-muted">
                                  {entry.yearFrom || entry.yearTo
                                    ? `${entry.yearFrom || '—'} – ${entry.yearTo || '—'}`
                                    : t('items.allYears')}
                                </td>
                                <td className="px-3 py-2">
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    onClick={async () => {
                                      try {
                                        const res = await fetch(`/api/items/${editItem.id}/compatibility?compatId=${entry.id}`, { method: 'DELETE' })
                                        if (res.ok) {
                                          setCompatEntries(prev => prev.filter(e => e.id !== entry.id))
                                        } else {
                                          toast.error(t('items.removeFailed'))
                                        }
                                      } catch {
                                        toast.error(t('items.removeFailed'))
                                      }
                                    }}
                                    className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 text-pp-danger hover:text-pp-danger hover:bg-pp-danger-soft p-1 dark:hover:bg-pp-danger-soft dark:hover:text-pp-danger"
                                    title={tUi('badge.remove')}
                                    aria-label={tUi('badge.remove')}
                                  >
                                    <X size={14} />
                                  </Button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {/* Add form */}
                    {showAddCompat ? (
                      <div className="p-3 border border-pp-primary rounded bg-pp-info-soft/50 space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <FormLabel htmlFor={`${formId}-fieldMake`}>{t('items.fieldMake')}</FormLabel>
                            <CreatableSelect
                              inputId={`${formId}-fieldMake`}
                              options={compatMakes.map(m => ({ value: m.id, label: m.name }))}
                              value={compatForm.makeId}
                              onChange={(value) => {
                                setCompatForm(prev => ({ ...prev, makeId: value, modelId: '' }))
                                setCompatModels([])
                                if (value) fetchModels(value)
                              }}
                              onCreateNew={(name) => {
                                setPendingMakeName(name)
                                setShowMakeModal(true)
                              }}
                              placeholder={t('items.selectMake')}
                              createLabel={t('items.addMake')}
                            />
                          </div>
                          <div>
                            <FormLabel htmlFor={`${formId}-fieldModel`}>{t('items.fieldModel')}</FormLabel>
                            <CreatableSelect
                              inputId={`${formId}-fieldModel`}
                              options={compatModels.map(m => ({ value: m.id, label: m.name }))}
                              value={compatForm.modelId}
                              onChange={(value) => setCompatForm(prev => ({ ...prev, modelId: value }))}
                              onCreateNew={(name) => {
                                setPendingModelName(name)
                                setShowModelModal(true)
                              }}
                              placeholder={compatForm.makeId ? t('items.selectModel') : t('items.selectMakeFirst')}
                              createLabel={t('items.addModel')}
                              disabled={!compatForm.makeId}
                            />
                          </div>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <FormLabel htmlFor={`${formId}-fieldYearFrom`}>{t('items.fieldYearFrom')}</FormLabel>
                            <FormInput
                              id={`${formId}-fieldYearFrom`}
                              type="number"
                              value={compatForm.yearFrom}
                              onChange={(e) => setCompatForm(prev => ({ ...prev, yearFrom: e.target.value }))}
                              placeholder={t('items.exampleYear')}
                              min={1900}
                              max={2100}
                            />
                          </div>
                          <div>
                            <FormLabel htmlFor={`${formId}-fieldYearTo`}>{t('items.fieldYearTo')}</FormLabel>
                            <FormInput
                              id={`${formId}-fieldYearTo`}
                              type="number"
                              value={compatForm.yearTo}
                              onChange={(e) => setCompatForm(prev => ({ ...prev, yearTo: e.target.value }))}
                              placeholder={t('items.exampleYear')}
                              min={1900}
                              max={2100}
                            />
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2 pt-1">
                          <Button
                            type="button"
                            disabled={!compatForm.makeId || compatSaving}
                            onClick={async () => {
                              setCompatSaving(true)
                              try {
                                const body: Record<string, unknown> = { makeId: compatForm.makeId }
                                if (compatForm.modelId) body.modelId = compatForm.modelId
                                if (compatForm.yearFrom) body.yearFrom = parseInt(compatForm.yearFrom)
                                if (compatForm.yearTo) body.yearTo = parseInt(compatForm.yearTo)

                                const res = await fetch(`/api/items/${editItem.id}/compatibility`, {
                                  method: 'POST',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify(body),
                                })
                                if (res.ok) {
                                  await fetchCompatibility(editItem.id)
                                  setCompatForm({ makeId: '', modelId: '', yearFrom: '', yearTo: '' })
                                  setCompatModels([])
                                  setShowAddCompat(false)
                                  toast.success(t('items.compatibleModelAdded'))
                                } else {
                                  const data = await res.json()
                                  toast.error(data.error || t('items.addFailed'))
                                }
                              } catch {
                                toast.error(t('items.addCompatibleFailed'))
                              } finally {
                                setCompatSaving(false)
                              }
                            }}
                            className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
                          >
                            {compatSaving ? t('items.adding') : t('items.addAction')}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={() => {
                              setShowAddCompat(false)
                              setCompatForm({ makeId: '', modelId: '', yearFrom: '', yearTo: '' })
                              setCompatModels([])
                            }}
                            className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm text-pp-fg-soft hover:text-pp-fg hover:bg-pp-surface-2 dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg"
                          >
                            {tCommon('cancel')}
                          </Button>
                        </div>
                      </div>
                    ) : editItem && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          setShowAddCompat(true)
                          if (compatMakes.length === 0) fetchMakes()
                        }}
                        className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm text-pp-primary border-pp-primary bg-pp-surface hover:bg-pp-info-soft dark:bg-transparent dark:text-pp-primary dark:border-pp-primary dark:hover:bg-pp-info-soft active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
                      >
                        <Plus size={14} /> {t('items.addCompatibleModel')}
                      </Button>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Supplier Pricing / Cost History Tab */}
            {activeTab === 'cost_tracking' && editItem && (
              <div className="space-y-6">
                {/* Supplier Costs Table */}
                <div>
                  <h4 className="text-sm font-semibold text-pp-fg-soft mb-2">{t('items.supplierCosts')}</h4>
                  {supplierCostsLoading ? (
                    <div className="flex items-center justify-center py-6 text-pp-fg-muted"><Loader2 size={20} className="animate-spin me-2" /> {tUi('loading.default')}</div>
                  ) : supplierCosts.length === 0 ? (
                    <p className="text-sm text-pp-fg-muted py-4 text-center">{t('items.noPurchaseRecords')}</p>
                  ) : (
                    <div className="border rounded-lg overflow-x-auto">
                      <table className="w-full text-xs md:text-sm">
                        <thead className="bg-pp-surface-2">
                          <tr>
                            <th className="text-start px-3 py-2 text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('items.columnSupplier')}</th>
                            <th className="text-end px-3 py-2 text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('items.lastCost')}</th>
                            <th className="text-end px-3 py-2 text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('items.totalQty')}</th>
                            <th className="text-start px-3 py-2 text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('items.lastPurchase')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {supplierCosts.map((sc) => (
                            <tr key={sc.id} className="hover:bg-pp-surface-2">
                              <td className="px-3 py-2 text-pp-fg">{sc.supplierName}</td>
                              <td className="px-3 py-2 text-end font-mono text-pp-fg">{formatting.formatMoney(sc.lastCostPrice, { currency, symbol: true })}</td>
                              <td className="px-3 py-2 text-end text-pp-fg-soft">{formatting.formatQuantity(sc.totalPurchasedQty, { maximumFractionDigits: 0 })}</td>
                              <td className="px-3 py-2 text-pp-fg-soft">
                                {sc.lastPurchaseDate ? formatting.formatCivilDate(sc.lastPurchaseDate) : '-'}
                                {sc.lastPurchaseNo && <span className="ms-1 text-xs text-pp-fg-muted">(<bdi dir="ltr">{sc.lastPurchaseNo}</bdi>)</span>}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Cost History Timeline */}
                <div>
                  <h4 className="text-sm font-semibold text-pp-fg-soft mb-2">{t('items.costHistory')}</h4>
                  {costHistoryLoading ? (
                    <div className="flex items-center justify-center py-6 text-pp-fg-muted"><Loader2 size={20} className="animate-spin me-2" /> {tUi('loading.default')}</div>
                  ) : costHistory.length === 0 ? (
                    <p className="text-sm text-pp-fg-muted py-4 text-center">{t('items.noCostChanges')}</p>
                  ) : (
                    <div className="border rounded-lg overflow-hidden">
                      <div className="overflow-x-auto">
                      <table className="w-full text-xs md:text-sm">
                        <thead className="bg-pp-surface-2">
                          <tr>
                            <th className="text-start px-3 py-2 text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('items.columnDate')}</th>
                            <th className="text-start px-3 py-2 text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('items.columnSource')}</th>
                            <th className="text-start px-3 py-2 text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('items.columnSupplier')}</th>
                            <th className="text-end px-3 py-2 text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('items.columnPriceChange')}</th>
                            <th className="text-end px-3 py-2 text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('items.columnQty')}</th>
                            <th className="text-start px-3 py-2 text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('items.columnReference')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {costHistory.map((ch) => (
                            <tr key={ch.id} className="hover:bg-pp-surface-2">
                              <td className="px-3 py-2 text-pp-fg-soft whitespace-nowrap">{formatting.formatCivilDate(ch.createdAt)}</td>
                              <td className="px-3 py-2">
                                <span className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${
                                  ch.source === 'purchase' ? 'bg-pp-success-soft text-pp-success' :
                                  ch.source === 'purchase_cancellation' ? 'bg-pp-danger-soft text-pp-danger' :
                                  ch.source === 'manual_adjustment' ? 'bg-pp-info-soft text-pp-primary' :
                                  'bg-pp-warning-soft text-pp-warning'
                                }`}>
                                  {costSourceLabel(ch.source)}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-pp-fg-soft">{ch.supplierName || '-'}</td>
                              <td className="px-3 py-2 text-end font-mono whitespace-nowrap">
                                <span className="text-pp-fg-muted">{formatting.formatMoney(ch.previousCostPrice, { currency, symbol: true })}</span>
                                <ArrowRight size={12} className="inline mx-1 text-pp-fg-muted rtl:-scale-x-100" />
                                <span className="text-pp-fg">{formatting.formatMoney(ch.newCostPrice, { currency, symbol: true })}</span>
                              </td>
                              <td className="px-3 py-2 text-end text-pp-fg-soft">{ch.quantity ? formatting.formatQuantity(ch.quantity, { maximumFractionDigits: 0 }) : '-'}</td>
                              <td className="px-3 py-2 text-pp-fg-soft">{ch.referenceNo ? <bdi dir="ltr">{ch.referenceNo}</bdi> : '-'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      </div>
                      {costHistoryTotal > costHistoryPageSize && (
                        <Pagination
                          page={costHistoryPage}
                          pageSize={costHistoryPageSize}
                          total={costHistoryTotal}
                          totalPages={Math.ceil(costHistoryTotal / costHistoryPageSize)}
                          onPageChange={setCostHistoryPage}
                          onPageSizeChange={() => {}}
                          className="border-t px-3"
                        />
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

          </div>

          {/* AI Smart Warnings */}
          {(priceWarnings.warnings.length > 0 || priceWarnings.loading) && (
            <div className="pt-4 mt-4 border-t">
              <SmartWarningBanner
                warnings={priceWarnings.warnings}
                loading={priceWarnings.loading}
                onProceed={() => {
                  setWarningBypassed(true)
                  priceWarnings.clearWarnings()
                  // Re-trigger submit
                  const form = document.querySelector<HTMLFormElement>('#item-form')
                  form?.requestSubmit()
                }}
                onCancel={() => priceWarnings.clearWarnings()}
                processing={saving}
                proceedText={t('items.saveAnyway')}
                cancelText={tCommon('cancel')}
              />
            </div>
          )}

          {/* Footer */}
          {priceWarnings.warnings.length === 0 && (
          <div className="flex flex-wrap justify-end gap-2 pt-4 mt-4 border-t">
            <Button
              type="button"
              variant="outline"
              onClick={handleClose}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
            >
              {tCommon('cancel')}
            </Button>
            <Button
              type="submit"
              disabled={saving}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {saving ? t('items.saving') : editItem ? t('items.updateItem', { item: itemTerm }) : t('items.createItem', { item: itemTerm })}
            </Button>
          </div>
          )}
        </form>
      </Modal>

      <CategoryModal
        isOpen={showCategoryModal}
        onClose={() => {
          setShowCategoryModal(false)
          setPendingCategoryName('')
        }}
        onCreated={(category) => {
          setCategories([...categories, category])
          setFormData({ ...formData, categoryId: category.id })
        }}
        initialName={pendingCategoryName}
      />

      <SupplierModal
        isOpen={showSupplierModal}
        onClose={() => {
          setShowSupplierModal(false)
          setPendingSupplierName('')
        }}
        onCreated={(supplier) => {
          setSelectedSupplier({ value: supplier.id, label: supplier.name })
          setFormData(prev => ({ ...prev, supplierId: supplier.id }))
        }}
        initialName={pendingSupplierName}
      />

      <VehicleMakeModal
        isOpen={showMakeModal}
        onClose={() => {
          setShowMakeModal(false)
          setPendingMakeName('')
        }}
        onCreated={(make) => {
          setCompatMakes(prev => [...prev, make])
          setCompatForm(prev => ({ ...prev, makeId: make.id, modelId: '' }))
          setCompatModels([])
          fetchModels(make.id)
        }}
        initialName={pendingMakeName}
      />

      <VehicleModelModal
        isOpen={showModelModal}
        onClose={() => {
          setShowModelModal(false)
          setPendingModelName('')
        }}
        onCreated={(model) => {
          setCompatModels(prev => [...prev, model])
          setCompatForm(prev => ({ ...prev, modelId: model.id }))
        }}
        initialName={pendingModelName}
        makes={compatMakes}
        selectedMakeId={compatForm.makeId}
      />
    </>
  )
}
