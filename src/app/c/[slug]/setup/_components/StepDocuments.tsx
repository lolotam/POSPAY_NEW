'use client'

import { FileText, Hash, Type, FileSignature, MessageSquare, ChevronDown, ChevronUp } from 'lucide-react'
import type { SetupWizardData } from '@/lib/setup/create-seed-data'
import { useStepSuggestions } from './useStepSuggestions'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface StepDocumentsProps {
  data: SetupWizardData
  companySlug: string
  businessType: string
  country: string
  countryName: string
  currency: string
  companyName: string
  onChange: (updates: Partial<SetupWizardData>) => void
  onNext: () => void
  onBack: () => void
}

interface DocumentSuggestion {
  invoicePrefix?: string
  invoiceStartNumber?: number
  quotationPrefix?: string
  quotationStartNumber?: number
  defaultTerms?: string
  defaultNotes?: string
  suggestionNote?: string
}

// Default prefixes by business type
const getDefaultPrefixes = (businessType: string) => {
  switch (businessType) {
    case 'restaurant':
      return { invoice: 'REST-', quotation: 'RQ-' }
    case 'auto_service':
      return { invoice: 'AS-', quotation: 'ASQ-' }
    case 'supermarket':
      return { invoice: 'SM-', quotation: 'SMQ-' }
    case 'retail':
    default:
      return { invoice: 'INV-', quotation: 'QUO-' }
  }
}

export function StepDocuments({ 
  data, 
  companySlug, 
  businessType, 
  country, 
  countryName, 
  currency, 
  companyName, 
  onChange, 
  onNext, 
  onBack 
}: StepDocumentsProps) {
  const [showAdvanced, setShowAdvanced] = useState(false)
  
  const { suggestions, loading, dismissed, dismiss } = useStepSuggestions<DocumentSuggestion>({
    step: 'documents',
    context: { businessType, country, countryName, currency, companyName },
    companySlug,
  })

  const handleApplyAllSuggestions = () => {
    if (!suggestions) return
    
    const updates: Partial<SetupWizardData> = {}
    if (suggestions.invoicePrefix !== undefined) updates.invoicePrefix = suggestions.invoicePrefix
    if (suggestions.invoiceStartNumber !== undefined) updates.invoiceStartNumber = suggestions.invoiceStartNumber
    if (suggestions.quotationPrefix !== undefined) updates.quotationPrefix = suggestions.quotationPrefix
    if (suggestions.quotationStartNumber !== undefined) updates.quotationStartNumber = suggestions.quotationStartNumber
    if (suggestions.defaultTerms !== undefined) updates.defaultTerms = suggestions.defaultTerms
    if (suggestions.defaultNotes !== undefined) updates.defaultNotes = suggestions.defaultNotes
    
    if (Object.keys(updates).length > 0) {
      onChange(updates)
    }
  }

  const defaultPrefixes = getDefaultPrefixes(businessType)

  return (
    <div>
      <div className="mb-6">
        <h2 className="text-xl font-bold text-pp-fg flex items-center gap-2">
          <FileText size={24} className="text-pp-primary" />
          Document Settings
        </h2>
        <p className="text-pp-fg-muted mt-1">
          Configure default settings for invoices, quotations, and other business documents.
        </p>
      </div>

      {/* AI Suggestion Banner */}
      {!dismissed.has('documents') && suggestions && (
        <div className="mb-6 p-4 bg-pp-info-soft border border-pp-primary rounded">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="flex-1">
              <p className="text-sm font-medium text-pp-info mb-1">
                AI Suggestions for Document Settings
              </p>
              {suggestions.suggestionNote && (
                <p className="text-xs text-pp-primary mb-2">
                  {suggestions.suggestionNote}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                {suggestions.invoicePrefix && (
                  <span className="text-xs px-2 py-1 bg-pp-info-soft text-pp-primary rounded">
                    Invoice: <bdi dir="ltr">{suggestions.invoicePrefix}{suggestions.invoiceStartNumber || 'XXXX'}</bdi>
                  </span>
                )}
                {suggestions.quotationPrefix && (
                  <span className="text-xs px-2 py-1 bg-pp-info-soft text-pp-primary rounded">
                    Quotation: <bdi dir="ltr">{suggestions.quotationPrefix}{suggestions.quotationStartNumber || 'XXXX'}</bdi>
                  </span>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                type="button"
                size="sm"
                onClick={handleApplyAllSuggestions}
                disabled={loading}
                className="h-auto min-h-[44px] xl:min-h-0 text-xs"
              >
                Apply All
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => dismiss('documents')}
                className="h-auto min-h-[44px] xl:min-h-0 text-xs"
              >
                Dismiss
              </Button>
            </div>
          </div>
        </div>
      )}

      <div className="space-y-6">
        {/* Invoice Settings */}
        <div className="border border-pp-border rounded p-4">
          <h3 className="text-lg font-semibold text-pp-fg flex items-center gap-2 mb-4">
            <FileSignature size={20} className="text-pp-primary" />
            Invoice Settings
          </h3>
          
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                Invoice Prefix
              </label>
              <div className="relative">
                <Type className="absolute start-3 top-1/2 -translate-y-1/2 text-pp-fg-muted pointer-events-none" size={18} />
                <Input
                  type="text"
                  value={data.invoicePrefix || defaultPrefixes.invoice}
                  onChange={(e) => onChange({ invoicePrefix: e.target.value })}
                  className="ps-10"
                  placeholder="e.g., INV-"
                  maxLength={10}
                />
              </div>
              <p className="text-xs text-pp-fg-muted mt-1">
                Prefix for invoice numbers (e.g., INV-2024-001)
              </p>
            </div>
            
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                Starting Number
              </label>
              <div className="relative">
                <Hash className="absolute start-3 top-1/2 -translate-y-1/2 text-pp-fg-muted pointer-events-none" size={18} />
                <Input
                  type="number"
                  min="1"
                  step="1"
                  value={data.invoiceStartNumber || 1001}
                  onChange={(e) => onChange({ invoiceStartNumber: parseInt(e.target.value) || 1001 })}
                  className="ps-10"
                />
              </div>
              <p className="text-xs text-pp-fg-muted mt-1">
                First invoice number (e.g., 1001)
              </p>
            </div>
          </div>
        </div>

        {/* Quotation Settings */}
        <div className="border border-pp-border rounded p-4">
          <h3 className="text-lg font-semibold text-pp-fg flex items-center gap-2 mb-4">
            <FileText size={20} className="text-pp-primary" />
            Quotation Settings
          </h3>
          
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                Quotation Prefix
              </label>
              <div className="relative">
                <Type className="absolute start-3 top-1/2 -translate-y-1/2 text-pp-fg-muted pointer-events-none" size={18} />
                <Input
                  type="text"
                  value={data.quotationPrefix || defaultPrefixes.quotation}
                  onChange={(e) => onChange({ quotationPrefix: e.target.value })}
                  className="ps-10"
                  placeholder="e.g., QUO-"
                  maxLength={10}
                />
              </div>
              <p className="text-xs text-pp-fg-muted mt-1">
                Prefix for quotation numbers
              </p>
            </div>
            
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                Starting Number
              </label>
              <div className="relative">
                <Hash className="absolute start-3 top-1/2 -translate-y-1/2 text-pp-fg-muted pointer-events-none" size={18} />
                <Input
                  type="number"
                  min="1"
                  step="1"
                  value={data.quotationStartNumber || 2001}
                  onChange={(e) => onChange({ quotationStartNumber: parseInt(e.target.value) || 2001 })}
                  className="ps-10"
                />
              </div>
              <p className="text-xs text-pp-fg-muted mt-1">
                First quotation number (e.g., 2001)
              </p>
            </div>
          </div>
        </div>

        {/* Advanced Settings Toggle */}
        <button
          type="button"
          onClick={() => setShowAdvanced(!showAdvanced)}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-2 text-sm font-medium text-pp-fg-soft hover:text-pp-primary transition-colors"
        >
          {showAdvanced ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
          Advanced Document Settings
        </button>

        {showAdvanced && (
          <div className="space-y-4 border border-pp-border rounded p-4">
            {/* Default Terms & Conditions */}
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1 flex items-center gap-2">
                <MessageSquare size={16} className="text-pp-primary" />
                Default Terms & Conditions
              </label>
              <textarea
                value={data.defaultTerms || ''}
                onChange={(e) => onChange({ defaultTerms: e.target.value })}
                rows={4}
                className="w-full min-h-[44px] xl:min-h-0 px-3 py-2.5 border border-pp-border-strong rounded bg-pp-surface text-[16px] md:text-sm text-pp-fg placeholder:text-pp-fg-muted focus:outline-none focus:ring-2 focus:ring-pp-ring resize-none"
                placeholder="Enter default terms and conditions that will appear on all documents..."
              />
              <p className="text-xs text-pp-fg-muted mt-1">
                This text will appear at the bottom of invoices and quotations
              </p>
            </div>

            {/* Default Notes */}
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                Default Notes
              </label>
              <textarea
                value={data.defaultNotes || ''}
                onChange={(e) => onChange({ defaultNotes: e.target.value })}
                rows={3}
                className="w-full min-h-[44px] xl:min-h-0 px-3 py-2.5 border border-pp-border-strong rounded bg-pp-surface text-[16px] md:text-sm text-pp-fg placeholder:text-pp-fg-muted focus:outline-none focus:ring-2 focus:ring-pp-ring resize-none"
                placeholder="Enter default notes that will appear on all documents..."
              />
              <p className="text-xs text-pp-fg-muted mt-1">
                Additional notes or instructions for customers
              </p>
            </div>
          </div>
        )}

        {/* Validation and Tips */}
        <div className="bg-pp-surface-2 border border-pp-border rounded p-4">
          <p className="text-sm text-pp-fg-soft">
            <strong>Tip:</strong> These settings can be changed later from the Settings → Documents section.
          </p>
          <p className="text-xs text-pp-fg-muted mt-1">
            Document numbers will auto-increment from the starting numbers you set here.
          </p>
        </div>
      </div>

      <div className="mt-8 flex flex-wrap justify-between gap-3">
        <Button
          type="button"
          variant="outline"
          onClick={onBack}
          className="h-auto min-h-[44px] xl:min-h-0 px-6 py-2.5 font-medium"
        >
          Back
        </Button>
        <Button
          type="button"
          onClick={onNext}
          className="h-auto min-h-[44px] xl:min-h-0 px-6 py-2.5 font-medium"
        >
          Continue
        </Button>
      </div>
    </div>
  )
}
