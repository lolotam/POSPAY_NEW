'use client'

import { useTranslations } from 'next-intl'
import { useState, useEffect, useRef } from 'react'
import { Check, Loader2, PartyPopper, RotateCcw, ArrowLeft } from 'lucide-react'
import type { SetupWizardData } from '@/lib/setup/create-seed-data'
import { Button } from '@/components/ui/button'

interface StepCompletionProps {
  completing: boolean
  completed: boolean
  error?: string | null
  wizardData: SetupWizardData
  businessType: string
  onGoToDashboard: () => void
  onRetry?: () => void
  onBack?: () => void
}

interface ProgressStep {
  label: string
  done: boolean
}

export function StepCompletion({ completing, completed, error, wizardData, businessType, onGoToDashboard, onRetry, onBack }: StepCompletionProps) {
  const t = useTranslations('onboarding')
  const [progressSteps, setProgressSteps] = useState<ProgressStep[]>([])
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([])
  const [stepDefinitions, setStepDefinitions] = useState<ProgressStep[]>([])

  // Build step definitions only when the wizard data, business type, or translations change
  // This prevents recreation during animation
  useEffect(() => {
    const steps: ProgressStep[] = []

    // Warehouses
    const warehouseCount = wizardData.warehouses?.length || 1
    steps.push({ label: t('stepCompletion.warehouses', { count: warehouseCount }), done: false })

    // Categories
    if ((wizardData.selectedCategories || []).length > 0) {
      steps.push({ label: t('stepCompletion.categories'), done: false })
    }

    // POS
    steps.push({ label: t('stepCompletion.pos'), done: false })
    steps.push({ label: t('stepCompletion.payments'), done: false })

    // Business-type specific
    if (businessType === 'restaurant' && wizardData.numberOfTables) {
      steps.push({ label: t('stepCompletion.tables'), done: false })
    }

    if (businessType === 'auto_service') {
      if (wizardData.selectedServiceGroups?.length) {
        steps.push({ label: t('stepCompletion.serviceTypes'), done: false })
      }
      steps.push({ label: t('stepCompletion.vehicleData'), done: false })
      steps.push({ label: t('stepCompletion.inspectionTemplates'), done: false })
    }

    if (businessType === 'dealership') {
      steps.push({ label: t('stepCompletion.vehicleData'), done: false })
    }

    // Accounting
    steps.push({ label: t('stepCompletion.accounts'), done: false })

    if (wizardData.fiscalYearStart && wizardData.fiscalYearEnd) {
      steps.push({ label: t('stepCompletion.fiscalYear'), done: false })
    }

    if (wizardData.costCenters && wizardData.costCenters.length > 0) {
      steps.push({ label: t('stepCompletion.costCenters', { count: wizardData.costCenters.length }), done: false })
    }

    if (wizardData.defaultCostCenter) {
      steps.push({ label: t('stepCompletion.defaultCostCenter', { name: wizardData.defaultCostCenter }), done: false })
    }

    if (wizardData.bankAccounts && wizardData.bankAccounts.length > 0) {
      steps.push({ label: t('stepCompletion.bankAccounts', { count: wizardData.bankAccounts.length }), done: false })
    }

    // Documents
    steps.push({ label: t('stepCompletion.letterHead'), done: false })
    steps.push({ label: t('stepCompletion.printTemplates'), done: false })

    // Always
    steps.push({ label: t('stepCompletion.cancellationReasons'), done: false })

    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStepDefinitions(steps)
    // Initialize progressSteps with all steps not done
    setProgressSteps(steps.map(step => ({ ...step, done: false })))
  }, [businessType, wizardData, t])

  // Separate effect for animating steps when completing or completed changes
  useEffect(() => {
    // Clear previous timers
    timersRef.current.forEach(t => clearTimeout(t))
    timersRef.current = []

    if (completing || completed) {
      // If we're starting animation, reset all steps to not done first
      if (completing && !completed) {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setProgressSteps(stepDefinitions.map(step => ({ ...step, done: false })))
      }
      
      // Animate through steps
      stepDefinitions.forEach((_, index) => {
        const timer = setTimeout(() => {
          setProgressSteps(prev =>
            prev.map((step, i) => i <= index ? { ...step, done: true } : step)
          )
        }, (index + 1) * 500)
        timersRef.current.push(timer)
      })
      
      // Safety timeout: if still completing after 45 seconds, show error
      const safetyTimer = setTimeout(() => {
        if (completing && !completed && !error) {
          console.error('Setup completion stuck after 45 seconds')
          // This will be caught by the parent component which should handle timeout
        }
      }, 45000)
      timersRef.current.push(safetyTimer)
    } else {
      // If not completing and not completed (API failed or cancelled), reset steps
      setProgressSteps(stepDefinitions.map(step => ({ ...step, done: false })))
    }

    // Cleanup timers on unmount or when completing/completed changes
    return () => {
      timersRef.current.forEach(t => clearTimeout(t))
      timersRef.current = []
    }
  }, [completing, completed, stepDefinitions, error])

  // Error state - show retry and back options
  if (error && !completing && !completed) {
    return (
      <div className="text-center">
        <div className="mb-8">
          <div className="w-20 h-20 rounded-full bg-pp-danger-soft flex items-center justify-center mx-auto mb-4">
            <RotateCcw size={40} className="text-pp-danger" />
          </div>
          <h2 className="text-xl font-bold text-pp-fg">
            {t('stepCompletion.failed')}
          </h2>
          <p className="text-pp-fg-muted mt-2">
            {error}
          </p>
        </div>

        <div className="flex flex-wrap justify-center gap-4">
          {onBack && (
            <Button
              type="button"
              variant="outline"
              onClick={onBack}
              className="h-auto min-h-[44px] xl:min-h-0 px-6 py-2.5 gap-2 font-medium"
            >
              <ArrowLeft size={16} className="rtl:-scale-x-100" />
              {t('stepCompletion.goBack')}
            </Button>
          )}
          {onRetry && (
            <Button
              type="button"
              onClick={onRetry}
              className="h-auto min-h-[44px] xl:min-h-0 px-6 py-2.5 gap-2 font-medium"
            >
              <RotateCcw size={16} />
              {t('stepCompletion.retry')}
            </Button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="text-center">
      {!completed ? (
        <>
          <div className="mb-8">
            <Loader2 size={48} className="mx-auto text-pp-primary animate-spin mb-4" />
            <h2 className="text-xl font-bold text-pp-fg">
              {t('stepCompletion.settingUp')}
            </h2>
            <p className="text-pp-fg-muted mt-1">
              {t('stepCompletion.settingUpHint')}
            </p>
          </div>

          <div className="max-w-md mx-auto text-start space-y-3">
            {progressSteps.map((step, index) => (
              <div
                key={`step-${index}-${step.label}`}
                className={`flex items-center gap-3 transition-opacity duration-300 ${
                  step.done ? 'opacity-100' : 'opacity-40'
                }`}
              >
                {step.done ? (
                  <div className="w-6 h-6 rounded-full bg-pp-success flex items-center justify-center flex-shrink-0">
                    <Check size={14} className="text-pp-primary-fg" />
                  </div>
                ) : (
                  <div className="w-6 h-6 rounded-full border-2 border-pp-border flex-shrink-0" />
                )}
                <span className={`text-sm ${step.done ? 'text-pp-fg' : 'text-pp-fg-muted'}`}>
                  {step.label}
                </span>
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          <div className="mb-8">
            <div className="w-20 h-20 rounded-full bg-pp-success-soft flex items-center justify-center mx-auto mb-4">
              <PartyPopper size={40} className="text-pp-success" />
            </div>
            <h2 className="text-2xl font-bold text-pp-fg">
              {t('stepCompletion.complete')}
            </h2>
            <p className="text-pp-fg-muted mt-2">
              {t('stepCompletion.completeHint')}
            </p>
          </div>

          <div className="max-w-md mx-auto text-start space-y-2 mb-8">
            {progressSteps.map((step, index) => (
              <div key={`done-${index}-${step.label}`} className="flex items-center gap-3">
                <div className="w-6 h-6 rounded-full bg-pp-success flex items-center justify-center flex-shrink-0">
                  <Check size={14} className="text-pp-primary-fg" />
                </div>
                <span className="text-sm text-pp-fg-soft">
                  {step.label.replace('...', '')}
                </span>
              </div>
            ))}
          </div>

          <Button
            type="button"
            onClick={onGoToDashboard}
            className="h-auto min-h-[44px] xl:min-h-0 px-8 py-3 font-medium text-lg"
          >
            {t('stepCompletion.dashboard')}
          </Button>
        </>
      )}
    </div>
  )
}
