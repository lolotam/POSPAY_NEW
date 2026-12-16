'use client'

import { useTranslations } from 'next-intl'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useState, useEffect } from 'react'
import { ArrowRight, Plus, Minus, Edit } from 'lucide-react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money/currencies'
import { displayMoney } from '@/lib/utils/money-values'

// Item snapshot structure
interface ItemSnapshot {
  id: string
  itemType: 'service' | 'part'
  description?: string
  partName?: string
  originalAmount: number
  adjustedAmount?: number
  quantity?: number
  [key: string]: unknown
}

// Full revision data (fetched from API)
interface FullRevision {
  id: string
  revisionNumber: number
  estimateSnapshot: Record<string, unknown>
  itemsSnapshot: ItemSnapshot[]
  changeReason: string | null
  createdAt: string
  changedByUser?: { fullName: string } | null
}

// Basic revision info (passed from parent)
interface BasicRevision {
  id: string
  revisionNumber: number
  createdAt: string
  changeReason?: string | null
  changedByUser?: { fullName?: string; name?: string } | null
}

interface Props {
  isOpen: boolean
  onClose: () => void
  revisions: BasicRevision[]
  estimateId: string
}

export function RevisionComparisonModal({ isOpen, onClose, revisions, estimateId }: Props) {
  const t = useTranslations('autoService')
  const company = useCompanyOptional()
  const currency = company?.currency ?? DEFAULT_CURRENCY_CODE
  const moneyLocale = useMoneyLocale()
  const [leftRevision, setLeftRevision] = useState<string>('')
  const [rightRevision, setRightRevision] = useState<string>('')
  const [leftData, setLeftData] = useState<FullRevision | null>(null)
  const [rightData, setRightData] = useState<FullRevision | null>(null)
  const [loading, setLoading] = useState(false)

  // Initialize with most recent two revisions
  useEffect(() => {
    if (revisions.length >= 2) {
      setLeftRevision(revisions[1].id)
      setRightRevision(revisions[0].id)
    } else if (revisions.length === 1) {
      setRightRevision(revisions[0].id)
    }
  }, [revisions])

  // Fetch revision details when selections change
  useEffect(() => {
    async function fetchRevisions() {
      if (!leftRevision && !rightRevision) return

      setLoading(true)
      try {
        const res = await fetch(`/api/insurance-estimates/${estimateId}/revisions`)
        if (res.ok) {
          const data = await res.json()
          setLeftData(data.find((r: FullRevision) => r.id === leftRevision) || null)
          setRightData(data.find((r: FullRevision) => r.id === rightRevision) || null)
        }
      } catch (error) {
        console.error('Error fetching revisions:', error)
      } finally {
        setLoading(false)
      }
    }

    if (isOpen) {
      fetchRevisions()
    }
  }, [leftRevision, rightRevision, estimateId, isOpen])

  if (!isOpen) return null

  const formatAmount = (value: unknown) => {
    const num = parseFloat(String(value || 0))
    return displayMoney(num, currency, { symbol: true, locale: moneyLocale })
  }

  const formatDate = (dateStr: string) => {
    return new Date(dateStr).toLocaleString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  }

  const getValueClass = (oldVal: unknown, newVal: unknown) => {
    if (oldVal === newVal) return ''
    return 'bg-pp-warning-soft'
  }

  const compareItems = (leftItems: ItemSnapshot[], rightItems: ItemSnapshot[]) => {
    const changes: Array<{
      type: 'added' | 'removed' | 'modified'
      leftItem?: ItemSnapshot
      rightItem?: ItemSnapshot
    }> = []

    // Create maps by item ID for comparison
    const leftMap = new Map(leftItems?.map(item => [item.id, item]) || [])
    const rightMap = new Map(rightItems?.map(item => [item.id, item]) || [])

    // Find removed items (in left but not in right)
    leftItems?.forEach(item => {
      if (!rightMap.has(item.id)) {
        changes.push({ type: 'removed', leftItem: item })
      }
    })

    // Find added and modified items
    rightItems?.forEach(item => {
      const leftItem = leftMap.get(item.id)
      if (!leftItem) {
        changes.push({ type: 'added', rightItem: item })
      } else {
        // Check if modified
        if (JSON.stringify(leftItem) !== JSON.stringify(item)) {
          changes.push({ type: 'modified', leftItem, rightItem: item })
        }
      }
    })

    return changes
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={t('revisionComparisonModal.title')}
      size="2xl"
      footer={
        <div className="flex justify-end">
          <Button
            type="button"
            variant="secondary"
            onClick={onClose}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg-soft shadow-none hover:bg-pp-surface-2 active:bg-pp-surface-3"
          >
            {t('revisionComparisonModal.close')}
          </Button>
        </div>
      }
    >
      {/* Revision selectors */}
      <div className="-mx-4 -mt-3 mb-4 p-4 border-b border-pp-border bg-pp-surface-2 flex flex-col sm:flex-row sm:items-center gap-4">
        <div className="flex-1">
          <label className="block text-sm font-medium text-pp-fg-soft mb-1">
            {t('revisionComparisonModal.from')}
          </label>
          <select
            value={leftRevision}
            onChange={(e) => setLeftRevision(e.target.value)}
            className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring"
          >
            <option value="">{t('revisionComparisonModal.select')}</option>
            {revisions.map((rev) => (
              <option key={rev.id} value={rev.id}>
                {t('revisionComparisonModal.datedRevision', { number: rev.revisionNumber, date: formatDate(rev.createdAt) })}
              </option>
            ))}
          </select>
        </div>
        <ArrowRight size={24} className="hidden sm:block text-pp-fg-muted mt-6 rtl:-scale-x-100" aria-hidden="true" />
        <div className="flex-1">
          <label className="block text-sm font-medium text-pp-fg-soft mb-1">
            {t('revisionComparisonModal.to')}
          </label>
          <select
            value={rightRevision}
            onChange={(e) => setRightRevision(e.target.value)}
            className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring"
          >
            <option value="">{t('revisionComparisonModal.select')}</option>
            {revisions.map((rev) => (
              <option key={rev.id} value={rev.id}>
                {t('revisionComparisonModal.datedRevision', { number: rev.revisionNumber, date: formatDate(rev.createdAt) })}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Comparison content */}
      <div>
        {loading ? (
          <div className="text-center py-8 text-pp-fg-muted">{t('revisionComparisonModal.loading')}</div>
        ) : !leftData && !rightData ? (
          <div className="text-center py-8 text-pp-fg-muted">
            {t('revisionComparisonModal.choose')}
          </div>
        ) : (
          <div className="space-y-6">
            {/* Summary comparison */}
            <div>
              <h3 className="font-medium text-pp-fg mb-3">{t('revisionComparisonModal.summary')}</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Left side */}
                <div className="bg-pp-surface-2 rounded p-4">
                  <h4 className="text-sm font-medium text-pp-fg-muted mb-2">
                    {t('revisionComparisonModal.revision', { number: leftData?.revisionNumber || '-' })}
                  </h4>
                  {leftData?.estimateSnapshot && (
                    <div className="space-y-2 text-sm">
                      <div className="flex justify-between">
                        <span className="text-pp-fg-soft">{t('revisionComparisonModal.original')}</span>
                        <span className="tabular-nums"><bdi>{formatAmount(leftData.estimateSnapshot.originalTotal)}</bdi></span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-pp-fg-soft">{t('revisionComparisonModal.approvedTotal')}</span>
                        <span className="tabular-nums"><bdi>{formatAmount(leftData.estimateSnapshot.approvedTotal)}</bdi></span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-pp-fg-soft">{t('revisionComparisonModal.status')}</span>
                        <span className="capitalize">{String(leftData.estimateSnapshot.status || '-').replace('_', ' ')}</span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Right side */}
                <div className="bg-pp-info-soft rounded p-4">
                  <h4 className="text-sm font-medium text-pp-info mb-2">
                    {t('revisionComparisonModal.revision', { number: rightData?.revisionNumber || '-' })}
                  </h4>
                  {rightData?.estimateSnapshot && (
                    <div className="space-y-2 text-sm">
                      <div className={`flex justify-between ${getValueClass(leftData?.estimateSnapshot?.originalTotal, rightData.estimateSnapshot.originalTotal)}`}>
                        <span className="text-pp-fg-soft">{t('revisionComparisonModal.original')}</span>
                        <span className="tabular-nums"><bdi>{formatAmount(rightData.estimateSnapshot.originalTotal)}</bdi></span>
                      </div>
                      <div className={`flex justify-between ${getValueClass(leftData?.estimateSnapshot?.approvedTotal, rightData.estimateSnapshot.approvedTotal)}`}>
                        <span className="text-pp-fg-soft">{t('revisionComparisonModal.approvedTotal')}</span>
                        <span className="tabular-nums"><bdi>{formatAmount(rightData.estimateSnapshot.approvedTotal)}</bdi></span>
                      </div>
                      <div className={`flex justify-between ${getValueClass(leftData?.estimateSnapshot?.status, rightData.estimateSnapshot.status)}`}>
                        <span className="text-pp-fg-soft">{t('revisionComparisonModal.status')}</span>
                        <span className="capitalize">{String(rightData.estimateSnapshot.status || '-').replace('_', ' ')}</span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Items comparison */}
            {leftData && rightData && (
              <div>
                <h3 className="font-medium text-pp-fg mb-3">{t('revisionComparisonModal.items')}</h3>
                {(() => {
                  const changes = compareItems(
                    leftData.itemsSnapshot,
                    rightData.itemsSnapshot
                  )

                  if (changes.length === 0) {
                    return (
                      <p className="text-sm text-pp-fg-muted py-4 text-center">
                        {t('revisionComparisonModal.noChanges')}
                      </p>
                    )
                  }

                  return (
                    <div className="space-y-2">
                      {changes.map((change, idx) => (
                        <div
                          key={idx}
                          className={`p-3 rounded border ${
                            change.type === 'added'
                              ? 'bg-pp-success-soft border-pp-success'
                              : change.type === 'removed'
                              ? 'bg-pp-danger-soft border-pp-danger'
                              : 'bg-pp-warning-soft border-pp-warning'
                          }`}
                        >
                          <div className="flex items-center gap-2 mb-2">
                            {change.type === 'added' && (
                              <>
                                <Plus size={16} className="text-pp-success" />
                                <span className="text-sm font-medium text-pp-success">{t('revisionComparisonModal.added')}</span>
                              </>
                            )}
                            {change.type === 'removed' && (
                              <>
                                <Minus size={16} className="text-pp-danger" />
                                <span className="text-sm font-medium text-pp-danger">{t('revisionComparisonModal.removed')}</span>
                              </>
                            )}
                            {change.type === 'modified' && (
                              <>
                                <Edit size={16} className="text-pp-warning" />
                                <span className="text-sm font-medium text-pp-warning">{t('revisionComparisonModal.modified')}</span>
                              </>
                            )}
                          </div>
                          <div className="text-sm">
                            {change.rightItem && (
                              <div>
                                <span className="font-medium">
                                  {change.rightItem.itemType === 'service'
                                    ? (change.rightItem.description || t('estimateServicesGrid.service'))
                                    : (change.rightItem.partName || t('estimatePartsGrid.part'))}
                                </span>
                                <span className="text-pp-fg-muted ms-2 tabular-nums">
                                  <bdi>{formatAmount(change.rightItem.originalAmount)}</bdi>
                                </span>
                              </div>
                            )}
                            {change.leftItem && !change.rightItem && (
                              <div className="line-through text-pp-fg-muted">
                                <span className="font-medium">
                                  {change.leftItem.itemType === 'service'
                                    ? (change.leftItem.description || t('estimateServicesGrid.service'))
                                    : (change.leftItem.partName || t('estimatePartsGrid.part'))}
                                </span>
                                <span className="ms-2 tabular-nums">
                                  <bdi>{formatAmount(change.leftItem.originalAmount)}</bdi>
                                </span>
                              </div>
                            )}
                            {change.type === 'modified' && change.leftItem && change.rightItem && (
                              <div className="mt-2 text-xs text-pp-fg-soft">
                                {change.leftItem.status !== change.rightItem.status && (
                                  <div>
                                    {t('revisionComparisonModal.status')} <span className="line-through">{String(change.leftItem.status)}</span>
                                    {' → '}<span className="font-medium">{String(change.rightItem.status)}</span>
                                  </div>
                                )}
                                {change.leftItem.approvedAmount !== change.rightItem.approvedAmount && (
                                  <div>
                                    {t('revisionComparisonModal.approved')} <span className="line-through tabular-nums"><bdi>{formatAmount(change.leftItem.approvedAmount)}</bdi></span>
                                    {' → '}<span className="font-medium tabular-nums"><bdi>{formatAmount(change.rightItem.approvedAmount)}</bdi></span>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                })()}
              </div>
            )}

            {/* Change reason */}
            {rightData?.changeReason && (
              <div>
                <h3 className="font-medium text-pp-fg mb-2">{t('revisionComparisonModal.reason')}</h3>
                <p className="text-sm text-pp-fg-soft bg-pp-surface-2 p-3 rounded">
                  {rightData.changeReason}
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
