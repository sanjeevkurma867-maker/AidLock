import test from 'node:test'
import assert from 'node:assert/strict'
import {ContractFactory} from 'ethers'
import solc from 'solc'
import {setup,artifact,mine,receipt,voucher} from './chain.mjs'
import {race} from './race.mjs'

for(const first of [0,1]){
  test('Same block: two signed claims, NGO '+ 'AB'[first] +' first, one payout',async()=>{
    const result=await race(first)
    assert.equal(result.claims[0].ngo,'AB'[first])
    assert.deepEqual(result.claims.map(c=>c.status),['accepted','reverted'])
  })
}

// Test-only NGO recipient models a temporary inability to accept a transfer.
const source=`
pragma solidity 0.8.30;
interface Round {
  function redeem(bytes32 id) external;
  function seal(bytes32 digest) external;
  function withdraw() external;
}
contract Recipient {
  bool accepting;
  function prepare(Round round,bytes32 id,bytes32 evidence) external {
    round.redeem(id);
    round.seal(evidence);
  }
  function collect(Round round) external {round.withdraw();}
  function enable() external {accepting=true;}
  receive() external payable {require(accepting);}
}`

test('Failed payment preserves reserve and supports exactly one successful retry',async t=>{
  const s=await setup()
  t.after(s.close)
  const {provider,actors}=s
  const compiled=JSON.parse(solc.compile(JSON.stringify({
    language:'Solidity',sources:{'Recipient.sol':{content:source}},
    settings:{evmVersion:'shanghai',outputSelection:{'*':{'*':['abi','evm.bytecode.object']}}}
  })))
  const recipient=compiled.contracts['Recipient.sol'].Recipient
  const ngo=await new ContractFactory(recipient.abi,recipient.evm.bytecode.object,actors[1]).deploy()
  await ngo.waitForDeployment()
  const roles=[ngo.target,...actors.slice(2,7).map(a=>a.address)]
  const c=await new ContractFactory(artifact.abi,artifact.evm.bytecode.object,actors[0])
    .deploy(roles,10,await s.now()+3600,{value:100n})
  await c.waitForDeployment()
  await mine(c.connect(actors[6]).issue(voucher,actors[7].address))
  await mine(c.connect(actors[7]).authorize(voucher,ngo.target,await s.now()+600))
  await mine(ngo.prepare(c.target,voucher,receipt))
  for(const signer of actors.slice(3,5))await mine(c.connect(signer).approve(ngo.target,receipt))
  const collect=()=>mine(ngo.collect(c.target,{gasLimit:400000}))
  const reverted=e=>e.code==='CALL_EXCEPTION'&&e.receipt?.status===0
  await assert.rejects(ngo.collect.staticCall(c.target),/transfer failed/)
  await assert.rejects(collect(),reverted)
  assert.equal((await c.batches(ngo.target)).settled,false)
  assert.equal(await c.reserved(),10n)
  assert.equal(await c.paid(),0n)
  assert.equal(await provider.getBalance(c.target),100n)
  assert.equal((await c.queryFilter(c.filters.Paid())).length,0)
  await mine(ngo.enable())
  await collect()
  await assert.rejects(collect(),reverted)
  assert.equal(await c.reserved(),0n)
  assert.equal(await c.paid(),10n)
  assert.equal(await provider.getBalance(ngo.target),10n)
  assert.equal(await provider.getBalance(c.target),90n)
  assert.equal((await c.queryFilter(c.filters.Paid())).length,1)
})
