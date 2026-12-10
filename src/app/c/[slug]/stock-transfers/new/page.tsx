'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ArrowRightLeft, ChevronLeft, Warehouse, Search, Plus, Minus, Trash2, Loader2 } from 'lucide-react'
import { toast } from '@/components/ui/toast'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { WarehouseSelector } from '@/components/ui/warehouse-selector'
import { useCompany } from '@/components/providers/CompanyContextProvider'

interface TransferItem {
  itemId: string
  name: string
  sku: string | null
  availableStock: number
  quantity: number
}

interface Item {
  id: string
  name: string
  sku: string | null
  currentStock: string
  availableStock: string
}

export default function NewStockTransferPage() {
  const router = useRouter()
  const { tenantSlug } = useCompany()
  const [fromWarehouseId, setFromWarehouseId] = useState<string | null>(null)
  const [toWarehouseId, setToWarehouseId] = useState<string | null>(null)
  const [notes, setNotes] = useState('')
  const [items, setItems] = useState<TransferItem[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [submitAndRequest, setSubmitAndRequest] = useState(false)

  // Item search
  const [search, setSearch] = useState('')
  const [searchResults, setSearchResults] = useState<Item[]>([])
  const [searching, setSearching] = useState(false)
  const [showResults, setShowResults] = useState(false)

  // Search for items in the source warehouse
  const searchItems = useCallback(async (query: string) => {
    if (!query.trim() || !fromWarehouseId) {
      setSearchResults([])
      return
    }

    setSearching(true)
    try {
      const params = new URLSearchParams({
        search: query,
        warehouseId: fromWarehouseId,
        pageSize: '20',
        all: 'true',
      })
      const res = await fetch(`/api/items?${params}`)
      if (res.ok) {
        const data = await res.json()
        const itemsArray = Array.isArray(data) ? data : []
        // Filter out items already in the list and those with no stock
        const filtered = itemsArray.filter((item: Item) =>
          parseFloat(item.availableStock) > 0 &&
          !items.some((i: TransferItem) => i.itemId === item.id)
        )
        setSearchResults(filtered)
      }
    } catch (error) {
      console.error('Error searching items:', error)
    } finally {
      setSearching(false)
    }
  }, [fromWarehouseId, items])

  useEffect(() => {
    const timeout = setTimeout(() => {
      searchItems(search)
    }, 300)
    return () => clearTimeout(timeout)
  }, [search, searchItems])

  function addItem(item: Item) {
    const available = parseFloat(item.availableStock)
    setItems([...items, {
      itemId: item.id,
      name: item.name,
      sku: item.sku,
      availableStock: available,
      quantity: 1,
    }])
    setSearch('')
    setSearchResults([])
    setShowResults(false)
  }

  function updateQuantity(index: number, delta: number) {
    const newItems = [...items]
    const item = newItems[index]
    const newQty = Math.max(1, Math.min(item.availableStock, item.quantity + delta))
    newItems[index] = { ...item, quantity: newQty }
    setItems(newItems)
  }

  function setQuantity(index: number, value: string) {
    const qty = parseInt(value) || 1
    const newItems = [...items]
    const item = newItems[index]
    newItems[index] = { ...item, quantity: Math.max(1, Math.min(item.availableStock, qty)) }
    setItems(newItems)
  }

  function removeItem(index: number) {
    setItems(items.filter((_, i) => i !== index))
  }

  async function handleSubmit(requestApproval: boolean = false) {
    if (!fromWarehouseId) {
      toast.error('Please select a source warehouse')
      return
    }
    if (!toWarehouseId) {
      toast.error('Please select a destination warehouse')
      return
    }
    if (fromWarehouseId === toWarehouseId) {
      toast.error('Source and destination warehouses must be different')
      return
    }
    if (items.length === 0) {
      toast.error('Please add at least one item to transfer')
      return
    }

    setSubmitting(true)
    setSubmitAndRequest(requestApproval)

    try {
      // Create the transfer
      const res = await fetch('/api/stock-transfers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromWarehouseId,
          toWarehouseId,
          notes: notes.trim() || null,
          items: items.map(i => ({
            itemId: i.itemId,
            quantity: i.quantity,
          })),
        }),
      })

      if (!res.ok) {
        const data = await res.json()
        toast.error(data.error || 'Failed to create transfer')
        return
      }

      const transfer = await res.json()

      // If requesting approval, update status
      if (requestApproval) {
        const approvalRes = await fetch(`/api/stock-transfers/${transfer.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'submit_for_approval' }),
        })

        if (approvalRes.ok) {
          toast.success('Transfer created and submitted for approval')
        } else {
          toast.success('Transfer created as draft')
        }
      } else {
        toast.success('Transfer created as draft')
      }

      router.push(`/c/${tenantSlug}/stock-transfers/${transfer.id}`)
    } catch (error) {
      console.error('Error creating transfer:', error)
      toast.error('Failed to create transfer')
    } finally {
      setSubmitting(false)
      setSubmitAndRequest(false)
    }
  }

  return (
    <div className="max-w-4xl mx-auto">
      <div className="flex items-center gap-4 mb-6">
        <Link
          href={`/c/${tenantSlug}/stock-transfers`}
          aria-label="Back to stock transfers"
          className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 hover:bg-pp-surface-2 rounded"
        >
          <ChevronLeft size={20} className="rtl:-scale-x-100" />
        </Link>
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <ArrowRightLeft size={24} />
            New Stock Transfer
          </h1>
          <p className="text-sm text-pp-fg-muted mt-1">
            Transfer inventory between warehouses
          </p>
        </div>
      </div>

      <div className="bg-pp-surface rounded-md border p-6 space-y-6">
        {/* Warehouse Selection */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-2">
              <Warehouse size={16} className="inline me-1" />
              From Warehouse *
            </label>
            <WarehouseSelector
              value={fromWarehouseId}
              onChange={(id) => {
                setFromWarehouseId(id)
                // Clear items when changing source warehouse
                if (id !== fromWarehouseId) {
                  setItems([])
                }
              }}
              required
              placeholder="Select source warehouse"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-2">
              <Warehouse size={16} className="inline me-1" />
              To Warehouse *
            </label>
            <WarehouseSelector
              value={toWarehouseId}
              onChange={setToWarehouseId}
              purpose="transfer-destination"
              required
              placeholder="Select destination warehouse"
            />
          </div>
        </div>

        {/* Notes */}
        <div>
          <label className="block text-sm font-medium text-pp-fg-soft mb-2">
            Notes
          </label>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            className="w-full px-3 py-2 border rounded focus:ring-2 focus:ring-pp-ring"
            placeholder="Optional notes for this transfer..."
          />
        </div>

        {/* Item Search */}
        <div>
          <label className="block text-sm font-medium text-pp-fg-soft mb-2">
            Add Items *
          </label>
          <div className="relative">
            <Search className="absolute start-3 top-1/2 transform -translate-y-1/2 text-pp-fg-muted" size={20} />
            <Input
              type="text"
              placeholder={fromWarehouseId ? "Search items by name or SKU..." : "Select source warehouse first"}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setShowResults(true)
              }}
              onFocus={() => setShowResults(true)}
              disabled={!fromWarehouseId}
              className="h-auto min-h-[44px] xl:min-h-0 w-full ps-10 pe-4 py-2 border-pp-border bg-pp-surface text-pp-fg rounded focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-primary disabled:bg-pp-surface-2 dark:disabled:bg-pp-surface-2 text-[16px] sm:text-[16px] md:text-sm dark:bg-pp-surface placeholder:text-pp-fg-muted"
            />
            {searching && (
              <Loader2 size={20} className="absolute end-3 top-1/2 transform -translate-y-1/2 animate-spin text-pp-fg-muted" />
            )}
          </div>

          {/* Search Results Dropdown */}
          {showResults && searchResults.length > 0 && (
            <div className="absolute z-10 w-full mt-1 bg-pp-surface border rounded shadow-pp-lg max-h-60 overflow-y-auto">
              {searchResults.map((item) => (
                <button
                  key={item.id}
                  onClick={() => addItem(item)}
                  className="w-full min-h-[44px] px-4 py-3 text-start hover:bg-pp-info-soft flex justify-between items-center border-b last:border-b-0"
                >
                  <div>
                    <div className="font-medium">{item.name}</div>
                    <div className="text-sm text-pp-fg-muted">{item.sku ? <bdi dir="ltr">{item.sku}</bdi> : 'No SKU'}</div>
                  </div>
                  <div className="text-sm text-pp-fg-muted">
                    Available: {parseFloat(item.availableStock).toFixed(0)}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Items List */}
        {items.length > 0 && (
          <div className="border rounded overflow-hidden">
            <div className="overflow-x-auto">
            <table className="w-full text-xs md:text-sm">
              <thead className="bg-pp-surface-2">
                <tr>
                  <th className="px-4 py-3 text-start text-xs md:text-sm font-medium text-pp-fg-soft">Item</th>
                  <th className="px-4 py-3 text-end text-xs md:text-sm font-medium text-pp-fg-soft">Available</th>
                  <th className="px-4 py-3 text-center text-xs md:text-sm font-medium text-pp-fg-soft w-48">Quantity</th>
                  <th className="px-4 py-3 text-end text-xs md:text-sm font-medium text-pp-fg-soft w-20"></th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {items.map((item, index) => (
                  <tr key={item.itemId}>
                    <td className="px-4 py-3">
                      <div className="font-medium">{item.name}</div>
                      <div className="text-sm text-pp-fg-muted">{item.sku ? <bdi dir="ltr">{item.sku}</bdi> : 'No SKU'}</div>
                    </td>
                    <td className="px-4 py-3 text-end text-pp-fg-soft">
                      {item.availableStock.toFixed(0)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-center gap-2">
                        <Button
                          variant="outline"
                          onClick={() => updateQuantity(index, -1)}
                          disabled={item.quantity <= 1}
                          aria-label={`Decrease quantity for ${item.name}`}
                          className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1 rounded bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 disabled:opacity-50 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
                        >
                          <Minus size={16} />
                        </Button>
                        <Input
                          type="number"
                          value={item.quantity}
                          onChange={(e) => setQuantity(index, e.target.value)}
                          min={1}
                          max={item.availableStock}
                          aria-label={`Quantity for ${item.name}`}
                          className="h-auto min-h-[44px] xl:min-h-0 w-20 px-2 py-1 text-center border-pp-border bg-pp-surface text-pp-fg rounded focus-visible:ring-pp-ring focus-visible:border-pp-primary text-[16px] sm:text-[16px] md:text-sm dark:bg-pp-surface placeholder:text-pp-fg-muted"
                        />
                        <Button
                          variant="outline"
                          onClick={() => updateQuantity(index, 1)}
                          disabled={item.quantity >= item.availableStock}
                          aria-label={`Increase quantity for ${item.name}`}
                          className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1 rounded bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 disabled:opacity-50 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
                        >
                          <Plus size={16} />
                        </Button>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-end">
                      <Button
                        variant="ghost"
                        onClick={() => removeItem(index)}
                        aria-label={`Remove ${item.name}`}
                        className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1.5 text-pp-danger hover:bg-pp-danger-soft hover:text-pp-danger dark:hover:bg-pp-danger-soft dark:hover:text-pp-danger rounded"
                      >
                        <Trash2 size={18} />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        )}

        {items.length === 0 && fromWarehouseId && (
          <div className="text-center py-8 text-pp-fg-muted border-2 border-dashed rounded">
            Search and add items to transfer
          </div>
        )}

        {/* Actions */}
        <div className="flex flex-wrap justify-end gap-3 pt-4 border-t">
          <Link
            href={`/c/${tenantSlug}/stock-transfers`}
            className="inline-flex items-center justify-center min-h-[44px] xl:min-h-0 px-4 py-2 border rounded hover:bg-pp-surface-2"
          >
            Cancel
          </Link>
          <Button
            variant="outline"
            onClick={() => handleSubmit(false)}
            disabled={submitting || items.length === 0}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-surface border-pp-border text-pp-fg-soft rounded hover:bg-pp-surface-2 disabled:opacity-50 flex items-center gap-2 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
          >
            {submitting && !submitAndRequest && <Loader2 size={16} className="animate-spin" />}
            Save as Draft
          </Button>
          <Button
            onClick={() => handleSubmit(true)}
            disabled={submitting || items.length === 0}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
          >
            {submitting && submitAndRequest && <Loader2 size={16} className="animate-spin" />}
            Create & Request Approval
          </Button>
        </div>
      </div>
    </div>
  )
}
