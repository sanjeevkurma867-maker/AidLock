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
