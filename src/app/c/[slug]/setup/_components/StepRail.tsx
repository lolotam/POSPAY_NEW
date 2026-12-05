'use client'

import { motion } from 'framer-motion'
import { Check } from 'lucide-react'

interface Step {
  id: string
  label: string
  title: string
}

interface StepRailProps {
  steps: Step[]
  currentStep: number
  onStepClick: (stepIndex: number) => void
}

export function StepRail({ steps, currentStep, onStepClick }: StepRailProps) {
  return (
    <>
      {/* Desktop: Vertical Rail */}
      <nav className="hidden lg:flex flex-col gap-0" aria-label="Setup steps">
        {steps.map((step, index) => {
          const isCompleted = index < currentStep
          const isCurrent = index === currentStep
          const isClickable = index <= currentStep + 1

          return (
            <div key={step.id} className="relative flex items-start gap-3.5">
              {/* Connecting line */}
              {index < steps.length - 1 && (
                <div
                  className="absolute start-[18px] top-[42px] w-[2px] rounded-full bg-pp-surface-3/80"
                  style={{ height: 'calc(100% - 12px)' }}
                >
                  <motion.div
                    className="w-full rounded-full bg-gradient-to-b from-pp-success to-pp-success"
                    initial={{ height: 0 }}
                    animate={{ height: isCompleted ? '100%' : '0%' }}
                    transition={{ duration: 0.5, delay: 0.2 }}
                  />
                </div>
              )}

              {/* Step indicator */}
              <button
                type="button"
                onClick={() => isClickable && onStepClick(index)}
                disabled={!isClickable}
                aria-label={`Step ${index + 1}: ${step.label}`}
                className={`relative z-10 min-w-[44px] min-h-[44px] xl:min-w-0 xl:min-h-0 xl:w-[38px] xl:h-[38px] rounded-xl flex items-center justify-center text-xs font-bold transition-all duration-300 flex-shrink-0 ${
                  isCompleted
                    ? 'bg-gradient-to-br from-pp-success to-pp-success text-pp-primary-fg shadow-pp-sm hover:shadow-pp-md'
                    : isCurrent
                    ? 'bg-gradient-to-br from-pp-primary to-pp-primary text-pp-primary-fg shadow-pp-md ring-[3px] ring-pp-ring'
                    : isClickable
                    ? 'bg-pp-surface-2 text-pp-fg-muted hover:bg-pp-surface-3 cursor-pointer'
                    : 'bg-pp-surface-2/60 text-pp-fg-muted cursor-not-allowed'
                }`}
              >
                {isCompleted ? (
                  <motion.span
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    transition={{ type: 'spring', stiffness: 300, damping: 20 }}
                  >
                    <Check size={15} strokeWidth={2.5} />
                  </motion.span>
                ) : (
                  index + 1
                )}
              </button>

              {/* Label */}
              <div className="pt-1.5 pb-5 min-w-0">
                <p
                  className={`text-[13px] font-medium truncate transition-colors ${
                    isCurrent
                      ? 'text-pp-fg'
                      : isCompleted
                      ? 'text-pp-fg-soft'
                      : 'text-pp-fg-muted'
                  }`}
                >
                  {step.label}
                </p>
                {isCurrent && (
                  <motion.p
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="text-[11px] text-pp-primary mt-0.5 font-medium"
                  >
                    {step.title}
                  </motion.p>
                )}
              </div>
            </div>
          )
        })}
      </nav>

      {/* Mobile: Progress bar */}
      <div className="lg:hidden px-4 py-3">
        <div className="flex items-center justify-between mb-2.5">
          <div>
            <span className="text-[11px] font-medium text-pp-fg-muted uppercase tracking-wider">
              Step {currentStep + 1} of {steps.length}
            </span>
            <h3 className="text-sm font-semibold text-pp-fg mt-0.5">
              {steps[currentStep]?.title}
            </h3>
          </div>
        </div>
        {/* Segmented progress */}
        <div className="flex gap-1">
          {steps.map((_, index) => (
            <div key={index} className="flex-1 h-1.5 rounded-full overflow-hidden bg-pp-surface-3/60">
              <motion.div
                className={`h-full rounded-full ${
                  index < currentStep
                    ? 'bg-gradient-to-r from-pp-success to-pp-success'
                    : index === currentStep
                    ? 'bg-gradient-to-r from-pp-primary to-pp-primary'
                    : ''
                }`}
                initial={false}
                animate={{ width: index <= currentStep ? '100%' : '0%' }}
                transition={{ duration: 0.4, ease: 'easeOut' }}
              />
            </div>
          ))}
        </div>
      </div>
    </>
  )
}
