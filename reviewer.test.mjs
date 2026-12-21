import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
const {reviewDecision}=vm.runInNewContext(readFileSync('ui/reviewer.js','utf8')+'\n;({reviewDecision})')
const check=(options={},file='original',warnings=[])=>reviewDecision({
  audit:{warnings},partners:[{won:false},{won:true,receipt:'original',sealed:true,votes:2,reviewers:[true,true,false],...options}]
},file)
test('Reviewer checklist requires matching evidence and a clean ledger',()=>{
 assert.equal(check().verdict,'Ready for payout')
 assert.equal(check().title,'NGO B · V07')
 for (const scenario of [check({won:false}),check({sealed:false}),check({},'altered'),check({votes:1}),check({},'original',['warning'])])
  assert.equal(scenario.verdict,'Pending')
})
test('Settled claim remains paid even if viewer changes the file',()=>{
 const result=check({settled:true},'changed')
 assert.equal(result.verdict,'Paid')
 assert.equal(result.checks[2][1],false)
})

test('Sample preview reflects the hashed bytes and disappears for private files', async () => {
  const source = readFileSync('ui/app.js','utf8')
  const preview = {}
  const context = {document:{getElementById:()=>preview},crypto,TextEncoder}
  vm.runInNewContext(source.slice(0,source.indexOf('const colors'))+
    'let fileName, digest, state;'+source.slice(source.indexOf('async function select('),source.indexOf('async function run(')),context)
  for (const kits of [1,2]) {
    await context.selectSample(kits===2)
    assert.equal(preview.hidden,false)
    assert.equal(preview.textContent,'Flood relief · Voucher V07 · '+kits+(kits===1?' kit':' kits'))
    const bytes = new TextEncoder().encode('AidLock | Flood relief | V07 | kits='+kits)
    assert.equal(vm.runInNewContext('digest',context),'0x'+Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex'))
  }
  await context.select(new Uint8Array([1]),'private.txt')
  assert.equal(preview.hidden,true)
  assert.equal(preview.textContent,'')
})

test('Review expiry distinguishes a missed threshold from a protected payout',()=>{
 const partner={won:true,sealed:true,receipt:'ok',votes:1,reviewers:[true,false,false]}
 const read=()=>reviewDecision({reviewClosed:true,partners:[partner],audit:{warnings:[]}},'ok').verdict
 assert.equal(read(),'Review expired')
 partner.released=true
 assert.equal(read(),'Reserve released')
 partner.released=false
 partner.votes=2
 assert.equal(read(),'Ready for payout')
})

test("Two approvals cannot override missing delivery",()=>{
 const partner={won:true,sealed:true,receipt:'ok',votes:2,reviewers:[true,true,false],delivery:2};
 const status=closed=>reviewDecision({reviewClosed:closed,partners:[partner],audit:{warnings:[]}},'ok');
 assert.equal(status(false).verdict,'Pending');
 assert.equal(status(true).verdict,'Review expired');
 partner.delivery=3;
 assert.equal(status(false).verdict,'Ready for payout');
});
