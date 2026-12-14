'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Modal } from '@/components/ui/modal'
import { ModifierPickerModal } from '@/components/pos/ModifierPickerModal'
import type { CartItem, SelectedModifier } from '@/components/pos/types'

export function InstructionEditor({line,onClose,onConfirm}:{
  line: CartItem
  onClose: () => void
  onConfirm: (change:{affectedQuantity:number;affectedSentQuantity:number;notes:string|null;modifiers?:{id:string}[]})=>void
}) {
  const t = useTranslations('pos.cart')
  const [notes,setNotes] = useState(line.notes ?? '')
  const [sent,setSent] = useState(line.sentQuantity ?? 0)
  const [held,setHeld] = useState(line.unsentQuantity ?? 0)
  const [picker,setPicker] = useState(false)
  const [modifiers,setModifiers] = useState<SelectedModifier[]>()
  if (picker) return <ModifierPickerModal isOpen itemId={line.itemId} itemName={line.name}
    initialSelection={modifiers ?? line.modifiers} onClose={()=>setPicker(false)}
    onConfirm={selected=>{setModifiers(selected);setPicker(false)}} />
  return <Modal isOpen onClose={onClose} title={line.name}>
    <div className="grid gap-3">
      <label>{t('sentPortion')}<Input className="min-h-11 w-full border" type="number" min={0}
        max={line.sentQuantity} value={String(sent)} onChange={e=>setSent(Number(e.target.value))}/></label>
      <label>{t('heldPortion')}<Input className="min-h-11 w-full border" type="number" min={0}
        max={line.unsentQuantity} value={String(held)} onChange={e=>setHeld(Number(e.target.value))}/></label>
      <label>{t('instructions')}<Input className="min-h-11 w-full border" value={notes}
        maxLength={500} onChange={e=>setNotes(e.target.value)}/></label>
      <Button className="min-h-11" onClick={()=>setPicker(true)}>{t('changeModifiers')}</Button>
      <Button className="min-h-11 bg-pp-primary text-pp-primary-fg" disabled={sent+held<1 || sent<0 || held<0 ||
        sent>(line.sentQuantity??0) || held>(line.unsentQuantity??0) || !Number.isInteger(sent) || !Number.isInteger(held)}
        onClick={()=>onConfirm({affectedQuantity:sent+held,affectedSentQuantity:sent,notes:notes||null,
          modifiers:modifiers?.map(({id})=>({id}))})}>{t('confirmCorrection')}</Button>
    </div>
  </Modal>
}
