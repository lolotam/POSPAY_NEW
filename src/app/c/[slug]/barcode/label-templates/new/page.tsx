'use client'

import { use, useState, type ComponentProps } from 'react'
import { LabelDesigner } from '@/components/labels/LabelDesigner'
import { TemplatePresetPicker } from '@/components/labels/TemplatePresetPicker'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import type { LabelPreset } from '@/lib/labels/presets'
import type { LabelShape } from '@/lib/labels/types'

export default function NewBarcodeLabelTemplatePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params)
  const company = useCompanyOptional()
  const [preset, setPreset] = useState<LabelPreset | null | undefined>(undefined) // undefined = choosing, null = blank
  const [initialData, setInitialData] = useState<ComponentProps<typeof LabelDesigner>['presetData']>(undefined)

  if (preset === undefined) {
    return (
      <TemplatePresetPicker
        businessType={company?.businessType}
        onSelect={(p) => {
          setInitialData({
            name: p.name,
            description: p.description,
            widthMm: p.widthMm,
            heightMm: p.heightMm,
            labelShape: p.labelShape as LabelShape,
            cornerRadius: p.cornerRadius ?? null,
            elements: p.elements.map(el => ({ ...el, id: `el-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` })),
          })
          setPreset(p)
        }}
        onSkip={() => {
          setInitialData(undefined)
          setPreset(null)
        }}
      />
    )
  }

  return <LabelDesigner tenantSlug={slug} presetData={initialData} />
}
