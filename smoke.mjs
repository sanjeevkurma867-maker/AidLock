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

// A sponsor may already have collected unreserved funds before review expires.
for(const action of ['Issue V07','Allow B','Claim at B','Seal B','Review B · R1','Advance 1h','Refund']) s=await send(action)
assert.deepEqual(s.balances,[0,10,0,90])
s=await send('Release B')
assert.equal(s.log[0].ok,false)
s=await send('End review')
assert.equal(s.reviewClosed,true)
s=await send('Review B · R2')
assert.equal(s.log[0].ok,false)
s=await send('Release B')
assert.equal(s.partners[1].released,true)
assert.deepEqual(s.balances,[10,0,0,90])
assert.equal(s.audit.history.at(-1).event,'ReserveReleased')
s=await send('Refund')
assert.deepEqual(s.balances,[0,0,0,100])
console.log('PASS: stalled review, deadline, reserve release and second refund')
await send('New round')
