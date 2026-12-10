'use client'

import { useState, useRef, useEffect } from 'react'
import { Bookmark, Loader2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { toast } from '@/components/ui/toast'

interface SaveReportButtonProps {
  reportType: string
  currentFilters: Record<string, unknown>
}

// The look of the report buttons: the same one the Button wrapper gave them
// before the ui-sdk migration, so the screens do not change shape.
const TOGGLE_BUTTON_CLASS =
  'inline-flex h-auto min-h-[44px] xl:h-8 xl:min-h-0 items-center justify-center gap-2 whitespace-nowrap rounded border border-pp-border bg-pp-surface px-3 py-2 text-sm font-medium text-pp-fg-soft shadow-sm transition-colors hover:bg-pp-surface-2 hover:text-pp-primary hover:border-pp-primary active:bg-pp-surface-3 active:border-pp-fg-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-60 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3'

const CANCEL_BUTTON_CLASS =
  'inline-flex h-auto min-h-[44px] xl:h-8 xl:min-h-0 items-center justify-center gap-2 whitespace-nowrap rounded px-3 py-2 text-sm font-medium text-pp-fg-soft transition-colors hover:bg-pp-surface-2 hover:text-pp-fg active:bg-pp-surface-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-60 dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg'

const CONFIRM_BUTTON_CLASS =
  'inline-flex h-auto min-h-[44px] xl:h-8 xl:min-h-0 items-center justify-center gap-2 whitespace-nowrap rounded bg-pp-primary px-3 py-2 text-sm font-medium text-pp-primary-fg shadow-sm transition-colors hover:bg-pp-primary-hover active:brightness-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-60'

const NAME_INPUT_CLASS =
  'flex w-full h-auto min-h-[44px] xl:h-8 xl:min-h-0 items-center rounded border border-pp-border-strong bg-pp-surface px-3 py-2 text-[16px] sm:text-[16px] md:text-sm text-pp-fg shadow-sm transition-colors placeholder:text-pp-fg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-pp-ring focus-visible:border-pp-primary disabled:cursor-not-allowed disabled:opacity-50 dark:bg-pp-surface mb-2'

export function SaveReportButton({ reportType, currentFilters }: SaveReportButtonProps) {
  const t = useTranslations('reports.shell')
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (!saving && dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    if (open) document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [open, saving])

  async function handleSave() {
    if (saving) return
    if (!name.trim()) { toast.error(t('save.nameRequired')); return }
    setSaving(true)
    try {
      const res = await fetch('/api/saved-reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          reportType,
          filters: currentFilters,
        }),
      })
      if (res.ok) {
        toast.success(t('save.success'))
        setOpen(false)
        setName('')
      } else {
        toast.error(t('save.failed'))
      }
    } catch {
      toast.error(t('save.error'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="relative" ref={dropdownRef}>
      <Button
        type="button"
        data-pospay-button=""
        pendingAnnouncement=""
        disabled={saving}
        onClick={() => setOpen(!open)}
        className={TOGGLE_BUTTON_CLASS}
      >
        <Bookmark size={14} />
        <span>{t('save.label')}</span>
      </Button>

      {open && (
        <div className="absolute end-0 top-full mt-1 w-72 max-w-[calc(100vw-2rem)] bg-pp-surface rounded shadow-pp-lg border border-pp-border p-3 z-50">
          <p className="text-sm font-medium text-pp-fg mb-2">{t('save.title')}</p>
          <Input
            type="text"
            value={name}
            onValueChange={(value) => setName(value)}
            placeholder={t('save.namePlaceholder')}
            aria-label={t('save.nameLabel')}
            className={NAME_INPUT_CLASS}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleSave() } }}
            readOnly={saving}
            autoFocus
          />
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              data-pospay-button=""
              pendingAnnouncement=""
              disabled={saving}
              onClick={() => setOpen(false)}
              className={CANCEL_BUTTON_CLASS}
            >
              <span>{t('save.cancel')}</span>
            </Button>
            <Button
              type="button"
              data-pospay-button=""
              pendingAnnouncement=""
              onClick={handleSave}
              disabled={saving || !name.trim()}
              className={CONFIRM_BUTTON_CLASS}
            >
              {saving && <Loader2 size={12} className="animate-spin" />}
              <span>{t('save.confirm')}</span>
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
