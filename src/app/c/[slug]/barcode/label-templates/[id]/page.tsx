'use client'

import { use, useState, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { LabelDesigner } from '@/components/labels/LabelDesigner'
import { PageLoading } from '@/components/ui/loading-spinner'
import type { LabelTemplate } from '@/lib/labels/types'

export default function EditBarcodeLabelTemplatePage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const t = useTranslations('inventory')
  const { slug, id } = use(params)
  const [template, setTemplate] = useState<LabelTemplate | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    async function load() {
      try {
        const res = await fetch(`/api/label-templates/${id}`)
        if (res.ok) {
          const data = await res.json()
          setTemplate(data)
        } else {
          setError(t('labelTemplates.notFound'))
        }
      } catch {
        setError(t('labelTemplates.loadFailed'))
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [id, t])

  if (loading) return <PageLoading text={t('labelTemplates.loadingTemplate')} />

  if (error || !template) {
    return (
      <div className="flex items-center justify-center h-64">
        <p className="text-pp-fg-muted">{error || t('labelTemplates.notFound')}</p>
      </div>
    )
  }

  return <LabelDesigner templateId={id} initialData={template} tenantSlug={slug} />
}
