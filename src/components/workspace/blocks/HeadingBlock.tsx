'use client'

import type { HeadingBlock as HeadingBlockType } from '@/lib/workspace/types'

export function HeadingBlock({ block }: { block: HeadingBlockType }) {
  const { text, level } = block.data
  const Tag = `h${level}` as 'h2' | 'h3' | 'h4'

  const styles = {
    2: 'text-lg font-bold text-pp-fg',
    3: 'text-base font-semibold text-pp-fg',
    4: 'text-sm font-semibold text-pp-fg-soft uppercase tracking-wider',
  }

  return <Tag className={styles[level]}>{text}</Tag>
}
