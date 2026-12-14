import type { useTranslations } from 'next-intl'
import { getDefaultWorkspace } from '@/lib/workspace/defaults'
import { toRelativeHref } from '@/lib/workspace/shortcut-catalog'
import type { WorkspaceBlock, WorkspaceConfig } from '@/lib/workspace/types'
import { defaultLabelKeys } from './default-label-keys'

type TranslateWorkspace = ReturnType<typeof useTranslations<'workspace'>>

const localizedWorkspaces = ['dashboard', 'stock', 'selling', 'buying', 'reports'] as const

function sameLink(first: { href: string; label: string }, second: typeof first) {
  return first.label === second.label && toRelativeHref(first.href) === toRelativeHref(second.href)
}

export function workspaceDefaultDisplay(
  config: WorkspaceConfig | null,
  businessType: string | undefined,
  t: TranslateWorkspace,
  weekLength: string,
) {
  const key = localizedWorkspaces.find((workspace) => workspace === config?.key)
  const defaults = key && getDefaultWorkspace(key, businessType)
  const defaultBlocks = new Map(defaults ? defaults.blocks.map((block) => [block.id, block]) : [])
  const reportShortcuts = config?.key === 'reports'
    ? config.blocks.flatMap((block) => block.type === 'shortcut' ? block.data.shortcuts : [])
    : []

  function localizeLabel(label: string) {
    const labelKey = defaultLabelKeys.get(label)
    return labelKey ? t(`defaults.labels.${labelKey}`, { days: weekLength }) : label
  }

  function localizeBlock(block: WorkspaceBlock, hideDuplicateReportLinks = false): WorkspaceBlock {
    const original = defaultBlocks.get(block.id)
    // Saved workspaces contain copies of defaults. Match the original value before translating.
    switch (block.type) {
      case 'number_card':
        if (original?.type !== block.type || original.data.metricKey !== block.data.metricKey || original.data.label !== block.data.label) return block
        return { ...block, data: { ...block.data, label: localizeLabel(block.data.label) } }
      case 'chart':
        if (original?.type !== block.type || original.data.chartKey !== block.data.chartKey || original.data.title !== block.data.title) return block
        return { ...block, data: { ...block.data, title: localizeLabel(block.data.title) } }
      case 'quick_list':
        if (original?.type !== block.type || original.data.listKey !== block.data.listKey || original.data.title !== block.data.title) return block
        return { ...block, data: { ...block.data, title: localizeLabel(block.data.title) } }
      case 'shortcut':
        if (original?.type !== block.type) return block
        return {
          ...block,
          data: {
            shortcuts: block.data.shortcuts.map((shortcut) => original.data.shortcuts.some((item) => sameLink(item, shortcut))
              ? { ...shortcut, label: localizeLabel(shortcut.label) }
              : shortcut),
          },
        }
      case 'card': {
        if (original?.type !== block.type) return block
        const links = block.data.links.flatMap((link) => {
          if (!original.data.links.some((item) => sameLink(item, link))) return [link]
          if (hideDuplicateReportLinks && !link.description && reportShortcuts.some((item) => sameLink(item, link))) return []
          return [{ ...link, label: localizeLabel(link.label) }]
        })
        const title = original.data.title === block.data.title ? localizeLabel(block.data.title) : block.data.title
        return { ...block, data: { title, links } }
      }
      default:
        return block
    }
  }

  return {
    title: key ? t(`defaults.workspaces.${key}.title`) : config?.title ?? '',
    description: key ? t(`defaults.workspaces.${key}.description`) : config?.description ?? '',
    localizeBlock,
  }
}
