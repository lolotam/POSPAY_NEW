import {offlineLabels} from '@/lib/pos/offline/labels'

export function offlineReason(locale:string,reason?:string){
 return reason ? offlineLabels(locale).reason(reason) : undefined
}
