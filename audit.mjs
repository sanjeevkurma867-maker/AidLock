// Replay events separately from contract accounting. This is a consistency
// check against the same local node, not an independent network attestation.
export async function audit({contract:c,provider},balances){
 const [events,deposit,held,block,network]=await Promise.all([
   c.queryFilter('*',0,'latest'),c.deposit(),provider.getBalance(c.target),provider.getBlockNumber(),provider.getNetwork()
 ])
 const history=events.map(e=>({
  event:e.eventName,block:e.blockNumber,hash:e.transactionHash,
  fields:Object.fromEntries(e.fragment.inputs.map((input,i)=>[input.name,String(e.args[i])]))
 }))
 const totals=[Number(deposit),0,0,0], seen=new Set(),batches=new Map(),warnings=[]
 for(const {event,fields:f} of history){
   const amount=Number(f.amount)
   const b=batches.get(f.ngo)??{amount:0,votes:new Set()}
   if(event==='Redeemed'){
    if(seen.has(f.voucher)||b.receipt)warnings.push('Repeated or late voucher')
    seen.add(f.voucher);b.amount+=amount;batches.set(f.ngo,b)
    totals[0]-=amount;totals[1]+=amount
   }else if(event==='Sealed'){
    if(b.receipt||b.amount!==amount)warnings.push('Batch mismatch')
    b.receipt=f.receipt
   }else if(event==='Approved'){
    if(b.released||b.votes.has(f.reviewerAddress)||b.receipt!==f.receipt)warnings.push('Invalid approval')
    b.votes.add(f.reviewerAddress)
   }else if(event==='Paid'){
    if(b.released||b.paid||b.votes.size<2||b.amount!==amount)warnings.push('Unjustified payout')
    b.paid=true;totals[1]-=amount;totals[2]+=amount
   }else if(event==='ReserveReleased'){
    if(!b.amount||b.paid||b.released||b.votes.size>=2||b.amount!==amount)warnings.push('Invalid reserve release')
    b.released=true;totals[1]-=amount;totals[0]+=amount
   }else if(event==='Refunded'){totals[0]-=amount;totals[3]+=amount}
 }
 if(totals.some((x,i)=>x!==balances[i]||x<0))warnings.push('Events disagree with storage')
 if(Number(held)!==totals[0]+totals[1])warnings.push('Escrow balance mismatch')
 return {block,chainId:String(network.chainId),held:Number(held),deposit:Number(deposit),totals,warnings,history}
}
