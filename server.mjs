import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {audit} from './audit.mjs'
import {setup, voucher, mine} from './chain.mjs'
const port=Number(process.env.PORT||4398)
const host='127.0.0.1:'+port

let s,log,busy=false
const addr=i=>s.actors[i].address
async function reset(){
 const prev=s
 s=await setup()
 await prev?.close()
 log=[]
 record('Campaign funded',await s.contract.deploymentTransaction().wait())
}
function record(action,tx){
 log.unshift({action,hash:tx.hash,block:tx.blockNumber,ok:tx.status===1,gas:String(tx.gasUsed),sender:tx.from})
}
const gas={gasLimit:400000}
function actions(receipt){
 const {as}=s
 const ops={'Issue V07':()=>as(6).issue(voucher,addr(7),gas)}
 for(const [i,name] of [[1,'A'],[2,'B']]){
  ops['Allow '+name]=async()=>as(7).authorize(voucher,addr(i),await s.now()+600,gas)
  ops['Claim at '+name]=()=>as(i).redeem(voucher,gas)
  ops['Seal '+name]=()=>as(i).seal(receipt,gas)
  for(const j of [1,2,3])ops['Review '+name+' · R'+j]=()=>as(j+2).approve(addr(i),receipt,gas)
  ops['Pay '+name]=()=>as(i).withdraw(gas)
 }
 ops['Refund']=()=>as(0).refund(gas)
 return ops
}
async function snapshot(){
 const c=s.contract
 const balances=await Promise.all(['available','reserved','paid','refunded'].map(async k=>Number(await c[k]())))
 const now=await s.now()
 const winner=await c.redeemedBy(voucher)
 const partners=await Promise.all([1,2].map(async i=>{
  const b=await c.batches(addr(i))
  return {allowed:(await c.consentUntil(voucher,addr(i)))>now,won:winner===addr(i),receipt:b.receipt,sealed:BigInt(b.receipt)!==0n,reviewers:await Promise.all([3,4,5].map(j=>c.voted(addr(i),addr(j)))),votes:Number(b.votes),settled:b.settled}
 }))
 return {audit:await audit(s,balances),contract:c.target,issued:(await c.holder(voucher))===addr(7),partners,balances,log,closed:now>=await c.deadline()}
}
await reset()
createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store')
 const send=(status,obj)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(obj))}
 if(req.headers.host!==host)return send(403,{})
 if(req.method==='GET' && req.url==='/'){res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});return res.end(readFileSync(new URL('./index.html',import.meta.url)))}
 if(busy)return send(409,{error:'Busy. Refresh to see the latest state.'})
 busy=true
 try{
  if(req.method==='POST' && req.headers.origin==='http://'+host && req.headers['x-aidlock']==='local'){
   const key=decodeURIComponent(req.url.slice(1))
   if(key==='New round')await reset()
   else if(key==='Advance 1h')await s.advance(3601)
   else {
    const digest=req.headers['x-receipt']
    if(/^(Seal|Review) /.test(key)&&!/^0x[0-9a-f]{64}$/.test(digest||''))return send(400,{error:'Select a receipt first'})
    const ops=actions(digest)
    if(!Object.hasOwn(ops,key))return send(404,{})
    try{record(key,await mine(ops[key]()))}
    catch(e){if(e.receipt?.status!==0)throw e;record(key,e.receipt)}
   }
  }else if(req.method!=='GET'||req.url!=='/state')return send(404,{})
  send(200,await snapshot())
 }catch(e){console.error(e.message);send(500,{error:'Local chain error. Reload to check state.'})}
 finally{busy=false}
}).listen(port,'127.0.0.1',()=>console.log('http://'+host))
