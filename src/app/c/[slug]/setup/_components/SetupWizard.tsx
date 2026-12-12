'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { useTranslations } from 'next-intl'
import { StepRail } from './StepRail'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money/currencies'
import { StepBusinessProfile } from './StepBusinessProfile'
import { StepBusinessConfig } from './StepBusinessConfig'
import { StepWarehouses } from './StepWarehouses'
import { StepAccounting } from './StepAccounting'
import { StepPOS } from './StepPOS'
import { StepUsers } from './StepUsers'
import { StepReview } from './StepReview'
import { AIAssistantPanel } from './AIAssistantPanel'
import { Confetti } from './Confetti'
import { useSetupWizard } from './hooks/useSetupWizard'
import { useSetupSound } from './hooks/useSetupSound'
import { Loader2, Volume2, VolumeX, Sparkles, CheckCircle, RotateCcw, ArrowLeft, ArrowRight, Save } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { setupButtonClass } from './setupUi'

interface SetupWizardProps {
  companySlug: string
}

const stepVariants = {
  enter: (direction: number) => ({
    x: direction > 0 ? 200 : -200,
    opacity: 0,
  }),
  center: {
    x: 0,
    opacity: 1,
  },
  exit: (direction: number) => ({
    x: direction > 0 ? -200 : 200,
    opacity: 0,
  }),
}

export function SetupWizard({ companySlug }: SetupWizardProps) {
  const t = useTranslations('onboarding')
  const [currentStep, setCurrentStep] = useState(0)
  const [direction, setDirection] = useState(1)
  const [isLoading, setIsLoading] = useState(true)
  const [showAI, setShowAI] = useState(false)

  const {
    wizardData,
    updateWizardData,
    saveStep,
    loadProgress,
    resetSetup,
    completeSetup,
    isCompleting,
    isCompleted,
    errorMessage,
    setError,
    companyInfo
  } = useSetupWizard(companySlug)

  const { playClick, playStepComplete, playSetupComplete, isMuted, toggleMute } = useSetupSound()

  const steps = useMemo(
    () => [
      { id: 'business', label: t('steps.business.label'), title: t('steps.business.title') },
      { id: 'categories', label: t('steps.categories.label'), title: t('steps.categories.title') },
      { id: 'warehouses', label: t('steps.warehouses.label'), title: t('steps.warehouses.title') },
      { id: 'accounting', label: t('steps.accounting.label'), title: t('steps.accounting.title') },
      { id: 'pos', label: t('steps.pos.label'), title: t('steps.pos.title') },
      { id: 'users', label: t('steps.users.label'), title: t('steps.users.title') },
      { id: 'review', label: t('steps.review.label'), title: t('steps.review.title') },
    ],
    [t]
  )

  // Redirect after completion
  useEffect(() => {
    if (isCompleted) {
      playSetupComplete()
      const timer = setTimeout(() => {
        window.location.href = `/c/${companySlug}/dashboard`
      }, 3000)
      return () => clearTimeout(timer)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCompleted, companySlug])

  // Load progress on mount
  useEffect(() => {
    let isMounted = true

    const initialize = async () => {
      setIsLoading(true)
      try {
        const restoredStep = await loadProgress()
        // Resume from the step after the last completed one
        if (isMounted && restoredStep >= 0) {
          setCurrentStep(Math.min(restoredStep + 1, 6))
        }
      } catch (err) {
        console.error('Failed to load setup progress:', err)
        if (isMounted) {
          setError(t('wizard.validation.loadFailed'))
        }
      } finally {
        if (isMounted) {
          setIsLoading(false)
        }
      }
    }

    initialize()
    return () => { isMounted = false }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companySlug])

  const validateCurrentStep = useCallback(async (): Promise<boolean> => {
    setError(null)

    switch (currentStep) {
      case 0: // Business Profile
        if (!wizardData.fiscalYearStart) {
          setError(t('wizard.validation.fiscalYearRequired'))
          return false
        }
        break
      case 2: // Warehouses
        if (!wizardData.warehouses || wizardData.warehouses.length === 0 || !wizardData.warehouses.some(w => w.name.trim())) {
          setError(t('wizard.validation.warehouseRequired'))
          return false
        }
        break
      case 3: // Accounting
        if (!wizardData.costCenters || wizardData.costCenters.length === 0 || !wizardData.costCenters.some(c => c.trim())) {
          setError(t('wizard.validation.costCenterRequired'))
          return false
        }
        break
      case 5: { // Users
        const users = wizardData.users || []
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
        const invalidUser = users.find(u => u.email && !emailRegex.test(u.email))
        if (invalidUser) {
          setError(t('wizard.validation.invalidEmail', { email: invalidUser.email }))
          return false
        }
        break
      }
    }

    return true
  }, [currentStep, wizardData, setError, t])

  const handleNext = useCallback(async () => {
    if (currentStep >= steps.length - 1) return

    const isValid = await validateCurrentStep()
    if (!isValid) return

    // The step is saved before the wizard moves on: a step that was not saved
    // is never left behind.
    const saved = await saveStep(currentStep, wizardData)
    if (!saved) return

    playStepComplete()
    setDirection(1)
    setCurrentStep((prev) => prev + 1)
  }, [currentStep, steps.length, validateCurrentStep, saveStep, wizardData, playStepComplete])

  const handleBack = useCallback(() => {
    if (currentStep <= 0) return
    playClick()
    setDirection(-1)
    setCurrentStep((prev) => prev - 1)
  }, [currentStep, playClick])

  const handleStepClick = useCallback(async (stepIndex: number) => {
    if (stepIndex > currentStep + 1) return

    if (stepIndex > currentStep) {
      const isValid = await validateCurrentStep()
      if (!isValid) return
      const saved = await saveStep(currentStep, wizardData)
      if (!saved) return
      playStepComplete()
    } else {
      playClick()
    }

    setDirection(stepIndex > currentStep ? 1 : -1)
    setCurrentStep(stepIndex)
  }, [currentStep, validateCurrentStep, saveStep, wizardData, playStepComplete, playClick])

  const handleCompleteSetup = useCallback(async () => {
    await saveStep(currentStep, wizardData)
    await completeSetup()
  }, [currentStep, saveStep, wizardData, completeSetup])

  const handleReset = useCallback(async () => {
    if (confirm(t('wizard.resetBody'))) {
      const reset = await resetSetup()
      if (!reset) return
      setCurrentStep(0)
      setError(null)
    }
  }, [resetSetup, setError, t])

  const isReviewStep = currentStep === steps.length - 1

  const renderStepContent = () => {
    switch (currentStep) {
      case 0:
        return (
          <StepBusinessProfile
            data={wizardData}
            currency={companyInfo?.currency || DEFAULT_CURRENCY_CODE}
            country={companyInfo?.country || ''}
            countryName={companyInfo?.countryName || ''}
            businessType={companyInfo?.businessType || 'retail'}
            companySlug={companySlug}
            aiEnabled={companyInfo?.aiEnabled}
            onChange={updateWizardData}
          />
        )
      case 1:
        return (
          <StepBusinessConfig
            data={wizardData}
            businessType={companyInfo?.businessType || 'retail'}
            companySlug={companySlug}
            country={companyInfo?.country || ''}
            countryName={companyInfo?.countryName || ''}
            currency={companyInfo?.currency || DEFAULT_CURRENCY_CODE}
            aiEnabled={companyInfo?.aiEnabled}
            onChange={updateWizardData}
          />
        )
      case 2:
        return (
          <StepWarehouses
            data={wizardData}
            companySlug={companySlug}
            businessType={companyInfo?.businessType || 'retail'}
            country={companyInfo?.country || ''}
            countryName={companyInfo?.countryName || ''}
            currency={companyInfo?.currency || DEFAULT_CURRENCY_CODE}
            companyName={companyInfo?.name || t('wizard.companyFallback')}
            aiEnabled={companyInfo?.aiEnabled}
            onChange={updateWizardData}
          />
        )
      case 3:
        return (
          <StepAccounting
            data={wizardData}
            companySlug={companySlug}
            businessType={companyInfo?.businessType || 'retail'}
            country={companyInfo?.country || ''}
            countryName={companyInfo?.countryName || ''}
            currency={companyInfo?.currency || DEFAULT_CURRENCY_CODE}
            companyName={companyInfo?.name || t('wizard.companyFallback')}
            aiEnabled={companyInfo?.aiEnabled}
            onChange={updateWizardData}
          />
        )
      case 4:
        return (
          <StepPOS
            data={wizardData}
            companySlug={companySlug}
            businessType={companyInfo?.businessType || 'retail'}
            country={companyInfo?.country || ''}
            countryName={companyInfo?.countryName || ''}
            currency={companyInfo?.currency || DEFAULT_CURRENCY_CODE}
            aiEnabled={companyInfo?.aiEnabled}
            onChange={updateWizardData}
          />
        )
      case 5:
        return (
          <StepUsers
            data={wizardData}
            onChange={updateWizardData}
          />
        )
      case 6:
        return (
          <StepReview
            data={wizardData}
            companyInfo={companyInfo}
          />
        )
      default:
        return null
    }
  }

  // Full-page loading
  if (isLoading) {
    return (
      <div className="h-dvh flex items-center justify-center bg-pp-surface-2">
        <div className="text-center">
          <Loader2 className="h-10 w-10 animate-spin text-pp-primary mx-auto mb-4" />
          <p className="text-pp-fg-soft">{t('wizard.loading')}</p>
        </div>
      </div>
    )
  }

  // Completion overlay
  if (isCompleted) {
    return (
      <div className="h-dvh flex flex-col items-center justify-center bg-gradient-to-br from-pp-surface-2 via-pp-surface to-pp-success-soft relative overflow-hidden">
        <Confetti active={true} />
        <motion.div
          initial={{ scale: 0, rotate: -180 }}
          animate={{ scale: 1, rotate: 0 }}
          transition={{ type: 'spring', stiffness: 200, damping: 15 }}
          className="w-24 h-24 bg-pp-success-soft rounded-3xl flex items-center justify-center mb-8 shadow-pp-lg"
        >
          <CheckCircle size={48} className="text-pp-success" />
        </motion.div>
        <motion.h1
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
          className="text-3xl font-bold text-pp-fg mb-3 tracking-tight"
        >
          {t('wizard.companyReady')}
        </motion.h1>
        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.6 }}
          className="text-pp-fg-muted text-sm"
        >
          {t('wizard.redirecting')}
        </motion.p>
      </div>
    )
  }

  return (
    <div className="h-dvh flex flex-col bg-gradient-to-br from-pp-surface-2 via-pp-surface-2 to-pp-info-soft overflow-hidden">
      {/* Header */}
      <header className="h-16 flex-shrink-0 border-b border-pp-border bg-pp-surface backdrop-blur-md px-4 lg:px-8 flex items-center justify-between">
        <div className="flex items-center gap-3 min-w-0">
          {companyInfo?.logoUrl ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img src={companyInfo.logoUrl} alt="" className="h-9 w-9 rounded-lg object-contain flex-shrink-0 ring-1 ring-pp-ring" />
          ) : (
            <div className="h-9 w-9 rounded-lg bg-pp-primary flex items-center justify-center flex-shrink-0">
              <span className="text-pp-primary-fg text-sm font-bold">{(companyInfo?.name || 'C')[0]}</span>
            </div>
          )}
          <div className="min-w-0">
            <h1 className="text-sm font-semibold text-pp-fg truncate tracking-tight">
              {companyInfo?.name || t('wizard.companyFallback')}
            </h1>
            <p className="text-[11px] text-pp-fg-muted hidden sm:block">
              {t('wizard.title')}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          {companyInfo?.aiEnabled && (
            <Button
              type="button"
              data-variant="ghost"
              pendingAnnouncement=""
              onClick={() => setShowAI(!showAI)}
              title={showAI ? t('wizard.closeAi') : t('wizard.toggleAi')}
              aria-label={showAI ? t('wizard.closeAi') : t('wizard.toggleAi')}
              className={setupButtonClass(
                'ghost',
                'icon',
                `h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 rounded-lg ${
                  showAI
                    ? 'text-pp-primary bg-pp-info-soft shadow-pp-sm hover:bg-pp-info-soft hover:text-pp-primary'
                    : 'text-pp-fg-muted hover:text-pp-primary'
                }`
              )}
            >
              <Sparkles size={16} />
            </Button>
          )}
          <Button
            type="button"
            data-variant="ghost"
            pendingAnnouncement=""
            onClick={toggleMute}
            title={isMuted ? t('wizard.unmute') : t('wizard.mute')}
            aria-label={isMuted ? t('wizard.unmute') : t('wizard.mute')}
            className={setupButtonClass(
              'ghost',
              'icon',
              'h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 rounded-lg text-pp-fg-muted'
            )}
          >
            {isMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </Button>
          <Button
            type="button"
            data-variant="ghost"
            pendingAnnouncement=""
            onClick={handleReset}
            title={t('wizard.reset')}
            aria-label={t('wizard.reset')}
            className={setupButtonClass(
              'ghost',
              'icon',
              'h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 rounded-lg text-pp-fg-muted'
            )}
          >
            <RotateCcw size={14} />
          </Button>
        </div>
      </header>

      {/* Mobile progress */}
      <div className="lg:hidden border-b border-pp-border bg-pp-surface backdrop-blur-sm">
        <StepRail steps={steps} currentStep={currentStep} onStepClick={handleStepClick} />
      </div>

      {/* Main content */}
      <div className="flex-1 flex overflow-hidden">
        {/* Desktop step rail */}
        <aside className="hidden lg:flex flex-col w-64 flex-shrink-0 border-e border-pp-border bg-gradient-to-b from-pp-surface via-pp-surface to-pp-surface-2 p-5 pt-8 overflow-y-auto">
          <StepRail steps={steps} currentStep={currentStep} onStepClick={handleStepClick} />
        </aside>

        {/* Step content with transitions */}
        <main className="flex-1 overflow-hidden relative">
          {/* Error banner */}
          <AnimatePresence>
            {errorMessage && (
              <motion.div
                initial={{ opacity: 0, y: -40 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -40 }}
                className="absolute top-0 start-0 end-0 z-20 mx-4 lg:mx-8 mt-4"
              >
                <div
                  role="alert"
                  className="p-3 bg-pp-danger-soft border border-pp-danger rounded-lg text-sm text-pp-danger shadow-pp-sm"
                >
                  {errorMessage}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Step content */}
          <AnimatePresence mode="wait" custom={direction}>
            <motion.div
              key={currentStep}
              custom={direction}
              variants={stepVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.3, ease: [0.4, 0, 0.2, 1] }}
              className="absolute inset-0 overflow-y-auto p-4 lg:p-8 lg:pb-4"
            >
              <div className="max-w-3xl mx-auto">
                {renderStepContent()}
              </div>
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {/* Footer */}
      <footer className="min-h-[72px] py-2 flex-shrink-0 border-t border-pp-border bg-pp-surface backdrop-blur-md px-4 lg:px-8 flex flex-wrap items-center justify-between gap-2">
        <Button
          type="button"
          data-variant="outline"
          pendingAnnouncement=""
          onClick={handleBack}
          disabled={currentStep === 0 || isCompleting}
          className={setupButtonClass('outline', 'default', 'h-auto min-h-[44px] xl:min-h-0 px-5 py-2.5 gap-2 rounded-lg font-medium')}
        >
          <ArrowLeft size={15} className="rtl:-scale-x-100" />
          {t('wizard.back')}
        </Button>

        {isReviewStep ? (
          <Button
            type="button"
            data-variant="success"
            pendingAnnouncement=""
            onClick={handleCompleteSetup}
            disabled={isCompleting}
            className={setupButtonClass('success', 'default', 'h-auto min-h-[44px] xl:min-h-0 px-6 py-2.5 gap-2 rounded-lg font-semibold shadow-pp-sm')}
          >
            {isCompleting ? (
              <>
                <Loader2 size={15} className="animate-spin" />
                {t('wizard.settingUp')}
              </>
            ) : (
              <>
                <Save size={15} />
                {t('wizard.complete')}
              </>
            )}
          </Button>
        ) : (
          <Button
            type="button"
            data-variant="primary"
            pendingAnnouncement=""
            onClick={handleNext}
            disabled={isCompleting}
            className={setupButtonClass('primary', 'default', 'h-auto min-h-[44px] xl:min-h-0 px-6 py-2.5 gap-2 rounded-lg font-semibold shadow-pp-sm')}
          >
            {t('wizard.continue')}
            <ArrowRight size={15} className="rtl:-scale-x-100" />
          </Button>
        )}
      </footer>

      {/* AI Assistant Panel */}
      {showAI && companyInfo?.aiEnabled && (
        <AIAssistantPanel
          companySlug={companySlug}
          stepId={steps[currentStep]?.id || ''}
          context={{
            businessType: companyInfo?.businessType,
            country: companyInfo?.country,
            countryName: companyInfo?.countryName,
            currency: companyInfo?.currency,
            companyName: companyInfo?.name,
          }}
        />
      )}
    </div>
  )
}
