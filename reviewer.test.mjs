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

const {approvalProofs, reviewStatus} = new Function(
  readFileSync("ui/reviewer.js", "utf8") + ";return {approvalProofs, reviewStatus}",
)();
function proofRound() {
  return {
    wallets: ["one", "two", "three"],
    partners: [{won: true, sealed: true, address: "ngo", receipt: "sealed", reviewers: [true, true, false]}],
    audit: {
      warnings: [],
      history: [{event: "Approved", block: 11, hash: "tx", fields: {
        ngo: "ngo", receipt: "sealed", reviewerAddress: "two",
      }}],
    },
    log: [{ok: true, block: 11, hash: "tx", sender: "relay", action: "Review A · R1"}],
  };
}

test("Reviewer links follow the approval event, even when a relayer submits it", () => {
  const s = proofRound();
  assert.deepEqual(approvalProofs(s), [null, {block: 11, hash: "tx"}, null]);
  s.wallets = [];
  assert.deepEqual(approvalProofs(s), [null, null, null]);
  s.log[0].sender = "two";
  s.log[0].action = "Review A · R2";
  assert.deepEqual(approvalProofs(s), [null, {block: 11, hash: "tx"}, null]);
});

test("Unrelated, unconfirmed and inconsistent evidence never generates approval links", () => {
  for (const change of [
    s => s.log[0].ok = false,
    s => s.log[0].block++,
    s => s.log[0].hash = "wrong",
    s => s.audit.warnings.push("mismatch"),
    s => s.audit.history[0].fields.receipt = "other",
    s => s.audit.history[0].fields.ngo = "other",
    s => s.audit.history[0].fields.reviewerAddress = "unknown",
    s => s.partners[0].reviewers[1] = false,
  ]) {
    const s = proofRound();
    change(s);
    assert.deepEqual(approvalProofs(s), [null, null, null]);
  }
});

test("A paid claim can have a different local file without reopening payment", () => {
  const s = proofRound();
  const batch = s.partners[0];
  Object.assign(batch, {settled: true, votes: 2});
  const decision = reviewDecision(s, "different");
  assert.equal(decision.verdict, "Paid");
  assert.deepEqual(reviewStatus(...decision.checks[2], batch), ["Mismatch", "bad"]);
  assert.deepEqual(reviewStatus("Holder confirmed delivery", false, {delivery: 2}), ["Disputed", "bad"]);
  assert.deepEqual(reviewStatus("Ledger reconciled", false, batch), ["Check ledger", "bad"]);
});
