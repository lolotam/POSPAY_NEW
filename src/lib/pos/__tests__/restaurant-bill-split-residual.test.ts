import {allocateBill, residualSources} from '../restaurant-bill-split'
const src={id:'food',quantity:1,unitPrice:'10',discount:'0',taxes:[],cost:'1',trackStock:true,trackSerialNumbers:false}
it('repartitions residual fractions, costs and ticks without repricing',()=>{
  const original=allocateBill('KWD',[src],'0',{mode:'equal',partCount:3})
  const remaining=residualSources('KWD',[{...src,unitPrice:'20'}],original.slice(1).flatMap(p=>p.lines))
  const parts=allocateBill('KWD',remaining,'0',{mode:'equal',partCount:2})
  expect(parts.map(p=>p.total)).toEqual(['3.333','3.333'])
  expect(parts.map(p=>p.lines[0].quantityDenominator)).toEqual(['3','3'])
  expect(parts.map(p=>p.lines[0].postingQuantity)).toEqual(['0.333','0.334'])
})


it('retains the two zero-basis units, tax and tip after ten guests settle',()=>{
  const food={...src,quantity:12,unitPrice:'0.001',discount:'0.002',cost:'0.012',
    taxes:[{id:'tax',included:false,amount:'0.001'}]}
  const initial=allocateBill('KWD',[food],'0.001',{mode:'equal',partCount:12})
  expect(initial.map(p=>p.total)).toEqual(Array(12).fill('0.001'))
  const left=residualSources('KWD',[food],initial.slice(10).flatMap(p=>p.lines))
  const merged=allocateBill('KWD',left,'0.001',{mode:'equal',partCount:1},true)
  const next=residualSources('KWD',[food],merged[0].lines)
  const parts=allocateBill('KWD',next,'0.001',{mode:'item',parts:[1,2].map(partNo=>({
    partNo,lines:[{restaurantOrderItemId:'food',quantity:'1'}]}))})
  expect(parts.map(p=>p.total)).toEqual(['0.002','0.000'])
  expect(parts.map(p=>p.lines[0].postingQuantity)).toEqual(['1.000','1.000'])
  expect(parts.map(p=>p.lines[0].allocatedCost)).toEqual(['0.001','0.001'])
})

it('preserves sparse serial reservations and included taxes over repeated redistribution',()=>{
  const food={...src,trackSerialNumbers:true,taxes:[{id:'VAT',included:true,amount:'0.500'}]}
  let lines=allocateBill('KWD',[food],'0',{mode:'equal',partCount:3}).slice(1).flatMap(p=>p.lines)
  for(const count of [3,7,4,2]){
    const remaining=residualSources('KWD',[food],lines)
    expect(remaining[0].residual).toMatchObject({numerator:'2',denominator:'3',mills:BigInt(1000)})
    const next=allocateBill('KWD',remaining,'0',{mode:'equal',partCount:count})
    lines=next.flatMap(p=>p.lines)
    expect(lines.filter(l=>l.postingQuantity==='1.000')).toHaveLength(1)
    expect(lines.every(l=>l.total===l.grossAmount)).toBe(true)
  }
  expect(()=>residualSources('KWD',[food],lines.map((l,i)=>({...l,quantityNumerator:'1',
    quantityDenominator:'1'+'0'.repeat(126)+(i?'1':'3')})))).toThrow('SPLIT_QUANTITY_OVERFLOW')
})
