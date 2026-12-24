'use client'

import { useMemo } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Field, FieldError, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { Check, ChevronDown, Plus, Trash2 } from 'lucide-react'
import { hierarchyStyles } from '@/components/settings/hierarchy-shared'
import type {
  BandCalcKind,
  BandDraft,
  CommissionableLines,
  CommissionRuleKind,
  PlanBodyDraft,
  PlanDraftErrors,
  TierAccumulator,
  TierThresholdKind,
} from './plan-body'

interface PlanRuleEditorProps {
  draft: PlanBodyDraft
  errors: PlanDraftErrors
  onChange: (next: PlanBodyDraft) => void
}

/**
 * The builder of the rules of a plan (station 4.4).
 *
 * The person writes a percentage and an amount; the basis points and the
 * decimal texts of the API are built by the helper of the body, never shown.
 */
export function PlanRuleEditor({ draft, errors, onChange }: PlanRuleEditorProps) {
  const t = useTranslations('commissions')

  const ruleItems = useMemo(
    () => [
      { value: 'PER_ITEM_PCT', label: t('plans.fields.ruleTypeOptions.perItemPct') },
      { value: 'REVENUE_PCT', label: t('plans.fields.ruleTypeOptions.revenuePct') },
      { value: 'FIXED', label: t('plans.fields.ruleTypeOptions.fixed') },
      { value: 'TIERED', label: t('plans.fields.ruleTypeOptions.tiered') },
    ],
    [t],
  )

  const accumulatorItems = useMemo(
    () => [
      { value: 'AMOUNT', label: t('plans.fields.accumulatorOptions.amount') },
      { value: 'SESSIONS', label: t('plans.fields.accumulatorOptions.sessions') },
    ],
    [t],
  )

  const linesItems = useMemo(
    () => [
      { value: 'services', label: t('plans.fields.commissionableLinesOptions.services') },
      { value: 'products', label: t('plans.fields.commissionableLinesOptions.products') },
      { value: 'both', label: t('plans.fields.commissionableLinesOptions.both') },
    ],
    [t],
  )

  const rateItems = useMemo(
    () => [
      { value: 'PCT', label: t('plans.fields.bandRateOptions.percent') },
      { value: 'FIXED', label: t('plans.fields.bandRateOptions.fixed') },
    ],
    [t],
  )

  const thresholdItems = useMemo(
    () => [
      { value: 'AMOUNT', label: t('plans.fields.thresholdKindOptions.amount') },
      { value: 'SALARY_MULTIPLE', label: t('plans.fields.thresholdKindOptions.salaryMultiple') },
    ],
    [t],
  )

  const thresholdKind: TierThresholdKind =
    draft.accumulator === 'SESSIONS' ? 'AMOUNT' : (draft.thresholdKind ?? 'AMOUNT')

  function updateBand(index: number, patch: Partial<BandDraft>) {
    onChange({
      ...draft,
      bands: draft.bands.map((band, position) =>
        position === index ? { ...band, ...patch } : band,
      ),
    })
  }

  function addBand() {
    const last = draft.bands[draft.bands.length - 1]
    const parsed = Number(last?.from)
    const base = Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0
    const nextFrom =
      draft.accumulator === 'SESSIONS'
        ? String((last ? Number(last.from) || 0 : 0) + 1)
        : thresholdKind === 'SALARY_MULTIPLE'
          ? `${base + 1}.00`
          : '0'
    onChange({
      ...draft,
      bands: [...draft.bands, { from: nextFrom, calcKind: 'PCT', value: '0' }],
    })
  }

  function removeBand(index: number) {
    onChange({ ...draft, bands: draft.bands.filter((_, position) => position !== index) })
  }

  const showsPercent = draft.kind === 'PER_ITEM_PCT' || draft.kind === 'REVENUE_PCT'
  const showsFixed = draft.kind === 'FIXED'
  const showsBands = draft.kind === 'TIERED'

  return (
    <div className="flex flex-col gap-4">
      <Field name="ruleType" className={hierarchyStyles.field}>
        <FieldLabel className={hierarchyStyles.fieldLabel}>
          {t('plans.fields.ruleType')}
        </FieldLabel>
        <Select
          items={ruleItems}
          value={draft.kind}
          onValueChange={(value) => {
            if (!value) return
            const kind = value as CommissionRuleKind
            onChange({
              ...draft,
              kind,
              // A change of the kind of the rule drops the base rule that was
              // kept: the base of one rule is never added to another rule.
              keptBase: kind === draft.kind ? draft.keptBase : undefined,
            })
          }}
        >
          <SelectTrigger className={hierarchyStyles.selectTrigger}>
            <SelectValue placeholder={t('plans.fields.ruleType')} />
            <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
          </SelectTrigger>
          <SelectContent className={hierarchyStyles.selectContent}>
            {ruleItems.map((item) => (
              <SelectItem
                key={item.value}
                value={item.value}
                label={item.label}
                className={hierarchyStyles.selectItem}
              >
                <span className="flex-1 truncate">{item.label}</span>
                <SelectItemIndicator className="text-pp-accent">
                  <Check className="size-4" aria-hidden="true" />
                </SelectItemIndicator>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      {/* The lines the plan pays a commission on (station 4.5, decision A):
          the choice belongs to the plan, so it survives a change of the kind
          of the rule and it is sent with every body the builder writes. */}
      <Field name="commissionableLines" className={hierarchyStyles.field}>
        <FieldLabel className={hierarchyStyles.fieldLabel}>
          {t('plans.fields.commissionableLines')}
        </FieldLabel>
        <Select
          items={linesItems}
          value={draft.commissionableLines}
          onValueChange={(value) => {
            if (!value) return
            onChange({ ...draft, commissionableLines: value as CommissionableLines })
          }}
        >
          <SelectTrigger className={hierarchyStyles.selectTrigger}>
            <SelectValue placeholder={t('plans.fields.commissionableLines')} />
            <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
          </SelectTrigger>
          <SelectContent className={hierarchyStyles.selectContent}>
            {linesItems.map((item) => (
              <SelectItem
                key={item.value}
                value={item.value}
                label={item.label}
                className={hierarchyStyles.selectItem}
              >
                <span className="flex-1 truncate">{item.label}</span>
                <SelectItemIndicator className="text-pp-accent">
                  <Check className="size-4" aria-hidden="true" />
                </SelectItemIndicator>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      {showsPercent && (
        <Field name="percent" invalid={errors.percent ? true : undefined} className={hierarchyStyles.field}>
          <FieldLabel className={hierarchyStyles.fieldLabel}>
            {t('plans.fields.percent')}{' '}
            <span className="text-pp-danger" aria-hidden="true">
              *
            </span>
          </FieldLabel>
          <Input
            value={draft.percent}
            type="text"
            inputMode="decimal"
            dir="ltr"
            required
            placeholder="12.5"
            onValueChange={(value) => onChange({ ...draft, percent: value })}
            className={hierarchyStyles.input}
          />
          {errors.percent && (
            <FieldError match className={hierarchyStyles.fieldError}>
              {t(`plans.validation.${errors.percent}` as Parameters<typeof t>[0])}
            </FieldError>
          )}
        </Field>
      )}

      {showsFixed && (
        <Field name="amount" invalid={errors.amount ? true : undefined} className={hierarchyStyles.field}>
          <FieldLabel className={hierarchyStyles.fieldLabel}>
            {t('plans.fields.amount')}
          </FieldLabel>
          <Input
            value={draft.amount}
            type="text"
            inputMode="decimal"
            dir="ltr"
            placeholder="12.500"
            onValueChange={(value) => onChange({ ...draft, amount: value })}
            className={hierarchyStyles.input}
          />
          {errors.amount && (
            <FieldError match className={hierarchyStyles.fieldError}>
              {t(`plans.validation.${errors.amount}` as Parameters<typeof t>[0])}
            </FieldError>
          )}
        </Field>
      )}

      {showsBands && (
        <div className="flex flex-col gap-3">
          <Field name="accumulator" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>
              {t('plans.fields.accumulator')}
            </FieldLabel>
            <Select
              items={accumulatorItems}
              value={draft.accumulator}
              onValueChange={(value) => {
                if (!value || value === draft.accumulator) return
                const accumulator = value as TierAccumulator
                onChange({
                  ...draft,
                  accumulator,
                  thresholdKind: accumulator === 'SESSIONS' ? 'AMOUNT' : thresholdKind,
                  // The bounds of the bands are counted by another measure, so
                  // they start again from the first band.
                  bands: draft.bands.map((band, index) => ({
                    ...band,
                    from: accumulator === 'SESSIONS' ? String(index + 1) : '0',
                  })),
                })
              }}
            >
              <SelectTrigger className={hierarchyStyles.selectTrigger}>
                <SelectValue placeholder={t('plans.fields.accumulator')} />
                <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
              </SelectTrigger>
              <SelectContent className={hierarchyStyles.selectContent}>
                {accumulatorItems.map((item) => (
                  <SelectItem
                    key={item.value}
                    value={item.value}
                    label={item.label}
                    className={hierarchyStyles.selectItem}
                  >
                    <span className="flex-1 truncate">{item.label}</span>
                    <SelectItemIndicator className="text-pp-accent">
                      <Check className="size-4" aria-hidden="true" />
                    </SelectItemIndicator>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          {draft.accumulator === 'AMOUNT' && (
            <Field name="thresholdKind" className={hierarchyStyles.field}>
              <FieldLabel className={hierarchyStyles.fieldLabel}>
                {t('plans.fields.thresholdKind')}
              </FieldLabel>
              <Select
                items={thresholdItems}
                value={thresholdKind}
                onValueChange={(value) => {
                  if (!value || value === thresholdKind) return
                  const nextThresholdKind = value as TierThresholdKind
                  onChange({
                    ...draft,
                    thresholdKind: nextThresholdKind,
                    bands: draft.bands.map((band, index) => ({
                      ...band,
                      from: nextThresholdKind === 'SALARY_MULTIPLE' ? `${index + 1}.00` : '0',
                    })),
                  })
                }}
              >
                <SelectTrigger className={hierarchyStyles.selectTrigger}>
                  <SelectValue placeholder={t('plans.fields.thresholdKind')} />
                  <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
                </SelectTrigger>
                <SelectContent className={hierarchyStyles.selectContent}>
                  {thresholdItems.map((item) => (
                    <SelectItem
                      key={item.value}
                      value={item.value}
                      label={item.label}
                      className={hierarchyStyles.selectItem}
                    >
                      <span className="flex-1 truncate">{item.label}</span>
                      <SelectItemIndicator className="text-pp-accent">
                        <Check className="size-4" aria-hidden="true" />
                      </SelectItemIndicator>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}

          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-pp-sm font-medium text-pp-fg-soft">
                {t('plans.fields.bands')}
              </span>
              <Button
                type="button"
                data-variant="secondary"
                pendingAnnouncement=""
                onClick={addBand}
                className={hierarchyStyles.secondaryButton}
              >
                <Plus className="size-4" aria-hidden="true" />
                <span>{t('plans.fields.addBand')}</span>
              </Button>
            </div>

            {draft.bands.map((band, index) => (
              <div
                key={index}
                className="flex flex-col gap-3 rounded-[var(--pp-radius-lg)] border border-pp-border bg-pp-surface-2 p-3"
              >
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Field name={`band-from-${index}`} className={hierarchyStyles.field}>
                    <FieldLabel className={hierarchyStyles.fieldLabel}>
                      {thresholdKind === 'SALARY_MULTIPLE'
                        ? t('plans.fields.bandFromSalaryMultiple')
                        : t('plans.fields.bandFrom')}
                    </FieldLabel>
                    <Input
                      value={band.from}
                      type="text"
                      inputMode={draft.accumulator === 'SESSIONS' ? 'numeric' : 'decimal'}
                      dir="ltr"
                      placeholder={thresholdKind === 'SALARY_MULTIPLE' ? '2.00' : undefined}
                      onValueChange={(value) => updateBand(index, { from: value })}
                      className={hierarchyStyles.input}
                    />
                  </Field>

                  <Field name={`band-rate-${index}`} className={hierarchyStyles.field}>
                    <FieldLabel className={hierarchyStyles.fieldLabel}>
                      {t('plans.fields.bandRate')}
                    </FieldLabel>
                    <Select
                      items={rateItems}
                      value={band.calcKind}
                      onValueChange={(value) => {
                        if (!value) return
                        updateBand(index, { calcKind: value as BandCalcKind })
                      }}
                    >
                      <SelectTrigger className={hierarchyStyles.selectTrigger}>
                        <SelectValue placeholder={t('plans.fields.bandRate')} />
                        <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
                      </SelectTrigger>
                      <SelectContent className={hierarchyStyles.selectContent}>
                        {rateItems.map((item) => (
                          <SelectItem
                            key={item.value}
                            value={item.value}
                            label={item.label}
                            className={hierarchyStyles.selectItem}
                          >
                            <span className="flex-1 truncate">{item.label}</span>
                            <SelectItemIndicator className="text-pp-accent">
                              <Check className="size-4" aria-hidden="true" />
                            </SelectItemIndicator>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>

                  <Field name={`band-value-${index}`} className={hierarchyStyles.field}>
                    <FieldLabel className={hierarchyStyles.fieldLabel}>
                      {band.calcKind === 'PCT'
                        ? t('plans.fields.percent')
                        : t('plans.fields.amount')}
                    </FieldLabel>
                    <Input
                      value={band.value}
                      type="text"
                      inputMode="decimal"
                      dir="ltr"
                      onValueChange={(value) => updateBand(index, { value })}
                      className={hierarchyStyles.input}
                    />
                  </Field>

                  <div className="flex items-end sm:col-span-2 lg:col-span-1">
                    <Button
                      type="button"
                      data-variant="secondary"
                      pendingAnnouncement=""
                      onClick={() => removeBand(index)}
                      className={hierarchyStyles.rowDangerButton}
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                      <span>{t('plans.fields.removeBand')}</span>
                    </Button>
                  </div>
                </div>
              </div>
            ))}

            {errors.bands && (
              <FieldError match className={hierarchyStyles.fieldError}>
                {t(`plans.validation.${errors.bands}` as Parameters<typeof t>[0])}
              </FieldError>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
