'use client'

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select'
import { ChevronDown } from 'lucide-react'

interface Props {
  label: string
  value: string
  options: Record<string,string>
  onChange: (value:string)=>void
}

export function RestaurantSelect({label, value, options, onChange}:Props) {
  return (
    <Select value={value || 'all'} onValueChange={next=>{
      if(typeof next==='string')onChange(next==='all'?'':next)
    }}>
      <SelectTrigger aria-label={label}
        className="flex min-h-[44px] min-w-[44px] max-w-full items-center justify-between gap-2 rounded border border-pp-border-strong bg-pp-surface px-3 py-2 text-sm text-pp-fg">
        <SelectValue placeholder={label} />
        <ChevronDown size={16} aria-hidden />
      </SelectTrigger>
      <SelectContent className="z-[100] max-h-[60dvh] overflow-y-auto rounded border border-pp-border bg-pp-surface text-pp-fg shadow-pp-md">
        {Object.entries({all:label,...options}).map(([key,text])=>(
          <SelectItem key={key} value={key} label={text}
            className="flex min-h-[44px] min-w-[44px] items-center px-3 py-2 text-sm hover:bg-pp-surface-2 data-highlighted:bg-pp-surface-2">
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
