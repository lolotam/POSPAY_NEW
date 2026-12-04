import type { ReactNode } from 'react'
import { Tabs, TabsList, TabsPanel, TabsTab, TabsTabIcon } from '@ui-sdk/react/tabs'
import type { LucideIcon } from 'lucide-react'

export interface PageTabItem {
  value: string
  label: string
  icon: LucideIcon
}

export interface PageTabsProps {
  tabs: PageTabItem[]
  ariaLabel: string
  value?: string
  onValueChange?: (value: string) => void
  defaultValue?: string
  panels?: Record<string, ReactNode>
  className?: string
}

export function PageTabs({
  tabs,
  ariaLabel,
  value,
  onValueChange,
  defaultValue,
  panels,
  className,
}: PageTabsProps) {
  return (
    <Tabs
      value={value}
      defaultValue={value === undefined ? defaultValue ?? tabs[0]?.value : undefined}
      onValueChange={(next) => {
        if (next !== null) onValueChange?.(next)
      }}
    >
      <TabsList aria-label={ariaLabel} className={className}>
        {tabs.map((tab) => (
          <TabsTab key={tab.value} value={tab.value} className="pointer-coarse:min-h-[44px]">
            <TabsTabIcon>
              <tab.icon aria-hidden="true" className="size-[16px]" />
            </TabsTabIcon>
            {tab.label}
          </TabsTab>
        ))}
      </TabsList>

      {panels
        ? tabs.map((tab) => (
            <TabsPanel key={tab.value} value={tab.value}>
              {panels[tab.value]}
            </TabsPanel>
          ))
        : null}
    </Tabs>
  )
}
