'use client'

import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import type { CardBlock as CardBlockType } from '@/lib/workspace/types'

interface CardBlockProps {
  block: CardBlockType
}

export function CardBlock({ block }: CardBlockProps) {
  const { title, links } = block.data

  return (
    <div className="bg-pp-surface rounded-md border border-pp-border overflow-hidden w-full">
      <div className="px-4 py-2 border-b border-pp-border">
        <h3 className="text-[11px] font-semibold text-pp-fg-muted uppercase tracking-wider">
          {title}
        </h3>
      </div>
      <ul className="divide-y divide-pp-border">
        {links.map((link) => (
          <li key={link.href + link.label}>
            <Link
              href={link.href}
              className="min-h-[44px] xl:min-h-0 flex items-center justify-between px-4 py-2.5 text-sm text-pp-fg-soft hover:bg-pp-surface-2 transition-colors group"
            >
              <div>
                <span className="group-hover:text-pp-fg transition-colors">
                  {link.label}
                </span>
                {link.description && (
                  <p className="text-xs text-pp-fg-muted mt-0.5">{link.description}</p>
                )}
              </div>
              <ChevronRight className="w-4 h-4 text-pp-fg-muted group-hover:text-pp-fg-soft transition-colors flex-shrink-0 rtl:-scale-x-100" />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}
