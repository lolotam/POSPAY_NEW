'use client'

import { useTranslations } from 'next-intl'
import { Check } from 'lucide-react'

interface Step {
  id: string
  label: string
  title: string
}

interface StepProgressProps {
  steps: Step[]
  currentStep: number
  onStepClick: (stepIndex: number) => void
}

export function StepProgress({ steps, currentStep, onStepClick }: StepProgressProps) {
  const t = useTranslations('onboarding')
  return (
    <div className="mb-8">
      {/* Desktop progress bar */}
      <div className="hidden md:flex items-center justify-between">
        {steps.map((step, index) => {
          const isCompleted = index < currentStep
          const isCurrent = index === currentStep
          const isClickable = index <= currentStep + 1

          return (
            <div key={step.id} className="flex items-center flex-1">
              <div className="flex flex-col items-center">
                <button
                  type="button"
                  onClick={() => isClickable && onStepClick(index)}
                  disabled={!isClickable}
                  aria-label={t('stepProgress.stepLabel', { step: index + 1, label: step.label })}
                  className={`min-w-[44px] min-h-[44px] xl:min-w-0 xl:min-h-0 xl:w-10 xl:h-10 rounded-full flex items-center justify-center text-sm font-medium transition-all ${
                    isCompleted
                      ? 'bg-pp-success text-pp-primary-fg hover:brightness-95'
                      : isCurrent
                      ? 'bg-pp-primary text-pp-primary-fg ring-4 ring-pp-ring'
                      : 'bg-pp-surface-3 text-pp-fg-muted'
                  } ${isClickable ? 'cursor-pointer' : 'cursor-not-allowed'}`}
                >
                  {isCompleted ? <Check size={16} /> : index + 1}
                </button>
                <span
                  className={`text-xs mt-2 font-medium ${
                    isCompleted || isCurrent
                      ? 'text-pp-fg'
                      : 'text-pp-fg-muted'
                  }`}
                >
                  {step.label}
                </span>
                <span className="text-xs text-pp-fg-muted mt-1">{step.title}</span>
              </div>
              {index < steps.length - 1 && (
                <div
                  className={`flex-1 h-1 mx-4 -mt-5 ${
                    isCompleted ? 'bg-pp-success' : 'bg-pp-surface-3'
                  }`}
                />
              )}
            </div>
          )
        })}
      </div>

      {/* Mobile progress indicator */}
      <div className="md:hidden">
        <div className="flex items-center justify-between mb-2">
          <div>
            <span className="text-sm font-medium text-pp-fg-muted">
              {t('stepProgress.position', { step: currentStep + 1, total: steps.length })}
            </span>
            <h3 className="text-lg font-semibold text-pp-fg">
              {steps[currentStep]?.title}
            </h3>
          </div>
          <div className="text-end">
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-pp-info-soft text-pp-info">
              {steps[currentStep]?.label}
            </span>
          </div>
        </div>
        <div className="w-full bg-pp-surface-3 rounded-full h-2">
          <div
            className="bg-pp-primary h-2 rounded-full transition-all duration-300"
            style={{ width: `${((currentStep + 1) / steps.length) * 100}%` }}
          />
        </div>
        <div className="flex flex-wrap justify-between gap-1 mt-2 text-xs text-pp-fg-muted">
          {steps.map((step, index) => (
            <button
              key={step.id}
              type="button"
              onClick={() => index <= currentStep + 1 && onStepClick(index)}
              disabled={index > currentStep + 1}
              aria-label={t('stepProgress.stepLabel', { step: index + 1, label: step.label })}
              className={`min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 flex items-center justify-center px-1 ${index <= currentStep + 1 ? 'cursor-pointer' : 'cursor-not-allowed'}`}
            >
              {index + 1}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}