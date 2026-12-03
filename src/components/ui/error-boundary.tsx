'use client'

import React from 'react'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { Button } from './button'

interface ErrorBoundaryProps {
  children: React.ReactNode
  fallback?: React.ReactNode
}

interface ErrorBoundaryState {
  hasError: boolean
  error: Error | null
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props)
    this.state = { hasError: false, error: null }
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error }
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('ErrorBoundary caught:', error, errorInfo)
  }

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) return this.props.fallback

      return (
        <div className="flex flex-col items-center justify-center py-12 px-4">
          <div className="bg-pp-danger-soft border border-pp-danger/30 rounded-pp-lg p-6 max-w-md text-center shadow-pp-xs">
            <AlertTriangle className="w-8 h-8 text-pp-danger mx-auto mb-3" aria-hidden="true" />
            <h3 className="text-pp-sm font-semibold text-pp-danger mb-1">
              Something went wrong
            </h3>
            <p className="text-pp-xs text-pp-danger mb-4">
              {this.state.error?.message || 'An unexpected error occurred while rendering this section.'}
            </p>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                this.setState({ hasError: false, error: null })
              }}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
              className="min-h-[44px] xl:min-h-7 text-pp-danger bg-pp-surface hover:bg-pp-surface-2 border border-pp-danger/30 rounded-pp-md text-pp-xs font-medium"
            >
              Try Again
            </Button>
          </div>
        </div>
      )
    }

    return this.props.children
  }
}
