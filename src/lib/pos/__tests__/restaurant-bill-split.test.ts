import { allocateBill, allocateDeliveryFee, distribute, fraction, type SplitSource } from '../restaurant-bill-split'
import { fromMinor, toMinor } from '@/lib/money'

it.each(['SAR', 'AED', 'QAR'])('rejects sub-minor-unit delivery allocations in %s', currency => {
  const part = { total: '2.000', tipAmount: '0.000', deliveryFee: '0.000' }
  expect(() => allocateDeliveryFee(currency, '0.751', [], [part], true)).toThrow('SPLIT_PRECISION')
  expect(() => allocateDeliveryFee(currency, '0.750', [{ deliveryFee: '0.001' }], [part], true))
    .toThrow('SPLIT_PRECISION')
  for (const field of ['total', 'tipAmount', 'deliveryFee']) {
    expect(() => allocateDeliveryFee(currency, '0.750', [], [{ ...part, [field]: '0.001' }], true))
      .toThrow('SPLIT_PRECISION')
  }
})

const source: SplitSource = {
  id: 'A', quantity: 3, unitPrice: '2', discount: '0.600',
  taxes: [{ id: 'VAT', included: false, amount: '0.270' }], cost: '0.301',
  trackStock: true, trackSerialNumbers: false,
}

const parts = [1, 2].map(quantity => ({ lines: [{ restaurantOrderItemId: 'A', quantity: String(quantity) }] }))

const comparisonBills = ['KWD','BHD','OMR','SAR','AED','QAR'].flatMap(currency =>
  [2,3,5,7,10].flatMap(count => (['item','equal'] as const).map(mode => ({ currency, count, mode }))),
)

it.each(comparisonBills)('compares saved components in $currency, $mode, $count parts',({currency,count:n,mode})=>{
  const unit=(v:number)=>fromMinor(BigInt(v),currency)
  const lines=[{...source,quantity:n,unitPrice:unit(101),discount:unit(3),cost:unit(7),
    taxes:[{id:'tax',included:true,amount:unit(3)},{id:'extra',included:false,amount:unit(1)}]},
    {...source,id:'B',quantity:n,unitPrice:'0',cost:null,discount:'0',taxes:[]}]
  const groups=Array.from({length:n},()=>({lines:lines.map(l=>({restaurantOrderItemId:l.id,quantity:'1'}))}))
  const allocation=allocateBill(currency,lines,unit(1),mode==='item'?{mode,parts:groups}:{mode,partCount:n})
  const sum=(values:string[])=>values.reduce((s,v)=>s+toMinor(v,currency),BigInt(0))
  expect(allocation).toHaveLength(n)
  expect(sum(allocation.map(p=>p.subtotal))).toBe(BigInt(n*101))
  expect(sum(allocation.map(p=>p.total))).toBe(BigInt(n*101-1))
  expect(sum(allocation.map(p=>p.discountAmount))).toBe(BigInt(3))
  expect(sum(allocation.map(p=>p.taxAmount))).toBe(BigInt(4))
  expect(sum(allocation.map(p=>p.tipAmount))).toBe(BigInt(1))
  const shares=allocation.flatMap(p=>p.lines)
  expect(sum(shares.flatMap(l=>l.taxBreakdown.filter(t=>t.included).map(t=>t.amount)))).toBe(BigInt(3))
  expect(sum(shares.flatMap(l=>l.taxBreakdown.filter(t=>!t.included).map(t=>t.amount)))).toBe(BigInt(1))
  expect(sum(shares.filter(l=>l.restaurantOrderItemId==='A').map(l=>l.allocatedCost!))).toBe(BigInt(7))
  for(const part of allocation){
    expect(toMinor(part.total,currency)).toBe(sum(part.lines.map(l=>l.total))+toMinor(part.tipAmount,currency))
  }
})

it('keeps accepted discounts, taxes, tip and frozen cost', () => {
  const result = allocateBill('KWD', [source], '0.300', { mode: 'item', parts })
  expect(result.map(p => p.total)).toEqual(['1.990', '3.980'])
  expect(result.map(p => p.lines[0].allocatedCost)).toEqual(['0.100', '0.201'])
  expect(result.map(p => p.lines[0].postingQuantity)).toEqual(['1.000', '2.000'])
})

it('rejects invalid coverage, duplicate assignments and overflow', () => {
  for (const quantity of ['0', '1.0', '2', '01', '-1', '1'.repeat(129)]) {
    expect(() => allocateBill('KWD', [source], '0', { mode: 'item', parts: [
      { lines: [{ restaurantOrderItemId: 'A', quantity }] }, parts[1],
    ] })).toThrow()
  }
  expect(() => allocateBill('KWD', [source], '0', { mode: 'item', parts: [
    { lines: [...parts[0].lines, ...parts[0].lines] }, parts[0],
  ] })).toThrow()
  expect(() => fraction(BigInt('1'.repeat(129)), BigInt(1))).toThrow()
  expect(() => allocateBill('KWD', [{ ...source, unitPrice: '99999999999' }], '0', { mode: 'item', parts })).toThrow()
})

it('keeps free lines, instructions and performers, allocating tips equally with no gross', () => {
  const free = { ...source, unitPrice: '0', discount: '0', taxes: [], notes: 'no salt',
    performers: [{ userId: 'u', shareBps: 10000 }], modifiers: ['hot'] }
  const result = allocateBill('KWD', [free], '0.003', { mode: 'item', parts })
  expect(result.map(p => p.total)).toEqual(['0.002', '0.001'])
  for (const p of result) {
    expect(p.lines[0]).toMatchObject({ notes: free.notes, performers: free.performers, modifiers: free.modifiers })
  }
  expect(() => allocateBill('KWD', [{ ...free, quantity: 0 }], '0', { mode: 'item', parts })).toThrow()
  expect(() => allocateBill('KWD', [free], '0.002', { mode: 'equal', partCount: 3 })).toThrow()
})

it('checks source, part and expanded limits before allocating', () => {
  const sources = Array.from({ length: 201 }, (_, i) => ({ ...source, id: String(i) }))
  expect(allocateBill('KWD', sources.slice(0, 40), '0', { mode: 'equal', partCount: 50 })).toHaveLength(50)
  expect(() => allocateBill('KWD', sources.slice(0, 41), '0', { mode: 'equal', partCount: 50 })).toThrow()
  expect(() => allocateBill('KWD', sources, '0', { mode: 'equal', partCount: 2 })).toThrow()
  expect(() => allocateBill('KWD', [source], '0', { mode: 'equal', partCount: 51 })).toThrow()
})

it('redistributes saturated shares and breaks ties in part order', () => {
  expect(distribute(BigInt(7), [9, 1, 1].map(BigInt), [2, 4, 4].map(BigInt))).toEqual([2, 3, 2].map(BigInt))
})

it.each(['KWD', 'BHD', 'OMR', 'SAR', 'AED', 'QAR'])('conserves every remainder in %s', currency => {
  for (let count = 2; count <= 10; count++) {
    for (let remainder = 0; remainder < count; remainder++) {
      const amount = fromMinor(BigInt(count + remainder), currency)
      const result = allocateBill(currency, [{ ...source, quantity: 1, unitPrice: amount, discount: '0',
        trackSerialNumbers: true, cost: '0', taxes: [] }], '0', { mode: 'equal', partCount: count })
      expect(result.map(p => Number(toMinor(p.total, currency)))).toEqual(
        Array.from({ length: count }, (_, i) => i < remainder ? 2 : 1))
      expect(result.map(p => p.lines[0].postingQuantity)).toEqual([...Array(count - 1).fill('0.000'), '1.000'])
    }
  }
})

it.each([
  [false,false,['0.333','0.333','0.334']],
  [true,false,['0.333','0.333','0.334']],
  [false,true,['0.000','0.000','1.000']],
  [true,true,['0.000','0.000','1.000']],
] as const)('uses stock %s and serial %s flags independently of catalogue units', (trackStock,trackSerialNumbers,expected)=>{
  for(const isWeighable of [true,false])for(const unit of ['kg','piece']){
    const row={...source,quantity:1,trackStock,trackSerialNumbers,unit,isWeighable}
    const parts=allocateBill('KWD',[row],'0',{mode:'equal',partCount:3})
    expect(parts.map(p=>p.lines[0].postingQuantity)).toEqual(expected)
  }
})

it('rounds each original line half-up before splitting and rotates payable remainders', () => {
  const lines = ['A', 'B'].map(id => ({ ...source, id, quantity: 1, unitPrice: '0.015', discount: '0',
    taxes: [{ id: 'included', included: true, amount: '0.01' }], cost: null }))
  const result = allocateBill('AED', lines, '0.01', { mode: 'equal', partCount: 3 })
  expect(result.map(p => p.total)).toEqual(['0.020', '0.020', '0.010'])
  expect(result.map(p => p.lines[0].postingQuantity)).toEqual(['0.333', '0.333', '0.334'])
})

it.each(['KWD','BHD','OMR','AED','SAR','QAR'])('assigns indivisible stock once despite cursor wraps in %s',currency=>{
  for(let count=2;count<=10;count++){
    const sources=Array.from({length:3*count+1},(_,i)=>({...source,id:String(i),quantity:1,
      unitPrice:fromMinor(BigInt(1),currency),taxes:[],cost:null,trackSerialNumbers:true,discount:'0'}))
    const result=allocateBill(currency,sources,'0',{mode:'equal',partCount:count})
    expect(result.map(p=>String(toMinor(p.total,currency)))).toEqual(['4',...Array(count-1).fill('3')])
    for(const [index,p] of result.entries()){
      expect(p.lines.every(line=>line.quantityNumerator==='1'&&line.quantityDenominator===String(count)
        &&line.postingQuantity===(index===count-1?'1.000':'0.000'))).toBe(true)
    }
  }
})

it('requires a positive share for every equal part after currency rounding',()=>{
  const thirds=(currency:string,unitPrice:string)=>allocateBill(currency,[{...source,quantity:1,
    unitPrice,discount:'0',taxes:[],cost:null}],'0',{mode:'equal',partCount:3}).map(p=>p.total)
  expect(thirds('AED','10.00')).toEqual(['3.340','3.330','3.330'])
  expect(()=>thirds('KWD','0.002')).toThrow('SPLIT_TOO_SMALL')
  expect(thirds('KWD','0.003')).toEqual(Array(3).fill('0.001'))
})

it('uses gross when all eligible net weights vanish',()=>{
  const free={...source,quantity:3,discount:'6',taxes:[]}
  expect(allocateBill('KWD',[free],'0.003',{mode:'item',parts}).map(p=>p.tipAmount))
    .toEqual(['0.001','0.002'])
})

it('preserves an accepted charge and its tax as source evidence in either mode',()=>{
  const charge={...source,id:'charge',quantity:2,unitPrice:'0.050',discount:'0',cost:null,trackStock:false,
    taxes:[{id:'charge-tax',included:false,amount:'0.005'}]}
  const itemParts=parts.map(p=>({lines:[...p.lines,{restaurantOrderItemId:'charge',quantity:'1'}]}))
  for(const draft of [{mode:'equal',partCount:2},{mode:'item',parts:itemParts}] as const){
    const result=allocateBill('KWD',[source,charge],'0',draft)
    const evidence=result.flatMap(p=>p.lines.filter(l=>l.restaurantOrderItemId==='charge'))
    expect(evidence.map(l=>l.grossAmount)).toEqual(['0.050','0.050'])
    expect(evidence.map(l=>l.taxAmount)).toEqual(['0.003','0.002'])
  }
})

it('accepts 128 digits after reduction and refuses 129 significant digits',()=>{
  const limit='9'.repeat(128)
  expect(fraction(BigInt(limit)*BigInt(10),BigInt(10))).toEqual({numerator:limit,denominator:'1'})
  expect(()=>fraction(BigInt(1),BigInt(limit+'1'))).toThrow('SPLIT_QUANTITY_OVERFLOW')
})
