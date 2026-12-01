export const isAddress = (value) => /^0x[0-9a-f]{40}$/i.test(value ?? '');
export const isHash = (value) => /^0x[0-9a-f]{64}$/i.test(value ?? '');
export const shortAddress = (address) => `${address.slice(0, 6)}…${address.slice(-4)}`;
export const encodeUint = (value) => BigInt(value).toString(16).padStart(64, '0');

export function ethereum() {
  const wallet = window.ethereum;
  if (!wallet?.request) throw new Error('Open this page in a compatible wallet browser or install an EVM browser wallet.');
  return wallet;
}

export async function switchNetwork(wallet, chain) {
  if (await wallet.request({ method: 'eth_chainId' }) === chain.chainId) return;
  try {
    await wallet.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: chain.chainId }] });
  } catch (error) {
    if (error.code !== 4902 && error.data?.originalError?.code !== 4902) throw error;
    await wallet.request({ method: 'wallet_addEthereumChain', params: [chain] });
    if (await wallet.request({ method: 'eth_chainId' }) !== chain.chainId) {
      await wallet.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: chain.chainId }] });
    }
  }
  if (await wallet.request({ method: 'eth_chainId' }) !== chain.chainId) throw new Error(`Select ${chain.chainName} in your wallet.`);
}

export async function rpc(chain, method, params = []) {
  const response = await fetch(chain.rpcUrls[0], {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(9000),
  });
  if (!response.ok) throw new Error('The network RPC is temporarily unavailable.');
  const payload = await response.json();
  if (payload.error) throw new Error(payload.error.message);
  return payload.result;
}

export async function getReceipt(chain, wallet, hash) {
  for (let attempt = 0; attempt < 40; attempt++) {
    let receipt;
    try {
      receipt = await rpc(chain, 'eth_getTransactionReceipt', [hash]);
    } catch {
      try {
        if (await wallet.request({ method: 'eth_chainId' }) === chain.chainId) {
          receipt = await wallet.request({ method: 'eth_getTransactionReceipt', params: [hash] });
        }
      } catch { /* The provider may be switching chains or temporarily offline. */ }
    }
    if (receipt) return receipt;
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  return null;
}

export function walletError(error) {
  if (error.code === 4001 || /user (denied|rejected)/i.test(error.message ?? '')) return 'The request was cancelled in your wallet.';
  if (error.code === -32002) return 'A request is already open. Check your wallet.';
  if (/insufficient funds|not enough funds/i.test(error.message ?? '')) return 'You need more ETH on this network to cover gas.';
  return error.message || 'The wallet request failed. Try again.';
}

