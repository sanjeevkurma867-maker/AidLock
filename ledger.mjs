// Local specification for one campaign. Roles and time are simulated.
export function initial(funds=100) {
  if (!Number.isSafeInteger(funds) || funds<0) throw Error('Invalid deposit')
  return {funds, available:funds,reserved:0,paid:0,refunded:0,claims:{},batches:{},closed:false}
}
export function apply(state,{type,actor,id,consent,evidence}) {
  const s=structuredClone(state)
  const require=(ok,msg)=>{if(!ok) throw Error(msg)}
  const partner=['A','B'].includes(actor)
  const batch=s.batches[actor]
  switch(type){
    case 'claim':
      require(!s.closed,'Round closed')
      require(partner && consent===actor,'Partner consent required')
      require(['V07','V08'].includes(id),'Unknown voucher')
      require(!s.claims[id],'Already redeemed at NGO '+s.claims[id])
      require(!batch?.sealed,'Batch already sealed')
      require(s.available>=10,'Insufficient budget')
      s.claims[id]=actor
      s.available-=10;s.reserved+=10
      s.batches[actor]??={amount:0,votes:[],sealed:false,paid:false}
      s.batches[actor].amount+=10
      break
    case 'seal':
      require(partner && batch && !batch.sealed,'No open batch')
      require(typeof evidence==='string' && evidence.trim(),'Receipt required')
      batch.evidence=evidence;batch.sealed=true
      break
    case 'approve': {
      const b=s.batches[id]
      require(['R1','R2','R3'].includes(actor),'Reviewer only')
      require(b?.sealed && !b.paid && evidence===b.evidence,'Check sealed receipt')
      require(!b.votes.includes(actor),'Reviewer already voted')
      b.votes.push(actor);break
    }
    case 'pay':
      require(partner && batch?.sealed,'No sealed batch for caller')
      require(!batch.paid,'Batch already paid')
      require(batch.votes.length>=2,'Two distinct approvals required')
      batch.paid=true;s.reserved-=batch.amount;s.paid+=batch.amount;break
    case 'close':
      require(actor==='clock' && !s.closed,'Round still active or already closed')
      s.closed=true;break
    case 'refund':
      require(actor==='sponsor' && s.closed && s.available>0,'No refund available')
      s.refunded+=s.available;s.available=0;break
    default: throw Error('Unknown action')
  }
  if(s.available+s.reserved+s.paid+s.refunded!==s.funds)throw Error('Balance mismatch')
  return s
}
