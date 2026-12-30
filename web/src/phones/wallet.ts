// People who already have a wallet can sign with it. It pays gas only if the relay is gone and they ask it to.
import { createWalletClient, custom, type Address, type EIP1193Provider, type Hex, type LocalAccount } from "viem";
import { toAccount } from "viem/accounts";
import { chainOf } from "../../../shared/chain.ts";
import { asOne, type Call, type Net } from "../../../shared/protocol.ts";

const provider = () => (globalThis as { ethereum?: EIP1193Provider }).ethereum;
export const hasWallet = () => !!provider();

function open(net: Net, account?: Address) {
  const wallet = provider();
  if (!wallet) throw new Error("No wallet was found in this browser.");
  const rpcUrl = net.rpcUrl.startsWith("/") ? location.origin + net.rpcUrl : net.rpcUrl;
  return createWalletClient({ account, chain: chainOf({ ...net, rpcUrl }), transport: custom(wallet) });
}

/** Wallets refuse to sign for a network they are not on. */
async function onNetwork(net: Net) {
  const client = open(net);
  if ((await client.getChainId()) === net.chainId) return;
  try {
    await client.switchChain({ id: net.chainId });
  } catch (e) {
    if ((e as { code?: number }).code === 4001) throw e;
    await client.addChain({ chain: client.chain });
    await client.switchChain({ id: net.chainId });
  }
}

export function walletAccount(net: Net, address: Address): LocalAccount {
  const never = async (): Promise<never> => {
    throw new Error("Baton only asks a wallet to sign receipts and payments.");
  };
  return toAccount({
    address, signMessage: never, signTransaction: never,
    signTypedData: async (message) => {
      await onNetwork(net);
      return open(net, address).signTypedData(message as never);
    },
  });
}

export async function connect(net: Net): Promise<LocalAccount> {
  const [address] = await open(net).requestAddresses();
  if (!address) throw new Error("The wallet did not share an account.");
  await onNetwork(net);
  return walletAccount(net, address);
}

/** Sends signed calls straight to the contract. That is all the relay does for everyone else. */
export const fromWallet = (net: Net) => async (list: Call[]): Promise<Hex> => {
  const [account] = await open(net).requestAddresses();
  if (!account) throw new Error("The wallet did not share an account.");
  await onNetwork(net);
  return open(net, account).sendTransaction(asOne(net, list) as never);
};
