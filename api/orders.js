const {randomUUID,randomInt,timingSafeEqual}=require('node:crypto');
const codes=n=>Array.from({length:n},()=>randomInt(100,1000));
const MAX_CAPACITY=200,PRICE=25;
const LUA=`
local key=KEYS[1]
local action=ARGV[1]
local p=cjson.decode(ARGV[2])
local raw=redis.call('GET',key)
local s=raw and cjson.decode(raw) or {batch='',night='Date to be announced',pickup='Pickup details will be confirmed.',open=false,orders={}}
local function save() redis.call('SET',key,cjson.encode(s)) end
local function toMin(t) local h,m=string.match(t or '','^(%d%d):(%d%d)$') if not h then return nil end return tonumber(h)*60+tonumber(m) end
local function fmt(m) return string.format('%02d:%02d',math.floor(m/60),m%60) end
local function window()
  local a,b=toMin(s.start),toMin(s['end'])
  if not a then
    local h1,m1,h2,m2=string.match(s.night or '','(%d%d?):(%d%d)%D+(%d%d?):(%d%d)')
    if h1 then a=tonumber(h1)*60+tonumber(m1);b=tonumber(h2)*60+tonumber(m2) end
  end
  return a,b
end
local function status()
  local used=0
  local bySlot={}
  for _,o in pairs(s.orders) do if o.status=='CONFIRMED' then used=used+o.qty; if o.slot then bySlot[o.slot]=(bySlot[o.slot] or 0)+o.qty end end end
  local total=tonumber(s.capacity) or 20
  local remaining=math.max(0,total-used)
  local cap=tonumber(s.slotCap) or 4
  local step=15
  local slots=nil
  local a,b=window()
  if a and b and b>a then
    slots={}
    local t=a
    while t+step<=b do
      local key=fmt(t)
      local taken=bySlot[key] or 0
      table.insert(slots,{time=key,['until']=fmt(t+step),taken=taken,left=math.max(0,math.min(cap-taken,remaining))})
      t=t+step
    end
    if #slots==0 then slots=nil end
  end
  return {batch=s.batch,night=s.night,pickup=s.pickup,open=s.open,remaining=remaining,capacity=total,booked=used,price=25,slotCap=cap,slots=slots}
end
local function findSlot(st,key) if not st.slots then return nil end for _,x in ipairs(st.slots) do if x.time==key then return x end end return nil end
local function result(t) return cjson.encode(t) end
local function fail(message) return result({ok=false,message=message,status=status()}) end
local function admin() return result({ok=true,status=status(),orders=s.orders}) end
if action=='status' then return result(status()) end
if action=='order' then
  if p.batch~=s.batch then return fail('Pizza night has changed. Please check the new date.') end
  local old=s.orders[p.requestId]
  if old then
    if old.status~='CONFIRMED' then return fail('This order was cancelled.') end
    if old.name~=p.name or old.phone~=p.phone or old.qty~=p.qty then return fail('This request ID belongs to a different order.') end
    return result({ok=true,orderId=old.orderId,qty=old.qty,total=old.total,slot=old.slot,slotUntil=old.slotUntil,status=status()})
  end
  if not s.open then return fail('Orders are currently closed.') end
  local st=status()
  if p.qty>st.remaining then return fail('Not enough pizzas remaining. Please adjust your quantity.') end
  local slot,slotUntil=nil,nil
  if st.slots then
    local x=findSlot(st,p.slot)
    if not x then return fail('Please pick a time.') end
    if p.qty>x.left then return fail('That time just filled up. Please pick another time.') end
    slot=x.time;slotUntil=x['until']
  end
  local used={}
  for _,o in pairs(s.orders) do used[o.orderId]=true end
  local orderId=nil
  for _,c in ipairs(p.codes or {}) do local id='#'..c if not used[id] then orderId=id break end end
  if not orderId then for n=100,999 do local id='#'..n if not used[id] then orderId=id break end end end
  if not orderId then return fail('Orders are full for this night.') end
  s.orders[p.requestId]={name=p.name,phone=p.phone,qty=p.qty,total=p.qty*25,status='CONFIRMED',paymentStatus='UNPAID',orderId=orderId,createdAt=p.createdAt,slot=slot,slotUntil=slotUntil,note=p.note}
  save()
  return result({ok=true,orderId=orderId,qty=p.qty,total=p.qty*25,slot=slot,slotUntil=slotUntil,status=status()})
end
if action=='admin-list' then return admin() end
if action=='mark-paid' then
  if p.batch~=s.batch then return fail('The pizza night changed.') end
  for _,o in pairs(s.orders) do
    if o.orderId==p.orderId then
      if o.status~='CONFIRMED' then return fail('Order is not active.') end
      if o.paymentStatus=='PAID' then return admin() end
      o.paymentStatus='PAID';o.paymentMethod=p.method;o.paidAt=p.paidAt;save();return admin()
    end
  end
  return fail('Order not found.')
end
if action=='new-batch' then
  if s.open then return fail('Close the current pizza night first.') end
  s={batch=p.batch,night=p.night,pickup=p.pickup,start=p.start,['end']=p['end'],slotCap=p.slotCap,capacity=p.capacity,open=false,orders={}}
  save()
  return admin()
end
if action=='set-capacity' then
  if s.batch=='' then return fail('Create a pizza night first.') end
  local booked=status().booked
  if p.capacity<booked then return fail('You already have '..booked..' pizzas booked. Pick at least '..booked..'.') end
  s.capacity=p.capacity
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
    if o.orderId==p.orderId then if o.paymentStatus=='PAID' then return fail('Paid orders require separate refund handling; cancellation is blocked.') end; o.status='CANCELLED';save();return admin() end
  end
  return fail('Order not found.')
end
return fail('Invalid action.')
`;
function str(x,max){return typeof x==='string'?x.trim().slice(0,max):''}
function paymentDetails(){
 const phone=(process.env.PAYMENT_PHONE||'').replace(/[-\s]/g,'');
 function valid(raw){try{const u=new URL(raw);return u.protocol==='https:'&&!u.username&&!u.password?u.href:null}catch{return null}}
 const account=(process.env.BANK_ACCOUNT||'').trim(), branch=(process.env.BANK_BRANCH||'').trim(), code=(process.env.BANK_CODE||'').trim(), holder=(process.env.BANK_ACCOUNT_HOLDER||'').trim(), name=(process.env.BANK_NAME||'').trim();
 const bank=/^\d{1,12}$/.test(account)&&/^\d{3}$/.test(branch)&&/^\d{2}$/.test(code)&&holder&&name?{account,branch,code,holder,name}:null;
 return {phone:/^05\d{8}$/.test(phone)?phone:null,bitUrl:valid(process.env.BIT_PAYMENT_URL),payboxUrl:valid(process.env.PAYBOX_PAYMENT_URL),bank}
}
function auth(req){const expected=process.env.ADMIN_PASSWORD;if(!expected||expected.length<16)return false;const supplied=req.headers.authorization||'';const a=Buffer.from(supplied),b=Buffer.from('Bearer '+expected);return a.length===b.length&&timingSafeEqual(a,b)}
async function execute(action,payload){
 const url=process.env.UPSTASH_REDIS_REST_URL,token=process.env.UPSTASH_REDIS_REST_TOKEN;
 if(!url||!token)throw Error('Database not configured');
 const res=await fetch(url.replace(/\/$/,''),{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(['EVAL',LUA,'1','zeffs:pizza:production:v1',action,JSON.stringify(payload)]),signal:AbortSignal.timeout(8000)});
 if(!res.ok)throw Error('Database unavailable');
 const data=await res.json();if(data.error||typeof data.result!=='string')throw Error('Database error');return JSON.parse(data.result);
}
const REQ_KEY='zeffs:pizza:production:requests',REQ_STATUSES=['NEW','ACCEPTED','DECLINED','DONE'];
async function redis(...cmd){
 const url=process.env.UPSTASH_REDIS_REST_URL,token=process.env.UPSTASH_REDIS_REST_TOKEN;
 if(!url||!token)throw Error('Database not configured');
 const res=await fetch(url.replace(/\/$/,''),{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(cmd.map(String)),signal:AbortSignal.timeout(8000)});
 if(!res.ok)throw Error('Database unavailable');
 const data=await res.json();if(data.error)throw Error('Database error');return data.result;
}
async function listRequests(){
 const flat=await redis('HGETALL',REQ_KEY)||[];const out=[];
 for(let i=1;i<flat.length;i+=2){try{out.push(JSON.parse(flat[i]))}catch{}}
 return out.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
}
async function specialRequest(p,res){
 const name=str(p.name,80),phone=str(p.phone,30),date=str(p.date,10),time=str(p.time,5),message=str(p.message,1000),requestId=str(p.requestId,80),qty=p.qty;
 const digits=phone.replace(/\D/g,'');
 if(!name||!/^[+\d\s().-]+$/.test(phone)||digits.length<7||digits.length>15)return res.status(200).json({ok:false,message:'Please add your name and a phone number.'});
 if(!/^[0-9a-f-]{36}$/i.test(requestId))return res.status(200).json({ok:false,message:'Please refresh the page and try again.'});
 if(!Number.isInteger(qty)||qty<1||qty>200)return res.status(200).json({ok:false,message:'How many pizzas? (1 to 200)'});
 const today=new Date().toISOString().slice(0,10),max=new Date(Date.now()+366*864e5).toISOString().slice(0,10);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||date<today||date>max)return res.status(200).json({ok:false,message:'Please pick a date from today on.'});
 if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))return res.status(200).json({ok:false,message:'Please pick a time.'});
 const reqObj={id:'',requestId,name,phone,qty,date,time,message,status:'NEW',createdAt:new Date().toISOString()};
 const existing=await redis('HGET',REQ_KEY,requestId);
 if(existing){const e=JSON.parse(existing);return res.status(200).json({ok:true,id:e.id,ownerPhone:paymentDetails().phone})}
 if(Number(await redis('HLEN',REQ_KEY))>=300)return res.status(200).json({ok:false,message:'We can’t take more requests online right now. Please message us on WhatsApp.'});
 for(const c of codes(20)){if(Number(await redis('SADD',REQ_KEY+':ids','R'+c))===1){reqObj.id='R'+c;break}}
 if(!reqObj.id)return res.status(200).json({ok:false,message:'Please try again.'});
 await redis('HSETNX',REQ_KEY,requestId,JSON.stringify(reqObj));
 return res.status(200).json({ok:true,id:reqObj.id,ownerPhone:paymentDetails().phone});
}
async function updateRequest(p,res){
 const requestId=str(p.requestId,80);const raw=await redis('HGET',REQ_KEY,requestId);
 if(!raw)return res.status(404).json({ok:false,message:'Request not found.'});
 if(p.action==='request-delete'){await redis('HDEL',REQ_KEY,requestId);await redis('SREM',REQ_KEY+':ids',JSON.parse(raw).id)}
 else{const status=str(p.status,20);if(!REQ_STATUSES.includes(status))return res.status(400).json({ok:false,message:'Invalid status'});const r=JSON.parse(raw);r.status=status;await redis('HSET',REQ_KEY,requestId,JSON.stringify(r))}
 const data=await execute('admin-list',{});data.requests=await listRequests();return res.status(200).json(data);
}
module.exports=async function(req,res){
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
 try{
  if(req.method==='GET')return res.status(200).json(await execute('status',{}));
  if(req.method!=='POST')return res.status(405).json({ok:false,message:'Method not allowed'});
  let p=req.body;if(typeof p==='string'){try{p=JSON.parse(p)}catch{return res.status(400).json({ok:false,message:'Invalid JSON'})}}
  if(!p||typeof p!=='object'||Array.isArray(p))return res.status(400).json({ok:false,message:'Invalid request'});
  if(p.action){
   if(!auth(req))return res.status(401).json({ok:false,message:'Unauthorized'});
   if(p.action==='admin-list'){const data=await execute(p.action,{});data.requests=await listRequests();return res.status(200).json(data)}
   if(p.action==='request-status'||p.action==='request-delete')return updateRequest(p,res);
   if(p.action==='new-batch'){
    const night=str(p.night,120),pickup=str(p.pickup,240),start=str(p.start,5),end=str(p.end,5),slotCap=p.slotCap,capacity=p.capacity;
    if(!night||!pickup||p.confirm!==true)return res.status(400).json({ok:false,message:'Date, pickup note and confirmation are required'});
    const hhmm=/^([01]\d|2[0-3]):[0-5]\d$/;
    if(!hhmm.test(start)||!hhmm.test(end)||end<=start)return res.status(400).json({ok:false,message:'Pick a start and end time.'});
    if(!Number.isInteger(capacity)||capacity<1||capacity>MAX_CAPACITY)return res.status(400).json({ok:false,message:'Pizzas for the night must be between 1 and '+MAX_CAPACITY+'.'});
    if(!Number.isInteger(slotCap)||slotCap<1||slotCap>capacity)return res.status(400).json({ok:false,message:'Pizzas per 15 minutes must be between 1 and '+capacity+'.'});
    return res.status(200).json(await execute(p.action,{batch:randomUUID(),night,pickup,start,end,slotCap,capacity}));
   }
   if(p.action==='set-capacity'){
    if(!Number.isInteger(p.capacity)||p.capacity<1||p.capacity>MAX_CAPACITY)return res.status(400).json({ok:false,message:'Pick a number from 1 to '+MAX_CAPACITY+'.'});
    return res.status(200).json(await execute(p.action,{capacity:p.capacity}));
   }
   if(p.action==='set-open'&&typeof p.open==='boolean')return res.status(200).json(await execute(p.action,{open:p.open}));
   if(p.action==='mark-paid'){
    const method=str(p.method,20);
    if(!['BIT','PAYBOX','BANK'].includes(method)||p.confirm!==true)return res.status(400).json({ok:false,message:'Confirm receipt of the actual payment first.'});
    return res.status(200).json(await execute(p.action,{batch:str(p.batch,80),orderId:str(p.orderId,80),method,paidAt:new Date().toISOString()}));
   }
   if(p.action==='cancel')return res.status(200).json(await execute(p.action,{batch:str(p.batch,80),orderId:str(p.orderId,80)}));
   return res.status(400).json({ok:false,message:'Invalid admin action'});
  }
  if(p.type==='special')return specialRequest(p,res);
  const note=str(p.note,300)||undefined;
  const name=str(p.name,80),phone=str(p.phone,30),batch=str(p.batch,80),requestId=str(p.requestId,80),qty=p.qty,slot=str(p.slot,5);
  if(!name||!/^[+\d\s().-]+$/.test(phone)||phone.replace(/\D/g,'').length<7||phone.replace(/\D/g,'').length>15||!/^[0-9a-f-]{36}$/i.test(requestId)||!batch||!Number.isInteger(qty)||qty<1||qty>MAX_CAPACITY)return res.status(200).json({ok:false,message:'Please enter valid order details.'});
  const order=await execute('order',{name,phone,batch,requestId,qty,slot,note,codes:codes(40),createdAt:new Date().toISOString()});
  if(order.ok)order.payment=paymentDetails();
  return res.status(200).json(order);
 }catch{return res.status(503).json({ok:false,message:'Ordering service unavailable. Please retry.'})}
};
