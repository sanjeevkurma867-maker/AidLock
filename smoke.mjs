import assert from 'node:assert/strict'
const origin='http://127.0.0.1:4397'
const html=await (await fetch(origin)).text()
new Function(html.split('<script>')[1].split('</script>')[0])
const send=async name=>{
 const res=await fetch(origin+'/'+encodeURIComponent(name),{method:'POST',headers:{origin,'X-AidLock':'local'}})
 assert.equal(res.status,200)
 return res.json()
}
let s
for(const name of ['New round','Issue V07','Allow A','Allow B','Claim at A','Claim at B','Seal A','Review A · R1','Pay A','Review A · R2','Pay A','Pay A','Advance 1h','Refund']){
 s=await send(name)
 console.log(name,s.log[0].ok,s.balances)
}
assert.deepEqual(s.balances,[0,0,10,90])
assert.deepEqual(s.log.filter(x=>!x.ok).map(x=>x.action),['Pay A','Pay A','Claim at B'])
await send('New round')
