import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Field, FieldDescription, FieldError, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { PasswordInput, PasswordInputControl, PasswordInputToggle } from '@ui-sdk/react/password-input'
import { Select, SelectContent, SelectItem, SelectItemIndicator, SelectTrigger, SelectValue } from '@ui-sdk/react/select'
import { useState, type ComponentProps, type ReactNode } from 'react'
import { INPUT_LIMITS } from '../../api/protocol'
import { useI18n } from '../../i18n'
import { CircleCheckIcon, EyeIcon, EyeOffIcon, LoaderCircleIcon } from '../shell/icons'

export const COUNTRIES = ['KW', 'SA', 'AE', 'QA', 'OM', 'BH'] as const

export function readText(data: FormData, name: string) {
  const value = data.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

type TextProps = Omit<ComponentProps<typeof Input>, 'name' | 'className'> & {
  name: string
  label: string
  hint?: string
}

export function TextField({ name, label, hint, type = 'text', ...props }: TextProps) {
  const { t } = useI18n()
  return (
    <Field name={name} className="form-field" disabled={props.disabled}>
      <FieldLabel>{label}</FieldLabel>
      <Input type={type} className="text-control" autoComplete="off" {...props} />
      {hint && <FieldDescription className="text-sm text-pm-fg-soft">{hint}</FieldDescription>}
      <FieldError match="valueMissing">{t('account.required')}</FieldError>
      {type === 'email' && <FieldError match="typeMismatch">{t('signIn.emailInvalid')}</FieldError>}
      {hint && <FieldError match="patternMismatch">{hint}</FieldError>}
    </Field>
  )
}

export function EmailField({ label, disabled }: { label?: string; disabled: boolean }) {
  const { t } = useI18n()
  return (
    <TextField name="email" label={label ?? t('signIn.email')} type="email" dir="ltr"
      maxLength={INPUT_LIMITS.email} spellCheck={false} autoCapitalize="none"
      placeholder={t('account.emailPlaceholder')} required disabled={disabled} />
  )
}

export function SecretField({ name, label, value, onChange, disabled, hint }: {
  name: string
  label: string
  value: string
  onChange: (value: string) => void
  disabled: boolean
  hint?: string
}) {
  const { t } = useI18n()
  const [visible, setVisible] = useState(false)
  return (
    <Field name={name} className="form-field" disabled={disabled}>
      <FieldLabel>{label}</FieldLabel>
      <PasswordInput className="text-group" autoComplete="off" required disabled={disabled}
        value={value} onValueChange={onChange} visible={visible} onVisibleChange={setVisible}>
        <PasswordInputControl className="text-control" dir="ltr" spellCheck={false}
          maxLength={INPUT_LIMITS.password} data-agent-secret="" />
        <PasswordInputToggle className="input-action" aria-label={t('signIn.showPassword')}>
          {(state) => state.visible ? <EyeOffIcon className="size-5" /> : <EyeIcon className="size-5" />}
        </PasswordInputToggle>
      </PasswordInput>
      {hint && <FieldDescription className="text-sm text-pm-fg-soft">{hint}</FieldDescription>}
      <FieldError match="valueMissing">{t('signIn.passwordRequired')}</FieldError>
    </Field>
  )
}

export function ChoiceField({ label, placeholder, items, value, onChange, disabled }: {
  label: string
  placeholder: string
  items: { value: string; label: string }[]
  value: string | null
  onChange: (value: string) => void
  disabled?: boolean
}) {
  return (
    <Field className="form-field" disabled={disabled}>
      <FieldLabel>{label}</FieldLabel>
      <Select items={items} placeholder={placeholder} value={value} disabled={disabled}
        onValueChange={(next) => { if (typeof next === 'string') onChange(next) }}>
        <SelectTrigger className="text-control account-select-trigger">
          <SelectValue className="min-w-0 text-start" />
        </SelectTrigger>
        <SelectContent className="account-select-popup" sideOffset={4}>
          {items.map((item) => (
            <SelectItem className="account-select-item" key={item.value} value={item.value}>
              <bdi>{item.label}</bdi>
              <SelectItemIndicator><CircleCheckIcon className="size-4" /></SelectItemIndicator>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  )
}

export function CountryField({ value, onChange, disabled }: {
  value: string | null
  onChange: (value: string) => void
  disabled: boolean
}) {
  const { t } = useI18n()
  return <ChoiceField label={t('account.country')} placeholder={t('account.chooseCountry')} value={value}
    items={COUNTRIES.map((code) => ({ value: code, label: t(`country.${code}`) }))}
    onChange={onChange} disabled={disabled} />
}

export function TermsField({ accepted, onChange, disabled }: {
  accepted: boolean
  onChange: (accepted: boolean) => void
  disabled: boolean
}) {
  const { t } = useI18n()
  return (
    <label className="account-terms">
      <Checkbox checked={accepted} disabled={disabled} onCheckedChange={(checked) => onChange(checked === true)}
        className="account-checkbox" aria-label={t('account.terms')}>
        <CheckboxIndicator aria-hidden="true"><CircleCheckIcon className="size-5" /></CheckboxIndicator>
      </Checkbox>
      <span>{t('account.terms')}</span>
    </label>
  )
}

export function SubmitAction({ pending, disabled, confirm, children }: {
  pending: boolean
  disabled?: boolean
  confirm?: string
  children: ReactNode
}) {
  const { t } = useI18n()
  return (
    <Button className="action action-primary" type="submit" disabled={pending || disabled} data-agent-confirm={confirm}>
      {pending ? <><LoaderCircleIcon className="spinner size-5" />{t('common.working')}</> : children}
    </Button>
  )
}
