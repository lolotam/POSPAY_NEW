export function GET(request:Request){
  const ar=request.headers.get('accept-language')?.startsWith('ar')
  return Response.json({id:'/pos/register',start_url:'/pos/register',scope:'/pos/',display:'standalone',
    name:ar?'نقطة بيع بوس باي':'PosPay Register',short_name:'PosPay',lang:ar?'ar':'en',dir:ar?'rtl':'ltr',
    icons:[192,512].map(size=>({src:'/maskable-icon-'+size+'x'+size+'.png',type:'image/png',sizes:size+'x'+size,purpose:'any maskable'}))},
    {headers:{'Content-Type':'application/manifest+json','Vary':'Accept-Language'}})
}
