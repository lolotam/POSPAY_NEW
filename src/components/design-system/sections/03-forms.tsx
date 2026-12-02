import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Field, FieldDescription, FieldError, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select'
import { Switch, SwitchThumb } from '@ui-sdk/react/switch'
import { Textarea } from '@ui-sdk/react/textarea'
import { CheckIcon, ChevronDown } from 'lucide-react'
import { Card } from '@/components/pospay/Card'
import type { PreviewStrings } from '../strings'

export function FormsSection({ t }: { t: PreviewStrings }) {
  return (
    <section className="flex flex-col gap-[20px]">
      <h2 className="text-pp-2xl font-semibold text-pp-fg">{t.sections.forms}</h2>

      <Card className="grid gap-[20px] md:grid-cols-2">
        <Field name="customer">
          <FieldLabel>{t.forms.input}</FieldLabel>
          <Input placeholder={t.forms.inputPlaceholder} />
          <FieldDescription>{t.forms.inputDescription}</FieldDescription>
        </Field>

        <Field name="delivery-note">
          <FieldLabel>{t.forms.textarea}</FieldLabel>
          <Textarea rows={3} placeholder={t.forms.textareaPlaceholder} />
        </Field>

        <Field name="payment">
          <FieldLabel>{t.forms.select}</FieldLabel>
          <Select defaultValue="cash">
            <SelectTrigger>
              <SelectValue placeholder={t.forms.selectPlaceholder} />
              <ChevronDown aria-hidden="true" className="size-[14px]" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="cash">{t.forms.paymentCash}</SelectItem>
              <SelectItem value="card">{t.forms.paymentCard}</SelectItem>
              <SelectItem value="transfer">{t.forms.paymentTransfer}</SelectItem>
            </SelectContent>
          </Select>
        </Field>

        <Field name="invoice-number" invalid>
          <FieldLabel>{t.forms.invalid}</FieldLabel>
          <Input defaultValue="12" />
          <FieldError match>{t.forms.invalidMessage}</FieldError>
        </Field>

        <Field>
          <div className="flex items-center gap-[8px]">
            <Checkbox defaultChecked>
              <CheckboxIndicator>
                <CheckIcon aria-hidden="true" className="size-[12px]" />
              </CheckboxIndicator>
            </Checkbox>
            <FieldLabel>{t.forms.checkbox}</FieldLabel>
          </div>
          <FieldDescription>{t.forms.checkboxDescription}</FieldDescription>
        </Field>

        <Field>
          <div className="flex items-center gap-[8px]">
            <Switch defaultChecked>
              <SwitchThumb />
            </Switch>
            <FieldLabel>{t.forms.switch}</FieldLabel>
          </div>
          <FieldDescription>{t.forms.switchDescription}</FieldDescription>
        </Field>

        <Field>
          <FieldLabel>{t.forms.segmented}</FieldLabel>
          <SegmentedControl aria-label={t.forms.segmented} defaultValue="month" className="self-start">
            <SegmentedControlIndicator />
            <SegmentedControlItem value="day">{t.forms.periodToday}</SegmentedControlItem>
            <SegmentedControlItem value="week">{t.forms.periodWeek}</SegmentedControlItem>
            <SegmentedControlItem value="month">{t.forms.periodMonth}</SegmentedControlItem>
          </SegmentedControl>
          <FieldDescription>{t.forms.segmentedDescription}</FieldDescription>
        </Field>
      </Card>
    </section>
  )
}
