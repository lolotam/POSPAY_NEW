'use client'

import type { ParagraphBlock as ParagraphBlockType } from '@/lib/workspace/types'

export function ParagraphBlock({ block }: { block: ParagraphBlockType }) {
  return (
    <p className="text-sm text-pp-fg-muted leading-relaxed">
      {block.data.text}
    </p>
  )
}
