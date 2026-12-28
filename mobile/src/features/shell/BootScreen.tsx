import { Progress, ProgressIndicator, ProgressLabel, ProgressTrack } from '@ui-sdk/react/progress'
import { useI18n } from '../../i18n'
import type { MessageKey } from '../../i18n/messages/en'
import { BrandMark } from './Brand'

export function BootScreen({ message }: { message: MessageKey }) {
  const { t } = useI18n()

  return (
    <section className="flex flex-col items-center gap-6 py-16 text-center md:py-24">
      <BrandMark className="h-28 w-auto rounded-2xl shadow-pm-float" />
      <bdi dir="ltr" className="text-4xl font-semibold tracking-tight">
        PosPay
      </bdi>
      <Progress value={null} className="boot-progress">
        <ProgressLabel className="text-pm-fg-muted">{t(message)}</ProgressLabel>
        <ProgressTrack>
          <ProgressIndicator />
        </ProgressTrack>
      </Progress>
    </section>
  )
}
