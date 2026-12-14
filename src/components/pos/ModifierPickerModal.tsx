'use client'

import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { getCurrencySymbol } from '@/lib/money/currencies'
import { RegisterChoice as OptionButton } from './RegisterChoice'

import { useState, useEffect, useCallback, useRef } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { Loader2, Check } from 'lucide-react'
import { useCurrency } from '@/hooks/useCurrency'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { useTranslations } from 'next-intl'
import type { ModifierGroupForPOS, SelectedModifier } from './types'

interface ModifierPickerModalProps {
  isOpen: boolean
  itemId: string | null
  itemName: string
  onClose: () => void
  initialSelection?: SelectedModifier[]
  onConfirm: (modifiers: SelectedModifier[]) => void
}

export function ModifierPickerModal({ isOpen, itemId, itemName, onClose, onConfirm, initialSelection }: ModifierPickerModalProps) {
  const t = useTranslations('pos')
  const { currency: currencyCode } = useCurrency()
  const moneyLocale = useMoneyLocale()
  const [groups, setGroups] = useState<ModifierGroupForPOS[]>([])
  const [loading, setLoading] = useState(false)
  const [selections, setSelections] = useState<Record<string, Set<string>>>({}) // groupId -> set of modifierIds
  const activeKey = isOpen && itemId ? itemId : null
  const [prevActiveKey, setPrevActiveKey] = useState<string | null>(null)
  const requestIdRef = useRef(0)

  if (activeKey !== prevActiveKey) {
    setPrevActiveKey(activeKey)
    if (activeKey !== null) {
      // Clear on open, not on close: clearing on close made "No modifier groups"
      // flash during the Modal exit animation.
      setGroups([])
      setSelections({})
      setLoading(true)
    } else if (isOpen) {
      setLoading(false)
    }
  }

  const fetchModifierGroups = useCallback(async (signal: AbortSignal, requestId: number) => {
    if (!itemId) return
    const isStale = () => signal.aborted || requestId !== requestIdRef.current
    setLoading(true)
    try {
      const res = await fetch(`/api/items/${itemId}/modifier-groups`, { signal })
      if (isStale()) return
      if (res.ok) {
        const data: ModifierGroupForPOS[] = await res.json()
        if (isStale()) return
        setGroups(data)
        // Pre-select defaults
        const defaults: Record<string, Set<string>> = {}
        for (const group of data) {
          const defaultMods = group.modifiers.filter(m => initialSelection ? initialSelection.some(row => row.id === m.id) : m.isDefault).map(m => m.id)
          if (defaultMods.length > 0) {
            defaults[group.id] = new Set(defaultMods)
          }
        }
        setSelections(defaults)
      }
    } catch (error) {
      const isAbortError =
        (error instanceof Error || (typeof DOMException !== 'undefined' && error instanceof DOMException)) &&
        error.name === 'AbortError'
      if (isStale() || isAbortError) return
      console.error('Error fetching modifier groups:', error)
    } finally {
      if (!isStale()) {
        setLoading(false)
      }
    }
  }, [itemId, initialSelection])

  useEffect(() => {
    if (!isOpen || !itemId) {
      if (isOpen) setLoading(false)
      return
    }
    const controller = new AbortController()
    const requestId = ++requestIdRef.current
    fetchModifierGroups(controller.signal, requestId)
    return () => {
      // Abort and advance requestId so late responses (even if fetch ignores signal) are ignored.
      controller.abort()
      requestIdRef.current += 1
    }
  }, [isOpen, itemId, fetchModifierGroups])

  function toggleModifier(groupId: string, modifierId: string, maxSelections: number | null) {
    setSelections(prev => {
      const groupSet = new Set(prev[groupId] || [])
      if (groupSet.has(modifierId)) {
        groupSet.delete(modifierId)
      } else {
        if (maxSelections === 1) {
          // Radio behavior
          return { ...prev, [groupId]: new Set([modifierId]) }
        }
        if (maxSelections && groupSet.size >= maxSelections) {
          return prev // At max
        }
        groupSet.add(modifierId)
      }
      return { ...prev, [groupId]: groupSet }
    })
  }

  function validate(): string | null {
    for (const group of groups) {
      const selected = selections[group.id]?.size || 0
      if (group.isRequired && selected < group.minSelections) {
        return t('modifier.requiresAtLeast', { groupName: group.name, count: group.minSelections, countText: String(group.minSelections) })
      }
    }
    return null
  }

  function handleConfirm() {
    if (loading) return
    const error = validate()
    if (error) return // UI shows inline errors

    const selected: SelectedModifier[] = []
    for (const group of groups) {
      const groupSelections = selections[group.id]
      if (!groupSelections) continue
      for (const mod of group.modifiers) {
        if (groupSelections.has(mod.id)) {
          selected.push({
            id: mod.id,
            name: mod.name,
            price: parseFloat(mod.price) || 0,
            groupId: group.id,
            groupName: group.name,
          })
        }
      }
    }
    onConfirm(selected)
  }

  const totalModPrice = groups.reduce((sum, group) => {
    const groupSelections = selections[group.id]
    if (!groupSelections) return sum
    return sum + group.modifiers
      .filter(m => groupSelections.has(m.id))
      .reduce((s, m) => s + (parseFloat(m.price) || 0), 0)
  }, 0)

  const validationError = validate()

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        <span className="block">
          <span className="block font-bold text-lg">{t('modifier.title')}</span>
          <span className="block text-sm text-pp-fg-muted">{itemName}</span>
        </span>
      }
      size="md"
      footer={
        <>
          {totalModPrice > 0 && (
            <p className="text-sm text-pp-fg-muted mb-2 text-center">
              {t('modifier.total', { currency: getCurrencySymbol(currencyCode, moneyLocale), amount: displayMoney(totalModPrice, currencyCode) })}
            </p>
          )}
          <Button
            type="button"
            variant="default"
            onClick={handleConfirm}
            disabled={loading || !!validationError}
            className="h-auto min-h-[44px] xl:min-h-0 w-full py-3 bg-pp-primary text-pp-primary-fg rounded-md font-bold hover:bg-pp-primary-hover transition-colors disabled:opacity-50 disabled:cursor-not-allowed active:bg-pp-primary-hover"
          >
            {t('common.addToCart')}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {loading && (
          <div className="flex items-center justify-center py-8">
            <Loader2 size={20} className="animate-spin text-pp-primary me-2" />
            <span className="text-pp-fg-muted">{t('modifier.loading')}</span>
          </div>
        )}

        {!loading && groups.length === 0 && (
          <p className="text-center text-pp-fg-muted py-8">{t('modifier.empty')}</p>
        )}

        {groups.map(group => {
          const selected = selections[group.id]?.size || 0
          const isValid = !group.isRequired || selected >= group.minSelections

          return (
            <div key={group.id}>
              <div className="flex items-center justify-between mb-2">
                <div>
                  <h4 className="font-semibold text-sm text-pp-fg">{group.name}</h4>
                  <p className="text-xs text-pp-fg-muted">
                    {group.isRequired ? t('modifier.required') : t('modifier.optional')}
                    {group.minSelections > 0 && ` ${t('modifier.min', { countText: String(group.minSelections) })}`}
                    {group.maxSelections && ` ${t('modifier.max', { countText: String(group.maxSelections) })}`}
                  </p>
                </div>
                {!isValid && (
                  <span className="text-xs text-pp-danger font-medium">{t('modifier.selectMore', { countText: String(group.minSelections - selected) })}</span>
                )}
              </div>
              <div className="space-y-1.5">
                {group.modifiers.map(mod => {
                  const isSelected = selections[group.id]?.has(mod.id) || false
                  const price = parseFloat(mod.price) || 0

                  return (
                    <OptionButton
                      key={mod.id}
                      aria-pressed={isSelected}
                      onClick={() => toggleModifier(group.id, mod.id, group.maxSelections)}
                      className={`min-h-[44px] w-full p-3 rounded-md border-2 transition-all ${
                        isSelected
                          ? 'border-pp-primary bg-pp-info-soft'
                          : 'border-pp-border hover:border-pp-border bg-pp-surface-2'
                      }`}
                    >
                      <span className="flex w-full items-center justify-between gap-2">
                        <span className="flex items-center gap-2">
                          <span className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${
                            isSelected ? 'border-pp-primary bg-pp-primary' : 'border-pp-border'
                          }`}>
                            {isSelected && <Check size={12} className="text-pp-primary-fg" aria-hidden="true" />}
                          </span>
                          <span className={`text-sm font-medium ${isSelected ? 'text-pp-primary' : 'text-pp-fg-soft'}`}>
                            {mod.name}
                          </span>
                        </span>
                        {price > 0 && (
                          <span className="text-sm text-pp-fg-muted">
                            +{displayMoney(price, currencyCode, { symbol: true, locale: moneyLocale })}
                          </span>
                        )}
                      </span>
                    </OptionButton>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
    </Modal>
  )
}
