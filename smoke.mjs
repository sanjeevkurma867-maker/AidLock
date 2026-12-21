import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
const origin='http://127.0.0.1:'+(process.env.PORT||4398)
const hash=x=>'0x'+createHash('sha256').update(x).digest('hex')
const good=hash('receipt 1'),bad=hash('receipt 2')
const html=await (await fetch(origin)).text()
new Function(html.split('<script>')[1].split('</script>')[0])
const send=async (name,digest=good)=>{
 const res=await fetch(origin+'/'+encodeURIComponent(name),{method:'POST',headers:{origin,'x-receipt':digest,'X-AidLock':'local'}})
 assert.equal(res.status,200)
 const snapshot=await res.json()
 assert.deepEqual(snapshot.audit.warnings,[])
 assert.deepEqual(snapshot.audit.totals,snapshot.balances)
 return snapshot
}
let s
for(const name of ['New round','Issue V07','Allow A','Allow B','Claim at A','Claim at B','Seal A','Review A · R1','Pay A','Review A · R2','Pay A','Pay A','Advance 1h','Refund']){
 if(name==='Review A · R1'){
   assert.equal(s.partners[0].receipt,good)
   const rejected=await send(name,bad)
   assert.equal(rejected.log[0].ok,false)
   assert.equal(rejected.partners[0].votes,0)
 }
 s=await send(name)
 console.log(name,s.log[0].ok,s.balances)
}
assert.deepEqual(s.balances,[0,0,10,90])
assert.deepEqual(s.log.filter(x=>!x.ok).map(x=>x.action),['Pay A','Pay A','Review A · R1','Claim at B'])
await send('New round')
