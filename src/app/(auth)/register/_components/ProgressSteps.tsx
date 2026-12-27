'use client'

import { Check } from 'lucide-react'

interface ProgressStepsProps {
  steps: string[]
  currentStep: number
}

export function ProgressSteps({ steps, currentStep }: ProgressStepsProps) {
  return (
    <div className="flex items-center justify-center gap-0 mb-6">
      {steps.map((label, index) => (
        <div key={label} className="flex items-center" aria-current={index === currentStep ? 'step' : undefined}>
          <div className="flex flex-col items-center">
            <div
              className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold transition-all ${
                index < currentStep
                  ? 'bg-gradient-to-br from-amber-500 to-amber-400 text-slate-950 shadow-lg shadow-amber-500/25'
                  : index === currentStep
                  ? 'bg-gradient-to-br from-amber-500 to-amber-400 text-slate-950 ring-4 ring-amber-400/25 shadow-lg shadow-amber-500/25'
                  : 'bg-white/10 text-slate-200/70 border border-white/15'
              }`}
            >
              {index < currentStep ? <Check size={14} strokeWidth={3} /> : index + 1}
            </div>
            <span
              className={`text-[10px] mt-1.5 font-semibold whitespace-nowrap ${
                index <= currentStep
                  ? 'text-amber-300'
                  : 'text-slate-200/70'
              }`}
            >
              {label}
            </span>
          </div>
          {index < steps.length - 1 && (
            <div
              className={`w-8 sm:w-12 h-1 mx-1 mt-[-14px] rounded-full transition-all ${
                index < currentStep
                  ? 'bg-gradient-to-r from-amber-500 to-amber-400'
                  : 'bg-white/20'
              }`}
            />
          )}
        </div>
      ))}
    </div>
  )
}
