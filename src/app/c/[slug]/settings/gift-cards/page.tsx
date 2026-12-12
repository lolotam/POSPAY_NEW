'use client'

import { useState, useCallback, useEffect } from 'react'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { addMoney, moneyInputStep } from '@/lib/money'
import { amountTextOf, displayMoney, moneyText } from '@/lib/utils/money-values'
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
import { useTranslations } from 'next-intl'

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

function GiftCardsPageInner() {
  const { currency } = useCurrency()
  const t = useTranslations('posCheckout')

  const statusOptions = [
    { value: '', label: t('giftCards.statusAll') },
    { value: 'inactive', label: t('giftCards.statusInactive') },
    { value: 'active', label: t('giftCards.statusActive') },
    { value: 'used', label: t('giftCards.statusUsed') },
    { value: 'blocked', label: t('giftCards.statusBlocked') },
    { value: 'expired', label: t('giftCards.statusExpired') },
  ]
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
        toast.error(t('giftCards.failedToLoad'))
      }
    } catch (error) {
      console.error('Error fetching gift card:', error)
      toast.error(t('giftCards.failedToLoad'))
    } finally {
      setLoadingDetail(false)
    }
  }, [t])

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
      toast.error(t('giftCards.cardNumberRequired'))
      return
    }

    const balance = parseFloat(formData.initialBalance)
    if (isNaN(balance) || balance <= 0) {
      toast.error(t('giftCards.initialBalanceRequired'))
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
        toast.success(t('giftCards.created'))
        closeCreateModal()
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || t('giftCards.failedToCreate'))
      }
    } catch (error) {
      console.error('Error creating gift card:', error)
      toast.error(t('giftCards.failedToCreate'))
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
        toast.success(t('giftCards.activated'))
        refresh()
        if (selectedCard?.id === cardId) {
          fetchCardDetail(cardId)
        }
      } else {
        const data = await res.json()
        toast.error(data.error || t('giftCards.failedToActivate'))
      }
    } catch (error) {
      console.error('Error activating gift card:', error)
      toast.error(t('giftCards.failedToActivate'))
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
        toast.success(t('giftCards.blocked'))
        refresh()
        if (selectedCard?.id === blockConfirm.id) {
          fetchCardDetail(blockConfirm.id)
        }
      } else {
        const data = await res.json()
        toast.error(data.error || t('giftCards.failedToBlock'))
      }
    } catch (error) {
      console.error('Error blocking gift card:', error)
      toast.error(t('giftCards.failedToBlock'))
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
        toast.success(t('giftCards.deleted'))
        refresh()
        if (selectedCard?.id === deleteConfirm.id) {
          closeDetailModal()
        }
      } else {
        const data = await res.json()
        toast.error(data.error || t('giftCards.failedToDelete'))
      }
    } catch (error) {
      console.error('Error deleting gift card:', error)
      toast.error(t('giftCards.failedToDelete'))
    } finally {
      setDeleteConfirm({ open: false, id: null, cardNumber: '' })
    }
  }

  async function handleReload(e: React.FormEvent) {
    e.preventDefault()

    const amount = parseFloat(reloadAmount)
    if (isNaN(amount) || amount <= 0) {
      toast.error(t('giftCards.amountMustBePositive'))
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
        toast.success(t('giftCards.amountAdded', { amount: displayMoney(amount, currency, { symbol: true }) }))
        closeReloadModal()
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || t('giftCards.failedToReload'))
      }
    } catch (error) {
      console.error('Error reloading gift card:', error)
      toast.error(t('giftCards.failedToReload'))
    } finally {
      setReloading(false)
    }
  }

  if (loading && giftCards.length === 0) {
    return <PageLoading text={t('giftCards.loading')} />
  }

  return (
    <ListPageLayout
      module="Settings"
      moduleHref="/settings"
      title={t('giftCards.title')}
      actionButton={{ label: t('giftCards.create'), onClick: openCreateModal }}
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('giftCards.searchPlaceholder')}
      filterContent={
        <>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
          >
            {statusOptions.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
          {statusFilter && (
            <button
              type="button"
              onClick={() => setStatusFilter('')}
              aria-label={t('giftCards.clearStatusFilter')}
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
            <table className="w-full text-[12px] md:text-sm">
              <caption className="sr-only">{t('giftCards.caption')}</caption>
              <thead className="bg-pp-surface-2 table-sticky-header">
                <tr>
                  <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('giftCards.cardNumberColumn')}</th>
                  <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('giftCards.balanceColumn')}</th>
                  <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('giftCards.statusColumn')}</th>
                  <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('giftCards.expiryColumn')}</th>
                  <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('giftCards.issuedToColumn')}</th>
                  <th scope="col" className="px-4 py-3 text-end text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('giftCards.actionsColumn')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pp-border">
                {giftCards.length === 0 ? (
                  <tr>
                    <td colSpan={6}>
                      <EmptyState
                        title={search ? t('giftCards.noMatch') : t('giftCards.empty')}
                        description={search ? t('giftCards.tryDifferentSearch') : t('giftCards.emptyHint')}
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
                              {t('giftCards.ofInitialBalance')} <bdi>{displayMoney(parseFloat(card.initialBalance), currency, { symbol: true })}</bdi>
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
                            title={t('giftCards.viewDetails')}
                            aria-label={t('giftCards.viewDetails')}
                          >
                            <Eye size={16} />
                          </button>
                          {card.status === 'inactive' && (
                            <button
                              type="button"
                              onClick={() => handleActivate(card.id)}
                              disabled={activating === card.id}
                              className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-fg-muted hover:text-pp-success hover:bg-pp-success-soft rounded transition-colors disabled:opacity-50"
                              title={t('giftCards.activate')}
                              aria-label={t('giftCards.activate')}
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
                              title={t('giftCards.reloadBalance')}
                              aria-label={t('giftCards.reloadBalance')}
                            >
                              <DollarSign size={16} />
                            </button>
                          )}
                          {card.status !== 'blocked' && card.status !== 'expired' && (
                            <button
                              type="button"
                              onClick={() => setBlockConfirm({ open: true, id: card.id, cardNumber: card.cardNumber })}
                              className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-fg-muted hover:text-pp-warning hover:bg-pp-warning-soft rounded transition-colors"
                              title={t('giftCards.block')}
                              aria-label={t('giftCards.block')}
                            >
                              <Ban size={16} />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setDeleteConfirm({ open: true, id: card.id, cardNumber: card.cardNumber })}
                            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-fg-muted hover:text-pp-danger hover:bg-pp-danger-soft rounded transition-colors"
                            title={t('giftCards.delete')}
                            aria-label={t('giftCards.delete')}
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
        title={t('giftCards.createTitle')}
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
              {t('giftCards.cancel')}
            </Button>
            <Button
              type="submit"
              form="create-gift-card-form"
              disabled={submitting}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
            >
              {submitting && <Loader2 size={16} className="animate-spin" />}
              {t('giftCards.submit')}
            </Button>
          </ModalFooter>
        }
      >
        <form id="create-gift-card-form" onSubmit={handleCreate} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              {t('giftCards.cardNumberLabel')}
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
                title={t('giftCards.generateNumber')}
                aria-label={t('giftCards.generateNumber')}
              >
                <RefreshCw size={18} />
              </button>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              {t('giftCards.initialBalanceLabel')}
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
              {t('giftCards.pinLabel')}
            </label>
            <Input
              type="text"
              value={formData.pin}
              onChange={(e) => setFormData({ ...formData, pin: e.target.value })}
              maxLength={10}
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-accent"
              placeholder={t('giftCards.pinPlaceholder')}
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              {t('giftCards.expiryLabel')}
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
              {t('giftCards.issueToLabel')}
            </label>
            <select
              value={formData.issuedTo}
              onChange={(e) => setFormData({ ...formData, issuedTo: e.target.value })}
              className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
              disabled={loadingCustomers}
            >
              <option value="">{t('giftCards.selectCustomer')}</option>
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
          ) : t('giftCards.detailTitle')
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
                    {t('giftCards.activate')}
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
                    {t('giftCards.reload')}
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
                {t('giftCards.close')}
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
                  <div className="text-sm text-pp-fg-muted mb-1">{t('giftCards.currentBalance')}</div>
                  <div className="text-2xl font-bold text-pp-fg tabular-nums">
                    <bdi>{displayMoney(parseFloat(selectedCard.currentBalance), currency, { symbol: true })}</bdi>
                  </div>
                </div>
                <div className="bg-pp-surface-2 rounded p-4">
                  <div className="text-sm text-pp-fg-muted mb-1">{t('giftCards.initialBalance')}</div>
                  <div className="text-2xl font-bold text-pp-fg tabular-nums">
                    <bdi>{displayMoney(parseFloat(selectedCard.initialBalance), currency, { symbol: true })}</bdi>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                <div>
                  <span className="text-pp-fg-muted">{t('giftCards.expiryDate')}</span>
                  <span className="ms-2 text-pp-fg">{formatDate(selectedCard.expiryDate)}</span>
                </div>
                <div>
                  <span className="text-pp-fg-muted">{t('giftCards.pin')}</span>
                  <span className="ms-2 text-pp-fg font-mono"><bdi dir="ltr">{selectedCard.pin || '-'}</bdi></span>
                </div>
                <div>
                  <span className="text-pp-fg-muted">{t('giftCards.issuedTo')}</span>
                  <span className="ms-2 text-pp-fg">
                    {selectedCard.issuedToCustomer?.name || '-'}
                  </span>
                </div>
                <div>
                  <span className="text-pp-fg-muted">{t('giftCards.createdBy')}</span>
                  <span className="ms-2 text-pp-fg">
                    {selectedCard.createdByUser?.fullName || '-'}
                  </span>
                </div>
                <div className="sm:col-span-2">
                  <span className="text-pp-fg-muted">{t('giftCards.createdAt')}</span>
                  <span className="ms-2 text-pp-fg">{formatDateTime(selectedCard.createdAt)}</span>
                </div>
              </div>

              {/* Transaction History */}
              <div>
                <h3 className="text-sm font-semibold text-pp-fg uppercase tracking-wider mb-3">
                  {t('giftCards.transactionHistory')}
                </h3>
                {selectedCard.transactions && selectedCard.transactions.length > 0 ? (
                  <div className="border border-pp-border rounded overflow-x-auto">
                    <table className="w-full text-[12px] md:text-sm">
                      <thead className="bg-pp-surface-2">
                        <tr>
                          <th className="px-3 py-2 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('giftCards.typeColumn')}</th>
                          <th className="px-3 py-2 text-end text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('giftCards.amountColumn')}</th>
                          <th className="px-3 py-2 text-end text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('giftCards.balanceColumnAmount')}</th>
                          <th className="px-3 py-2 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('giftCards.referenceColumn')}</th>
                          <th className="px-3 py-2 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('giftCards.dateColumn')}</th>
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
                    <p>{t('giftCards.noTransactions')}</p>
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
        title={t('giftCards.reloadTitle')}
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
              {t('giftCards.cancel')}
            </Button>
            <Button
              type="submit"
              form="reload-gift-card-form"
              disabled={reloading}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
            >
              {reloading && <Loader2 size={16} className="animate-spin" />}
              {t('giftCards.addBalance')}
            </Button>
          </ModalFooter>
        }
      >
        {selectedCard && (
          <form id="reload-gift-card-form" onSubmit={handleReload} className="space-y-4">
            <div className="bg-pp-surface-2 rounded p-4">
              <div className="text-sm text-pp-fg-muted mb-1">{t('giftCards.cardNumberColumn')}</div>
              <div className="font-mono font-medium text-pp-fg"><bdi dir="ltr">{selectedCard.cardNumber}</bdi></div>
              <div className="text-sm text-pp-fg-muted mt-2">{t('giftCards.currentBalance')}</div>
              <div className="font-semibold text-pp-fg tabular-nums">
                <bdi>{displayMoney(parseFloat(selectedCard.currentBalance), currency, { symbol: true })}</bdi>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                {t('giftCards.amountToAdd')}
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
                <span className="text-pp-success">{t('giftCards.newBalance')}</span>
                <span className="font-semibold text-pp-success">
                  <bdi>{displayMoney(addMoney(amountTextOf(selectedCard.currentBalance), amountTextOf(reloadAmount), currency), currency, { symbol: true })}</bdi>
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
        title={t('giftCards.blockTitle')}
        message={t('giftCards.blockMessage', { cardNumber: blockConfirm.cardNumber })}
        confirmText={t('giftCards.block')}
        variant="danger"
      />

      {/* Delete Confirmation */}
      <ConfirmModal
        isOpen={deleteConfirm.open}
        onClose={() => setDeleteConfirm({ open: false, id: null, cardNumber: '' })}
        onConfirm={handleDelete}
        title={t('giftCards.deleteTitle')}
        message={t('giftCards.deleteMessage', { cardNumber: deleteConfirm.cardNumber })}
        confirmText={t('giftCards.delete')}
        variant="danger"
      />
    </ListPageLayout>
  )
}

export default function GiftCardsPage() {
  return (
    <CompanyScopeGuard>
      <GiftCardsPageInner />
    </CompanyScopeGuard>
  )
}
