'use client'

import { useState, useEffect, useCallback } from 'react'
import {OrderReceipt} from '@/components/restaurant/OrderReceipt'
import {BillSplitPanel} from '@/components/pos/BillSplitPanel'
import {displayShare,type ReceiptShares,type ReceiptShareLine} from '@/components/pos/split-payment'
import { useTranslations } from 'next-intl'
import { useFormatting } from '@/hooks/useFormatting'
import { useResolvedPermission } from '@/hooks/usePermission'
import { DocumentReturnModal } from '@/components/uom/DocumentReturnModal'
import { compareMoney, moneyInputStep, mulMoney, roundMoney, subMoney, sumMoney } from '@/lib/money'
import { displayMoney, moneyText, toAmountText } from '@/lib/utils/money-values'
import {
  aggregateTaxBreakdownForCurrency,
  calculateItemTaxForCurrency,
  type ResolvedTaxTemplate,
  type TaxBreakdownItem,
} from '@/lib/utils/tax-template'
import { computePosTotal } from '@/lib/pos/cart-money'
import Link from 'next/link'
import { useRouter, useParams } from 'next/navigation'
import {
  ChevronRight, Plus, Package, X, Ban,
  ChevronDown, ChevronUp, CreditCard, RotateCcw, ExternalLink, Info, Printer
} from 'lucide-react'
import { useRealtimeData } from '@/hooks'
import { CancellationReasonModal, ItemModal, CustomerFormModal } from '@/components/modals'
import { ConfirmDialog } from '@/components/ui/dialog'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'

import { useCompany } from '@/components/providers/CompanyContextProvider'
import { formatItemLabel, buildItemSearchOption, type SearchableItem } from '@/lib/utils/item-display'
import { sortPerformersForDisplay } from '@/lib/sales/performers'
import { labelWithValue } from '@/lib/utils/label'
import { LinkField, LinkFieldOption } from '@/components/ui/link-field'
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip'
import { builtinReasonKey, salesInvoiceReasonKey } from '@/components/modals/cancellation-reasons'
import { DocumentCommentsAndActivity } from '@/components/ui/document-comments'
import { Button } from '@/components/ui/button'
import { PrintPreview, ReceiptTemplate } from '@/components/print'
import { returnReceiptSummary, serviceChargePresentation } from '@/lib/sales/presentation-total'

/**
 * The reason the server writes for a return: the number of the invoice of the
 * return, and the sentence that says it answers an invoice.
 */
const RETURN_REASON_PATTERN = /^Return (\S+)( against original sale)?$/

interface SaleItemData extends ReceiptShareLine {
  id: string
  itemId: string | null
  itemName: string
  quantity: string
  unitPrice: string
  discount: string
  taxAmount: string
  taxRate: string
  total: string
  item?: { name: string; sku?: string; barcode?: string; oemPartNumber?: string; pluCode?: string } | null
  // Station 4.3: the people who served the line, with their share. The
  // answer of the API carries the person and the share only.
  performers?: Array<{ userId: string; shareBps: number; user?: { id: string; fullName: string } | null }> | null
}

interface PaymentData {
  id: string
  amount: string
  method: string
  reference: string | null
  receivedBy: string | null
  createdAt: string
  voidedAt?: string | null
}

interface SaleData {
  restaurantBillPartId?:string|null
  restaurantOrderType?: string | null
  restaurantPartNo?:number|null
  restaurantPartCount?:number|null
  restaurantOrderId?:string|null
  restaurantReceiptEvidence?:ReceiptShares|null
  restaurantDeliveryFee?: string
  serviceAmount?: string | null
  serviceRateBps?: number | null
  id: string
  invoiceNo: string
  branchTimeZone?: string | null
  salesOrderId: string | null
  customerId: string | null
  customerName: string | null
  warehouseId: string
  costCenterId: string | null
  subtotal: string
  discountAmount: string
  taxAmount: string
  total: string
  paidAmount: string
  paymentMethod: string
  /** The cash the cashier handed over (station 3.4, decision D2). */
  cashTendered: string | null
  /** The change the cashier gave back. */
  changeAmount: string | null
  status: string
  notes: string | null
  voidReason: string | null
  voidedAt: string | null
  isReturn: boolean
  createdAt: string
  updatedAt: string
  customer: { id: string; name: string; balance?: string; phone?: string | null; email?: string | null } | null
  user: { fullName: string } | null
  items: SaleItemData[]
  payments: PaymentData[]
  /** The returns that are posted against the sale (station 3.4, decision D5). */
  returnAgainst?:string|null
  returns?: { id: string; total: string;invoiceNo?:string }[]
  /**
   * Station 1.9c.ii (review round 2) and station QA (shift prefill): what the
   * server answered on the money of the sale. The screen takes the amount
   * that is still due from the latest answer of the detail (a realtime
   * refresh carries a collection that happened while the screen was open) and
   * never works it out for a scoped person.
   */
  totalPaid?: string
  /** The amount that is still due, as exact decimal text. */
  balanceDue?: string
  settledOutsideScope?: boolean
  /** Whether the sale has a return that is not voided. */
  hasActiveReturn?: boolean
  scope?: { mode: string; partial?: boolean }
}

interface RefundData {
  id: string
  saleId: string
  originalSaleId: string | null
  amount: string
  method: string
  reason: string | null
  createdAt: string
  saleInvoiceNo: string | null
  originalSaleInvoiceNo: string | null
  processedByName: string | null
}

interface EditableItem {
  id: string
  itemId: string
  itemName: string
  itemSku: string | null
  itemBarcode: string | null
  itemPartNumber: string | null
  quantity: number
  unitPrice: number
  discount: number
  taxAmount: number
  taxRate: number
  /** The tax template of the item, when it carries one of its own. */
  taxTemplateId?: string | null
  total: number
  isNew?: boolean
}

interface WarehouseData {
  id: string
  name: string
}

/** A line of the invoice the cashier creates. */
interface EditableLine {
  quantity: number
  unitPrice: number
  discount: number
  taxAmount: number
  taxTemplateId?: string | null
}

/**
 * The tax of one line of the invoice, the way the route of the sale reads it.
 *
 * The route stores the tax of every line of the sale with its breakdown, so a
 * partial return of a line carries the tax of that line (review round 2,
 * P1-2). A screen that sends only the tax of the document leaves the tax of
 * the lines at zero.
 */
interface EditableLineTax {
  /** The tax of the line, at the decimals of the currency. */
  taxAmount: string
  /** The effective rate of the line, as a percentage. */
  taxRate: number
  /** The template the line was priced with. */
  taxTemplateId: string | null
  /** The tax of the line, split over the components of the template. */
  taxBreakdown: TaxBreakdownItem[] | null
}

/**
 * The totals of the invoice the cashier creates.
 *
 * Station 2.7d: the route of the sale (`src/app/api/sales/route.ts`) rounds
 * the total of every line at the decimals of the currency and adds the
 * rounded lines, then it takes the discount of the invoice off the total and
 * adds the tax. The screen computes the same numbers with the same money
 * module, so the total it sends is the total the route accepts: two lines of
 * 2.300 at 0.255 are 1.174 and not 1.173.
 *
 * The displayed subtotal is gross. The sales route receives the net line
 * subtotal and stores each discount with the line it belongs to.
 */
function invoiceTotals(lines: readonly EditableLine[], currency: string) {
  const lineTotals = lines.map((line) =>
    mulMoney(toAmountText(line.unitPrice), String(line.quantity), currency),
  )
  const subtotal = sumMoney(lineTotals, currency)
  const discount = sumMoney(
    lines.map((line) => roundMoney(toAmountText(line.discount), currency)),
    currency,
  )
  return { subtotal, discount }
}

/**
 * The tax of the invoice the cashier creates, read the way the route of the
 * sale reads it.
 *
 * The route resolves the template of every line (the template of the item,
 * else the default template of the company), computes the tax of the line at
 * the decimals of the currency and adds the exclusive part of the breakdown to
 * the total it accepts. A screen that sends a total without that tax is
 * refused with "Cart total mismatch".
 */
function invoiceTax(
  lines: readonly EditableLine[],
  templates: Map<string, ResolvedTaxTemplate>,
  defaultTemplate: ResolvedTaxTemplate | null,
  currency: string,
  taxExempt: boolean,
) {
  const lineAmounts: string[] = []
  const lineTaxes: EditableLineTax[] = []
  const breakdowns: TaxBreakdownItem[][] = []
  for (const line of lines) {
    const lineTotal = subMoney(
      mulMoney(toAmountText(line.unitPrice), String(line.quantity), currency),
      roundMoney(toAmountText(line.discount), currency),
      currency,
    )
    const template =
      (line.taxTemplateId ? templates.get(line.taxTemplateId) : undefined) ?? defaultTemplate
    const result = calculateItemTaxForCurrency(lineTotal, currency, template, taxExempt)
    // The amount of the line with its own tax: an inclusive tax is already in it.
    lineAmounts.push(toAmountText(result.totalAmount))
    if (result.breakdown.length > 0) breakdowns.push(result.breakdown)
    // The tax of the line, with its breakdown (review round 2, P1-2): the
    // route stores the tax of the line, so a partial return of the line keeps
    // the tax of the line.
    lineTaxes.push({
      taxAmount: roundMoney(toAmountText(result.totalTax), currency),
      taxRate: result.effectiveRate,
      taxTemplateId: template?.id ?? null,
      taxBreakdown: result.breakdown.length > 0 ? result.breakdown : null,
    })
  }
  const breakdown = aggregateTaxBreakdownForCurrency(breakdowns, currency)
  const tax = sumMoney(
    breakdown.map((component) => toAmountText(component.amount)),
    currency,
  )
  return { lineAmounts, lineTaxes, breakdown, tax }
}

export default function SalesInvoiceDetailPage() {
  const t = useTranslations('sales')
  const errorText = useTranslations('errors')
  const tCheckout = useTranslations('posCheckout')
  const splitText=useTranslations('pos.billSplit')
  const tReturn = useTranslations('pos.returnUnitSelector')
  const canProcessReturns = useResolvedPermission('processReturns')
  // Station 2.7d: the dates of the invoice are read through the shared
  // formatting layer.
  const formatting = useFormatting()
  const params = useParams()
  const id = params.id as string
  const router = useRouter()
  const { tenantSlug, tenantName, businessType, currency } = useCompany()
  const isCreateMode = id === 'new'
  const paymentMethodLabels: Record<string, string> = {
    cash: t('paymentMethods.cash'),
    card: t('paymentMethods.card'),
    bank_transfer: t('paymentMethods.bankTransfer'),
    credit: t('paymentMethods.credit'),
    gift_card: t('paymentMethods.giftCard'),
    online: t('paymentMethods.online'),
    knet: t('paymentMethods.knet'),
  }
  const statusConfig: Record<string, { label: string; color: string; bgColor: string; dotColor: string }> = {
    pending: { label: t('salesInvoice.statusPending'), color: 'text-pp-warning', bgColor: 'bg-pp-warning-soft border-pp-warning', dotColor: 'bg-pp-warning' },
    partial: { label: t('salesInvoice.statusPartial'), color: 'text-pp-info', bgColor: 'bg-pp-info-soft border-pp-info', dotColor: 'bg-pp-info' },
    completed: { label: t('salesInvoice.statusPaid'), color: 'text-pp-success', bgColor: 'bg-pp-success-soft border-pp-success', dotColor: 'bg-pp-success' },
    void: { label: t('salesInvoice.statusVoid'), color: 'text-pp-fg-soft', bgColor: 'bg-pp-surface-2 border-pp-border', dotColor: 'bg-pp-border-strong' },
  }

  const [sale, setSale] = useState<SaleData | null>(null)
  const [loading, setLoading] = useState(!isCreateMode)
  const [saving, setSaving] = useState(false)

  // Data
  const [warehouses, setWarehouses] = useState<WarehouseData[]>([])
  const [categories, setCategories] = useState<{ id: string; name: string }[]>([])
  const [costCenters, setCostCenters] = useState<{ id: string; name: string }[]>([])

  // Create mode state
  const [createFormData, setCreateFormData] = useState({
    customerId: '',
    customerName: '',
    warehouseId: '',
    costCenterId: '',
    notes: '',
  })
  const [editingItems, setEditingItems] = useState<EditableItem[]>([])
  // The tax templates of the company and the default one: the tax of the invoice
  // is computed with them, the way the route of the sale computes it.
  const [taxTemplatesMap, setTaxTemplatesMap] = useState<Map<string, ResolvedTaxTemplate>>(new Map())
  const [taxContextStatus, setTaxContextStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [taxRetry, setTaxRetry] = useState(0)
  const [defaultTaxTemplate, setDefaultTaxTemplate] = useState<ResolvedTaxTemplate | null>(null)
  const [customerTaxExempt, setCustomerTaxExempt] = useState(false)

  // Modals
  const [showVoidModal, setShowVoidModal] = useState(false)
  const [showReceiptPreview, setShowReceiptPreview] = useState(false)
  const [showReturnSelector, setShowReturnSelector] = useState(false)
  const [showItemModal, setShowItemModal] = useState(false)
  const [showCreateConfirm, setShowCreateConfirm] = useState(false)
  const [showCustomerModal, setShowCustomerModal] = useState(false)
  const [pendingCustomerName, setPendingCustomerName] = useState('')
  const [itemInitialName, setItemInitialName] = useState('')
  const [pendingItemRowIndex, setPendingItemRowIndex] = useState<number | null>(null)

  // Payment entries from accounting module
  const [paymentEntriesData, setPaymentEntriesData] = useState<{
    id: string
    paymentEntryId: string
    entryNumber: string
    postingDate: string
    allocatedAmount: string
    // Station 1.9c.ii (R-B7): the total of the voucher is answered to a
    // company person only; a scoped person never receives it.
    paidAmount?: string | null
    status: string
  }[]>([])

  // Station 1.9c.ii: the answer of the server says that the figures are the
  // money of the branches of the person and not the money of the company.
  const [scopePartial, setScopePartial] = useState(false)
  // Station 1.9c.ii (R-B7): the server says whether a part of the sale was
  // settled with money the person does not see. The screen never works it out
  // on its own: a return is not money that was paid.
  const [settledOutsideScope, setSettledOutsideScope] = useState(false)
  // Journal entry allocations from payment reconciliation
  const [jeAllocationsData, setJeAllocationsData] = useState<{
    id: string
    sourceJeItemId: string
    entryNumber: string
    postingDate: string
    allocatedAmount: string
  }[]>([])
  // What is paid and what is still due, as the server counts it. The server
  // owns the definition: a journal entry that was cancelled is not a payment.
  const [serverTotals, setServerTotals] = useState<{
    totalPaid: string
    balanceDue: string
  } | null>(null)
  const [processing, setProcessing] = useState(false)

  // Linked SO info
  const [linkedOrderNo, setLinkedOrderNo] = useState<string | null>(null)

  // Refunds state
  const [refundsData, setRefundsData] = useState<RefundData[]>([])

  // Collapsible sections
  const [sectionsOpen, setSectionsOpen] = useState({
    items: true,
    payments: true,
    refunds: true,
  })

  const fetchSale = useCallback(async () => {
    try {
      const res = await fetch(`/api/sales/${id}`)
      if (res.ok) {
        const data = await res.json()
        setSale({ ...data, branchTimeZone: res.headers?.get('X-PosPay-Branch-Timezone') })
        // Station 1.9c.ii (review round 2): the answer of the detail carries
        // the figures of a scoped person, so the screen takes them from here
        // as well: the answer of `/payments` may be slow or fail, and a
        // realtime refresh of the detail brings the figures of a collection
        // that happened while the screen was open.
        if (data?.scope?.partial === true) {
          setScopePartial(true)
          setSettledOutsideScope(data?.settledOutsideScope === true)
        }
        // Fetch linked SO number if applicable
        if (data.salesOrderId) {
          const soRes = await fetch(`/api/sales-orders/${data.salesOrderId}`)
          if (soRes.ok) {
            const soData = await soRes.json()
            setLinkedOrderNo(soData.orderNo)
          }
        }
      } else {
        toast.error(t('salesInvoice.failedToLoad'))
        router.push(tenantSlug ? `/c/${tenantSlug}/sales` : '/sales')
      }
    } catch (error) {
      console.error('Error fetching sale:', error)
      toast.error(t('salesInvoice.failedToLoad'))
    } finally {
      setLoading(false)
    }
  }, [id, router, tenantSlug, t])

  // Fetch refunds for this sale
  const fetchRefunds = useCallback(async () => {
    if (isCreateMode) return
    try {
      const res = await fetch(`/api/refunds?saleId=${id}`)
      if (res.ok) {
        const result = await res.json()
        setRefundsData(result.data || [])
      }
    } catch (error) {
      console.error('Error fetching refunds:', error)
    }
  }, [id, isCreateMode])

  useEffect(() => {
    if (!isCreateMode) {
      fetchRefunds()
    }
  }, [fetchRefunds, isCreateMode])

  useEffect(() => {
    async function fetchData() {
      const [warehousesRes, categoriesRes, costCentersRes] = await Promise.all([
        fetch('/api/warehouses?all=true'),
        fetch('/api/categories?all=true'),
        fetch('/api/accounting/cost-centers?all=true'),
      ])
      if (warehousesRes.ok) setWarehouses(await warehousesRes.json())
      if (categoriesRes.ok) setCategories(await categoriesRes.json())
      if (costCentersRes.ok) {
        const ccData = await costCentersRes.json()
        setCostCenters(Array.isArray(ccData) ? ccData : (ccData.data || []))
      }
    }
    void fetchData()
  }, [])

  useEffect(() => {
    if (!isCreateMode) return
    let cancelled = false
    async function loadTaxContext() {
      try {
        const res = await fetch('/api/sales/tax-context')
        if (!res.ok) throw new Error('Tax context unavailable')
        const data = await res.json()
        const list: Array<{ id: string; name: string; items: Array<{ id: string; taxName: string; rate: string; accountId: string | null; includedInPrice: boolean }> }> = data.templates
        if (!Array.isArray(list)) throw new Error('Invalid tax context')
        const map = new Map<string, ResolvedTaxTemplate>()
        for (const template of list) {
          map.set(template.id, {
            id: template.id,
            name: template.name,
            items: template.items.map((component) => ({
              taxComponentId: component.id ?? null,
              taxName: component.taxName,
              rate: Number(component.rate),
              accountId: component.accountId,
              includedInPrice: component.includedInPrice,
            })),
          })
        }
        if (cancelled) return
        setTaxTemplatesMap(map)
        setDefaultTaxTemplate(map.get(data.defaultTemplateId) ?? null)
        setTaxContextStatus('ready')
      } catch {
        if (!cancelled) setTaxContextStatus('failed')
      }
    }
    void loadTaxContext()
    return () => { cancelled = true }
  }, [isCreateMode, taxRetry])

  useRealtimeData(fetchSale, { entityType: 'sale', enabled: !isCreateMode })

  // Subscribe to sale changes for refunds refresh
  useRealtimeData(fetchRefunds, { entityType: 'sale', enabled: !isCreateMode, refreshOnMount: false })

  // Customer search
  const searchCustomers = useCallback(async (searchTerm: string): Promise<LinkFieldOption[]> => {
    const params = new URLSearchParams({ pageSize: '15' })
    if (searchTerm) params.set('search', searchTerm)
    const res = await fetch(`/api/customers?${params}`)
    if (!res.ok) return []
    const result = await res.json()
    const data = Array.isArray(result) ? result : (result.data || [])
    return data.map((c: { id: string; name: string; taxExempt?: boolean }) => ({
      value: c.id,
      label: c.name,
      // The row of the customer: the invoice is not taxed when the customer is exempt.
      data: c,
    }))
  }, [])

  // Item search
  const searchItems = useCallback(async (searchTerm: string): Promise<LinkFieldOption[]> => {
    try {
      const params = new URLSearchParams({ pageSize: '15' })
      if (searchTerm) params.set('search', searchTerm)
      const whId = createFormData.warehouseId || sale?.warehouseId
      if (whId) params.set('warehouseId', whId)
      const res = await fetch(`/api/items?${params}`)
      if (!res.ok) return []
      const result = await res.json()
      const data: SearchableItem[] = Array.isArray(result) ? result : (result.data || [])
      return data.map((item) => buildItemSearchOption(item, businessType, {
        showStock: true,
        formatStock: formatting.formatQuantity,
        stockLabel: () => t('itemSearch.available'),
      }))
    } catch {
      return []
    }
  }, [businessType, createFormData.warehouseId, sale?.warehouseId, t, formatting])

  // Create invoice
  async function handleCreate() {
    if (saving) return
    if (!createFormData.customerId) {
      toast.error(t('salesInvoice.selectCustomerError'))
      return
    }
    if (!createFormData.warehouseId) {
      toast.error(t('salesInvoice.selectWarehouseError'))
      return
    }
    if (editingItems.length === 0) {
      toast.error(t('salesInvoice.addItemError'))
      return
    }
    if (costCenters.length > 0 && !createFormData.costCenterId) {
      toast.error(t('salesInvoice.selectCostCenterError'))
      return
    }

    // The totals of the invoice, read the way the route of the sale reads
    // them (see `invoiceTotals` and `invoiceTax`).
    if (taxContextStatus !== 'ready') return
    const totals = invoiceTotals(editingItems, currency)
    const tax = invoiceTax(
      editingItems,
      taxTemplatesMap,
      defaultTaxTemplate,
      currency,
      customerTaxExempt,
    )

    setSaving(true)
    try {
      const res = await fetch('/api/sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerId: createFormData.customerId || null,
          customerName: createFormData.customerName || null,
          warehouseId: createFormData.warehouseId,
          costCenterId: createFormData.costCenterId || null,
          cartItems: editingItems.map((item, index) => ({
            itemId: item.itemId,
            name: item.itemName,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            discount: item.discount,
            // The tax of the line with its breakdown (review round 2, P1-2):
            // the route stores the tax of every line, so a partial return of
            // a line carries the tax of that line.
            taxAmount: tax.lineTaxes[index]?.taxAmount,
            taxRate: tax.lineTaxes[index]?.taxRate,
            taxTemplateId: tax.lineTaxes[index]?.taxTemplateId ?? undefined,
            taxBreakdown: tax.lineTaxes[index]?.taxBreakdown ?? undefined,
          })),
          subtotal: subMoney(totals.subtotal, totals.discount, currency),
          discount: roundMoney('0', currency),
          tax: tax.tax,
          // The breakdown the route prices the total with: it adds the exclusive
          // part of it to the subtotal less the discount.
          taxBreakdown: tax.breakdown.length > 0 ? tax.breakdown : undefined,
          total: computePosTotal(
            subMoney(totals.subtotal, totals.discount, currency),
            tax.breakdown,
            currency,
          ),
          amountPaid: 0,
          paymentMethod: 'cash',
          notes: createFormData.notes || null,
        }),
      })

      if (res.ok) {
        const savedSale = await res.json()
        toast.success(t('salesInvoice.invoiceCreated', { invoiceNo: savedSale.invoiceNo }))
        router.replace(tenantSlug ? `/c/${tenantSlug}/sales/${savedSale.id}` : `/sales/${savedSale.id}`)
      } else {
        const data = await res.json()
        toast.error(data.error || t('salesInvoice.failedToCreateInvoice'))
      }
    } catch (err) {
      console.error('Error creating invoice:', err)
      toast.error(t('salesInvoice.failedToCreateInvoice'))
    } finally {
      setSaving(false)
    }
  }

  // Void sale
  async function handleVoid(reason: string) {
    if (!sale) return
    setProcessing(true)
    try {
      const res = await fetch(`/api/sales/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voidReason: reason }),
      })
      if (res.ok) {
        const data = await res.json().catch(() => null)
        toast.success(data?.warningCode === 'TABLE_REASSIGN_REQUIRED'
          ? t('salesList.voidTableInUse', { invoiceNo: sale.invoiceNo })
          : t('salesInvoice.invoiceVoided'))
        setShowVoidModal(false)
        fetchSale()
      } else {
        const data = await res.json()
        // Station 3.4 (decision D5): a sale with an active return is never
        // voided: the mistake is fixed with another return. The answer of the
        // server says so, and the screen says it in the language of the user.
        toast.error(
          data.code === 'SALE_HAS_ACTIVE_RETURN'
            ? t('salesInvoice.voidBlockedByReturn')
            : data.code === 'SALE_HAS_ACCOUNTING_ALLOCATIONS'
              ? errorText('codes.SALE_HAS_ACCOUNTING_ALLOCATIONS')
              : data.code === 'SPLIT_DELIVERY_VOID_PENDING'
                ? errorText('codes.SPLIT_DELIVERY_VOID_PENDING')
                : t('salesInvoice.failedToVoidInvoice'),
        )
      }
    } catch {
      toast.error(t('salesInvoice.failedToVoidInvoice'))
    } finally {
      setProcessing(false)
    }
  }

  // Fetch payment entries for this sale
  const fetchPaymentEntries = useCallback(async () => {
    if (isCreateMode || !id) return
    try {
      const res = await fetch(`/api/sales/${id}/payments`)
      if (res.ok) {
        const data = await res.json()
        setPaymentEntriesData(data.paymentEntries || [])
        setJeAllocationsData(data.journalEntryAllocations || [])
        setScopePartial(data?.scope?.partial === true)
        setSettledOutsideScope(data?.settledOutsideScope === true)
        if (data.totalPaid !== undefined && data.balanceDue !== undefined) {
          setServerTotals({ totalPaid: String(data.totalPaid), balanceDue: String(data.balanceDue) })
        }
      }
    } catch {
      // ignore
    }
  }, [id, isCreateMode])

  useEffect(() => {
    if (!isCreateMode) fetchPaymentEntries()
  }, [fetchPaymentEntries, isCreateMode])

  // Item handlers for create mode
  function handleAddRow() {
    setEditingItems([...editingItems, {
      id: `new-${Date.now()}`,
      itemId: '',
      itemName: '',
      itemSku: null,
      itemBarcode: null,
      itemPartNumber: null,
      quantity: 1,
      unitPrice: 0,
      discount: 0,
      taxAmount: 0,
      taxRate: 0,
      taxTemplateId: null,
      total: 0,
      isNew: true,
    }])
  }

  function handleItemChange(index: number, field: string, value: unknown, option?: LinkFieldOption) {
    const newItems = [...editingItems]
    if (field === 'itemId' && option) {
      const sellingPrice = parseFloat(option.data?.sellingPrice as string || '0')
      // Same item different price pattern
      const existingIdx = newItems.findIndex((i, idx) =>
        idx !== index && i.itemId === String(value) && i.unitPrice === sellingPrice
      )
      if (existingIdx >= 0) {
        newItems[existingIdx] = {
          ...newItems[existingIdx],
          quantity: newItems[existingIdx].quantity + newItems[index].quantity,
          total: (newItems[existingIdx].quantity + newItems[index].quantity) * newItems[existingIdx].unitPrice - newItems[existingIdx].discount + newItems[existingIdx].taxAmount,
        }
        newItems.splice(index, 1)
      } else {
        newItems[index] = {
          ...newItems[index],
          itemId: String(value),
          itemName: option.data?.name as string || option.label,
          itemSku: option.data?.sku as string || null,
          itemBarcode: option.data?.barcode as string || null,
          itemPartNumber: option.data?.oemPartNumber as string || option.data?.sku as string || null,
          taxTemplateId: (option.data?.taxTemplateId as string) || null,
          unitPrice: sellingPrice,
          total: newItems[index].quantity * sellingPrice - newItems[index].discount + newItems[index].taxAmount,
        }
      }
    } else if (field === 'quantity') {
      const qty = parseFloat(String(value)) || 0
      newItems[index] = { ...newItems[index], quantity: qty, total: qty * newItems[index].unitPrice - newItems[index].discount + newItems[index].taxAmount }
    } else if (field === 'unitPrice') {
      const price = parseFloat(String(value)) || 0
      newItems[index] = { ...newItems[index], unitPrice: price, total: newItems[index].quantity * price - newItems[index].discount + newItems[index].taxAmount }
    } else if (field === 'discount') {
      const disc = parseFloat(String(value)) || 0
      newItems[index] = { ...newItems[index], discount: disc, total: newItems[index].quantity * newItems[index].unitPrice - disc + newItems[index].taxAmount }
    }
    setEditingItems(newItems)
  }

  function handleDeleteRow(index: number) {
    setEditingItems(editingItems.filter((_, i) => i !== index))
  }

  function handleItemCreated(item: { id: string; name: string; sku?: string; barcode?: string; oemPartNumber?: string; sellingPrice: string; taxTemplateId?: string | null }) {
    if (pendingItemRowIndex !== null) {
      const sellingPrice = parseFloat(item.sellingPrice || '0')
      const newItems = [...editingItems]
      newItems[pendingItemRowIndex] = {
        ...newItems[pendingItemRowIndex],
        itemId: item.id,
        itemName: item.name,
        itemSku: item.sku || null,
        itemBarcode: item.barcode || null,
        itemPartNumber: item.oemPartNumber || item.sku || null,
        taxTemplateId: item.taxTemplateId ?? null,
        unitPrice: sellingPrice,
        total: newItems[pendingItemRowIndex].quantity * sellingPrice,
      }
      setEditingItems(newItems)
    }
    setShowItemModal(false)
    setPendingItemRowIndex(null)
    toast.success(`Item "${item.name}" created`)
  }

  function toggleSection(section: keyof typeof sectionsOpen) {
    setSectionsOpen({ ...sectionsOpen, [section]: !sectionsOpen[section] })
  }

  // Computed totals for create mode: the same numbers the route of the sale
  // computes (see `invoiceTotals`).
  const totalQty = editingItems.reduce((sum, item) => sum + item.quantity, 0)
  const createTotals = invoiceTotals(editingItems, currency)
  const createTax = invoiceTax(
    editingItems,
    taxTemplatesMap,
    defaultTaxTemplate,
    currency,
    customerTaxExempt,
  )
  const subtotal = createTotals.subtotal
  const totalDiscount = createTotals.discount
  const totalTax = createTax.tax
  // The route adds the exclusive part of the breakdown to the total it accepts.
  const grandTotal = computePosTotal(
    subMoney(subtotal, totalDiscount, currency),
    createTax.breakdown,
    currency,
  )

  if (loading) {
    return <PageLoading text={t('salesInvoice.loading')} />
  }

  // ==================== CREATE MODE ====================
  if (isCreateMode) {
    return (
      <div className="min-h-dvh bg-pp-surface-2 -m-5 overflow-x-clip">
        {/* Breadcrumb */}
        <div className="px-4 py-2 bg-pp-surface-2 border-b border-pp-border text-sm">
          <div className="flex flex-wrap items-center gap-2 text-pp-fg-muted">
            <Link href={tenantSlug ? `/c/${tenantSlug}/dashboard` : '/dashboard'} className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 hover:text-pp-primary">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" /></svg>
            </Link>
            <ChevronRight size={14} className="rtl:-scale-x-100" aria-hidden="true" />
            <span className="text-pp-fg-muted">{t('salesInvoice.breadcrumbSelling')}</span>
            <ChevronRight size={14} className="rtl:-scale-x-100" aria-hidden="true" />
            <Link href={tenantSlug ? `/c/${tenantSlug}/sales` : '/sales'} className="hover:text-pp-primary">
              {t('salesInvoice.breadcrumbSales')}
            </Link>
            <ChevronRight size={14} className="rtl:-scale-x-100" aria-hidden="true" />
            <span className="text-pp-fg font-medium">{t('salesInvoice.breadcrumbNew')}</span>
          </div>
        </div>

        {/* Header */}
        <div className="bg-pp-surface border-b border-pp-border px-6 py-4">
          <h1 className="text-xl font-semibold text-pp-fg">{t('salesInvoice.newTitle')}</h1>
        </div>

        {/* Form */}
        <div className="p-6 max-w-4xl">
          {/* Customer & Warehouse */}
          <div className="bg-pp-surface rounded border border-pp-border mb-4">
            <div className="px-4 py-3 font-medium text-pp-fg border-b border-pp-border">
              {t('salesInvoice.customerAndWarehouse')}
            </div>
            <div className="px-4 py-4 grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">
                  {t('salesInvoice.customerRequired')} <span className="text-pp-danger">*</span>
                </label>
                <LinkField
                  fetchOptions={searchCustomers}
                  value={createFormData.customerId}
                  onChange={(value, option) => {
                    setCreateFormData({ ...createFormData, customerId: value, customerName: option?.label || '' })
                    setCustomerTaxExempt(option?.data?.taxExempt === true)
                  }}
                  onCreateNew={(name) => { setPendingCustomerName(name); setShowCustomerModal(true) }}
                  placeholder={t('salesInvoice.selectCustomer')}
                  createLabel={t('salesInvoice.createNewCustomer')}
                  displayValue={createFormData.customerName}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">
                  {t('salesInvoice.warehouseRequired')} <span className="text-pp-danger">*</span>
                </label>
                <select
                  value={createFormData.warehouseId}
                  onChange={(e) => setCreateFormData({ ...createFormData, warehouseId: e.target.value })}
                  className="w-full px-3 py-2 border border-pp-border rounded-md focus:outline-none focus:ring-2 focus:ring-pp-ring text-sm"
                >
                  <option value="">{t('salesInvoice.selectWarehouse')}</option>
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </div>
              {costCenters.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">
                    {t('salesInvoice.costCenterRequired')} <span className="text-pp-danger">*</span>
                  </label>
                  <select
                    value={createFormData.costCenterId}
                    onChange={(e) => setCreateFormData({ ...createFormData, costCenterId: e.target.value })}
                    className="w-full px-3 py-2 border border-pp-border rounded-md focus:outline-none focus:ring-2 focus:ring-pp-ring text-sm"
                  >
                    <option value="">{t('salesInvoice.selectCostCenter')}</option>
                    {costCenters.map((cc) => <option key={cc.id} value={cc.id}>{cc.name}</option>)}
                  </select>
                </div>
              )}
              <div className={costCenters.length > 0 ? '' : 'md:col-span-2'}>
                <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">
                  {t('salesInvoice.notesLabel')}
                </label>
                <textarea
                  value={createFormData.notes}
                  onChange={(e) => setCreateFormData({ ...createFormData, notes: e.target.value })}
                  className="w-full px-3 py-2 border border-pp-border rounded-md focus:outline-none focus:ring-2 focus:ring-pp-ring text-sm"
                  rows={2}
                  placeholder={t('salesInvoice.notesPlaceholder')}
                />
              </div>
            </div>
          </div>

          {/* Items */}
          <div className="bg-pp-surface rounded border border-pp-border mb-4">
            <div className="px-4 py-3 font-medium text-pp-fg border-b border-pp-border flex items-center gap-2">
              <Package size={16} /> {t('salesInvoice.itemsTitle', { countText: formatting.formatCount(editingItems.length) })}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[12px] md:text-sm">
                <thead className="bg-pp-surface-2">
                  <tr>
                    <th className="text-start px-4 py-2 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase w-8">#</th>
                    <th className="text-start px-4 py-2 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('common.item')}</th>
                    <th className="text-end px-4 py-2 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase w-24">{t('common.qty')}</th>
                    <th className="text-end px-4 py-2 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase w-28">{t('common.rate')}</th>
                    <th className="text-end px-4 py-2 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase w-24">{t('common.discount')}</th>
                    <th className="text-end px-4 py-2 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase w-28">{t('common.amount')}</th>
                    <th className="w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pp-border">
                  {editingItems.map((item, index) => (
                    <tr key={item.id} className="hover:bg-pp-surface-2">
                      <td className="px-4 py-2 text-pp-fg-muted">{index + 1}</td>
                      <td className="px-4 py-2">
                        <LinkField
                          fetchOptions={searchItems}
                          value={item.itemId}
                          onChange={(value, option) => handleItemChange(index, 'itemId', value, option)}
                          onCreateNew={(name) => { setItemInitialName(name); setPendingItemRowIndex(index); setShowItemModal(true) }}
                          placeholder={t('salesInvoice.searchItems')}
                          createLabel={t('salesInvoice.createNewItem')}
                          displayValue={formatItemLabel({ name: item.itemName, barcode: item.itemBarcode, sku: item.itemSku, oemPartNumber: item.itemPartNumber }, businessType)}
                        />
                      </td>
                      <td className="px-4 py-2 text-end">
                        <input
                          type="number"
                          value={item.quantity}
                          onChange={(e) => handleItemChange(index, 'quantity', e.target.value)}
                          className="w-20 px-2 py-1 text-end border border-pp-border rounded text-sm focus:outline-none focus:ring-1 focus:ring-pp-ring"
                          min="0"
                          step="any"
                        />
                      </td>
                      <td className="px-4 py-2 text-end">
                        <input
                          type="number"
                          value={item.unitPrice}
                          onChange={(e) => handleItemChange(index, 'unitPrice', e.target.value)}
                          className="w-24 px-2 py-1 text-end border border-pp-border rounded text-sm focus:outline-none focus:ring-1 focus:ring-pp-ring"
                          min="0"
                          step={moneyInputStep(currency)}
                        />
                      </td>
                      <td className="px-4 py-2 text-end">
                        <input
                          type="number"
                          value={item.discount}
                          onChange={(e) => handleItemChange(index, 'discount', e.target.value)}
                          className="w-20 px-2 py-1 text-end border border-pp-border rounded text-sm focus:outline-none focus:ring-1 focus:ring-pp-ring"
                          min="0"
                          step={moneyInputStep(currency)}
                        />
                      </td>
                      <td className="px-4 py-2 text-end font-medium">
                        {displayMoney(createTax.lineAmounts[index] ?? '0', currency)}
                      </td>
                      <td className="px-4 py-2 text-center">
                        <button
                          onClick={() => handleDeleteRow(index)}
                          className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 text-pp-fg-muted hover:text-pp-danger transition-colors"
                        >
                          <X size={16} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="px-4 py-3 border-t border-pp-border">
                <button
                  onClick={handleAddRow}
                  className="flex items-center gap-1.5 min-h-[44px] xl:min-h-0 text-sm text-pp-primary hover:text-pp-primary"
                >
                  <Plus size={14} />
                  {t('salesInvoice.addRow')}
                </button>
              </div>

              {/* Totals */}
              <div className="px-4 py-3 border-t border-pp-border bg-pp-surface-2">
                <div className="flex justify-end">
                  <div className="w-64 space-y-1">
                    <div className="flex justify-between text-sm">
                      <span className="text-pp-fg-muted">{t('salesInvoice.totalQty')}</span>
                      <span className="font-medium">{formatting.formatQuantity(totalQty)}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-pp-fg-muted">{t('salesInvoice.subtotal')}</span>
                      <span>{displayMoney(subtotal, currency)}</span>
                    </div>
                    {compareMoney(totalDiscount, '0', currency) > 0 && (
                      <div className="flex justify-between text-sm text-pp-danger">
                        <span>{t('salesInvoice.discount')}</span>
                        <span>-{displayMoney(totalDiscount, currency)}</span>
                      </div>
                    )}
                    {compareMoney(totalTax, '0', currency) > 0 && (
                      <div className="flex justify-between text-sm">
                        <span className="text-pp-fg-muted">{t('salesInvoice.tax')}</span>
                        <span>{displayMoney(totalTax, currency)}</span>
                      </div>
                    )}
                    {taxContextStatus === 'failed' && (
                      <div role="status" className="text-sm text-pp-danger">
                        {t('salesInvoice.taxContextUnavailable')}{' '}
                        <button type="button" className="min-h-[44px] xl:min-h-0 underline" onClick={() => {
                          setTaxContextStatus('loading')
                          setTaxRetry((attempt) => attempt + 1)
                        }}>
                          {t('salesInvoice.retryTaxContext')}
                        </button>
                      </div>
                    )}
                    <div className="flex justify-between text-sm font-semibold text-pp-fg border-t pt-1">
                      <span>{t('salesInvoice.grandTotal')}</span>
                      <span>{displayMoney(grandTotal, currency)}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Actions */}
          <div className="flex items-center gap-3">
            <button
              onClick={() => {
                if (!createFormData.customerId) {
                  toast.error(t('salesInvoice.selectCustomerError'))
                  return
                }
                if (!createFormData.warehouseId) {
                  toast.error(t('salesInvoice.selectWarehouseError'))
                  return
                }
                if (editingItems.length === 0) {
                  toast.error(t('salesInvoice.addItemError'))
                  return
                }
                setShowCreateConfirm(true)
              }}
              disabled={saving || editingItems.length === 0 || taxContextStatus !== 'ready'}
              className="px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {saving ? t('common.creating') : t('salesInvoice.createInvoice')}
            </button>
            <Link
              href={tenantSlug ? `/c/${tenantSlug}/sales` : '/sales'}
              className="px-4 py-2 border border-pp-border text-pp-fg-soft text-sm font-medium rounded hover:bg-pp-surface-2 transition-colors"
            >
              {t('salesInvoice.cancel')}
            </Link>
          </div>
        </div>

        <ItemModal
          isOpen={showItemModal}
          onClose={() => { setShowItemModal(false); setPendingItemRowIndex(null) }}
          onCreated={handleItemCreated}
          initialName={itemInitialName}
          categories={categories}
        />

        <CustomerFormModal
          isOpen={showCustomerModal}
          onClose={() => { setShowCustomerModal(false); setPendingCustomerName('') }}
          onSaved={(customer) => {
            setCreateFormData(prev => ({ ...prev, customerId: customer.id, customerName: customer.name }))
            setCustomerTaxExempt(customer.taxExempt === true)
            setShowCustomerModal(false)
            setPendingCustomerName('')
          }}
          initialName={pendingCustomerName}
        />

        <ConfirmDialog
          isOpen={showCreateConfirm}
          onClose={() => setShowCreateConfirm(false)}
          onConfirm={() => { setShowCreateConfirm(false); handleCreate() }}
          title={t('salesInvoice.confirmTitle')}
          message={t('salesInvoice.confirmMessage', { amount: displayMoney(grandTotal, currency) })}
          confirmText={t('salesInvoice.createInvoice')}
          variant="warning"
          processing={saving}
        />
      </div>
    )
  }

  // ==================== VIEW MODE ====================
  if (!sale) {
    return <div className="text-center py-8 text-pp-fg-muted">{t('salesInvoice.notFound')}</div>
  }

  const status = statusConfig[sale.status] || statusConfig.pending

  // Compute totalPaid from actual payment records (source of truth) instead of
  // trusting denormalized paidAmount, which can drift.
  const directPaymentsTotal = (sale.payments || [])
    .filter(p => !p.voidedAt)
    .reduce((sum, p) => sum + parseFloat(p.amount), 0)
  const peAllocatedTotal = paymentEntriesData.reduce(
    (sum, pe) => sum + parseFloat(pe.allocatedAmount), 0
  )
  const jeAllocatedTotal = jeAllocationsData.reduce(
    (sum, je) => sum + parseFloat(je.allocatedAmount), 0
  )
  const grossPaid = directPaymentsTotal + peAllocatedTotal + jeAllocatedTotal
  // QA-045: the change the cashier gave back is not money that paid the
  // invoice. The receipts that were written before the applied share of the
  // receipt existed still carry the change inside them, so the page takes it
  // out: the invoice was paid with what was left of the money.
  const changeAmount = parseFloat(sale.changeAmount ?? '0') || 0
  const cashTendered = parseFloat(sale.cashTendered ?? '0') || 0
  // Station 5.2: the single financial service row of the invoice detail.
  const servicePresentation = serviceChargePresentation(
    sale.serviceAmount,
    sale.serviceRateBps,
    sale.isReturn,
    currency,
  )
  const serviceLabel = servicePresentation
    ? servicePresentation.ratePercent
      ? tCheckout('service.serviceCharge', { rate: servicePresentation.ratePercent })
      : tCheckout('service.serviceChargeGeneric')
    : ''
  // Station 1.9c.ii (review round 2): a scoped person reads the money from the
  // latest answer of the detail of the sale. The screen never falls back to a
  // figure it worked out itself for a scoped person: the answer of
  // `/payments` may be slow or may fail, and a realtime refresh of the detail
  // carries figures a first answer of the payments cannot know.
  const scopedDetail = sale.scope?.partial === true
  const detailPaidText =
    scopedDetail && sale.totalPaid !== undefined ? String(sale.totalPaid) : null
  const detailDueText = sale.balanceDue !== undefined ? String(sale.balanceDue) : null
  const serverPaid =
    detailPaidText !== null
      ? parseFloat(detailPaidText)
      : serverTotals
        ? parseFloat(serverTotals.totalPaid)
        : null
  const serverCarriesChange =
    serverPaid !== null && changeAmount > 0 && Math.abs(serverPaid - grossPaid) < 0.0005
  const computedTotalPaid =
    serverPaid === null
      ? scopedDetail
        ? 0
        : Math.max(0, grossPaid - changeAmount)
      : serverCarriesChange
        ? Math.max(0, serverPaid - changeAmount)
        : serverPaid
  // Station QA (shift prefill): the amount that is still owed, as the exact
  // decimal text the server answered (the latest answer of the detail first,
  // so a realtime refresh carries a collection that happened while the screen
  // was open). A single fil is an amount, so the display and the action are
  // never gated on a hundredth, and an invoice that owes nothing takes no
  // money. A scoped person never falls back to a figure the screen worked out.
  //
  // This is the ONE balance of the screen: the figure that is displayed, the
  // availability of the action and the prefill of the payment entry all read
  // this text (Codex round 3, P2).
  const balanceDueText = detailDueText
    ?? serverTotals?.balanceDue
    ?? (scopedDetail
      ? '0'
      : moneyText(subMoney(sale.total, computedTotalPaid, currency), currency))
  // Station 1.9c.ii (R-B7): the amount that is still due is the real one, and
  // the server says whether a part of the sale was settled with money the
  // person does not see. The screen never computes it: the difference between
  // the total of the sale, what was paid in the branches of the person and the
  // real balance is not money that was paid elsewhere, it is also whatever a
  // return took down, and a return is not a payment.
  const paidElsewhere = scopedDetail
    ? sale.settledOutsideScope === true
    : scopePartial && settledOutsideScope

  // Build payment entry URL for navigation.
  // Station 1.9c.ii: the receipt opens with the balance of the server. The
  // screen never works the amount out from the total of the sale and from what
  // it can see of the payments: the money of the branches the person does not
  // see paid the invoice too, and a return took the receivable down without
  // being a payment.
  function getPaymentEntryUrl() {
    if (!sale) return ''
    // The prefill is the balance of the screen itself: the freshest answer of
    // the server, never a figure the screen worked out on its own.
    const amountDue = compareMoney(balanceDueText, '0', currency) > 0
      ? balanceDueText
      : moneyText('0', currency)
    const params = new URLSearchParams({
      paymentType: 'receive',
      partyType: 'customer',
      partyId: sale.customer?.id || sale.customerId || '',
      partyName: sale.customerName || sale.customer?.name || '',
      referenceType: 'sale',
      referenceId: sale.id,
      amount: amountDue,
      returnUrl: `/c/${tenantSlug}/sales/${sale.id}`,
    })
    return `/c/${tenantSlug}/accounting/payment-entries/new?${params}`
  }

  const hasBalanceDue = compareMoney(balanceDueText, '0', currency) > 0
  const isVoid = sale.status === 'void'
  const canPay = !sale.restaurantBillPartId && !isVoid && !sale.isReturn && hasBalanceDue
  // Station 3.4 (decision D5): a sale that has an active return is not voided
  // (the mistake is corrected with a return, not with a void), so the action
  // is not offered and the reason is told (QA-047).
  // Station 1.9c.ii (review round 2): a person who may not process a return
  // receives no returns, so the server says whether the sale has one: the void
  // of such a sale is refused by the server.
  const hasActiveReturn =
    sale.hasActiveReturn ?? (sale.returns?.length ?? 0) > 0
  const canVoid = (!sale.restaurantBillPartId || sale.restaurantOrderType === 'delivery') && !isVoid && !sale.isReturn && !hasActiveReturn
  // The caption of a reason that the product knows: the reason that was
  // stored keeps the text of the tenant, a built-in reason is read in the
  // language of the screen (QA-047).
  const reasonCaption = (reason: string | null | undefined, isVoidReason = false): string => {
    if (!reason) return '-'
    const key = isVoidReason ? salesInvoiceReasonKey(reason) : builtinReasonKey(reason)
    if (key) return t(key)
    // The reason the server writes for a return is a fixed sentence: the
    // screen says it in the language of the screen.
    const match = RETURN_REASON_PATTERN.exec(reason)
    if (match) return t('salesInvoice.returnReasonOfInvoice', { invoiceNo: match[1] })
    return reason
  }

  return (
    <div className="min-h-dvh bg-pp-surface-2 -m-5 overflow-x-clip">
      {/* Breadcrumb */}
      <div className="px-4 py-2 bg-pp-surface-2 border-b border-pp-border text-sm">
        <div className="flex flex-wrap items-center gap-2 text-pp-fg-muted">
          <Link href={tenantSlug ? `/c/${tenantSlug}/dashboard` : '/dashboard'} className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 hover:text-pp-primary">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" /></svg>
          </Link>
          <ChevronRight size={14} className="rtl:-scale-x-100" aria-hidden="true" />
          <span className="text-pp-fg-muted">{t('salesInvoice.breadcrumbSelling')}</span>
          <ChevronRight size={14} className="rtl:-scale-x-100" aria-hidden="true" />
          <Link href={tenantSlug ? `/c/${tenantSlug}/sales` : '/sales'} className="hover:text-pp-primary">
            {t('salesInvoice.breadcrumbSales')}
          </Link>
          <ChevronRight size={14} className="rtl:-scale-x-100" aria-hidden="true" />
          <span className="text-pp-fg font-medium">{sale.invoiceNo}</span>
        </div>
      </div>

      {/* Header */}
      <div className="bg-pp-surface border-b border-pp-border px-6 py-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4 flex-wrap">
            <h1 className="text-xl font-semibold text-pp-fg"><bdi dir="ltr">{sale.invoiceNo}</bdi></h1>
            <span className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium border ${status.bgColor} ${status.color}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${status.dotColor}`} />
              {status.label}
            </span>
            {sale.isReturn && (
              <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-pp-danger-soft text-pp-danger">{t('salesInvoice.returnBadge')}</span>
            )}
            {!sale.isReturn && hasActiveReturn && (
              <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-pp-warning-soft text-pp-warning">{t('salesInvoice.activeReturnBadge')}</span>
            )}
            {sale.salesOrderId && linkedOrderNo && (
              <Link
                href={tenantSlug ? `/c/${tenantSlug}/sales-orders/${sale.salesOrderId}` : `/sales-orders/${sale.salesOrderId}`}
                className="px-2 py-0.5 rounded bg-pp-info-soft text-pp-primary text-xs font-medium hover:bg-pp-info-soft"
              >
                {linkedOrderNo}
              </Link>
            )}
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-2 mt-4">
          {sale.isReturn && (
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowReceiptPreview(true)}
              className="min-h-[44px] xl:min-h-0"
            >
              <Printer size={14} aria-hidden="true" />
              {t('salesInvoice.previewReceipt')}
            </Button>
          )}
          {sale.restaurantBillPartId&&!sale.isReturn&&<OrderReceipt saleId={sale.id} fresh={false}/>}
          {sale.restaurantBillPartId&&sale.isReturn&&sale.returnAgainst&&
            <Link data-testid="original-link" className="inline-flex min-h-11 min-w-11 items-center underline" href={(tenantSlug?'/c/'+tenantSlug:'')+'/sales/'+sale.returnAgainst}>{splitText('originalInvoice')}</Link>}
          {!isVoid && !sale.isReturn && canProcessReturns && (
            <Button
              type="button"
              variant="outline"
              data-testid="sale-open-return-selector"
              onClick={() => setShowReturnSelector(true)}
              className="min-h-[44px] xl:min-h-0"
            >
              <RotateCcw size={14} aria-hidden="true" />
              {tReturn('openSaleReturnPreview')}
            </Button>
          )}
          {sale.restaurantBillPartId&&!sale.isReturn&&sale.returns?.map(row=>row.invoiceNo&&
            <Link data-testid="return-link" key={row.id} className="inline-flex min-h-11 min-w-11 items-center underline" href={(tenantSlug?'/c/'+tenantSlug:'')+'/sales/'+row.id}>
              {splitText('returnInvoice')} <bdi>{row.invoiceNo}</bdi></Link>)}
          {sale.restaurantPartNo&&<bdi>{splitText('part',{n:sale.restaurantPartNo})}/{sale.restaurantPartCount}</bdi>}
          {sale.restaurantBillPartId&&sale.restaurantOrderId&&!isVoid&&hasBalanceDue&&!sale.isReturn&&
            <BillSplitPanel invoiceId={sale.id} orderId={sale.restaurantOrderId} currency={currency}/>}
          {canPay && sale.customerId && (
            <button
              onClick={() => router.push(getPaymentEntryUrl())}
              className="min-h-[44px] xl:min-h-0 px-4 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors flex items-center gap-1.5"
            >
              <Plus size={14} />
              {t('salesInvoice.addPayment')}
            </button>
          )}
          {canPay && !sale.customerId && (
            <div className="flex items-center gap-1.5 px-4 py-1.5 bg-pp-surface-2 text-pp-fg-muted text-sm rounded cursor-not-allowed" title={t('salesInvoice.assignCustomerTitle')}>
              <Info size={14} />
              {t('salesInvoice.assignCustomerHint')}
            </div>
          )}
          {canVoid && (
            <button
              onClick={() => setShowVoidModal(true)}
              className="min-h-[44px] xl:min-h-0 px-4 py-1.5 border border-pp-danger text-pp-danger text-sm font-medium rounded hover:bg-pp-danger-soft transition-colors flex items-center gap-1.5"
            >
              <Ban size={14} />
              {t('salesInvoice.void')}
            </button>
          )}
          {!isVoid && !sale.isReturn && hasActiveReturn && (
            <Tooltip toggleable>
              {/* The void is blocked, but the reason has to reach the user: a
                  natively disabled button takes no focus, so its tooltip never
                  opens for the keyboard. The button stays in the tab order
                  with aria-disabled and ignores its own presses, the way the
                  ui-sdk tooltip asks for a disabled button.
                  The tooltip is toggleable: a screen of touch has no hover,
                  so the tap of the finger opens the reason and the second
                  tap closes it (fix round 2, P2-3). */}
              <TooltipTrigger
                aria-disabled="true"
                aria-label={t('salesInvoice.void')}
                onClick={(e) => {
                  // The press stops here, so the page does not treat it as a
                  // click on the invoice. The default is left alone: the
                  // ui-sdk tooltip reads the press of the finger, and a
                  // prevented press would never open the reason (fix round 2,
                  // P2-3).
                  e.stopPropagation()
                }}
                className="min-h-[44px] xl:min-h-0 px-4 py-1.5 border border-pp-danger text-pp-danger text-sm font-medium rounded opacity-60 cursor-not-allowed flex items-center gap-1.5"
              >
                <Ban size={14} />
                {t('salesInvoice.void')}
              </TooltipTrigger>
              <TooltipContent>{t('salesInvoice.voidBlockedByReturnTitle')}</TooltipContent>
            </Tooltip>
          )}
          {isVoid && (
            <span className="text-sm text-pp-fg-muted">{t('salesInvoice.voidedReadOnly')}</span>
          )}
        </div>
      </div>

      {/* Main Content */}
      <div className="flex flex-col lg:flex-row gap-6 p-4 md:p-6">
        {/* Left Column */}
        <div className="flex-1 min-w-0 space-y-4">
          {/* Items Section */}
          <div className="bg-pp-surface rounded border border-pp-border">
            <button
              onClick={() => toggleSection('items')}
              className="min-h-[44px] xl:min-h-0 w-full px-4 py-3 flex items-center justify-between font-medium text-pp-fg border-b border-pp-border"
            >
              <span className="flex items-center gap-2"><Package size={16} /> {t('salesInvoice.itemsTitle', { countText: formatting.formatCount(sale.items.length) })}</span>
              {sectionsOpen.items ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>
            {sectionsOpen.items && (
              <div className="overflow-x-auto">
                <table className="w-full text-[12px] md:text-sm">
                  <thead className="bg-pp-surface-2">
                    <tr>
                      <th className="text-start px-4 py-2 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase w-8">#</th>
                      <th className="text-start px-4 py-2 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('common.item')}</th>
                      <th className="text-end px-4 py-2 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase w-24">{t('common.qty')}</th>
                      <th className="text-end px-4 py-2 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase w-28">{t('common.rate')}</th>
                      <th className="text-end px-4 py-2 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase w-28">{t('common.amount')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-pp-border">
                    {sale.items.map((item, index) => {
                      // Station 4.3: the people who served the line, with
                      // their share when the line was served by more than
                      // one person. They are shown with the biggest share
                      // first, and two people with the same share by their
                      // name.
                      const performers = sortPerformersForDisplay(item.performers ?? [])
                      return (
                        <tr key={item.id} className="hover:bg-pp-surface-2">
                          <td className="px-4 py-2 text-pp-fg-muted">{index + 1}</td>
                          <td className="px-4 py-2">
                            <span className="font-medium text-pp-fg">
                              {item.item ? formatItemLabel(item.item, businessType) : item.itemName}
                            </span>
                            {performers.length > 0 && (
                              <span className="block text-xs text-pp-fg-muted">
                                {labelWithValue(t('salesInvoice.servedBy'), performers.map((performer) => {
                                  const name = performer.user?.fullName ?? ''
                                  const share = performers.length > 1
                                    ? ` (${formatting.formatPercent(performer.shareBps / 100, { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`
                                    : ''
                                  return `${name}${share}`
                                }).join(', '))}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2 text-end"><bdi>{displayShare(item,sale.restaurantReceiptEvidence)??formatting.formatQuantity(item.quantity)}</bdi></td>
                          <td className="px-4 py-2 text-end">{formatting.formatMoney(item.unitPrice, { symbol: true })}</td>
                          <td className="px-4 py-2 text-end font-medium">{formatting.formatMoney(item.total, { symbol: true })}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>

                {/* Totals */}
                <div className="px-4 py-3 border-t border-pp-border bg-pp-surface-2">
                  <div className="flex justify-end">
                    <div className="w-64 space-y-1">
                      <div className="flex justify-between text-sm">
                        <span className="text-pp-fg-muted">{t('salesInvoice.subtotal')}</span>
                        <span>{formatting.formatMoney(sale.subtotal, { symbol: true })}</span>
                      </div>
                      {parseFloat(sale.discountAmount) > 0 && (
                        <div className="flex justify-between text-sm text-pp-danger">
                          <span>{t('salesInvoice.discount')}</span>
                          <span>-{displayMoney(parseFloat(sale.discountAmount), currency)}</span>
                        </div>
                      )}
                      {parseFloat(sale.taxAmount) > 0 && (
                        <div className="flex justify-between text-sm">
                          <span className="text-pp-fg-muted">{t('salesInvoice.tax')}</span>
                          <span>{displayMoney(parseFloat(sale.taxAmount), currency)}</span>
                        </div>
                      )}
                      {servicePresentation && (
                        <div className="flex justify-between text-sm">
                          <span className="text-pp-fg-muted">{serviceLabel}</span>
                          <bdi>{formatting.formatMoney(servicePresentation.amount, { symbol: true })}</bdi>
                        </div>
                      )}
                      {sale.restaurantDeliveryFee && (
                        <div className="flex justify-between text-sm">
                          <span className="text-pp-fg-muted">{tCheckout('service.deliveryFee')}</span>
                          <bdi>{formatting.formatMoney(sale.restaurantDeliveryFee, { symbol: true })}</bdi>
                        </div>
                      )}
                      <div className="flex justify-between text-sm font-semibold text-pp-fg border-t pt-1">
                        <span>{t('salesInvoice.summaryTotal')}</span>
                        <span>{formatting.formatMoney(sale.total, { symbol: true })}</span>
                      </div>
                      <div className="flex justify-between text-sm text-pp-success">
                        <span>{scopePartial ? t('salesInvoice.paidInYourBranches') : t('salesInvoice.paid')}</span>
                        <span>{displayMoney(computedTotalPaid, currency)}</span>
                      </div>
                      {cashTendered > 0 && (
                        <div className="flex justify-between text-sm text-pp-fg-muted">
                          <span>{t('salesInvoice.tendered')}</span>
                          <span>{displayMoney(cashTendered, currency)}</span>
                        </div>
                      )}
                      {changeAmount > 0 && (
                        <div className="flex justify-between text-sm text-pp-fg-muted">
                          <span>{t('salesInvoice.change')}</span>
                          <span>{displayMoney(changeAmount, currency)}</span>
                        </div>
                      )}
                      {paidElsewhere && (
                        <p className="text-xs text-pp-fg-muted">{t('salesInvoice.paidElsewhereNote')}</p>
                      )}
                      {hasBalanceDue && (
                        <div className="flex justify-between text-sm font-medium text-pp-warning">
                          <span>{t('salesInvoice.summaryBalanceDue')}</span>
                          <span>{displayMoney(balanceDueText, currency)}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Payments Section */}
          {(sale.payments.length > 0 || paymentEntriesData.length > 0 || jeAllocationsData.length > 0) && (
            <div className="bg-pp-surface rounded border border-pp-border">
              <button
                onClick={() => toggleSection('payments')}
                className="min-h-[44px] xl:min-h-0 w-full px-4 py-3 flex items-center justify-between font-medium text-pp-fg border-b border-pp-border"
              >
                <span className="flex items-center gap-2"><CreditCard size={16} /> {t('salesInvoice.paymentsTitle', { countText: String(sale.payments.filter(p => !p.voidedAt).length + paymentEntriesData.length + jeAllocationsData.length) })}</span>
                {sectionsOpen.payments ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </button>
              {sectionsOpen.payments && (
                <div className="divide-y divide-pp-border">
                  {/* Legacy inline payments */}
                  {sale.payments.map((payment) => (
                    <div key={payment.id} className={`px-4 py-3 flex justify-between items-center ${payment.voidedAt ? 'opacity-50' : ''}`}>
                      <div className="flex items-center gap-2">
                        <span className={`px-2 py-0.5 rounded text-xs font-medium ${
                          payment.method === 'cash' ? 'bg-pp-success-soft text-pp-success' :
                          payment.method === 'credit' ? 'bg-pp-accent-soft text-pp-accent' :
                          'bg-pp-info-soft text-pp-primary'
                        }`}>
                          {paymentMethodLabels[payment.method] || payment.method}
                        </span>
                        <span className="text-xs text-pp-fg-muted">{formatting.formatDateTime(payment.createdAt)}</span>
                        {payment.voidedAt && (
                          <span className="px-1.5 py-0.5 rounded text-xs bg-pp-surface-2 text-pp-fg-muted">{t('salesInvoice.voidedBadge')}</span>
                        )}
                      </div>
                      <span className="font-medium">{displayMoney(parseFloat(payment.amount), currency)}</span>
                    </div>
                  ))}
                  {/* Payment entries from accounting module */}
                  {paymentEntriesData.map((pe) => (
                    <div key={pe.id} className="px-4 py-3 flex justify-between items-center">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded text-xs font-medium bg-pp-info-soft text-pp-primary">
                          {t('salesInvoice.paymentEntry')}
                        </span>
                        <Link
                          href={`/c/${tenantSlug}/accounting/payment-entries/${pe.paymentEntryId}`}
                          className="inline-flex items-center gap-1 min-h-[44px] xl:min-h-0 text-xs text-pp-primary hover:underline"
                        >
                          {pe.entryNumber} <ExternalLink size={10} />
                        </Link>
                        <span className="text-xs text-pp-fg-muted">{formatting.formatDateTime(pe.postingDate)}</span>
                      </div>
                      <div className="text-end">
                        <span className="font-medium">{displayMoney(parseFloat(pe.allocatedAmount), currency)}</span>
                        {!scopePartial && pe.paidAmount != null && (
                          <div className="text-xs text-pp-fg-muted">
                            {t('salesInvoice.voucherTotal')}: {displayMoney(parseFloat(pe.paidAmount), currency)}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                  {/* Journal entry allocations from payment reconciliation */}
                  {jeAllocationsData.map((je) => (
                    <div key={je.id} className="px-4 py-3 flex justify-between items-center">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded text-xs font-medium bg-pp-accent-soft text-pp-accent">
                          {t('salesInvoice.journalEntry')}
                        </span>
                        <span className="text-xs text-pp-accent">{je.entryNumber}</span>
                        <span className="text-xs text-pp-fg-muted">{formatting.formatDateTime(je.postingDate)}</span>
                      </div>
                      <span className="font-medium">{displayMoney(parseFloat(je.allocatedAmount), currency)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Refunds Section */}
          {refundsData.length > 0 && (
            <div className="bg-pp-surface rounded border border-pp-border">
              <button
                onClick={() => toggleSection('refunds')}
                className="min-h-[44px] xl:min-h-0 w-full px-4 py-3 flex items-center justify-between font-medium text-pp-fg border-b border-pp-border"
              >
                <span className="flex items-center gap-2"><RotateCcw size={16} /> {t('salesInvoice.refundsTitle', { countText: String(refundsData.length) })}</span>
                {sectionsOpen.refunds ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </button>
              {sectionsOpen.refunds && (
                <div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-[12px] md:text-sm">
                      <thead className="bg-pp-surface-2">
                        <tr>
                          <th className="text-start px-4 py-2 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('salesInvoice.refundDate')}</th>
                          <th className="text-end px-4 py-2 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('salesInvoice.refundAmount')}</th>
                          <th className="text-start px-4 py-2 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('salesInvoice.refundMethod')}</th>
                          <th className="text-start px-4 py-2 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('salesInvoice.refundReason')}</th>
                          <th className="text-start px-4 py-2 text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('salesInvoice.refundProcessedBy')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-pp-border">
                        {refundsData.map((refund) => (
                          <tr key={refund.id} className="hover:bg-pp-surface-2">
                            <td className="px-4 py-2 text-pp-fg-soft whitespace-nowrap">
                              {formatting.formatDateTime(refund.createdAt)}
                            </td>
                            <td className="px-4 py-2 text-end font-medium text-pp-danger">
                              -{displayMoney(parseFloat(refund.amount), currency)}
                            </td>
                            <td className="px-4 py-2">
                              <span className={`px-2 py-0.5 rounded text-xs font-medium ${
                                refund.method === 'cash' ? 'bg-pp-success-soft text-pp-success' :
                                refund.method === 'credit' ? 'bg-pp-accent-soft text-pp-accent' :
                                'bg-pp-info-soft text-pp-primary'
                              }`}>
                                {paymentMethodLabels[refund.method] || refund.method}
                              </span>
                            </td>
                            <td className="px-4 py-2">
                              <span className="inline-block max-w-[200px] truncate px-2 py-0.5 rounded text-xs font-medium bg-pp-surface-2 text-pp-fg-soft">
                                {reasonCaption(refund.reason)}
                              </span>
                            </td>
                            <td className="px-4 py-2 text-pp-fg-soft text-[12px] md:text-xs">
                              {refund.processedByName || '-'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Total Refunded */}
                  <div className="px-4 py-3 border-t border-pp-border bg-pp-danger-soft">
                    <div className="flex justify-end">
                      <div className="flex justify-between w-64 text-sm font-semibold">
                        <span className="text-pp-danger">{t('salesInvoice.totalRefunded')}</span>
                        <span className="text-pp-danger">
                          -{displayMoney(refundsData.reduce((sum, r) => sum + parseFloat(r.amount), 0), currency)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Void Info */}
          {isVoid && sale.voidReason && (
            <div className="bg-pp-danger-soft rounded border border-pp-danger px-4 py-3">
              <p className="text-sm font-medium text-pp-danger">{t('salesInvoice.voidReason')}</p>
              <p className="text-sm text-pp-danger mt-1">{reasonCaption(sale.voidReason, true)}</p>
              {sale.voidedAt && <p className="text-xs text-pp-danger mt-1">{t('salesInvoice.voidedOn', { date: formatting.formatDateTime(sale.voidedAt) })}</p>}
            </div>
          )}

          {/* Notes */}
          {sale.notes && (
            <div className="bg-pp-surface rounded border border-pp-border px-4 py-3">
              <p className="text-xs font-medium text-pp-fg-muted uppercase mb-1">{t('salesInvoice.notesLabel')}</p>
              <p className="text-sm text-pp-fg">{sale.notes}</p>
            </div>
          )}
        </div>

        {/* Right Column - Summary */}
        <div className="w-full lg:w-72 space-y-4 flex-shrink-0">
          <div className="bg-pp-surface rounded border border-pp-border p-4 space-y-3">
            <div className="flex justify-between text-sm">
              <span className="text-pp-fg-muted">{t('salesInvoice.summaryCustomer')}</span>
              <span className="text-pp-fg">{sale.customerName || sale.customer?.name || t('common.walkIn')}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-pp-fg-muted">{t('salesInvoice.createdBy')}</span>
              <span className="text-pp-fg">{sale.user?.fullName || t('common.unknown')}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-pp-fg-muted">{t('salesInvoice.createdOn')}</span>
              <span className="text-pp-fg">{formatting.formatDateTime(sale.createdAt)}</span>
            </div>
            {sale.costCenterId && costCenters.length > 0 && (
              <div className="flex justify-between text-sm">
                <span className="text-pp-fg-muted">{t('salesInvoice.costCenter')}</span>
                <span className="text-pp-fg">
                  {costCenters.find(cc => cc.id === sale.costCenterId)?.name || '-'}
                </span>
              </div>
            )}
            {sale.salesOrderId && linkedOrderNo && (
              <div className="flex justify-between text-sm">
                <span className="text-pp-fg-muted">{t('salesInvoice.salesOrder')}</span>
                <Link
                  href={tenantSlug ? `/c/${tenantSlug}/sales-orders/${sale.salesOrderId}` : `/sales-orders/${sale.salesOrderId}`}
                  className="text-pp-primary hover:underline"
                >
                  {linkedOrderNo}
                </Link>
              </div>
            )}
            <hr className="border-pp-border" />
            <div className="flex justify-between text-sm font-semibold">
              <span className="text-pp-fg">{t('salesInvoice.summaryTotal')}</span>
              <span className="text-pp-fg">{formatting.formatMoney(sale.total, { symbol: true })}</span>
            </div>
            {hasBalanceDue && (
              <div className="flex justify-between text-sm font-semibold text-pp-warning">
                <span>{t('salesInvoice.summaryBalanceDue')}</span>
                <span>{displayMoney(balanceDueText, currency)}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Comments & Activity */}
      <DocumentCommentsAndActivity
        documentType="sales_invoice"
        documentId={id}
        entityType="sale"
      />

      {sale.isReturn && (
        <PrintPreview
          isOpen={showReceiptPreview}
          onClose={() => setShowReceiptPreview(false)}
          documentType="receipt"
          title={sale.invoiceNo}
          currencyCode={currency}
          branchTimeZone={sale.branchTimeZone}
        >
          {(settings) => (
            <ReceiptTemplate
              businessName={tenantName}
              settings={settings}
              sale={{
                ...sale,
                ...returnReceiptSummary(sale, currency),
                saleNo: sale.invoiceNo,
                cashier: sale.user ? { name: sale.user.fullName } : null,
                customer: sale.customer ? {
                  name: sale.customer.name,
                  phone: sale.customer.phone ?? null,
                  email: sale.customer.email ?? null,
                } : null,
                items: sale.items.map((item) => ({
                  ...item,
                  quantity: item.quantity,
                  totalPrice: item.total,
                  item: { name: item.itemName, sku: item.item?.sku ?? null },
                })),
              }}
            />
          )}
        </PrintPreview>
      )}

      {/* Void Modal */}
      <CancellationReasonModal
        salesInvoiceCaptions
        isOpen={showVoidModal}
        onClose={() => setShowVoidModal(false)}
        onConfirm={handleVoid}
        title={t('salesInvoice.voidInvoiceTitle')}
        itemName={t('salesInvoice.voidInvoiceItem', { invoiceNo: sale.invoiceNo })}
        processing={processing}
        documentType="sales_invoice"
      />

      <DocumentReturnModal
        kind="sale"
        documentId={sale.id}
        documentNo={sale.invoiceNo}
        currency={currency}
        isOpen={showReturnSelector}
        onClose={() => setShowReturnSelector(false)}
        onDocumentRefreshed={async () => {
          await fetchSale()
          await fetchRefunds()
        }}
      />

    </div>
  )
}
