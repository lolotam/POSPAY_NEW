import { Button } from '@ui-sdk/react/button'
import { Plus, Trash2 } from 'lucide-react'
import { Card } from '@/components/pospay/Card'
import type { PreviewStrings } from '../strings'

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export function ButtonsSection({ t }: { t: PreviewStrings }) {
  return (
    <section className="flex flex-col gap-[20px]">
      <h2 className="text-pp-2xl font-semibold text-pp-fg">{t.sections.buttons}</h2>

      <Card className="flex flex-col gap-[12px]">
        <h3 className="text-pp-lg font-semibold text-pp-fg">{t.buttons.variants}</h3>
        <div className="flex flex-wrap items-center gap-[8px]">
          <Button data-variant="primary">{t.buttons.primary}</Button>
          <Button data-variant="secondary">{t.buttons.secondary}</Button>
          <Button data-variant="ghost">{t.buttons.ghost}</Button>
          <Button data-variant="accent">{t.buttons.accent}</Button>
          <Button data-variant="danger">{t.buttons.danger}</Button>
        </div>
        <p className="text-pp-xs text-pp-fg-muted">{t.buttons.accentDangerNote}</p>
      </Card>

      <Card className="flex flex-col gap-[12px]">
        <h3 className="text-pp-lg font-semibold text-pp-fg">{t.buttons.sizes}</h3>
        <div className="flex flex-wrap items-center gap-[8px]">
          <Button data-variant="secondary" data-size="sm">
            {t.buttons.small}
          </Button>
          <Button data-variant="secondary">{t.buttons.medium}</Button>
          <Button data-variant="secondary" data-size="lg">
            {t.buttons.large}
          </Button>
        </div>
      </Card>

      <Card className="flex flex-col gap-[12px]">
        <h3 className="text-pp-lg font-semibold text-pp-fg">{t.buttons.iconOnly}</h3>
        <div className="flex flex-wrap items-center gap-[8px]">
          <Button data-variant="secondary" aria-label={t.buttons.addItem}>
            <Plus aria-hidden="true" className="size-[16px]" />
          </Button>
          <Button data-variant="danger" aria-label={t.buttons.deleteItem}>
            <Trash2 aria-hidden="true" className="size-[16px]" />
          </Button>
        </div>
      </Card>

      <Card className="flex flex-col gap-[12px]">
        <h3 className="text-pp-lg font-semibold text-pp-fg">{t.buttons.states}</h3>
        <div className="flex flex-wrap items-center gap-[8px]">
          <Button data-variant="secondary" disabled>
            {t.buttons.disabled}
          </Button>
          <Button
            data-variant="primary"
            pendingAnnouncement={t.buttons.pendingAnnouncement}
            onClick={() => wait(1500)}
          >
            {t.buttons.pending}
          </Button>
        </div>
      </Card>
    </section>
  )
}
