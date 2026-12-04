'use client'

import { useState, useCallback, useEffect } from 'react'
import { moneyInputStep } from '@/lib/money'
import { displayMoney, moneyText } from '@/lib/utils/money-values'
import { CreditCard, Eye, Play, Ban, Trash2, RefreshCw, X, Loader2, DollarSign } from 'lucide-react'
import { usePaginatedData, useCurrency } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Pagination, StatusBadge, EmptyState } from '@/components/ui'
import { PageLoading } from '@/components/ui/loading-spinner'
import { ListPageLayout } from '@/components/layout/ListPageLayout'

interface Customer {
  id: string
  name: string
  email: string | null
  phone: string | null
}

interface User {
  id: string
  fullName: string
}

interface Sale {
  id: string
  invoiceNo: string
}

interface GiftCardTransaction {
  id: string
  type: string
  amount: string
  balanceAfter: string
  saleId: string | null
  createdAt: string
  sale?: Sale | null
  createdByUser?: User | null
}

interface GiftCard {
  id: string
  cardNumber: string
  pin: string | null
  initialBalance: string
  currentBalance: string
  status: 'inactive' | 'active' | 'used' | 'expired' | 'blocked'
  expiryDate: string | null
  issuedTo: string | null
  createdBy: string | null
  createdAt: string
  issuedToCustomer?: Customer | null
  createdByUser?: User | null
  transactions?: GiftCardTransaction[]
}

const STATUS_OPTIONS = [
  { value: '', label: 'All Statuses' },
  { value: 'inactive', label: 'Inactive' },
  { value: 'active', label: 'Active' },
  { value: 'used', label: 'Used' },
  { value: 'blocked', label: 'Blocked' },
  { value: 'expired', label: 'Expired' },
]

function generateCardNumber(): string {
  const segments = []
  for (let i = 0; i < 4; i++) {
    segments.push(Math.floor(1000 + Math.random() * 9000).toString())
  }
  return segments.join('-')
}

function formatDate(dateString: string | null): string {
  if (!dateString) return '-'
  return new Date(dateString).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

function formatDateTime(dateString: string): string {
  return new Date(dateString).toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export default function GiftCardsPage() {
  const { currency } = useCurrency()
  const [statusFilter, setStatusFilter] = useState('')
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [showDetailModal, setShowDetailModal] = useState(false)
  const [showReloadModal, setShowReloadModal] = useState(false)
  const [selectedCard, setSelectedCard] = useState<GiftCard | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState<{ open: boolean; id: string | null; cardNumber: string }>({ open: false, id: null, cardNumber: '' })
  const [blockConfirm, setBlockConfirm] = useState<{ open: boolean; id: string | null; cardNumber: string }>({ open: false, id: null, cardNumber: '' })
  const [activating, setActivating] = useState<string | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [customers, setCustomers] = useState<Customer[]>([])
  const [loadingCustomers, setLoadingCustomers] = useState(false)

  // Form state for create modal
  const [formData, setFormData] = useState({
    cardNumber: '',
    initialBalance: '',
    pin: '',
    expiryDate: '',
    issuedTo: '',
  })
  const [submitting, setSubmitting] = useState(false)

  // Reload modal state
  const [reloadAmount, setReloadAmount] = useState('')
  const [reloading, setReloading] = useState(false)

  const {
    data: giftCards,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    setAdditionalParams,
    refresh,
  } = usePaginatedData<GiftCard>({
    endpoint: '/api/gift-cards',
    entityType: 'gift-card',
    storageKey: 'gift-cards-page-size',
    additionalParams: statusFilter ? { status: statusFilter } : {},
  })

  // Update filters when status changes
  useEffect(() => {
    setAdditionalParams(statusFilter ? { status: statusFilter } : {})
  }, [statusFilter, setAdditionalParams])

  // Fetch customers for the create modal
  const fetchCustomers = useCallback(async () => {
    setLoadingCustomers(true)
    try {
      const res = await fetch('/api/customers?all=true')
      if (res.ok) {
        const data = await res.json()
        setCustomers(Array.isArray(data) ? data : data.data || [])
      }
    } catch (error) {
      console.error('Error fetching customers:', error)
    } finally {
      setLoadingCustomers(false)
    }
  }, [])

  // Fetch card details with transactions
  const fetchCardDetail = useCallback(async (cardId: string) => {
    setLoadingDetail(true)
    try {
      const res = await fetch(`/api/gift-cards/${cardId}`)
      if (res.ok) {
        const data = await res.json()
        setSelectedCard(data)
      } else {
        toast.error('Failed to load gift card details')
      }
    } catch (error) {
      console.error('Error fetching gift card:', error)
      toast.error('Failed to load gift card details')
    } finally {
      setLoadingDetail(false)
    }
  }, [])

  function openCreateModal() {
    setFormData({
      cardNumber: generateCardNumber(),
      initialBalance: '',
      pin: '',
      expiryDate: '',
      issuedTo: '',
    })
    fetchCustomers()
    setShowCreateModal(true)
  }

  function closeCreateModal() {
    setShowCreateModal(false)
    setFormData({
      cardNumber: '',
      initialBalance: '',
      pin: '',
      expiryDate: '',
      issuedTo: '',
    })
  }

  function openDetailModal(card: GiftCard) {
    setSelectedCard(card)
    setShowDetailModal(true)
    fetchCardDetail(card.id)
  }

  function closeDetailModal() {
    setShowDetailModal(false)
    setSelectedCard(null)
  }

  function openReloadModal(card: GiftCard) {
    setSelectedCard(card)
    setReloadAmount('')
    setShowReloadModal(true)
  }

  function closeReloadModal() {
    setShowReloadModal(false)
    setReloadAmount('')
    setSelectedCard(null)
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()

    if (!formData.cardNumber.trim()) {
      toast.error('Card number is required')
      return
    }

    const balance = parseFloat(formData.initialBalance)
    if (isNaN(balance) || balance <= 0) {
      toast.error('Initial balance must be greater than zero')
      return
    }

    setSubmitting(true)
    try {
      const res = await fetch('/api/gift-cards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cardNumber: formData.cardNumber.trim(),
          initialBalance: balance,
          pin: formData.pin || null,
          expiryDate: formData.expiryDate || null,
          issuedTo: formData.issuedTo || null,
        }),
      })

      if (res.ok) {
        toast.success('Gift card created')
        closeCreateModal()
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to create gift card')
      }
    } catch (error) {
      console.error('Error creating gift card:', error)
      toast.error('Failed to create gift card')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleActivate(cardId: string) {
    setActivating(cardId)
    try {
      const res = await fetch(`/api/gift-cards/${cardId}/activate`, {
        method: 'POST',
      })

      if (res.ok) {
        toast.success('Gift card activated')
        refresh()
        if (selectedCard?.id === cardId) {
          fetchCardDetail(cardId)
        }
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to activate gift card')
      }
    } catch (error) {
      console.error('Error activating gift card:', error)
      toast.error('Failed to activate gift card')
    } finally {
      setActivating(null)
    }
  }

  async function handleBlock() {
    if (!blockConfirm.id) return

    try {
      const res = await fetch(`/api/gift-cards/${blockConfirm.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'blocked' }),
      })

      if (res.ok) {
        toast.success('Gift card blocked')
        refresh()
        if (selectedCard?.id === blockConfirm.id) {
          fetchCardDetail(blockConfirm.id)
        }
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to block gift card')
      }
    } catch (error) {
      console.error('Error blocking gift card:', error)
      toast.error('Failed to block gift card')
    } finally {
      setBlockConfirm({ open: false, id: null, cardNumber: '' })
    }
  }

  async function handleDelete() {
    if (!deleteConfirm.id) return

    try {
      const res = await fetch(`/api/gift-cards/${deleteConfirm.id}`, {
        method: 'DELETE',
      })

      if (res.ok) {
        toast.success('Gift card deleted')
        refresh()
        if (selectedCard?.id === deleteConfirm.id) {
          closeDetailModal()
        }
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to delete gift card')
      }
    } catch (error) {
      console.error('Error deleting gift card:', error)
      toast.error('Failed to delete gift card')
    } finally {
      setDeleteConfirm({ open: false, id: null, cardNumber: '' })
    }
  }

  async function handleReload(e: React.FormEvent) {
    e.preventDefault()

    const amount = parseFloat(reloadAmount)
    if (isNaN(amount) || amount <= 0) {
      toast.error('Amount must be greater than zero')
      return
    }

    if (!selectedCard) return

    setReloading(true)
    try {
      const res = await fetch(`/api/gift-cards/${selectedCard.id}/reload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount }),
      })

      if (res.ok) {
        toast.success(`${displayMoney(amount, currency, { symbol: true })} added to gift card`)
        closeReloadModal()
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to reload gift card')
      }
    } catch (error) {
      console.error('Error reloading gift card:', error)
      toast.error('Failed to reload gift card')
    } finally {
      setReloading(false)
    }
  }

  if (loading && giftCards.length === 0) {
    return <PageLoading text="Loading gift cards..." />
  }

  return (
    <ListPageLayout
      module="Settings"
      moduleHref="/settings"
      title="Gift Cards"
      actionButton={{ label: 'Create Gift Card', onClick: openCreateModal }}
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder="Search by card number..."
      filterContent={
        <>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
          >
            {STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
          {statusFilter && (
            <button
              type="button"
              onClick={() => setStatusFilter('')}
              aria-label="Clear status filter"
              className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center text-xs text-pp-fg-muted hover:text-pp-danger px-2 py-1.5"
            >
              <X size={14} />
            </button>
          )}
        </>
      }
    >
      <div className="p-4 flex-1 flex flex-col">
        <div className="bg-pp-surface rounded border border-pp-border flex-1 overflow-hidden flex flex-col">
          <div className="overflow-x-auto flex-1">
            <table className="w-full text-xs sm:text-sm">
              <caption className="sr-only">List of gift cards</caption>
              <thead className="bg-pp-surface-2 table-sticky-header">
                <tr>
                  <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">Card Number</th>
                  <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">Balance</th>
                  <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">Status</th>
                  <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">Expiry Date</th>
                  <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">Issued To</th>
                  <th scope="col" className="px-4 py-3 text-end text-xs font-medium text-pp-fg-muted uppercase tracking-wider">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pp-border">
                {giftCards.length === 0 ? (
                  <tr>
                    <td colSpan={6}>
                      <EmptyState
                        title={search ? 'No gift cards match your search' : 'No gift cards yet'}
                        description={search ? 'Try adjusting your search terms' : 'Create your first gift card using the button above'}
                      />
                    </td>
                  </tr>
                ) : (
                  giftCards.map((card) => (
                    <tr key={card.id} className="hover:bg-pp-surface-2">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <CreditCard size={16} className="text-pp-fg-muted shrink-0" />
                          <span className="font-mono font-medium text-pp-fg"><bdi dir="ltr">{card.cardNumber}</bdi></span>
                        </div>
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        <div className="flex flex-col">
                          <span className="font-medium text-pp-fg">
                            <bdi>{displayMoney(parseFloat(card.currentBalance), currency, { symbol: true })}</bdi>
                          </span>
                          {card.currentBalance !== card.initialBalance && (
                            <span className="text-xs text-pp-fg-muted">
                              of <bdi>{displayMoney(parseFloat(card.initialBalance), currency, { symbol: true })}</bdi>
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={card.status} size="sm" />
                      </td>
                      <td className="px-4 py-3 text-pp-fg-soft">
                        {formatDate(card.expiryDate)}
                      </td>
                      <td className="px-4 py-3 text-pp-fg-soft">
                        {card.issuedToCustomer?.name || '-'}
                      </td>
                      <td className="px-4 py-3 text-end">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => openDetailModal(card)}
                            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-fg-muted hover:text-pp-accent hover:bg-pp-accent-soft rounded transition-colors"
                            title="View Details"
                            aria-label="View Details"
                          >
                            <Eye size={16} />
                          </button>
                          {card.status === 'inactive' && (
                            <button
                              type="button"
                              onClick={() => handleActivate(card.id)}
                              disabled={activating === card.id}
                              className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-fg-muted hover:text-pp-success hover:bg-pp-success-soft rounded transition-colors disabled:opacity-50"
                              title="Activate"
                              aria-label="Activate"
                            >
                              {activating === card.id ? (
                                <Loader2 size={16} className="animate-spin" />
                              ) : (
                                <Play size={16} />
                              )}
                            </button>
                          )}
                          {(card.status === 'active' || card.status === 'used') && (
                            <button
                              type="button"
                              onClick={() => openReloadModal(card)}
                              className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-fg-muted hover:text-pp-info hover:bg-pp-info-soft rounded transition-colors"
                              title="Reload Balance"
                              aria-label="Reload Balance"
                            >
                              <DollarSign size={16} />
                            </button>
                          )}
                          {card.status !== 'blocked' && card.status !== 'expired' && (
                            <button
                              type="button"
                              onClick={() => setBlockConfirm({ open: true, id: card.id, cardNumber: card.cardNumber })}
                              className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-fg-muted hover:text-pp-warning hover:bg-pp-warning-soft rounded transition-colors"
                              title="Block"
                              aria-label="Block"
                            >
                              <Ban size={16} />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setDeleteConfirm({ open: true, id: card.id, cardNumber: card.cardNumber })}
                            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-fg-muted hover:text-pp-danger hover:bg-pp-danger-soft rounded transition-colors"
                            title="Delete"
                            aria-label="Delete"
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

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

      {/* Create Modal */}
      <Modal
        isOpen={showCreateModal}
        onClose={() => { if (!submitting) closeCreateModal() }}
        title="Create Gift Card"
        size="sm"
        footer={
          <ModalFooter>
            <Button
              type="button"
              variant="outline"
              onClick={closeCreateModal}
              disabled={submitting}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border-pp-border-strong bg-pp-surface text-pp-fg rounded hover:bg-pp-surface-2 shadow-none active:bg-pp-surface-3 dark:bg-pp-surface dark:text-pp-fg dark:border-pp-border-strong dark:hover:bg-pp-surface-2"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="create-gift-card-form"
              disabled={submitting}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
            >
              {submitting && <Loader2 size={16} className="animate-spin" />}
              Create
            </Button>
          </ModalFooter>
        }
      >
        <form id="create-gift-card-form" onSubmit={handleCreate} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              Card Number *
            </label>
            <div className="flex gap-2">
              <Input
                type="text"
                value={formData.cardNumber}
                onChange={(e) => setFormData({ ...formData, cardNumber: e.target.value })}
                className="h-auto min-h-[44px] xl:min-h-0 flex-1 px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-accent font-mono"
                required
              />
              <button
                type="button"
                onClick={() => setFormData({ ...formData, cardNumber: generateCardNumber() })}
                className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg-muted rounded hover:bg-pp-surface-2 transition-colors"
                title="Generate new number"
                aria-label="Generate new number"
              >
                <RefreshCw size={18} />
              </button>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              Initial Balance *
            </label>
            <Input
              type="number"
              step={moneyInputStep(currency)}
              min="0.01"
              value={formData.initialBalance}
              onChange={(e) => setFormData({ ...formData, initialBalance: e.target.value })}
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-accent"
              placeholder={moneyText(0, currency)}
              required
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              PIN (Optional)
            </label>
            <Input
              type="text"
              value={formData.pin}
              onChange={(e) => setFormData({ ...formData, pin: e.target.value })}
              maxLength={10}
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-accent"
              placeholder="Enter PIN"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              Expiry Date (Optional)
            </label>
            <Input
              type="date"
              value={formData.expiryDate}
              onChange={(e) => setFormData({ ...formData, expiryDate: e.target.value })}
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-accent"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              Issue to Customer (Optional)
            </label>
            <select
              value={formData.issuedTo}
              onChange={(e) => setFormData({ ...formData, issuedTo: e.target.value })}
              className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
              disabled={loadingCustomers}
            >
              <option value="">Select a customer</option>
              {customers.map((customer) => (
                <option key={customer.id} value={customer.id}>
                  {customer.name}
                </option>
              ))}
            </select>
          </div>
        </form>
      </Modal>

      {/* Detail Modal */}
      <Modal
        isOpen={showDetailModal && !!selectedCard}
        onClose={() => { if (!selectedCard || activating !== selectedCard.id) closeDetailModal() }}
        title={
          selectedCard ? (
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-pp-info-soft rounded-md flex items-center justify-center shrink-0">
                <CreditCard className="text-pp-info" size={20} />
              </div>
              <div>
                <div className="text-lg font-semibold text-pp-fg font-mono">
                  <bdi dir="ltr">{selectedCard.cardNumber}</bdi>
                </div>
                <StatusBadge status={selectedCard.status} size="sm" />
              </div>
            </div>
          ) : 'Gift Card'
        }
        size="lg"
        footer={
          selectedCard ? (
            <div className="flex flex-wrap justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                {selectedCard.status === 'inactive' && (
                  <Button
                    type="button"
                    onClick={() => handleActivate(selectedCard.id)}
                    disabled={activating === selectedCard.id}
                    className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-2 bg-pp-success text-pp-primary-fg rounded hover:bg-pp-success/90 active:bg-pp-success/90 disabled:opacity-50"
                  >
                    {activating === selectedCard.id ? (
                      <Loader2 size={16} className="animate-spin" />
                    ) : (
                      <Play size={16} />
                    )}
                    Activate
                  </Button>
                )}
                {(selectedCard.status === 'active' || selectedCard.status === 'used') && (
                  <Button
                    type="button"
                    onClick={() => {
                      closeDetailModal()
                      openReloadModal(selectedCard)
                    }}
                    className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover"
                  >
                    <DollarSign size={16} />
                    Reload
                  </Button>
                )}
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={closeDetailModal}
                disabled={activating === selectedCard.id}
                className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border-pp-border-strong bg-pp-surface text-pp-fg rounded hover:bg-pp-surface-2 shadow-none active:bg-pp-surface-3 dark:bg-pp-surface dark:text-pp-fg dark:border-pp-border-strong dark:hover:bg-pp-surface-2"
              >
                Close
              </Button>
            </div>
          ) : undefined
        }
      >
        {selectedCard && (
          loadingDetail ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 size={24} className="animate-spin text-pp-fg-muted" />
            </div>
          ) : (
            <div className="space-y-6">
              {/* Card Info */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="bg-pp-surface-2 rounded p-4">
                  <div className="text-sm text-pp-fg-muted mb-1">Current Balance</div>
                  <div className="text-2xl font-bold text-pp-fg tabular-nums">
                    <bdi>{displayMoney(parseFloat(selectedCard.currentBalance), currency, { symbol: true })}</bdi>
                  </div>
                </div>
                <div className="bg-pp-surface-2 rounded p-4">
                  <div className="text-sm text-pp-fg-muted mb-1">Initial Balance</div>
                  <div className="text-2xl font-bold text-pp-fg tabular-nums">
                    <bdi>{displayMoney(parseFloat(selectedCard.initialBalance), currency, { symbol: true })}</bdi>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                <div>
                  <span className="text-pp-fg-muted">Expiry Date:</span>
                  <span className="ms-2 text-pp-fg">{formatDate(selectedCard.expiryDate)}</span>
                </div>
                <div>
                  <span className="text-pp-fg-muted">PIN:</span>
                  <span className="ms-2 text-pp-fg font-mono"><bdi dir="ltr">{selectedCard.pin || '-'}</bdi></span>
                </div>
                <div>
                  <span className="text-pp-fg-muted">Issued To:</span>
                  <span className="ms-2 text-pp-fg">
                    {selectedCard.issuedToCustomer?.name || '-'}
                  </span>
                </div>
                <div>
                  <span className="text-pp-fg-muted">Created By:</span>
                  <span className="ms-2 text-pp-fg">
                    {selectedCard.createdByUser?.fullName || '-'}
                  </span>
                </div>
                <div className="sm:col-span-2">
                  <span className="text-pp-fg-muted">Created At:</span>
                  <span className="ms-2 text-pp-fg">{formatDateTime(selectedCard.createdAt)}</span>
                </div>
              </div>

              {/* Transaction History */}
              <div>
                <h3 className="text-sm font-semibold text-pp-fg uppercase tracking-wider mb-3">
                  Transaction History
                </h3>
                {selectedCard.transactions && selectedCard.transactions.length > 0 ? (
                  <div className="border border-pp-border rounded overflow-x-auto">
                    <table className="w-full text-xs sm:text-sm">
                      <thead className="bg-pp-surface-2">
                        <tr>
                          <th className="px-3 py-2 text-start text-xs font-medium text-pp-fg-muted uppercase">Type</th>
                          <th className="px-3 py-2 text-end text-xs font-medium text-pp-fg-muted uppercase">Amount</th>
                          <th className="px-3 py-2 text-end text-xs font-medium text-pp-fg-muted uppercase">Balance</th>
                          <th className="px-3 py-2 text-start text-xs font-medium text-pp-fg-muted uppercase">Reference</th>
                          <th className="px-3 py-2 text-start text-xs font-medium text-pp-fg-muted uppercase">Date</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-pp-border">
                        {selectedCard.transactions.map((tx) => (
                          <tr key={tx.id} className="hover:bg-pp-surface-2">
                            <td className="px-3 py-2 capitalize text-pp-fg">
                              {tx.type}
                            </td>
                            <td className={`px-3 py-2 text-end font-medium tabular-nums ${
                              tx.type === 'reload' || tx.type === 'refund'
                                ? 'text-pp-success'
                                : 'text-pp-danger'
                            }`}>
                              <bdi>
                                {tx.type === 'reload' || tx.type === 'refund' ? '+' : '-'}
                                {displayMoney(parseFloat(tx.amount), currency, { symbol: true })}
                              </bdi>
                            </td>
                            <td className="px-3 py-2 text-end text-pp-fg-soft tabular-nums">
                              <bdi>{displayMoney(parseFloat(tx.balanceAfter), currency, { symbol: true })}</bdi>
                            </td>
                            <td className="px-3 py-2 text-pp-fg-soft">
                              {tx.sale?.invoiceNo ? <bdi dir="ltr">{tx.sale.invoiceNo}</bdi> : '-'}
                            </td>
                            <td className="px-3 py-2 text-pp-fg-soft">
                              {formatDateTime(tx.createdAt)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="text-center py-8 text-pp-fg-muted bg-pp-surface-2 rounded">
                    <CreditCard size={32} className="mx-auto mb-2 opacity-50" />
                    <p>No transactions yet</p>
                  </div>
                )}
              </div>
            </div>
          )
        )}
      </Modal>

      {/* Reload Modal */}
      <Modal
        isOpen={showReloadModal && !!selectedCard}
        onClose={() => { if (!reloading) closeReloadModal() }}
        title="Reload Gift Card"
        size="sm"
        footer={
          <ModalFooter>
            <Button
              type="button"
              variant="outline"
              onClick={closeReloadModal}
              disabled={reloading}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border-pp-border-strong bg-pp-surface text-pp-fg rounded hover:bg-pp-surface-2 shadow-none active:bg-pp-surface-3 dark:bg-pp-surface dark:text-pp-fg dark:border-pp-border-strong dark:hover:bg-pp-surface-2"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="reload-gift-card-form"
              disabled={reloading}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
            >
              {reloading && <Loader2 size={16} className="animate-spin" />}
              Add Balance
            </Button>
          </ModalFooter>
        }
      >
        {selectedCard && (
          <form id="reload-gift-card-form" onSubmit={handleReload} className="space-y-4">
            <div className="bg-pp-surface-2 rounded p-4">
              <div className="text-sm text-pp-fg-muted mb-1">Card Number</div>
              <div className="font-mono font-medium text-pp-fg"><bdi dir="ltr">{selectedCard.cardNumber}</bdi></div>
              <div className="text-sm text-pp-fg-muted mt-2">Current Balance</div>
              <div className="font-semibold text-pp-fg tabular-nums">
                <bdi>{displayMoney(parseFloat(selectedCard.currentBalance), currency, { symbol: true })}</bdi>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                Amount to Add *
              </label>
              <Input
                type="number"
                step={moneyInputStep(currency)}
                min="0.01"
                value={reloadAmount}
                onChange={(e) => setReloadAmount(e.target.value)}
                className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-accent"
                placeholder={moneyText(0, currency)}
                required
                autoFocus
              />
            </div>

            {reloadAmount && parseFloat(reloadAmount) > 0 && (
              <div className="bg-pp-success-soft rounded p-3 text-sm tabular-nums">
                <span className="text-pp-success">New Balance: </span>
                <span className="font-semibold text-pp-success">
                  <bdi>{displayMoney(parseFloat(selectedCard.currentBalance) + parseFloat(reloadAmount), currency, { symbol: true })}</bdi>
                </span>
              </div>
            )}
          </form>
        )}
      </Modal>

      {/* Block Confirmation */}
      <ConfirmModal
        isOpen={blockConfirm.open}
        onClose={() => setBlockConfirm({ open: false, id: null, cardNumber: '' })}
        onConfirm={handleBlock}
        title="Block Gift Card"
        message={`Are you sure you want to block gift card "${blockConfirm.cardNumber}"? The card will no longer be usable.`}
        confirmText="Block"
        variant="danger"
      />

      {/* Delete Confirmation */}
      <ConfirmModal
        isOpen={deleteConfirm.open}
        onClose={() => setDeleteConfirm({ open: false, id: null, cardNumber: '' })}
        onConfirm={handleDelete}
        title="Delete Gift Card"
        message={`Are you sure you want to delete gift card "${deleteConfirm.cardNumber}"? This action cannot be undone. Note: Cards with transaction history cannot be deleted.`}
        confirmText="Delete"
        variant="danger"
      />
    </ListPageLayout>
  )
}
