function approvalMessage(
  contract,
  ngo,
  receipt,
  amountWei,
  expectedChain = 1337,
) {
  return {
    domain: {
      name: "AidLock Local Review",
      version: "1",
      chainId: expectedChain,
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
  const { domain, types, message } = approvalMessage(
    round.contract,
    batch.address,
    batch.receipt,
    batch.amount,
  );
  return {
    "X-Approval": await injectedSigner(wallet, ethers, round).signTypedData(
      domain,
      types,
      message,
    ),
  };
}

// EIP-1193 accounts can change while the confirmation window is open.
function injectedSigner(wallet, ethers, round) {
  const provider = wallet.provider;
  async function check() {
    if (wallet.detached)
      throw Error("Wallet disconnected. Reconnect before signing.");
    const accounts = await provider.request({ method: "eth_accounts" });
    if (!accounts[0] || ethers.getAddress(accounts[0]) !== wallet.address)
      throw Error("Account changed. Reconnect the original wallet.");
    if (BigInt(await provider.request({ method: "eth_chainId" })) !== 1337n)
      throw Error("Select the local test network (1337).");
    await checkDeployment(provider, round, ethers);
    if (wallet.detached)
      throw Error("Wallet disconnected. Reconnect before signing.");
  }
  return {
    address: wallet.address,
    check,
    async signTypedData(domain, types, message) {
      await check();
      const payload = ethers.TypedDataEncoder.getPayload(
        domain,
        types,
        message,
      );
      const signature = await provider.request({
        method: "eth_signTypedData_v4",
        params: [wallet.address, JSON.stringify(payload)],
      });
      await check();
      if (
        ethers.verifyTypedData(domain, types, message, signature) !==
        wallet.address
      )
        throw Error("Unexpected signer.");
      return signature;
    },
  };
}

// Two local servers may both report chain 1337. Match the actual deployment too.
async function checkDeployment(provider, round, ethers) {
  const hash = round.report?.deployment;
  if (!hash)
    throw Error("Campaign audit unavailable. Refresh before connecting.");
  let receipt;
  try {
    receipt = await provider.request({
      method: "eth_getTransactionReceipt",
      params: [hash],
    });
  } catch {}
  if (
    !receipt ||
    receipt.transactionHash !== hash ||
    !receipt.contractAddress ||
    ethers.getAddress(receipt.contractAddress) !== round.contract ||
    receipt.status !== "0x1"
  )
    throw Error(
      "Wallet cannot confirm this campaign. Check the exact RPC URL in Network setup.",
    );
}
