'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Sparkles, Loader2, Check, Palette } from 'lucide-react'
import { toast } from '@/components/ui/toast'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { sanitizeHtml } from '@/lib/utils/sanitize-html'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'

interface LetterheadDesign {
  name: string
  headerHtml: string
  footerHtml: string
  headerHeight: number
  footerHeight: number
}

interface PrintTemplateDesign {
  name: string
  customCss: string
  description: string
}

interface AITemplateDesignerProps {
  mode: 'letterhead' | 'print-template'
  companyName: string
  documentType?: string
  onApplyLetterhead?: (design: LetterheadDesign) => void
  onApplyTemplate?: (design: PrintTemplateDesign) => void
  isOpen: boolean
  onClose: () => void
}

/** The styles the assistant can design with. */
const STYLE_VALUES = ['modern', 'classic', 'minimal', 'corporate'] as const

const COLOR_PRESETS = [
  '#2563eb', // Blue
  '#059669', // Green
  '#dc2626', // Red
  '#7c3aed', // Purple
  '#ea580c', // Orange
  '#0891b2', // Teal
  '#4f46e5', // Indigo
  '#1f2937', // Dark Gray
]

export function AITemplateDesigner({
  mode,
  companyName,
  documentType,
  onApplyLetterhead,
  onApplyTemplate,
  isOpen,
  onClose,
}: AITemplateDesignerProps) {
  const t = useTranslations('print')
  const { describe, describeStatus } = useErrorDisplay()
  const [style, setStyle] = useState('modern')
  const [primaryColor, setPrimaryColor] = useState('#2563eb')
  const [industry, setIndustry] = useState('')
  const [generating, setGenerating] = useState(false)
  const [letterheadDesigns, setLetterheadDesigns] = useState<LetterheadDesign[]>([])
  const [templateDesigns, setTemplateDesigns] = useState<PrintTemplateDesign[]>([])
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null)

  async function handleGenerate() {
    setGenerating(true)
    setSelectedIndex(null)

    try {
      if (mode === 'letterhead') {
        const res = await fetch('/api/ai/generate-letterhead', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ companyName, primaryColor, style, industry }),
        })

        if (!res.ok) {
          const data = await res.json().catch(() => ({}))
          const descriptor = resolveErrorDescriptor(data)
          throw new Error(descriptor ? describe(descriptor) : describeStatus(res.status))
        }

        const data = await res.json()
        setLetterheadDesigns(data.designs || [])
      } else {
        const res = await fetch('/api/ai/generate-print-template', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ documentType, style, primaryColor, companyName }),
        })

        if (!res.ok) {
          const data = await res.json().catch(() => ({}))
          const descriptor = resolveErrorDescriptor(data)
          throw new Error(descriptor ? describe(descriptor) : describeStatus(res.status))
        }

        const data = await res.json()
        setTemplateDesigns(data.templates || [])
      }

      toast.success(t('aiDesigner.successGenerated'))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('aiDesigner.errorGenerate'))
    } finally {
      setGenerating(false)
    }
  }

  function handleApply() {
    if (selectedIndex === null) return

    if (mode === 'letterhead' && onApplyLetterhead) {
      onApplyLetterhead(letterheadDesigns[selectedIndex])
      toast.success(t('aiDesigner.successApplied'))
      onClose()
    } else if (mode === 'print-template' && onApplyTemplate) {
      onApplyTemplate(templateDesigns[selectedIndex])
      toast.success(t('aiDesigner.successTemplateApplied'))
      onClose()
    }
  }

  const designs = mode === 'letterhead' ? letterheadDesigns : templateDesigns
  const hasDesigns = designs.length > 0

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={mode === 'letterhead' ? t('aiDesigner.letterheadTitle') : t('aiDesigner.templateTitle')}
      size="lg"
    >
      <div className="space-y-6">
        {/* Configuration */}
        <div className="space-y-4">
          {/* Style Selection */}
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-2">{t('aiDesigner.style')}</label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {STYLE_VALUES.map((value) => (
                <Button
                  key={value}
                  type="button"
                  variant={style === value ? 'default' : 'outline'}
                  onClick={() => setStyle(value)}
                  aria-pressed={style === value}
                  className="h-auto min-h-[44px] xl:min-h-0 flex-col items-start gap-0.5 px-3 py-2 text-start text-sm"
                >
                  <span className="font-medium block">{t(`aiDesigner.styles.${value}` as Parameters<typeof t>[0])}</span>
                  <span className="text-xs text-pp-fg-muted">{t(`aiDesigner.styles.${value}Description` as Parameters<typeof t>[0])}</span>
                </Button>
              ))}
            </div>
          </div>

          {/* Color Selection */}
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-2">
              <Palette size={14} className="inline me-1" />
              {t('aiDesigner.primaryColor')}
            </label>
            <div className="flex items-center gap-2">
              {COLOR_PRESETS.map(color => (
                <button
                  key={color}
                  type="button"
                  onClick={() => setPrimaryColor(color)}
                  aria-label={color}
                  className={`w-8 h-8 min-h-[44px] min-w-[44px] rounded-full border-2 transition-transform ${
                    primaryColor === color ? 'border-pp-fg scale-110' : 'border-transparent hover:scale-105'
                  }`}
                  style={{ backgroundColor: color }}
                />
              ))}
              <input
                type="color"
                value={primaryColor}
                onChange={(e) => setPrimaryColor(e.target.value)}
                aria-label={t('aiDesigner.primaryColor')}
                className="w-11 h-11 min-h-[44px] min-w-[44px] rounded cursor-pointer"
              />
            </div>
          </div>

          {/* Industry */}
          {mode === 'letterhead' && (
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1" htmlFor="ai-industry">
                {t('aiDesigner.industry')}
              </label>
              <Input
                id="ai-industry"
                type="text"
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm bg-pp-surface text-pp-fg border-pp-border"
                placeholder={t('aiDesigner.industryPlaceholder')}
              />
            </div>
          )}

          {/* Generate Button */}
          <Button
            type="button"
            onClick={handleGenerate}
            disabled={generating}
            className="h-auto min-h-[44px] xl:min-h-0 w-full py-2.5 flex items-center justify-center gap-2 font-medium"
          >
            {generating ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Sparkles size={16} />
            )}
            {generating ? t('aiDesigner.generating') : t('aiDesigner.generate')}
          </Button>
        </div>

        {/* Design Previews */}
        {hasDesigns && (
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-pp-fg">
              {t('aiDesigner.chooseDesign', { count: designs.length })}
            </h3>
            <div className="grid gap-3">
              {mode === 'letterhead'
                ? letterheadDesigns.map((design, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => setSelectedIndex(i)}
                      className={`text-start border rounded overflow-hidden transition-all ${
                        selectedIndex === i
                          ? 'border-pp-primary ring-2 ring-pp-info-soft'
                          : 'border-pp-border hover:border-pp-fg-muted'
                      }`}
                    >
                      <div className="flex items-center justify-between px-3 py-2 bg-pp-surface-2">
                        <span className="text-sm font-medium text-pp-fg">{design.name}</span>
                        {selectedIndex === i && <Check size={16} className="text-pp-accent" />}
                      </div>
                      {/* Live preview */}
                      <div className="bg-white p-4 space-y-4 border-t border-pp-border">
                        <div dangerouslySetInnerHTML={{ __html: sanitizeHtml(design.headerHtml) }} />
                        <div className="h-12 flex items-center justify-center">
                          <span className="text-xs text-pp-fg-muted italic">{t('aiDesigner.documentContentArea')}</span>
                        </div>
                        <div dangerouslySetInnerHTML={{ __html: sanitizeHtml(design.footerHtml) }} />
                      </div>
                    </button>
                  ))
                : templateDesigns.map((design, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => setSelectedIndex(i)}
                      className={`text-start border rounded p-4 transition-all ${
                        selectedIndex === i
                          ? 'border-pp-primary ring-2 ring-pp-info-soft'
                          : 'border-pp-border hover:border-pp-fg-muted'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-semibold text-pp-fg">{design.name}</span>
                        {selectedIndex === i && <Check size={16} className="text-pp-accent" />}
                      </div>
                      <p className="text-xs text-pp-fg-muted mt-1">{design.description}</p>
                      {/* CSS preview */}
                      <pre className="mt-2 p-2 bg-pp-surface-2 rounded text-xs text-pp-fg-soft overflow-x-auto max-h-24">
                        {design.customCss.substring(0, 200)}...
                      </pre>
                    </button>
                  ))}
            </div>
          </div>
        )}

        {!hasDesigns && !generating && (
          <p className="text-sm text-pp-fg-muted">{t('aiDesigner.noDesigns')}</p>
        )}

        {/* Actions */}
        <div className="flex justify-end gap-2 pt-4 border-t border-pp-border">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm"
          >
            {t('preview.cancel')}
          </Button>
          <Button
            type="button"
            onClick={handleApply}
            disabled={selectedIndex === null}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm flex items-center gap-2"
          >
            <Check size={14} />
            {t('aiDesigner.apply')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
