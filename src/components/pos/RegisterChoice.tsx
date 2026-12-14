'use client'
import type {ReactNode} from 'react'
import {Button} from '@ui-sdk/react/button'

// Both register views must lock the choice while the pending bill is being saved.
export function RegisterChoice({pending,disabled,children,className,onClick,...rest}:{
  pending?:boolean
  disabled?:boolean
  children:ReactNode
  className:string
  onClick:()=>void
  'aria-pressed'?:boolean
}){
  return <Button {...rest} type="button" disabled={pending||disabled} onClick={onClick}
    className={'min-h-[44px] min-w-[44px] '+className}>{children}</Button>
}
