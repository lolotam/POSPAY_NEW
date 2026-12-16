import {useFormatter} from 'next-intl'

export function useOfflineDateTime(){
 const format=useFormatter()
 return (value?:string)=>{
   if(!value||!/^\d{4}-\d{2}-\d{2}T/.test(value))return value
   const date=new Date(value)
   return Number.isNaN(date.getTime())?value:format.dateTime(date,{dateStyle:'medium',timeStyle:'short'})
 }
}
