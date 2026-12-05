'use client'

import { useState, useEffect } from 'react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Bug, Send, Sparkles, Loader2 } from 'lucide-react'
import { toast } from '@/components/ui/toast'

interface BugReportModalProps {
  isOpen: boolean
  onClose: () => void
}

const severityOptions = [
  { value: 'info', label: 'Low', description: 'Minor issue, not blocking' },
  { value: 'warning', label: 'Medium', description: 'Noticeable but has workaround' },
  { value: 'error', label: 'High', description: 'Blocks a feature or workflow' },
  { value: 'critical', label: 'Critical', description: 'System unusable or data loss' },
]

export function BugReportModal({ isOpen, onClose }: BugReportModalProps) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [severity, setSeverity] = useState('warning')
  const [submitting, setSubmitting] = useState(false)
  const [currentUrl, setCurrentUrl] = useState('')
  const [aiRewriting, setAiRewriting] = useState(false)
  const [aiAnalysis, setAiAnalysis] = useState('')

  useEffect(() => {
    if (isOpen) {
      setTitle('')
      setDescription('')
      setSeverity('warning')
      setCurrentUrl(window.location.href)
      setAiAnalysis('')
    }
  }, [isOpen])

  async function handleAIRewrite() {
    if (!title.trim()) {
      toast.error('Please enter a title first')
      return
    }

    setAiRewriting(true)
    setAiAnalysis('')
    try {
      const res = await fetch('/api/ai/rewrite-bug-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim(),
          severity,
          url: currentUrl,
        }),
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'AI rewrite failed')
      }

      const data = await res.json()
      if (data.improvedTitle) setTitle(data.improvedTitle)
      if (data.improvedDescription) setDescription(data.improvedDescription)
      if (data.analysis) setAiAnalysis(data.analysis)

      toast.success('Bug report improved by AI')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'AI rewrite failed')
    } finally {
      setAiRewriting(false)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!isOpen || !title.trim()) return

    setSubmitting(true)
    try {
      const res = await fetch('/api/bug-reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim(),
          severity,
          url: currentUrl,
          userAgent: navigator.userAgent,
        }),
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Failed to submit bug report')
      }

      toast.success('Bug report submitted successfully')
      onClose()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to submit bug report')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Report a Bug" size="md">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="flex items-start gap-3 p-3 bg-pp-info-soft border border-pp-primary rounded">
          <Bug className="text-pp-primary shrink-0 mt-0.5" size={20} />
          <p className="text-sm text-pp-primary">
            Help us improve by reporting bugs you encounter. Your report will be reviewed by the system administrator.
          </p>
        </div>

        <div>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
            <label className="block text-sm font-medium">Title *</label>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleAIRewrite}
              disabled={aiRewriting || !title.trim()}
              className="h-auto min-h-[44px] xl:min-h-0 gap-1.5 text-xs bg-pp-accent-soft text-pp-accent-soft-fg hover:bg-pp-accent-soft hover:brightness-95 hover:text-pp-accent-soft-fg"
            >
              {aiRewriting ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <Sparkles size={12} />
              )}
              {aiRewriting ? 'Improving...' : 'Improve with AI'}
            </Button>
          </div>
          <Input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Brief summary of the issue..."
            required
            autoFocus
          />
        </div>

        <div>
          <label className="block text-sm font-medium mb-1">Description</label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full px-3 py-2 text-[16px] md:text-sm min-h-[44px] xl:min-h-0 bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted border border-pp-border-strong rounded focus:outline-none focus:ring-2 focus:ring-pp-ring"
            placeholder="What happened? What were you trying to do? Steps to reproduce..."
            rows={5}
          />
        </div>

        {/* AI Analysis */}
        {aiAnalysis && (
          <div className="p-3 bg-pp-accent-soft border border-pp-accent rounded">
            <div className="flex items-center gap-1.5 mb-1">
              <Sparkles size={14} className="text-pp-accent" />
              <span className="text-xs font-semibold text-pp-accent-soft-fg">AI Analysis</span>
            </div>
            <p className="text-sm text-pp-accent-soft-fg">{aiAnalysis}</p>
          </div>
        )}

        <div>
          <label className="block text-sm font-medium mb-2">Severity</label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {severityOptions.map((opt) => (
              <button
                key={opt.label}
                type="button"
                onClick={() => setSeverity(opt.value)}
                className={`min-h-[44px] xl:min-h-0 px-3 py-2 text-sm rounded border text-start transition-colors ${
                  severity === opt.value
                    ? 'border-pp-primary bg-pp-info-soft text-pp-primary'
                    : 'border-pp-border hover:border-pp-border-strong hover:bg-pp-surface-2'
                }`}
              >
                <span className="font-medium">{opt.label}</span>
                <span className="block text-xs text-pp-fg-muted mt-0.5">{opt.description}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="text-xs text-pp-fg-muted break-all">
          Page: <bdi dir="ltr">{currentUrl}</bdi>
        </div>

        <div className="flex flex-wrap justify-end gap-2 pt-4 border-t border-pp-border">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={submitting}
            className="h-auto min-h-[44px] xl:min-h-0"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={!title.trim() || submitting || !isOpen}
            className="h-auto min-h-[44px] xl:min-h-0 gap-2"
          >
            <Send size={14} />
            {submitting ? 'Submitting...' : 'Submit Report'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
