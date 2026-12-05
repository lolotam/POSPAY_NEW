'use client'

import { useState, useEffect, useRef, ReactNode, useCallback } from 'react'
import { X, Printer, Settings2, FileText, Minus, Plus } from 'lucide-react'
import { DocumentType, PaperSize, PrintSettings, PAPER_SIZES, DEFAULT_PRINT_SETTINGS, MAX_MARGIN, MAX_COPIES } from '@/lib/print/types'
import { executePrint, buildPrintStyles } from '@/lib/print/print-executor'
import { toast } from '@/components/ui/toast'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

interface PrintPreviewProps {
  isOpen: boolean
  onClose: () => void
  documentType: DocumentType
  title: string
  children: ReactNode
  onPrint?: () => void
}

export function PrintPreview({
  isOpen,
  onClose,
  documentType,
  title,
  children,
  onPrint
}: PrintPreviewProps) {
  const [settings, setSettings] = useState<PrintSettings>(DEFAULT_PRINT_SETTINGS[documentType])
  const [showSettings, setShowSettings] = useState(false)
  const [loading, setLoading] = useState(true)
  const contentRef = useRef<HTMLDivElement>(null)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Remember updatedAt from the dialog's load so concurrent edits since open are caught
  const updatedAtRef = useRef<string | null>(null)
  // Keep one PUT in flight at a time so queued edits always carry the latest returned token
  const inFlightRef = useRef(false)
  const queuedSettingsRef = useRef<PrintSettings | null>(null)

  const loadSettings = useCallback(async (): Promise<boolean> => {
    setLoading(true)
    try {
      const res = await fetch('/api/print-settings')
      if (res.ok) {
        updatedAtRef.current = res.headers?.get('X-Settings-Updated-At') || null
        const allSettings = await res.json()
        if (allSettings[documentType]) {
          setSettings(allSettings[documentType])
        }
        return true
      }
      return false
    } catch (error) {
      console.error('Failed to load print settings:', error)
      return false
    } finally {
      setLoading(false)
    }
  }, [documentType])

  useEffect(() => {
    if (isOpen) {
      loadSettings()
    }
    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }
      queuedSettingsRef.current = null
    }
  }, [isOpen, loadSettings])

  // Keyboard: Escape to close
  useEffect(() => {
    if (!isOpen) return
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  // Debounced save (500ms)
  function debouncedSave(newSettings: PrintSettings) {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null
      void saveSettings(newSettings)
    }, 500)
  }

  async function saveSettings(newSettings: PrintSettings) {
    if (inFlightRef.current) {
      queuedSettingsRef.current = newSettings
      return
    }

    inFlightRef.current = true
    queuedSettingsRef.current = newSettings
    try {
      while (queuedSettingsRef.current) {
        const nextSettings = queuedSettingsRef.current
        queuedSettingsRef.current = null

        const payload: Record<string, unknown> = {
          [documentType]: nextSettings,
        }
        if (updatedAtRef.current) {
          payload.expectedUpdatedAt = updatedAtRef.current
        }

        const saveRes = await fetch('/api/print-settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
        if (saveRes.status === 409) {
          // Drop queued edits so stale local changes never overwrite after reload
          queuedSettingsRef.current = null
          if (saveTimerRef.current) {
            clearTimeout(saveTimerRef.current)
            saveTimerRef.current = null
          }
          const data = await saveRes.json().catch(() => ({}))
          toast.error(data.error || 'Print settings were changed by someone else. Reload to see the latest settings.')
          const reloaded = await loadSettings()
          if (!reloaded) {
            toast.error('Could not reload print settings')
          }
          return
        }
        if (saveRes.ok) {
          const nextUpdatedAt = saveRes.headers?.get('X-Settings-Updated-At') || null
          if (nextUpdatedAt) {
            updatedAtRef.current = nextUpdatedAt
          }
        } else {
          toast.error('Failed to save print settings')
        }
      }
    } catch (error) {
      console.error('Failed to save print settings:', error)
      toast.error('Failed to save print settings')
    } finally {
      inFlightRef.current = false
    }
  }

  function updateSettings(updates: Partial<PrintSettings>) {
    const newSettings = { ...settings, ...updates }
    setSettings(newSettings)
    debouncedSave(newSettings)
  }

  function updateMargin(side: 'top' | 'right' | 'bottom' | 'left', value: number) {
    const clamped = Math.max(0, Math.min(MAX_MARGIN, value))
    const newSettings = {
      ...settings,
      margins: { ...settings.margins, [side]: clamped }
    }
    setSettings(newSettings)
    debouncedSave(newSettings)
  }

  async function handlePrint() {
    if (!contentRef.current) return

    try {
      const paperSize = PAPER_SIZES[settings.paperSize]
      const isLandscape = settings.orientation === 'landscape'
      const width = isLandscape ? paperSize.height : paperSize.width
      const height = isLandscape ? paperSize.width : paperSize.height
      const printStyles = buildPrintStyles(settings, width, height)

      const success = await executePrint(title, printStyles, contentRef.current.innerHTML)
      if (!success) {
        toast.error('Print failed. Please allow popups and try again.')
      }
      onPrint?.()
    } catch {
      toast.error('An error occurred while printing')
    }
  }

  if (!isOpen) return null

  const paperSize = PAPER_SIZES[settings.paperSize]
  const isLandscape = settings.orientation === 'landscape'
  const previewWidth = isLandscape ? paperSize.height : paperSize.width
  const previewHeight = isLandscape ? paperSize.width : paperSize.height

  // Scale preview to fit
  const maxPreviewWidth = 500
  const scale = Math.min(1, maxPreviewWidth / previewWidth)

  return (
    <div
      className="fixed inset-0 bg-[var(--pp-overlay)] flex items-center justify-center z-50 p-2 md:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Print preview for ${title}`}
    >
      <div className="bg-pp-surface rounded-md shadow-pp-lg max-w-6xl w-full max-h-[100dvh] md:max-h-[90dvh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-4 md:px-6 py-3 md:py-4 border-b border-pp-border">
          <div className="flex items-center gap-3 min-w-0">
            <FileText className="w-5 h-5 text-pp-fg-soft shrink-0" />
            <h2 className="text-base md:text-lg font-semibold truncate">Print Preview - {title}</h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setShowSettings(!showSettings)}
              className={cn(
                'h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 p-2',
                showSettings
                  ? 'bg-pp-info-soft text-pp-primary hover:bg-pp-info-soft hover:text-pp-primary dark:hover:bg-pp-info-soft dark:hover:text-pp-primary'
                  : 'text-pp-fg-soft hover:bg-pp-surface-2 hover:text-pp-fg dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg'
              )}
              aria-label="Toggle print settings"
              title="Print Settings"
            >
              <Settings2 className="w-5 h-5" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={onClose}
              className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 p-2 text-pp-fg-soft hover:bg-pp-surface-2 hover:text-pp-fg dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg"
              aria-label="Close print preview"
            >
              <X className="w-5 h-5" />
            </Button>
          </div>
        </div>

        <div className="flex flex-col md:flex-row flex-1 overflow-hidden">
          {/* Preview Area */}
          <div className="flex-1 min-w-0 bg-pp-surface-2 p-2 md:p-6 overflow-auto flex items-start justify-center">
            {loading ? (
              <div className="flex items-center justify-center h-full">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-pp-primary" />
              </div>
            ) : (
              <div
                className="bg-pp-surface shadow-pp-lg"
                style={{
                  width: `${previewWidth}mm`,
                  minHeight: `${previewHeight}mm`,
                  transform: `scale(${scale})`,
                  transformOrigin: 'top center',
                  padding: `${settings.margins.top}mm ${settings.margins.right}mm ${settings.margins.bottom}mm ${settings.margins.left}mm`
                }}
              >
                <div ref={contentRef}>
                  {children}
                </div>
              </div>
            )}
          </div>

          {/* Settings Panel */}
          {showSettings && (
            <div className="w-full md:w-72 border-t md:border-t-0 md:border-s border-pp-border bg-pp-surface p-4 overflow-y-auto max-h-60 md:max-h-none">
              <h3 className="font-semibold mb-4">Print Settings</h3>

              {/* Paper Size */}
              <div className="mb-4">
                <label className="block text-sm font-medium text-pp-fg-soft mb-1" htmlFor="print-paper-size">
                  Paper Size
                </label>
                <select
                  id="print-paper-size"
                  value={settings.paperSize}
                  onChange={(e) => updateSettings({ paperSize: e.target.value as PaperSize })}
                  className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border rounded focus:ring-2 focus:ring-pp-ring focus:border-pp-primary"
                >
                  {Object.entries(PAPER_SIZES).map(([key, { label }]) => (
                    <option key={key} value={key}>{label}</option>
                  ))}
                </select>
              </div>

              {/* Orientation */}
              <div className="mb-4">
                <span className="block text-sm font-medium text-pp-fg-soft mb-1">
                  Orientation
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => updateSettings({ orientation: 'portrait' })}
                    className={`flex-1 min-h-[44px] xl:min-h-0 px-3 py-2 border rounded text-sm font-medium transition-colors ${
                      settings.orientation === 'portrait'
                        ? 'bg-pp-info-soft border-pp-primary text-pp-primary'
                        : 'border-pp-border hover:bg-pp-surface-2'
                    }`}
                    aria-pressed={settings.orientation === 'portrait'}
                  >
                    Portrait
                  </button>
                  <button
                    type="button"
                    onClick={() => updateSettings({ orientation: 'landscape' })}
                    className={`flex-1 min-h-[44px] xl:min-h-0 px-3 py-2 border rounded text-sm font-medium transition-colors ${
                      settings.orientation === 'landscape'
                        ? 'bg-pp-info-soft border-pp-primary text-pp-primary'
                        : 'border-pp-border hover:bg-pp-surface-2'
                    }`}
                    aria-pressed={settings.orientation === 'landscape'}
                  >
                    Landscape
                  </button>
                </div>
              </div>

              {/* Copies */}
              <div className="mb-4">
                <label className="block text-sm font-medium text-pp-fg-soft mb-1" htmlFor="print-copies">
                  Copies
                </label>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    onClick={() => updateSettings({ copies: Math.max(1, settings.copies - 1) })}
                    className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 p-2 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
                    aria-label="Decrease copies"
                  >
                    <Minus className="w-4 h-4" />
                  </Button>
                  <Input
                    id="print-copies"
                    type="number"
                    value={settings.copies}
                    onChange={(e) => updateSettings({ copies: Math.max(1, Math.min(MAX_COPIES, parseInt(e.target.value) || 1)) })}
                    className="h-auto min-h-[44px] xl:h-9 xl:min-h-0 w-16 px-3 py-2 text-center text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                    min={1}
                    max={MAX_COPIES}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    onClick={() => updateSettings({ copies: Math.min(MAX_COPIES, settings.copies + 1) })}
                    className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 p-2 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
                    aria-label="Increase copies"
                  >
                    <Plus className="w-4 h-4" />
                  </Button>
                </div>
              </div>

              {/* Margins */}
              <div className="mb-4">
                <span className="block text-sm font-medium text-pp-fg-soft mb-2">
                  Margins (mm)
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
                    <div key={side}>
                      <label className="block text-xs text-pp-fg-muted mb-1 capitalize" htmlFor={`margin-${side}`}>
                        {side}
                      </label>
                      <Input
                        id={`margin-${side}`}
                        type="number"
                        value={settings.margins[side]}
                        onChange={(e) => updateMargin(side, parseInt(e.target.value) || 0)}
                        className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 w-full px-2 py-1 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                        min={0}
                        max={MAX_MARGIN}
                      />
                    </div>
                  ))}
                </div>
              </div>

              {/* Display Options */}
              <div className="mb-4">
                <span className="block text-sm font-medium text-pp-fg-soft mb-2">
                  Display Options
                </span>
                <div className="space-y-2">
                  <label className="flex items-center gap-2 min-h-[44px] xl:min-h-0">
                    <input
                      type="checkbox"
                      checked={settings.showHeader}
                      onChange={(e) => updateSettings({ showHeader: e.target.checked })}
                      className="rounded border-pp-border"
                    />
                    <span className="text-sm">Show Header</span>
                  </label>
                  <label className="flex items-center gap-2 min-h-[44px] xl:min-h-0">
                    <input
                      type="checkbox"
                      checked={settings.showFooter}
                      onChange={(e) => updateSettings({ showFooter: e.target.checked })}
                      className="rounded border-pp-border"
                    />
                    <span className="text-sm">Show Footer</span>
                  </label>
                  <label className="flex items-center gap-2 min-h-[44px] xl:min-h-0">
                    <input
                      type="checkbox"
                      checked={settings.showLogo}
                      onChange={(e) => updateSettings({ showLogo: e.target.checked })}
                      className="rounded border-pp-border"
                    />
                    <span className="text-sm">Show Logo</span>
                  </label>
                </div>
              </div>

              {/* Watermark */}
              <div className="mb-4">
                <span className="block text-sm font-medium text-pp-fg-soft mb-2">
                  Watermark
                </span>
                <div className="space-y-2">
                  <label className="flex items-center gap-2 min-h-[44px] xl:min-h-0">
                    <input
                      type="checkbox"
                      checked={!!settings.watermark?.text}
                      onChange={(e) => {
                        if (e.target.checked) {
                          updateSettings({ watermark: { text: 'DRAFT', opacity: 0.08, rotation: -45 } })
                        } else {
                          updateSettings({ watermark: null })
                        }
                      }}
                      className="rounded border-pp-border"
                    />
                    <span className="text-sm">Enable Watermark</span>
                  </label>
                  {settings.watermark?.text && (
                    <>
                      <div>
                        <label className="block text-xs text-pp-fg-muted mb-1" htmlFor="watermark-text">
                          Text
                        </label>
                        <Input
                          id="watermark-text"
                          type="text"
                          value={settings.watermark.text}
                          onChange={(e) => {
                            const text = e.target.value.slice(0, 20)
                            updateSettings({ watermark: { ...settings.watermark!, text } })
                          }}
                          className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 w-full px-2 py-1 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                          maxLength={20}
                          placeholder="DRAFT"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-pp-fg-muted mb-1" htmlFor="watermark-opacity">
                          Opacity ({Math.round((settings.watermark.opacity || 0.08) * 100)}%)
                        </label>
                        <input
                          id="watermark-opacity"
                          type="range"
                          min={5}
                          max={30}
                          value={Math.round((settings.watermark.opacity || 0.08) * 100)}
                          onChange={(e) => {
                            updateSettings({ watermark: { ...settings.watermark!, opacity: parseInt(e.target.value) / 100 } })
                          }}
                          className="w-full min-h-[44px] xl:min-h-0"
                        />
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-end gap-3 px-4 md:px-6 py-3 md:py-4 border-t border-pp-border bg-pp-surface-2">
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            className="h-auto min-h-[44px] xl:h-9 xl:min-h-0 px-4 py-2 text-pp-fg-soft hover:bg-pp-surface-3 hover:text-pp-fg active:bg-pp-surface-3 dark:hover:bg-pp-surface-3 dark:hover:text-pp-fg"
          >
            Cancel
          </Button>
          <Button
            type="button"
            onClick={handlePrint}
            disabled={loading}
            className="h-auto min-h-[44px] xl:h-9 xl:min-h-0 px-6 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            aria-label="Print document"
          >
            <Printer className="w-4 h-4" />
            Print
          </Button>
        </div>
      </div>
    </div>
  )
}
