export function checkKitchenDuration(route:string,start:number,clock=Date.now,
  report:(detail:{route:string;ageMs:number})=>void=detail=>console.error('Kitchen transaction exceeded ten minutes',detail)){
  const ageMs=clock()-start
  if(ageMs>600000)report({route,ageMs})
}
