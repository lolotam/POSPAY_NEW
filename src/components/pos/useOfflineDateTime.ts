import {useFormatter} from 'next-intl'

export function useOfflineDateTime(timeZone?:string){
 const format=useFormatter()
 const options={dateStyle:'medium',timeStyle:'short',...(timeZone?{timeZone}:{})} as const
 return (value?:string|number)=>{
   if(value===undefined||typeof value==='string'&&!/^\d{4}-\d{2}-\d{2}T/.test(value))return value
   const date=new Date(value)
   return Number.isNaN(date.getTime())?undefined:format.dateTime(date,options)
 }
}
