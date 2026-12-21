// Reproducible local demonstration. Both transactions are pending before mining.
import {Wallet,ContractFactory,parseEther} from 'ethers'
import {artifact,setup,mine,voucher,receipt} from './chain.mjs'
import {audit} from './audit.mjs'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'

export async function race(first=0){
  const chain=await setup()
  const {provider,actors}=chain
  try {
    // The NGO keys stay in memory outside Ganache's unlocked account list.
    const ngos=[Wallet.createRandom().connect(provider),Wallet.createRandom().connect(provider)]
    for(const ngo of ngos){
      await mine(actors[0].sendTransaction({to:ngo.address,value:parseEther('0.05')}))
    }
    const roles=[...ngos,...actors.slice(3,7)].map(a=>a.address)
    const end=await chain.now()+3600
    const contract=await new ContractFactory(artifact.abi,artifact.evm.bytecode.object,actors[0])
      .deploy(roles,10,end,{value:100n})
    await contract.waitForDeployment()
    await mine(contract.connect(actors[6]).issue(voucher,actors[7].address))
    for(const ngo of ngos){
      await mine(contract.connect(actors[7]).authorize(voucher,ngo.address,end-3000))
      await contract.connect(ngo).redeem.staticCall(voucher)
    }
    // Control transaction ordering via test gas prices, then verify actual positions.
    await provider.send('miner_stop',[])
    let results
    try{
      const pending=await Promise.all(ngos.map((ngo,i)=>contract.connect(ngo).redeem(voucher,{
        gasLimit:300000n,gasPrice:i===first?4000000000n:2000000000n,type:0
      })))
      for(const tx of pending)assert.equal(await provider.getTransactionReceipt(tx.hash),null)
      await provider.send('evm_mine',[])
      results=await Promise.all(pending.map(tx=>provider.getTransactionReceipt(tx.hash)))
    }finally{await provider.send('miner_start',[1])}
    assert.equal(results[0].blockHash,results[1].blockHash)
    assert.equal(results[first].index,0)
    assert.equal(results[first].status,1)
    assert.equal(results[1-first].status,0)
    assert.equal(await contract.redeemedBy(voucher),ngos[first].address)
    assert.equal(await contract.reserved(),10n)
    assert.equal((await contract.batches(ngos[1-first].address)).amount,0n)
    const winner=contract.connect(ngos[first])
    await mine(winner.seal(receipt))
    for(const reviewer of actors.slice(3,5)){
      await mine(contract.connect(reviewer).approve(ngos[first].address,receipt))
    }
    const payout=await mine(winner.withdraw())
    const balances=await Promise.all(['available','reserved','paid','refunded'].map(async k=>Number(await contract[k]())))
    assert.deepEqual(balances,[90,0,10,0])
    const report=await audit({contract,provider},balances)
    assert.deepEqual(report.warnings,[])
    for(const event of ['Redeemed','Paid'])assert.equal(report.history.filter(e=>e.event===event).length,1)
    return {
      network:'isolated local EVM',contract:contract.target,block:results[0].blockNumber,
      blockHash:results[0].blockHash,
      claims:results.map((tx,i)=>({ngo:'AB'[i],index:tx.index,status:tx.status?'accepted':'reverted',hash:tx.hash})).sort((a,b)=>a.index-b.index),
      payout:payout.hash,paidWei:balances[2],remainingWei:report.held
    }
  } finally {await chain.close()}
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  for(const first of [0,1])console.log(JSON.stringify(await race(first),null,2))
}
