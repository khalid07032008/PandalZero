import { collectionAddress, mainnet, unitPrice } from './config.js';
import { methods } from './abi-selectors.js';
import { encodeUint, ethereum, getReceipt, isAddress, isHash, rpc, shortAddress, switchNetwork, walletError } from './wallet.js';

const byId = (id) => document.getElementById(id);
const buttons = { wallet: byId('wallet'), mint: byId('mint-action'), less: byId('less'), more: byId('more') };
const status = byId('status');
const phase = byId('mint-phase');
const quantityInput = byId('qty');
const presets = document.querySelectorAll('[data-quantity]');
const explorerLink = byId('transaction');
const paymentRoute = byId('payment-route');
const configured = isAddress(collectionAddress) && !/^0x0{40}$/i.test(collectionAddress);
const number = new Intl.NumberFormat('en-US');
let provider;
let account = '';
let chainId = '';
let supply = 3333;
let limit = 100;
let total = 0;
let mintedBy = 0;
let isOpen = true;
let readError = false;
let busy = false;
let quantity = 1;
let refreshId = 0;

function updatePaymentRoute() {
  if (!paymentRoute) return;
  const url = new URL('https://jumper.xyz/');
  url.searchParams.set('toChain', '4663');
  url.searchParams.set('toToken', '0x0000000000000000000000000000000000000000');
  if (account) url.searchParams.set('toAddress', account);
  paymentRoute.href = url.toString();
}

function writeStatus(message) {
  status.textContent = message;
}

function maximum() {
  return Math.max(0, Math.min(limit - mintedBy, supply - (total ?? 0)));
}

function render() {
  const max = maximum();
  quantity = Math.max(1, Math.min(quantity, max));
  if (document.activeElement !== quantityInput || busy || max === 0) quantityInput.value = max > 0 ? quantity : 0;
  quantityInput.disabled = busy || max === 0;
  for (const preset of presets) {
    const value = Number(preset.dataset.quantity);
    preset.disabled = busy || value > max;
    preset.setAttribute('aria-pressed', String(value === quantity && max > 0));
  }
  byId('limit-label').textContent = account && total !== null ? `${max} available for this wallet` : `Up to ${limit} per wallet`;
  buttons.less.disabled = busy || quantity <= 1;
  buttons.more.disabled = busy || quantity >= max;
  buttons.wallet.textContent = account ? shortAddress(account) : 'Connect wallet';
  updatePaymentRoute();
  buttons.wallet.disabled = busy;

  const soldOut = total !== null && total >= supply;
  const live = total !== null && isOpen && !soldOut;
  phase.parentElement.classList.toggle('live', live);
  phase.textContent = live ? 'LIVE' : soldOut ? 'SOLD OUT' : total === null ? 'PENDING' : 'PAUSED';
  byId('progress').max = supply;
  if (total === null) byId('progress').removeAttribute('value');
  else byId('progress').value = total;
  byId('minted').textContent = `${total === null ? '—' : number.format(total)} / ${number.format(supply)}`;
  byId('count-help').textContent = total === null ? 'Live count appears once the contract goes live.' : 'Live count from Robinhood Chain.';

  buttons.mint.disabled = busy || !configured || (!isOpen && !readError) || soldOut || max === 0;
  let label = 'Mint not open yet';
  if (busy) label = 'Check your wallet';
  else if (soldOut) label = 'Sold out';
  else if (live && max === 0) label = 'Wallet limit reached';
  else if (configured && readError) label = 'Retry network check';
  else if (configured && total === null) label = 'Checking the network…';
  else if (live && !account) label = 'Connect wallet to mint';
  else if (live && chainId !== mainnet.chainId) label = 'Switch to Robinhood Chain';
  else if (live) label = `Mint ${quantity} ${quantity === 1 ? 'panda' : 'pandas'}`;
  buttons.mint.textContent = label;
}

async function readContract(data) {
  const params = [{ to: collectionAddress, data }, 'latest'];
  let result;
  try {
    result = await rpc(mainnet, 'eth_call', params);
  } catch (error) {
    if (!provider || chainId !== mainnet.chainId) throw error;
    result = await provider.request({ method: 'eth_call', params });
  }
  if (!/^0x[0-9a-f]{64}$/i.test(result ?? '')) throw new Error('The collection contract could not be verified on Robinhood Chain.');
  return Number(BigInt(result));
}

async function refresh() {
  if (!configured) return;
  const requestId = ++refreshId;
  const wallet = account;
  try {
    const [cap, walletCap, minted, open, taken] = await Promise.all([
      readContract(methods['MAX_SUPPLY()']), readContract(methods['MAX_PER_WALLET()']),
      readContract(methods['totalSupply()']), readContract(methods['mintOpen()']),
      wallet ? readContract(methods['mintedBy(address)'] + wallet.slice(2).toLowerCase().padStart(64, '0')) : 0,
    ]);
    if (requestId !== refreshId) return;
    if (!Number.isSafeInteger(cap) || !Number.isSafeInteger(walletCap) || cap < 1 || minted > cap || walletCap < 1 || walletCap > cap || taken > walletCap || ![0, 1].includes(open)) {
      throw new Error('The collection data could not be verified.');
    }
    supply = cap;
    limit = walletCap;
    total = minted;
    isOpen = open === 1;
    mintedBy = taken;
    readError = false;
    if (!busy && explorerLink.hidden) writeStatus(isOpen ? 'Mint is live on Robinhood Chain.' : 'Minting is currently paused.');
  } catch {
    if (requestId !== refreshId) return;
    readError = true;
    // The deployed contract is known to be open. Keep the mint CTA usable if a public RPC read is slow.
    isOpen = true;
    if (total === null) total = 0;
    if (!busy && explorerLink.hidden) writeStatus('Could not read the collection on Robinhood Chain. Try again.');
  }
  render();
}

async function connect() {
  const wallet = ethereum();
  const [first] = await wallet.request({ method: 'eth_requestAccounts' });
  if (!isAddress(first)) throw new Error('Select an account in your wallet.');
  account = first;
  chainId = await wallet.request({ method: 'eth_chainId' });
  if (provider !== wallet) {
    provider = wallet;
    wallet.on?.('accountsChanged', (accounts) => {
      account = isAddress(accounts?.[0]) ? accounts[0] : '';
      mintedBy = 0;
      render();
      void refresh();
    });
    wallet.on?.('chainChanged', (nextChain) => {
      chainId = nextChain;
      render();
      void refresh();
    });
  }
  await refresh();
}

buttons.wallet.addEventListener('click', async () => {
  if (busy) return;
  if (account) {
    writeStatus(`Connected wallet ${shortAddress(account)}. Change the selected account in your wallet.`);
    return;
  }
  busy = true;
  render();
  try {
    await connect();
    writeStatus(configured ? `Connected ${shortAddress(account)}.` : 'Wallet connected. The collection contract is pending.');
  } catch (error) {
    writeStatus(walletError(error));
  } finally {
    busy = false;
    render();
  }
});

buttons.less.addEventListener('click', () => { quantity--; render(); });
buttons.more.addEventListener('click', () => { quantity++; render(); });
quantityInput.addEventListener('input', () => {
  if (/^[0-9]+$/.test(quantityInput.value)) {
    quantity = Number(quantityInput.value);
    render();
  }
});
quantityInput.addEventListener('blur', () => { quantityInput.value = maximum() ? quantity : 0; });
for (const preset of presets) preset.addEventListener('click', () => { quantity = Number(preset.dataset.quantity); quantityInput.value = quantity; render(); });

buttons.mint.addEventListener('click', async () => {
  if (!configured || busy) return;
  if (readError) { await refresh(); return; }
  if (!isOpen || maximum() < 1) return;
  busy = true;
  explorerLink.hidden = true;
  render();
  try {
    if (!account) {
      await connect();
      writeStatus(`Connected ${shortAddress(account)}.`);
      return;
    }
    if (chainId !== mainnet.chainId) {
      await switchNetwork(provider, mainnet);
      chainId = await provider.request({ method: 'eth_chainId' });
      await refresh();
      writeStatus('Robinhood Chain is selected.');
      return;
    }
    const from = account;
    const count = quantity;
    const read = (method, params) => provider.request({ method, params });
    const assertWallet = async () => {
      const [selected] = await read('eth_accounts', []);
      if (selected?.toLowerCase() !== from.toLowerCase() || await read('eth_chainId', []) !== mainnet.chainId) {
        throw new Error('Your wallet account or network changed. Review it and try again.');
      }
    };
    const response = await fetch('./pandalzero-contract.json');
    if (!response.ok) throw new Error('Could not load the contract verification data.');
    await response.json();
    const code = await read('eth_getCode', [collectionAddress, 'latest']);
    if (!code || code === '0x' || code === '0x0') throw new Error('No contract is deployed at this address.');
    const cost = unitPrice * BigInt(count);
    const transaction = { from, to: collectionAddress, data: methods['mint(uint256)'] + encodeUint(count), value: `0x${cost.toString(16)}` };
    await read('eth_estimateGas', [transaction]);
    await assertWallet();
    writeStatus(`Confirm the ${count} NFT mint for ${Number(cost) / 1e18} ETH in your wallet.`);
    const hash = await provider.request({ method: 'eth_sendTransaction', params: [transaction] });
    if (!isHash(hash)) throw new Error('The wallet did not return a valid transaction hash. Check wallet activity.');
    explorerLink.href = `${mainnet.blockExplorerUrls[0]}/tx/${hash}`;
    explorerLink.hidden = false;
    writeStatus('Transaction submitted. Waiting for confirmation…');
    const receipt = await getReceipt(mainnet, provider, hash);
    if (!receipt) writeStatus('Confirmation is pending. Follow the transaction on the explorer.');
    else if (receipt.status !== '0x1') writeStatus('The transaction reverted. See the explorer for details.');
    else writeStatus(`${count} ${count === 1 ? 'panda minted' : 'pandas minted'} on Robinhood Chain.`);
    await refresh();
  } catch (error) {
    writeStatus(walletError(error));
  } finally {
    busy = false;
    render();
  }
});

render();
void refresh();
