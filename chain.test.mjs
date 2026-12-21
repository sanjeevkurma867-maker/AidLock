import test from 'node:test'
import assert from 'node:assert/strict'
import {id} from 'ethers'
import {setup,mine,voucher as v,receipt as r} from './chain.mjs'

async function fixture(t,funds){
 const s=await setup(funds)
 t.after(s.close)
 const {actors,as,contract:c,provider:p}=s
 const addr=i=>actors[i].address
 const issue=async (key=v)=>mine(as(6).issue(key,addr(7)))
 const allow=async (i,key=v)=>mine(as(7).authorize(key,addr(i),await s.now()+600))
 const check=async (...expected)=>{
   const balances=await Promise.all(['available','reserved','paid','refunded'].map(k=>c[k]()))
   assert.deepEqual(balances,expected.map(BigInt))
   assert.equal(await p.getBalance(c.target),balances[0]+balances[1])
   assert.equal(await c.deposit(),balances.reduce((a,b)=>a+b))
 }
 return {...s,c,p,addr,issue,allow,check}
}
const blocked=async tx=>assert.rejects(mine(tx),e=>e.code==='CALL_EXCEPTION'&&e.receipt?.status===0)
const gas={gasLimit:400000}
for(const first of [1,2])test('EVM: NGO '+first+' first, two valid consents, one payout',async t=>{
 const {as,c,p,addr,issue,allow,check}=await fixture(t)
 const other=3-first,ngo=addr(first)
 await issue();await allow(1);await allow(2)
 await mine(as(first).redeem(v))
 await assert.rejects(as(other).redeem.staticCall(v),/already used/)
 await blocked(as(other).redeem(v,gas))
 assert.equal(await c.redeemedBy(v),ngo)
 assert.equal((await c.batches(addr(other))).amount,0n)
 await check(90,10,0,0)
 await mine(as(first).seal(r))
 await blocked(as(first).seal(id('replacement'),gas))
 await blocked(as(first).approve(ngo,r,gas))
 await blocked(as(3).approve(ngo,id('different'),gas))
 await mine(as(3).approve(ngo,r))
 await blocked(as(3).approve(ngo,r,gas))
 await blocked(as(first).withdraw(gas))
 await mine(as(4).approve(ngo,r))
 await blocked(as(other).withdraw(gas))
 const before=await p.getBalance(ngo)
 const tx=await mine(as(first).withdraw())
 assert.equal(await p.getBalance(ngo),before+10n-tx.fee)
 await blocked(as(first).withdraw(gas))
 await check(90,0,10,0)
 assert.equal((await c.queryFilter(c.filters.Paid())).length,1)
})
test('EVM: expiry refunds only available funds and permits late settlement',async t=>{
 const {as,addr,issue,allow,check,advance}=await fixture(t)
 await issue();await allow(1);await mine(as(1).redeem(v))
 await blocked(as(0).refund(gas))
 await advance(3601)
 await blocked(as(1).refund(gas))
 await mine(as(0).refund())
 await blocked(as(0).refund(gas))
 await check(0,10,0,90)
 await mine(as(1).seal(r))
 for(const i of [3,5])await mine(as(i).approve(addr(1),r))
 await mine(as(1).withdraw())
 await check(0,0,10,90)
})
test('EVM: issuer, revocation, expiry and holder checks',async t=>{
 const {issue,allow,addr,as,advance,now,check}=await fixture(t)
 await blocked(as(2).issue(v,addr(7),gas));await issue()
 await blocked(as(6).issue(v,addr(8),gas))
 await blocked(as(8).authorize(v,addr(1),await now()+600,gas))
 await allow(1);await blocked(as(2).redeem(v,gas))
 await mine(as(7).authorize(v,addr(1),0))
 await blocked(as(1).redeem(v,gas))
 await allow(1);await advance(610);await blocked(as(1).redeem(v,gas))
 await check(100,0,0,0)
})
test('EVM: two vouchers cannot exceed one kit budget',async t=>{
 const {issue,allow,as,check}=await fixture(t,15n)
 const v2=id('08')
 await issue();await allow(1);await mine(as(1).redeem(v))
 await issue(v2);await allow(2,v2);await blocked(as(2).redeem(v2,gas))
 await check(5,10,0,0)
})
