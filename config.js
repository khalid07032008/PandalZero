export const mainnet = {
  chainId: '0x1237',
  chainName: 'Robinhood Chain',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: ['https://rpc.mainnet.chain.robinhood.com'],
  blockExplorerUrls: ['https://robinhoodchain.blockscout.com'],
};

export const testnet = {
  ...mainnet,
  chainId: '0xb626',
  chainName: 'Robinhood Chain Testnet',
  rpcUrls: ['https://rpc.testnet.chain.robinhood.com'],
  blockExplorerUrls: ['https://explorer.testnet.chain.robinhood.com'],
};

export const treasury = '0x5f395CAbBeBE9d65dC848111154f68173f8d36f2';
export const unitPrice = 700000000000000n;
export const deployedCollectionAddress = '0x647aad41d19c01526febfd10515b7d5c91c756cc';
export const collectionAddress = localStorage.getItem('pandalzero-eth-contract') ?? deployedCollectionAddress;

