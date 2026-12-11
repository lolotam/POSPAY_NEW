'use client'

import { useState, useMemo, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { Modal, ModalBody, ModalFooter } from '@/components/ui/modal'
import { Search, ChevronDown, ChevronRight } from 'lucide-react'
import { getIcon } from './icon-map'
import { buildShortcutCatalog, toRelativeHref } from '@/lib/workspace/shortcut-catalog'
import type { ShortcutCatalogGroup } from '@/lib/workspace/shortcut-catalog'
import type { NavScope } from '@/lib/navigation/module-sidebar'

interface ShortcutData {
  label: string
  href: string
  icon: string
  color?: string
  countMetricKey?: string
}

interface ShortcutPickerModalProps {
  isOpen: boolean
  onClose: () => void
  onSave: (shortcuts: ShortcutData[]) => void
  currentShortcuts: ShortcutData[]
  businessType?: string
  role?: string
  isModuleEnabled?: (moduleKey: string, role?: string) => boolean
  /** The branch scope of the person: a company-only screen is not offered. */
  scope?: NavScope
}

export function ShortcutPickerModal({
  isOpen,
  onClose,
  onSave,
  currentShortcuts,
  businessType,
  role,
  isModuleEnabled,
  scope,
}: ShortcutPickerModalProps) {
  const t = useTranslations('workspace')
  const [search, setSearch] = useState('')
  const [expandedModules, setExpandedModules] = useState<Set<string>>(new Set())

  // Build catalog from module navigation
  const catalog = useMemo(
    () => buildShortcutCatalog(businessType, role, isModuleEnabled, scope),
    [businessType, role, isModuleEnabled, scope]
  )

  // Normalize current shortcuts to relative hrefs for comparison
  const currentRelativeHrefs = useMemo(
    () => new Set(currentShortcuts.map((s) => toRelativeHref(s.href))),
    [currentShortcuts]
  )

  // Track selected hrefs (start from current)
  const [selectedHrefs, setSelectedHrefs] = useState<Set<string>>(
    () => new Set(currentShortcuts.map((s) => toRelativeHref(s.href)))
  )

  // Reset state when modal opens
  useEffect(() => {
    if (isOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSelectedHrefs(new Set(currentShortcuts.map((s) => toRelativeHref(s.href))))
      setSearch('')
      // Expand all modules by default
      setExpandedModules(new Set(catalog.map((g) => g.moduleKey)))
    }
  }, [isOpen, currentShortcuts, catalog])

  // Filter catalog by search
  const filteredCatalog = useMemo(() => {
    if (!search.trim()) return catalog
    const q = search.toLowerCase()
    return catalog
      .map((group): ShortcutCatalogGroup => ({
        ...group,
        items: group.items.filter(
          (item) =>
            item.label.toLowerCase().includes(q) ||
            item.moduleLabel.toLowerCase().includes(q)
        ),
      }))
      .filter((group) => group.items.length > 0)
  }, [catalog, search])

  function toggleHref(href: string) {
    setSelectedHrefs((prev) => {
      const next = new Set(prev)
      if (next.has(href)) {
        next.delete(href)
      } else {
        next.add(href)
      }
      return next
    })
  }

  function toggleModule(moduleKey: string) {
    setExpandedModules((prev) => {
      const next = new Set(prev)
      if (next.has(moduleKey)) {
        next.delete(moduleKey)
      } else {
        next.add(moduleKey)
      }
      return next
    })
  }

  function selectAllInModule(group: ShortcutCatalogGroup) {
    setSelectedHrefs((prev) => {
      const next = new Set(prev)
      for (const item of group.items) {
        next.add(item.href)
      }
      return next
    })
  }

  function deselectAllInModule(group: ShortcutCatalogGroup) {
    setSelectedHrefs((prev) => {
      const next = new Set(prev)
      for (const item of group.items) {
        next.delete(item.href)
      }
      return next
    })
  }

  function handleSave() {
    // Build result: preserve existing shortcuts in order with their properties,
    // then append newly selected items
    const result: ShortcutData[] = []
    const addedHrefs = new Set<string>()

    // Keep existing shortcuts that are still selected (preserves order + properties)
    for (const s of currentShortcuts) {
      const rel = toRelativeHref(s.href)
      if (selectedHrefs.has(rel)) {
        result.push({ ...s, href: rel })
        addedHrefs.add(rel)
      }
    }

    // Add newly selected items from catalog
    for (const group of catalog) {
      for (const item of group.items) {
        if (selectedHrefs.has(item.href) && !addedHrefs.has(item.href)) {
          result.push({
            label: item.label,
            href: item.href,
            icon: item.icon,
          })
          addedHrefs.add(item.href)
        }
      }
    }

    onSave(result)
  }

  const addedCount = selectedHrefs.size - currentRelativeHrefs.size
  const removedCount = [...currentRelativeHrefs].filter((h) => !selectedHrefs.has(h)).length
  const hasChanges = addedCount !== 0 || removedCount !== 0

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={t('shortcutPicker.title')} size="lg">
      <ModalBody>
        {/* Search */}
        <div className="relative">
          <Search
            size={16}
            className="absolute start-3 top-1/2 -translate-y-1/2 text-pp-fg-muted"
          />
          <input
            type="text"
            placeholder={t('shortcutPicker.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full ps-9 pe-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg placeholder-pp-fg-muted focus:outline-none focus:ring-1 focus:ring-pp-ring"
            autoFocus
          />
        </div>

        {/* Module groups */}
        <div className="max-h-[400px] overflow-y-auto -mx-1 px-1 space-y-1">
          {filteredCatalog.length === 0 ? (
            <div className="text-center py-8 text-sm text-pp-fg-muted">
              {t('shortcutPicker.noPages')}
            </div>
          ) : (
            filteredCatalog.map((group) => {
              const isExpanded = expandedModules.has(group.moduleKey)
              const ModuleIcon = getIcon(group.moduleIcon)
              const selectedInGroup = group.items.filter((i) =>
                selectedHrefs.has(i.href)
              ).length
              const allSelected = selectedInGroup === group.items.length

              return (
                <div
                  key={group.moduleKey}
                  className="border border-pp-border rounded overflow-hidden"
                >
                  {/* Module header */}
                  <button
                    type="button"
                    onClick={() => toggleModule(group.moduleKey)}
                    className="min-h-[44px] xl:min-h-0 w-full flex items-center gap-2.5 px-3 py-2.5 bg-pp-surface-2 hover:bg-pp-surface-3 transition-colors"
                  >
                    {isExpanded ? (
                      <ChevronDown size={14} className="text-pp-fg-muted flex-shrink-0" />
                    ) : (
                      <ChevronRight size={14} className="text-pp-fg-muted flex-shrink-0 rtl:-scale-x-100" />
                    )}
                    <ModuleIcon size={16} className="text-pp-fg-muted flex-shrink-0" />
                    <span className="text-sm font-medium text-pp-fg-soft flex-1 text-start">
                      {group.moduleLabel}
                    </span>
                    <span className="text-xs text-pp-fg-muted">
                      {selectedInGroup}/{group.items.length}
                    </span>
                    {/* Select all / deselect all */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        if (allSelected) {
                          deselectAllInModule(group)
                        } else {
                          selectAllInModule(group)
                        }
                      }}
                      className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center text-xs text-pp-info hover:underline px-1.5 py-0.5 rounded hover:bg-pp-info-soft transition-colors"
                    >
                      {allSelected ? t('shortcutPicker.clear') : t('shortcutPicker.all')}
                    </button>
                  </button>

                  {/* Module items */}
                  {isExpanded && (
                    <div className="divide-y divide-pp-border">
                      {group.items.map((item) => {
                        const Icon = getIcon(item.icon)
                        const isSelected = selectedHrefs.has(item.href)

                        return (
                          <button
                            key={item.href}
                            type="button"
                            onClick={() => toggleHref(item.href)}
                            className={`min-h-[44px] xl:min-h-0 w-full flex items-center gap-3 px-3 py-2 text-start transition-colors ${
                              isSelected
                                ? 'bg-pp-info-soft/60'
                                : 'hover:bg-pp-surface-2'
                            }`}
                          >
                            {/* Checkbox */}
                            <div
                              className={`w-4 h-4 rounded border flex-shrink-0 flex items-center justify-center transition-colors ${
                                isSelected
                                  ? 'bg-pp-primary border-pp-primary'
                                  : 'border-pp-border'
                              }`}
                            >
                              {isSelected && (
                                <svg
                                  width="10"
                                  height="8"
                                  viewBox="0 0 10 8"
                                  fill="none"
                                  className="text-pp-primary-fg"
                                >
                                  <path
                                    d="M1 4L3.5 6.5L9 1"
                                    stroke="currentColor"
                                    strokeWidth="1.5"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                  />
                                </svg>
                              )}
                            </div>

                            {/* Icon */}
                            <div className="w-7 h-7 rounded-md bg-pp-surface-2 flex items-center justify-center flex-shrink-0">
                              <Icon size={14} className="text-pp-fg-muted" />
                            </div>

                            {/* Label */}
                            <span className="text-sm text-pp-fg-soft flex-1">
                              {item.label}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>

        {/* Selection summary */}
        <div className="flex items-center justify-between text-xs text-pp-fg-muted pt-1">
          <span>
            {t('shortcutPicker.selectedCount', { count: selectedHrefs.size, countText: String(selectedHrefs.size) })}
          </span>
          {hasChanges && (
            <span>
              {addedCount > 0 && (
                <span className="text-pp-success">+{addedCount}</span>
              )}
              {addedCount > 0 && removedCount > 0 && ' / '}
              {removedCount > 0 && (
                <span className="text-pp-danger">-{removedCount}</span>
              )}
            </span>
          )}
        </div>
      </ModalBody>

      <ModalFooter>
        <button
          onClick={onClose}
          className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-4 py-2 text-sm text-pp-fg-soft bg-pp-surface border border-pp-border rounded-md hover:bg-pp-surface-2"
        >
          {t('shortcutPicker.cancel')}
        </button>
        <button
          onClick={handleSave}
          disabled={!hasChanges}
          className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-4 py-2 text-sm text-pp-primary-fg bg-pp-primary rounded-md hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {t('shortcutPicker.save')}
        </button>
      </ModalFooter>
    </Modal>
  )
}
