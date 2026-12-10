'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useTranslations } from 'next-intl'
import { Tag, Loader2 } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { SectionCard } from '@/components/ui/section-card'
import { FormField } from '@/components/ui/form-elements'
import { Input } from '@/components/ui/input'
import { useDebounce } from '@/hooks/useDebounce'
import { toast } from '@/components/ui/toast'

export default function BarcodeLabelSettingsPage() {
  const t = useTranslations('inventory')
  const tNav = useTranslations('nav')
  const tCommon = useTranslations('common')
  const [codeWord, setCodeWord] = useState('')
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    fetch('/api/label-settings')
      .then(r => r.json())
      .then(data => setCodeWord(data.codeWord || ''))
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  const pendingRef = useRef<string | null>(null)

  const saveToServer = useCallback(async () => {
    const cw = pendingRef.current
    if (cw === null) return

    setSaving(true)
    try {
      const res = await fetch('/api/label-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ codeWord: cw }),
      })
      if (res.ok) {
        toast.success(t('barcode.settings.savedToast'))
      } else {
        const data = await res.json().catch(() => null)
        toast.error(data?.error || t('barcode.settings.saveFailedToast'))
      }
    } catch {
      toast.error(t('barcode.settings.saveErrorToast'))
    } finally {
      setSaving(false)
    }
  }, [t])

  const debouncedSave = useDebounce(saveToServer, 800)

  function updateCodeWord(value: string) {
    const cleaned = value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 10)
    setCodeWord(cleaned)
    pendingRef.current = cleaned
    debouncedSave()
  }

  return (
    <ListPageLayout
      module={tNav('labels.barcodeAndLabels')}
      moduleHref="/barcode"
      title={tNav('labels.labelSettings')}
    >
      <div className="max-w-2xl">
        <SectionCard
          title={t('barcode.settings.priceCode')}
          icon={<Tag size={16} />}
          actions={
            saving ? (
              <span className="flex items-center gap-1.5 text-xs text-pp-fg-muted">
                <Loader2 size={12} className="animate-spin" />
                {t('common.saving')}
              </span>
            ) : null
          }
        >
          {loading ? (
            <p className="text-sm text-pp-fg-muted">{tCommon('loading')}</p>
          ) : (
            <>
              <p className="text-sm text-pp-fg-soft mb-3">
                {t('barcode.settings.description')}
              </p>
              <FormField label={t('barcode.settings.codeWordLabel')}>
                <Input
                  type="text"
                  value={codeWord}
                  onChange={(e) => updateCodeWord(e.target.value)}
                  placeholder={t('barcode.settings.codeWordPlaceholder')}
                  maxLength={10}
                  aria-label={t('barcode.settings.codeWordLabel')}
                  aria-describedby="code-word-error"
                  aria-invalid={codeWord.length > 0 && new Set(codeWord).size < codeWord.length}
                  className={`h-auto min-h-[44px] xl:min-h-0 w-full md:w-64 uppercase text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg dark:bg-pp-surface placeholder:text-pp-fg-muted ${
                    codeWord.length > 0 && new Set(codeWord).size < codeWord.length
                      ? 'border-pp-danger focus-visible:border-pp-danger focus-visible:ring-pp-danger'
                      : 'border-pp-border focus-visible:ring-pp-ring focus-visible:border-pp-primary'
                  }`}
                />
              </FormField>
              {codeWord.length > 0 && new Set(codeWord).size < codeWord.length && (
                <p id="code-word-error" className="text-xs text-pp-danger mt-1">{t('barcode.settings.uniqueLettersError')}</p>
              )}
              {codeWord.length === 10 && new Set(codeWord).size === 10 && (
                <div className="mt-2 p-2 bg-pp-surface-2 rounded text-xs text-pp-fg-soft font-mono overflow-x-auto">
                  <bdi dir="ltr">{[1,2,3,4,5,6,7,8,9,0].map((d, i) => `${codeWord[i]}=${d}`).join('  ')}</bdi>
                </div>
              )}
              {!codeWord && (
                <p className="text-xs text-pp-fg-muted mt-1">
                  {t('barcode.settings.codeWordHint')}
                </p>
              )}
            </>
          )}
        </SectionCard>
      </div>
    </ListPageLayout>
  )
}
