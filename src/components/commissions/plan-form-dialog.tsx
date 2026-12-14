'use client'

import { useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
} from '@ui-sdk/react/dialog'
import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Field, FieldError, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { Check, Loader2, X } from 'lucide-react'
import { PlanRuleEditor } from '@/components/commissions/plan-rule-editor'
import {
  buildPlanBody,
  draftFromBody,
  emptyDraft,
  firstDraftError,
  planDraftEquals,
  validatePlanDraft,
  type PlanBodyDraft,
  type WirePlanBody,
} from '@/components/commissions/plan-body'
import { hierarchyStyles } from '@/components/settings/hierarchy-shared'
import { cn } from '@/lib/utils'

/** The plan the dialog edits; a null plan is a new one. */
export interface PlanFormPlan {
  id: string
  name: string
  description: string | null
  plan: unknown
  isActive: boolean
}

/** What the dialog hands to the screen that opened it. */
export interface PlanFormValues {
  name: string
  description: string | null
  isActive: boolean
  plan: WirePlanBody
}

interface PlanFormDialogProps {
  open: boolean
  plan: PlanFormPlan | null
  submitting: boolean
  error: string | null
  onOpenChange: (open: boolean) => void
  onSubmit: (values: PlanFormValues) => void
}

/**
 * The dialog of the head of a plan (station 4.4).
 *
 * The head is a draft: the versions of the plan keep their own copy of the
 * rules, so the dialog says it when a plan is edited.
 */
export function PlanFormDialog({
  open,
  plan,
  submitting,
  error,
  onOpenChange,
  onSubmit,
}: PlanFormDialogProps) {
  const t = useTranslations('commissions')

  // The dialog opens on the plan it edits: a new plan starts from the empty
  // rule, an edited plan from the body the API answered. The screen remounts
  // the dialog with a new key when it opens, so the form always starts on the
  // plan that was chosen.
  const [name, setName] = useState(() => plan?.name ?? '')
  const [description, setDescription] = useState(() => plan?.description ?? '')
  const [isActive, setIsActive] = useState(() => plan?.isActive ?? true)
  // The draft the dialog opened with: the rule is sent only when it was
  // edited, so an edit of the name or of the description writes the head of
  // the plan as it is and never rebuilds its rules.
  const [initialDraft] = useState<PlanBodyDraft>(() =>
    plan ? draftFromBody(plan.plan) : emptyDraft(),
  )
  const [draft, setDraft] = useState<PlanBodyDraft>(initialDraft)
  const [nameInvalid, setNameInvalid] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  // The errors of the rules are shown once the reader has tried to save: a
  // form that greets its reader with an error is a form that says the reader
  // did something wrong before he did anything.
  const [submitted, setSubmitted] = useState(false)

  const draftErrors = useMemo(() => validatePlanDraft(draft), [draft])

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    setSubmitted(true)
    const trimmedName = name.trim()
    if (!trimmedName) {
      setNameInvalid(true)
      setLocalError(t('plans.validation.nameRequired'))
      return
    }
    setNameInvalid(false)

    const firstError = firstDraftError(draftErrors)
    if (firstError) {
      setLocalError(t(`plans.validation.${firstError}` as Parameters<typeof t>[0]))
      return
    }

    setLocalError(null)

    // The body of the plan: the one that is stored when the rule was not
    // edited, and the one the builder writes when it was.
    const ruleEdited = !plan || !planDraftEquals(draft, initialDraft)
    const body = ruleEdited
      ? buildPlanBody(draft)
      : (plan?.plan as WirePlanBody)

    onSubmit({
      name: trimmedName,
      description: description.trim() || null,
      isActive,
      plan: body,
    })
  }

  return (
    <Dialog
      open={open}
      modal
      dismissible={!submitting}
      closeOnOutsidePress={!submitting}
      onOpenChange={(nextOpen, details) => {
        if (!nextOpen) {
          if (submitting) {
            details.cancel()
            return
          }
        }
        onOpenChange(nextOpen)
      }}
    >
      <DialogBackdrop className={hierarchyStyles.dialogBackdrop} />
      <DialogContent className={cn(hierarchyStyles.dialogContent, 'max-w-[640px]')}>
        <div className="flex items-center justify-between gap-3 border-b border-pp-border pb-3">
          <DialogTitle className="m-0 text-start text-pp-lg font-semibold text-pp-fg">
            {plan ? t('plans.editTitle') : t('plans.createTitle')}
          </DialogTitle>
          <DialogClose
            disabled={submitting}
            aria-label={t('common.close')}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[var(--pp-radius-md)] text-pp-fg-muted transition-colors hover:bg-pp-surface-2 hover:text-pp-fg disabled:opacity-50"
          >
            <X className="size-4" aria-hidden="true" />
          </DialogClose>
        </div>

        <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
          {plan && (
            <div className="rounded-[var(--pp-radius-md)] border border-pp-info/40 bg-pp-info-soft px-3 py-2 text-pp-xs text-pp-info">
              {t('plans.draftNotice')}
            </div>
          )}

          {(error || localError) && (
            <div
              role="alert"
              className="rounded-[var(--pp-radius-md)] border border-pp-danger/40 bg-pp-danger-soft px-3 py-2 text-pp-sm text-pp-danger"
            >
              {error ?? localError}
            </div>
          )}

          <Field name="name" invalid={nameInvalid || undefined} className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>
              {t('plans.fields.name')}{' '}
              <span className="text-pp-danger" aria-hidden="true">
                *
              </span>
            </FieldLabel>
            <Input
              value={name}
              maxLength={255}
              required
              placeholder={t('plans.fields.namePlaceholder')}
              onValueChange={(value) => {
                setName(value)
                if (nameInvalid && value.trim()) setNameInvalid(false)
              }}
              className={hierarchyStyles.input}
            />
            {nameInvalid && (
              <FieldError match className={hierarchyStyles.fieldError}>
                {t('plans.validation.nameRequired')}
              </FieldError>
            )}
          </Field>

          <Field name="description" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>
              {t('plans.fields.description')}
            </FieldLabel>
            <Input
              value={description}
              maxLength={2000}
              placeholder={t('plans.fields.descriptionPlaceholder')}
              onValueChange={(value) => setDescription(value)}
              className={hierarchyStyles.input}
            />
          </Field>

          <label className="inline-flex min-h-[44px] cursor-pointer select-none items-center gap-2 self-start rounded-[var(--pp-radius-md)] border border-pp-border bg-pp-surface px-3 py-2 text-pp-sm text-pp-fg-soft">
            <Checkbox
              checked={isActive}
              onCheckedChange={(checked) => setIsActive(checked === true)}
              className={hierarchyStyles.checkbox}
            >
              <CheckboxIndicator>
                <Check className="size-3.5" aria-hidden="true" />
              </CheckboxIndicator>
            </Checkbox>
            <span>
              {t('plans.fields.isActive')}
              <span className="block text-pp-xs text-pp-fg-muted">
                {t('plans.fields.isActiveDescription')}
              </span>
            </span>
          </label>

          <PlanRuleEditor
            draft={draft}
            errors={submitted ? draftErrors : {}}
            onChange={setDraft}
          />

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-pp-border pt-4">
            <Button
              type="button"
              data-variant="secondary"
              pendingAnnouncement=""
              disabled={submitting}
              onClick={() => onOpenChange(false)}
              className={hierarchyStyles.secondaryButton}
            >
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              data-variant="primary"
              pendingAnnouncement=""
              disabled={submitting}
              aria-busy={submitting || undefined}
              className={hierarchyStyles.primaryButton}
            >
              {submitting && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              <span>
                {submitting
                  ? t('common.saving')
                  : plan
                    ? t('common.save')
                    : t('common.create')}
              </span>
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
