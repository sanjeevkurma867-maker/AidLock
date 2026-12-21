import test from 'node:test'
import assert from 'node:assert/strict'
import {initial,apply} from './ledger.mjs'
const claim=(actor,id='V07')=>({type:'claim',actor,consent:actor,id})
const a=claim('A'),b=claim('B'),seal={type:'seal',actor:'A',evidence:'receipt-7'}
const vote=actor=>({type:'approve',actor,id:'A',evidence:seal.evidence})
const pay={type:'pay',actor:'A'},close={type:'close',actor:'clock'},refund={type:'refund',actor:'sponsor'}
const run=(...ops)=>ops.reduce(apply,initial())
const rejects=(s,op,re)=>{const before=structuredClone(s);assert.throws(()=>apply(s,op),re);assert.deepEqual(s,before)}
const sealed=run(a,seal), approved=apply(apply(sealed,vote('R1')),vote('R2'))
test('one payout leaves 90 available',()=>{const s=apply(approved,pay);assert.deepEqual([s.available,s.reserved,s.paid],[90,0,10])})
test('both ordering permutations reject the second NGO',()=>{for(const [x,y] of [[a,b],[b,a]]) rejects(run(x),y,/Already redeemed/)})
test('unknown voucher and incorrect consent',()=>{rejects(initial(),claim('A','V09'),/Unknown/);rejects(initial(),{...a,consent:'B'},/consent/)})
test('do not consume a voucher over budget',()=>rejects(initial(5),a,/budget/))
test('sealed amount and receipt cannot change',()=>{rejects(sealed,claim('A','V08'),/sealed/);rejects(sealed,{...vote('R2'),evidence:'changed'},/receipt/)})
test('separate reviewer identities required',()=>{const s=apply(sealed,vote('R1'));rejects(s,vote('R1'),/already/);rejects(s,vote('A'),/only/);rejects(s,pay,/distinct/)})
test('reject wrong payee and repeat payment',()=>{rejects(approved,{...pay,actor:'B'},/caller/);rejects(apply(approved,pay),pay,/paid/)})
test('expiry preserves pending funds',()=>{rejects(approved,refund,/refund/);const s=apply(apply(approved,close),refund);assert.equal(s.refunded,90);rejects(s,refund,/refund/);rejects(s,claim('B','V08'),/closed/);assert.equal(apply(s,pay).paid,10)})
test('two separate vouchers earn two kit prices',()=>assert.equal(run(a,claim('A','V08'),seal,vote('R2'),vote('R3'),pay).paid,20))
