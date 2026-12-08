const {randomUUID,timingSafeEqual}=require('node:crypto');
const CAPACITY=20,PRICE=25;
const LUA=`
local key=KEYS[1]
local action=ARGV[1]
local p=cjson.decode(ARGV[2])
local raw=redis.call('GET',key)
local s=raw and cjson.decode(raw) or {batch='',night='Date to be announced',pickup='Pickup details will be confirmed.',open=false,orders={}}
local function save() redis.call('SET',key,cjson.encode(s)) end
local function status()
  local used=0
  for _,o in pairs(s.orders) do if o.status=='CONFIRMED' or o.status=='PENDING_PAYMENT' or o.status=='CREATING_PAYMENT' then used=used+o.qty end end
  return {batch=s.batch,night=s.night,pickup=s.pickup,open=s.open,remaining=math.max(0,20-used),capacity=20,price=25}
end
local function result(t) return cjson.encode(t) end
local function fail(message) return result({ok=false,message=message,status=status()}) end
local function admin() return result({ok=true,status=status(),orders=s.orders}) end
if action=='status' then return result(status()) end
if action=='payment-state' then
  local o=s.orders[p.requestId]
  if p.batch~=s.batch or not o then return fail('Reservation not found.') end
  return result({ok=true,orderId=o.orderId,qty=o.qty,total=o.total,paymentStatus=o.status,paymentUrl=o.paymentUrl,status=status()})
end
if action=='attach-payment' then
  local o=s.orders[p.requestId]
  if p.batch~=s.batch or not o or o.status~='CREATING_PAYMENT' then return fail('Reservation unavailable.') end
  o.processId=p.processId; o.processToken=p.processToken; o.paymentUrl=p.paymentUrl; o.status='PENDING_PAYMENT'
  save()
  return result({ok=true,orderId=o.orderId,qty=o.qty,total=o.total,paymentStatus=o.status,paymentUrl=o.paymentUrl,status=status()})
end
if action=='payment-lookup' then
  for _,o in pairs(s.orders) do
    if o.processId==p.processId and o.processToken==p.processToken then return result({ok=true,orderId=o.orderId,total=o.total,paymentStatus=o.status}) end
  end
  return fail('Payment not found.')
end
if action=='mark-paid' then
  for _,o in pairs(s.orders) do
    if o.processId==p.processId and o.processToken==p.processToken and o.total==p.total then
      if o.status=='CONFIRMED' and o.transactionId==p.transactionId then return result({ok=true}) end
      if o.status~='PENDING_PAYMENT' then return fail('Invalid payment state.') end
      o.status='CONFIRMED';o.transactionId=p.transactionId;save();return result({ok=true})
    end
  end
  return fail('Payment not found.')
end
if action=='order' then
  if p.batch~=s.batch then return fail('Pizza night has changed. Please check the new date.') end
  local old=s.orders[p.requestId]
  if old then
    if old.status=='CANCELLED' then return fail('This order was cancelled.') end
    if old.name~=p.name or old.phone~=p.phone or old.qty~=p.qty then return fail('This request ID belongs to a different order.') end
    return result({ok=true,orderId=old.orderId,qty=old.qty,total=old.total,paymentStatus=old.status,paymentUrl=old.paymentUrl,status=status()})
  end
  if not s.open then return fail('Orders are currently closed.') end
  if p.qty>status().remaining then return fail('Not enough pizzas remaining. Please adjust your quantity.') end
  s.orders[p.requestId]={name=p.name,phone=p.phone,qty=p.qty,total=p.qty*25,status='CREATING_PAYMENT',orderId=p.orderId,createdAt=p.createdAt}
  save()
  return result({ok=true,created=true,orderId=p.orderId,qty=p.qty,total=p.qty*25,paymentStatus='CREATING_PAYMENT',status=status()})
end
if action=='admin-list' then return admin() end
if action=='new-batch' then
  if s.open then return fail('Close the current pizza night first.') end
  for _,o in pairs(s.orders) do if o.status=='PENDING_PAYMENT' or o.status=='CREATING_PAYMENT' then return fail('Resolve outstanding payment sessions before starting a new night.') end end
  s={batch=p.batch,night=p.night,pickup=p.pickup,open=false,orders={}}
  save()
  return admin()
end
if action=='set-open' then
  if s.batch=='' then return fail('Create a pizza night first.') end
  s.open=p.open
  save()
  return admin()
end
if action=='cancel' then
  if p.batch~=s.batch then return fail('The pizza night changed.') end
  for _,o in pairs(s.orders) do
    if o.orderId==p.orderId then return fail('Cancellation requires verified provider refund or checkout invalidation. Disabled in this sandbox.') end
  end
  return fail('Order not found.')
end
return fail('Invalid action.')
`;
function str(x,max){return typeof x==='string'?x.trim().slice(0,max):''}
function auth(req){const expected=process.env.ADMIN_PASSWORD;if(!expected||expected.length<16)return false;const supplied=req.headers.authorization||'';const a=Buffer.from(supplied),b=Buffer.from('Bearer '+expected);return a.length===b.length&&timingSafeEqual(a,b)}
async function execute(action,payload){
 const url=process.env.UPSTASH_REDIS_REST_URL,token=process.env.UPSTASH_REDIS_REST_TOKEN;
 if(!url||!token)throw Error('Database not configured');
 const res=await fetch(url.replace(/\/$/,''),{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(['EVAL',LUA,'1','zeffs:pizza:grow:sandbox:v1',action,JSON.stringify(payload)]),signal:AbortSignal.timeout(8000)});
 if(!res.ok)throw Error('Database unavailable');
 const data=await res.json();if(data.error||typeof data.result!=='string')throw Error('Database error');return JSON.parse(data.result);
}
const grow=require('../lib/grow');
module.exports=async function(req,res){
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
 try{
  if(req.method==='GET')return res.status(200).json(await execute('status',{}));
  if(req.method!=='POST')return res.status(405).json({ok:false,message:'Method not allowed'});
  let p=req.body;if(typeof p==='string'){try{p=JSON.parse(p)}catch{return res.status(400).json({ok:false,message:'Invalid JSON'})}}
  if(!p||typeof p!=='object'||Array.isArray(p))return res.status(400).json({ok:false,message:'Invalid request'});
  if(p.action==='payment-state'){
   const requestId=str(p.requestId,80),batch=str(p.batch,80);
   if(!/^[0-9a-f-]{36}$/i.test(requestId)||!batch)return res.status(400).json({ok:false,message:'Invalid reservation'});
   return res.status(200).json(await execute('payment-state',{requestId,batch}));
  }
  if(p.action==='grow-notify'){
   // This action is not exposed as an authenticated customer operation.
   return res.status(403).json({ok:false});
  }
  if(p.action){
   if(!auth(req))return res.status(401).json({ok:false,message:'Unauthorized'});
   if(p.action==='admin-list')return res.status(200).json(await execute(p.action,{}));
   if(p.action==='new-batch'){
    const night=str(p.night,120),pickup=str(p.pickup,240);
    if(!night||!pickup||p.confirm!==true)return res.status(400).json({ok:false,message:'Date, pickup note and confirmation are required'});
    return res.status(200).json(await execute(p.action,{batch:randomUUID(),night,pickup}));
   }
   if(p.action==='set-open'&&typeof p.open==='boolean')return res.status(200).json(await execute(p.action,{open:p.open}));
   if(p.action==='cancel')return res.status(200).json(await execute(p.action,{batch:str(p.batch,80),orderId:str(p.orderId,80)}));
   return res.status(400).json({ok:false,message:'Invalid admin action'});
  }
  const name=str(p.name,80),phone=str(p.phone,30),batch=str(p.batch,80),requestId=str(p.requestId,80),qty=p.qty;
  if(!name||!/^[+\d\s().-]+$/.test(phone)||phone.replace(/\D/g,'').length<7||phone.replace(/\D/g,'').length>15||!/^[0-9a-f-]{36}$/i.test(requestId)||!batch||!Number.isInteger(qty)||qty<1||qty>CAPACITY)return res.status(200).json({ok:false,message:'Please enter valid order details.'});
  if(!grow.configured())return res.status(503).json({ok:false,message:'Sandbox checkout is not configured.'});
  if(name.split(/\s+/).length<2||!/^05\d{8}$/.test(phone.replace(/[-\s]/g,'')))return res.status(200).json({ok:false,message:'Enter your full name and an Israeli mobile number.'});
  const order=await execute('order',{name,phone,batch,requestId,qty,orderId:'ZP-'+randomUUID().slice(0,12).toUpperCase(),createdAt:new Date().toISOString()});
  if(!order.ok||!order.created)return res.status(200).json(order);
  // On an ambiguous provider failure keep the hold; never create a second checkout.
  const payment=await grow.create({name,phone:phone.replace(/[-\s]/g,''),total:order.total,requestId});
  return res.status(200).json(await execute('attach-payment',{requestId,batch,...payment}));
 }catch{return res.status(503).json({ok:false,message:'Ordering service unavailable. Please retry.'})}
};

module.exports.execute=execute;
