import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip'
import { Boxes, Info, LayoutGrid, MoreHorizontal, Receipt, Users } from 'lucide-react'
import { Badge } from '@/components/pospay/Badge'
import { Card, CardBody, CardTitle } from '@/components/pospay/Card'
import { PageTabs } from '@/components/pospay/PageTabs'
import type { PreviewStrings } from '../strings'

export function NavigationSection({ t }: { t: PreviewStrings }) {
  const tabs = [
    { value: 'overview', label: t.navigation.overview, icon: LayoutGrid },
    { value: 'invoices', label: t.navigation.invoices, icon: Receipt },
    { value: 'stock', label: t.navigation.stock, icon: Boxes },
    { value: 'customers', label: t.navigation.customers, icon: Users },
  ]

  const panels = Object.fromEntries(
    tabs.map((tab) => [
      tab.value,
      <Card key={tab.value}>
        <CardTitle>{tab.label}</CardTitle>
        <CardBody>{t.navigation.tabPanelBody}</CardBody>
      </Card>,
    ]),
  )

  return (
    <section className="flex flex-col gap-[20px]">
      <h2 className="text-pp-2xl font-semibold text-pp-fg">{t.sections.navigation}</h2>

      <Card className="flex flex-col gap-[12px]">
        <h3 className="text-pp-lg font-semibold text-pp-fg">{t.navigation.tabs}</h3>
        <PageTabs ariaLabel={t.navigation.tabsLabel} defaultValue="overview" tabs={tabs} panels={panels} />
      </Card>

      <Card className="flex flex-col gap-[12px]">
        <h3 className="text-pp-lg font-semibold text-pp-fg">{t.navigation.badges}</h3>
        <div className="flex flex-wrap items-center gap-[8px]">
          <Badge tone="neutral">{t.navigation.draft}</Badge>
          <Badge tone="accent">{t.navigation.review}</Badge>
          <Badge tone="success" dot>
            {t.navigation.paid}
          </Badge>
          <Badge tone="warning">{t.navigation.due}</Badge>
          <Badge tone="danger">{t.navigation.overdue}</Badge>
          <Badge tone="info">{t.navigation.customers}</Badge>
        </div>
        <p className="text-pp-xs text-pp-fg-muted">{t.navigation.badgesDescription}</p>
      </Card>

      <Card className="flex flex-col gap-[12px]">
        <h3 className="text-pp-lg font-semibold text-pp-fg">{t.navigation.tooltip}</h3>
        <div>
          <Tooltip type="label">
            <TooltipTrigger className="flex size-[36px] items-center justify-center rounded-pp-md border border-transparent bg-transparent p-0 text-pp-fg-soft transition-colors duration-[var(--pp-duration-fast)] ease-[var(--pp-ease)] hover:bg-pp-surface-2 hover:text-pp-fg">
              <Info aria-hidden="true" className="size-[16px]" />
            </TooltipTrigger>
            <TooltipContent side="end" sideOffset={8}>
              {t.navigation.tooltipText}
            </TooltipContent>
          </Tooltip>
        </div>
      </Card>

      <Card className="flex flex-col gap-[12px]">
        <h3 className="text-pp-lg font-semibold text-pp-fg">{t.navigation.menu}</h3>
        <div>
          <Menu>
            <MenuTrigger
              aria-label={t.navigation.menuLabel}
              className="flex size-[28px] items-center justify-center rounded-pp-md border border-transparent bg-transparent p-0 text-pp-fg-soft transition-colors duration-[var(--pp-duration-fast)] ease-[var(--pp-ease)] hover:bg-pp-surface-2 hover:text-pp-fg"
            >
              <MoreHorizontal aria-hidden="true" className="size-[16px]" />
            </MenuTrigger>
            <MenuContent>
              <MenuItem value="view">{t.navigation.menuView}</MenuItem>
              <MenuItem value="duplicate">{t.navigation.menuDuplicate}</MenuItem>
              <MenuItem value="void" destructive>
                {t.navigation.menuVoid}
              </MenuItem>
            </MenuContent>
          </Menu>
        </div>
      </Card>
    </section>
  )
}
