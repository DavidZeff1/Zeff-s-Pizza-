const grow=require('../lib/grow');
const {execute}=require('./orders');
module.exports=async function(req,res){
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST')return res.status(405).end();
 try{
  let b=req.body;if(typeof b==='string'){try{b=JSON.parse(b)}catch{b=Object.fromEntries(new URLSearchParams(b))}}
  let d=b&&b.data;if(typeof d==='string')d=JSON.parse(d);
  if(!d&&b&&typeof b==='object'){d={};for(const [k,v] of Object.entries(b)){const m=k.match(/^data\[([^\]]+)\]$/);if(m)d[m[1]]=v}}
  if(!d||String(d.statusCode)!=='2'||!d.processId||!d.processToken||!d.transactionId||!d.transactionToken)return res.status(400).end();
  const match=await execute('payment-lookup',{processId:String(d.processId),processToken:String(d.processToken)});
  if(!match.ok||Number(d.sum)!==match.total)return res.status(403).end();
  // Trust only a server-to-server lookup, not a browser redirect or a callback alone.
  const v=await grow.verify(d);
  if(String(v.statusCode)!=='2'||String(v.transactionId)!==String(d.transactionId)||String(v.processId)!==String(d.processId)||String(v.processToken)!==String(d.processToken)||Number(v.sum)!==match.total)return res.status(409).end();
  const paid=await execute('mark-paid',{processId:String(d.processId),processToken:String(d.processToken),transactionId:String(d.transactionId),total:match.total});
  if(!paid.ok)return res.status(409).end();
  await grow.approve({...d,...v});return res.status(200).end('OK');
 }catch{return res.status(503).end()}
};
