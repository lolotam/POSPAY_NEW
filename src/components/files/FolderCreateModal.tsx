'use client'

import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Modal, ModalBody, ModalFooter } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/toast'
import { Loader2 } from 'lucide-react'

interface FolderCreateModalProps {
  isOpen: boolean
  onClose: () => void
  parentFolderId?: string | null
  onCreated?: () => void
}

export function FolderCreateModal({ isOpen, onClose, parentFolderId, onCreated }: FolderCreateModalProps) {
  const t = useTranslations('workspace')
  const [name, setName] = useState('')
  const [creating, setCreating] = useState(false)

  async function handleCreate() {
    if (!name.trim()) return

    setCreating(true)
    try {
      const res = await fetch('/api/files/folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          folderId: parentFolderId || null,
        }),
      })

      if (res.ok) {
        toast.success(t('folderCreateModal.created'))
        onCreated?.()
        handleClose()
      } else {
        const err = await res.json()
        toast.error(err.error || t('folderCreateModal.failed'))
      }
    } catch {
      toast.error(t('folderCreateModal.failed'))
    } finally {
      setCreating(false)
    }
  }

  function handleClose() {
    if (creating) return
    setName('')
    onClose()
  }

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title={t('folderCreateModal.title')} size="sm">
      <ModalBody>
        <div>
          <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('folderCreateModal.name')}</label>
          <Input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('folderCreateModal.namePlaceholder')}
            className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted rounded-md focus-visible:ring-pp-ring focus-visible:border-pp-accent"
            autoFocus
            onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
          />
        </div>
      </ModalBody>

      <ModalFooter>
        <Button
          type="button"
          variant="outline"
          onClick={handleClose}
          disabled={creating}
          className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-fg bg-pp-surface border-pp-border-strong rounded-md hover:bg-pp-surface-2 shadow-none active:bg-pp-surface-3 dark:bg-pp-surface dark:text-pp-fg dark:border-pp-border-strong dark:hover:bg-pp-surface-2 disabled:opacity-50"
        >
          {t('collectionSidebar.cancel')}
        </Button>
        <Button
          type="button"
          onClick={handleCreate}
          disabled={creating || !name.trim()}
          className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-primary-fg bg-pp-primary rounded-md hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
        >
          {creating && <Loader2 size={14} className="animate-spin" />}
          {t('collectionSidebar.create')}
        </Button>
      </ModalFooter>
    </Modal>
  )
}
