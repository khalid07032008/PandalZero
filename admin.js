import { collectionAddress, mainnet } from './config.js';
import { encodeUint, ethereum, isAddress, rpc, switchNetwork, walletError } from './wallet.js';
import { methods } from './abi-selectors.js';
const $ = (id) => document.getElementById(id);
const owner = '0x5f395CAbBeBE9d65dC848111154f68173f8d36f2';
let wallet;
function status(text) { $('status').textContent = text; }
async function load() {
  if (!isAddress(collectionAddress)) { status('Deploy the new ETH contract first.'); return; }
  const balance = await rpc(mainnet, 'eth_getBalance', [collectionAddress, 'latest']);
  $('balance').textContent = `${(Number(BigInt(balance)) / 1e18).toFixed(6)} ETH`;
}
async function action(method, label) {
  try {
    wallet ??= ethereum();
    const [account] = await wallet.request({ method: 'eth_requestAccounts' });
    if (account.toLowerCase() !== owner.toLowerCase()) throw new Error('Connect the configured owner wallet.');
    await switchNetwork(wallet, mainnet);
    const tx = { from: account, to: collectionAddress, data: method };
    await wallet.request({ method: 'eth_estimateGas', params: [tx] });
    status(`Confirm ${label} in your wallet.`);
    await wallet.request({ method: 'eth_sendTransaction', params: [tx] });
    status(`${label} submitted.`);
    await load();
  } catch (error) { status(walletError(error)); }
}
$('open').addEventListener('click', () => action(methods['setMintOpen(bool)'] + encodeUint(1), 'opening mint'));
$('close').addEventListener('click', () => action(methods['setMintOpen(bool)'] + encodeUint(0), 'closing mint'));
$('withdraw').addEventListener('click', () => action(methods['withdraw()'], 'withdrawing ETH'));
load().catch((error) => status(error.message));
