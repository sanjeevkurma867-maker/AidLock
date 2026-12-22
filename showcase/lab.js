// A new isolated provider per tab. No injected wallet or external RPC.
async function campaign(Ganache, ethers, artifact, update) {
  const rpc = Ganache.provider({logging:{quiet:true},chain:{chainId:1337,hardfork:"shanghai"}});
  const provider = new ethers.BrowserProvider(rpc, undefined, {cacheTimeout:-1});
  provider.pollingInterval = 40;
  const actors = await provider.listAccounts();
  const holder = ethers.Wallet.createRandom();
  const roles = actors.slice(1,7).map(a=>a.address);
  const [a,b] = roles, voucher = ethers.id("V07"), receipt = ethers.id("V07 | one food kit");
  const time = async () => (await provider.getBlock("latest")).timestamp;
  const end = await time()+3600;
  const c = await new ethers.ContractFactory(artifact.abi,artifact.evm.bytecode.object,actors[0])
    .deploy(roles,10,end,{value:100n});
  const as = n => c.connect(actors[n]);
  async function record(label,tx,reason=null) {
    const mined = await provider.waitForTransaction(tx.hash,1,20000);
    if (!mined || mined.status !== Number(!reason)) throw Error("Unexpected receipt for "+label);
    const values = await Promise.all([c.available(),c.reserved(),c.paid(),c.refunded()]);
    const escrow = await provider.getBalance(c.target);
    if (values[0]+values[1] !== escrow || escrow+values[2]+values[3] !== 100n)
      throw Error("Escrow mismatch");
    update({label,block:mined.blockNumber,hash:tx.hash,gas:String(mined.gasUsed),
      contract:c.target,blocked:Boolean(reason),reason,values:values.map(Number)});
    return values;
  }
  async function reject(label,method,reason,...args) {
    try {
      await method.staticCall(...args);
      throw Error("Expected the contract to block this action");
    } catch(e) { if(e.reason !== reason) throw e; }
    return record(label,await method(...args,{gasLimit:250000}),reason);
  }
  async function delivery(received) {
    const sig = ethers.Signature.from(await holder.signTypedData(
      {name:"AidLock Delivery",version:"1",chainId:1337,verifyingContract:c.target},
      {Delivery:["voucher bytes32","ngo address","receipt bytes32","received bool","prior uint8"].map(pair=>{
        const [name,type]=pair.split(" "); return {name,type};
      })},{voucher,ngo:a,receipt:received?receipt:ethers.ZeroHash,received,prior:await c.delivery(voucher)}));
    await record(received?"Family confirmed delivery":"Family disputed delivery",
      await c.deliverySigned(voucher,received,sig.v,sig.r,sig.s));
  }
  await record("Escrow funded",c.deploymentTransaction());
  await record("Protected voucher issued",await as(6).issueProtected(voucher,holder.address));
  for(const [i,ngo] of [a,b].entries()){
    const until = await time()+840;
    const sig = ethers.Signature.from(await holder.signTypedData(
      {name:"AidLock Consent",version:"1",chainId:1337,verifyingContract:c.target},
      {Consent:[{name:"voucher",type:"bytes32"},{name:"ngo",type:"address"},{name:"until",type:"uint256"},{name:"nonce",type:"uint256"}]},
      {voucher,ngo,until,nonce:0}));
    await record("Consent for centre "+(i?"B":"A"),await c.authorizeSigned(voucher,ngo,until,sig.v,sig.r,sig.s));
  }
  await record("Centre A claimed V07",await as(1).redeem(voucher));
  return {
    async challenge(){
      const balances=await reject("Duplicate claim by B",as(2).redeem,"already used",voucher);
      if(balances[1]!==10n)throw Error("Unexpected reserve");
      await record("Receipt sealed",await as(1).seal(receipt));
      for(const i of [3,4])await record("Reviewer "+(i-2)+" approved",await as(i).approve(a,receipt));
      await delivery(false);
      await reject("Withdrawal during dispute",as(1).withdraw,"holder confirmation pending");
    },
    async finish(confirmed){
      if(confirmed){
        await delivery(true);
        await record("Centre A paid",await as(1).withdraw());
      }
      await provider.send("evm_increaseTime",[3601]);
      await provider.send("evm_mine",[]);
      let totals=await record("Unused funds refunded",await c.refund());
      if(!confirmed){
        await provider.send("evm_increaseTime",[86401]);
        await provider.send("evm_mine",[]);
        await record("Review expired · reserve released",await c.releaseExpired(a));
        totals=await record("Final refund",await c.refund());
      }
      if(totals[2] !== (confirmed?10n:0n)||totals[3] !== (confirmed?90n:100n))throw Error("Settlement mismatch");
    },
    async close(){provider.destroy();await rpc.disconnect();}
  };
}
