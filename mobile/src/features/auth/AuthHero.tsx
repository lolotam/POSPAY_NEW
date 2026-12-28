import type { ComponentType, SVGProps } from 'react'
import { useI18n } from '../../i18n'
import type { MessageKey } from '../../i18n/messages/en'
import { BrandMark } from '../shell/Brand'
import { LockIcon, ScanBarcodeIcon, ShieldCheckIcon } from '../shell/icons'

const POINTS = [
  { Icon: ShieldCheckIcon, title: 'signIn.point.checked', text: 'signIn.point.checkedText' },
  { Icon: LockIcon, title: 'signIn.point.kept', text: 'signIn.point.keptText' },
  { Icon: ScanBarcodeIcon, title: 'signIn.point.scoped', text: 'signIn.point.scopedText' },
] as const satisfies ReadonlyArray<{ Icon: ComponentType<SVGProps<SVGSVGElement>>; title: MessageKey; text: MessageKey }>

interface AuthHeroProps {
  compact?: boolean
}

export function AuthHero({ compact = false }: AuthHeroProps) {
  const { t } = useI18n()

  return (
    <div className="relative flex min-w-0 flex-col gap-6 lg:justify-between lg:overflow-hidden lg:rounded-3xl lg:bg-pm-ink lg:p-10 lg:text-pm-ink-fg">
      <div className="relative flex items-center gap-4 lg:flex-col lg:items-start lg:gap-8">
        <BrandMark className="h-20 w-auto rounded-2xl shadow-pm-card lg:h-44 lg:rounded-[2rem] lg:bg-pm-ink-fg lg:p-4 lg:shadow-pm-float" />
        <div>
          <bdi dir="ltr" className="block text-4xl font-semibold tracking-tight lg:text-5xl">
            PosPay
          </bdi>
          <p className="mt-2 text-lg text-pm-fg-soft lg:text-xl lg:text-pm-ink-muted">{t('brand.tagline')}</p>
        </div>
      </div>
      {compact ? null : (
        <>
          <ScanBarcodeIcon className="pointer-events-none absolute -bottom-12 -end-16 hidden size-80 text-pm-ink-fg opacity-[0.05] lg:block" />
          <ul className="relative hidden flex-col gap-6 lg:flex">
            {POINTS.map(({ Icon, title, text }) => (
              <li key={title} className="flex items-start gap-4">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-pm-ink-track text-pm-ink-teal">
                  <Icon className="size-5" />
                </span>
                <div>
                  <p className="font-semibold">{t(title)}</p>
                  <p className="mt-1 text-pm-ink-muted">{t(text)}</p>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
