import en from '../../../messages/en/errors.json'
import ar from '../../../messages/ar/errors.json'

export function offlineReason(locale:string,reason?:string){
 const codes=(locale==='ar'?ar:en).codes
 switch(reason){
   case 'Shift closed':return codes.OFFLINE_SHIFT_CLOSED
   case 'PRICE_UNPROVEN':return codes.OFFLINE_PRICE_UNPROVEN
   case 'ORDER_CONFLICT':return codes.OFFLINE_ORDER_CONFLICT
   case 'EXPIRED':return codes.OFFLINE_EXPIRED
   case 'DEPENDENCY':return codes.OFFLINE_DEPENDENCY
   default:return reason
 }
}
