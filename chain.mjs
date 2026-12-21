import ganache from 'ganache'
import {BrowserProvider,ContractFactory,id} from 'ethers'
import { artifact } from './compile.mjs'
export { artifact }
export const voucher=id('demo-voucher-07'),receipt=id('Sample delivery receipt 07')
export async function setup(funds=100n,reviewers=null){
 const rpc=ganache.provider({logging:{quiet:true},chain:{hardfork:'shanghai'}})
 const provider=new BrowserProvider(rpc,undefined,{cacheTimeout:-1})
 provider.pollingInterval=25
 const actors=await provider.listAccounts()
 const roles=actors.slice(1,7).map(a=>a.address)
 if(reviewers){
   roles.splice(2,3,...reviewers)
   // Isolated test chain gas only. Campaign funds are tracked separately.
   for(const to of reviewers)await mine(actors[9].sendTransaction({to,value:10000000000000000n}))
 }
 const deadline=(await provider.getBlock('latest')).timestamp+3600
 const contract=await new ContractFactory(artifact.abi,artifact.evm.bytecode.object,actors[0]).deploy(roles,10,deadline,{value:funds})
 await contract.waitForDeployment()
 const as=i=>contract.connect(actors[i])
 const now=async()=> (await provider.getBlock('latest')).timestamp
 const advance=async seconds=>{await provider.send('evm_increaseTime',[seconds]);await provider.send('evm_mine',[])}
 return {contract,as,actors,provider,now,advance,close:async()=>{provider.destroy();await rpc.disconnect()}}
}
export const mine=async tx=> (await tx).wait()
