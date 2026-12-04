'use client'

import { useState, useRef, useEffect } from 'react'
import { Bookmark, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/toast'

interface SaveReportButtonProps {
  reportType: string
  currentFilters: Record<string, unknown>
}

export function SaveReportButton({ reportType, currentFilters }: SaveReportButtonProps) {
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
    if (!name.trim()) { toast.error('Please enter a name'); return }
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
        toast.success('Report saved successfully')
        setOpen(false)
        setName('')
      } else {
        toast.error('Failed to save report')
      }
    } catch {
      toast.error('Error saving report')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="relative" ref={dropdownRef}>
      <Button
        type="button"
        variant="outline"
        disabled={saving}
        onClick={() => setOpen(!open)}
        className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 hover:text-pp-primary hover:border-pp-primary active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
      >
        <Bookmark size={14} />
        Save
      </Button>

      {open && (
        <div className="absolute end-0 top-full mt-1 w-72 max-w-[calc(100vw-2rem)] bg-pp-surface rounded shadow-pp-lg border border-pp-border p-3 z-50">
          <p className="text-sm font-medium text-pp-fg mb-2">Save Report Filters</p>
          <Input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Report name..."
            aria-label="Report name"
            className="w-full h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border-strong dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary mb-2"
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleSave() } }}
            readOnly={saving}
            autoFocus
          />
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              disabled={saving}
              onClick={() => setOpen(false)}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 text-pp-fg-soft hover:bg-pp-surface-2 hover:text-pp-fg dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="default"
              onClick={handleSave}
              disabled={saving || !name.trim()}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {saving && <Loader2 size={12} className="animate-spin" />}
              Save
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
