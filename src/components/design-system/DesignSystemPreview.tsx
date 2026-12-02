'use client'

import { useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@ui-sdk/react/dialog'
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { useTheme } from '@/components/providers/ThemeProvider'
import { ThemeScope } from './ThemeScope'

export function DesignSystemPreview({ fontClassName }: { fontClassName?: string }) {
  const [dir, setDir] = useState<'ltr' | 'rtl'>('ltr')
  const { resolvedTheme, setTheme } = useTheme()

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 p-8">
      <ThemeScope dir={dir} lang={dir === 'rtl' ? 'ar' : 'en'} fontClassName={fontClassName} />
      <div className="flex gap-2">
        <Button data-variant="secondary" onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}>
          Theme: {resolvedTheme}
        </Button>
        <Button data-variant="secondary" onClick={() => setDir(dir === 'ltr' ? 'rtl' : 'ltr')}>
          Direction: {dir}
        </Button>
      </div>

      <section className="flex flex-wrap items-center gap-2 rounded-pp-lg border border-pp-border bg-pp-surface p-4 shadow-pp-xs">
        <Button data-variant="primary">Primary</Button>
        <Button data-variant="accent">Accent</Button>
        <Button data-variant="secondary">Secondary</Button>
        <Button data-variant="ghost">Ghost</Button>
        <Button data-variant="danger">Danger</Button>
        <Button data-variant="primary" data-size="sm">Small</Button>
        <Button data-variant="primary" data-size="lg">Large</Button>
        <Button data-variant="primary" disabled>Disabled</Button>
        <button className="rounded-pp-md bg-pp-accent-soft px-3 py-1 text-pp-xs text-pp-accent-soft-fg">Tailwind button</button>
      </section>

      <section className="rounded-pp-lg border border-pp-border bg-pp-surface p-4 shadow-pp-xs">
        <Field name="customer">
          <FieldLabel>Customer name</FieldLabel>
          <Input placeholder="اسم العميل / Customer" />
          <FieldDescription>Shown on the invoice.</FieldDescription>
        </Field>
      </section>

      <Dialog>
        <DialogTrigger render={<Button data-variant="primary" />}>Open dialog</DialogTrigger>
        <DialogBackdrop />
        <DialogContent>
          <DialogTitle>Close the shift?</DialogTitle>
          <DialogDescription>Cash in drawer: 124.500 KWD</DialogDescription>
          <DialogClose render={<Button data-variant="primary" />}>Done</DialogClose>
        </DialogContent>
      </Dialog>
    </main>
  )
}
