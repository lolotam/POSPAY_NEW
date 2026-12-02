import { Tabs, TabsList, TabsTab, TabsTabIcon } from '@ui-sdk/react/tabs'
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
  className?: string
}

export function PageTabs({ tabs, ariaLabel, value, onValueChange, defaultValue, className }: PageTabsProps) {
  const renderList = () => (
    <TabsList aria-label={ariaLabel} className={className}>
      {tabs.map((tab) => (
        <TabsTab key={tab.value} value={tab.value}>
          <TabsTabIcon>
            <tab.icon aria-hidden="true" className="size-[16px]" />
          </TabsTabIcon>
          {tab.label}
        </TabsTab>
      ))}
    </TabsList>
  )

  if (value === undefined) {
    return (
      <Tabs
        defaultValue={defaultValue ?? tabs[0]?.value}
        onValueChange={onValueChange ? (next) => { if (next !== null) onValueChange(next) } : undefined}
      >
        {renderList()}
      </Tabs>
    )
  }

  return (
    <Tabs value={value} onValueChange={(next) => { if (next !== null) onValueChange?.(next) }}>
      {renderList()}
    </Tabs>
  )
}
