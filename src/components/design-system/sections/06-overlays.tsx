import { Button } from '@ui-sdk/react/button'
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@ui-sdk/react/dialog'
import { toast } from '@ui-sdk/react/toast'
import { Card } from '@/components/pospay/Card'
import type { PreviewStrings } from '../strings'

export function OverlaysSection({ t }: { t: PreviewStrings }) {
  return (
    <section className="flex flex-col gap-[20px]">
      <h2 className="text-pp-2xl font-semibold text-pp-fg">{t.sections.overlays}</h2>

      <Card className="flex flex-col gap-[12px]">
        <h3 className="text-pp-lg font-semibold text-pp-fg">{t.overlays.dialog}</h3>
        <div>
          <Dialog>
            <DialogTrigger render={<Button data-variant="primary" />}>{t.overlays.dialog}</DialogTrigger>
            <DialogBackdrop />
            <DialogContent>
              <DialogTitle>{t.overlays.dialogTitle}</DialogTitle>
              <DialogDescription>{t.overlays.dialogBody}</DialogDescription>
              <div className="mt-[16px] flex flex-wrap justify-end gap-[8px]">
                <DialogClose render={<Button data-variant="secondary" />}>{t.overlays.dialogCancel}</DialogClose>
                <DialogClose render={<Button data-variant="primary" />}>{t.overlays.dialogConfirm}</DialogClose>
              </div>
            </DialogContent>
          </Dialog>
        </div>
      </Card>

      <Card className="flex flex-col gap-[12px]">
        <h3 className="text-pp-lg font-semibold text-pp-fg">{t.overlays.toast}</h3>
        <div className="flex flex-wrap items-center gap-[8px]">
          <Button data-variant="secondary" onClick={() => toast.success(t.overlays.toastSuccess)}>
            {t.overlays.toastSuccessLabel}
          </Button>
          <Button data-variant="secondary" onClick={() => toast.error(t.overlays.toastError)}>
            {t.overlays.toastErrorLabel}
          </Button>
          <Button data-variant="secondary" onClick={() => toast.info(t.overlays.toastInfo)}>
            {t.overlays.toastInfoLabel}
          </Button>
          <Button data-variant="secondary" onClick={() => toast.warning(t.overlays.toastWarning)}>
            {t.overlays.toastWarningLabel}
          </Button>
        </div>
      </Card>
    </section>
  )
}
