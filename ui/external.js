function approvalMessage(contract, ngo, receipt, amountWei) {
  return {
    domain: {
      name: "AidLock Local Review",
      version: "1",
      chainId: 1337,
      verifyingContract: contract,
    },
    types: {
      Approval: [
        { name: "ngo", type: "address" },
        { name: "receipt", type: "bytes32" },
        { name: "amountWei", type: "uint256" },
      ],
    },
    message: { ngo, receipt, amountWei },
  };
}

async function signExternal(wallet, round, batch, ethers) {
  const provider = wallet.provider;
  async function check() {
    const accounts = await provider.request({ method: "eth_accounts" });
    if (!accounts[0] || ethers.getAddress(accounts[0]) !== wallet.address)
      throw Error("Account changed. Reconnect your reviewer.");
    if (BigInt(await provider.request({ method: "eth_chainId" })) !== 1337n)
      throw Error("Select the local test network (1337).");
  }
  await check();
  const { domain, types, message } = approvalMessage(
    round.contract,
    batch.address,
    batch.receipt,
    batch.amount,
  );
  const payload = ethers.TypedDataEncoder.getPayload(domain, types, message);
  const signature = await provider.request({
    method: "eth_signTypedData_v4",
    params: [wallet.address, JSON.stringify(payload)],
  });
  await check();
  if (
    ethers.verifyTypedData(domain, types, message, signature) !== wallet.address
  )
    throw Error("Unexpected signer.");
  return { "X-Approval": signature };
}
