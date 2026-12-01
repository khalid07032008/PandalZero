import { mainnet, treasury } from './config.js';
import { ethereum, getReceipt, isAddress, isHash, rpc, switchNetwork, walletError } from './wallet.js';

const byId = (id) => document.getElementById(id);
const network = byId('network');
const button = byId('deploy');
const status = byId('deploy-status');
const txLink = byId('deployment-tx');
const contractLink = byId('deployed-contract');
const address = byId('address');
const copy = byId('copy-address');
const records = new Map();
let busy = false;

function selectedChain() { return mainnet; }

function getRecord(chain) {
  if (records.has(chain.chainId)) return records.get(chain.chainId);
  try {
    const saved = JSON.parse(localStorage.getItem(`panda-eth-deploy-${chain.chainId}`));
    if (saved && isHash(saved.hash)) return saved;
  } catch { /* Wallet activity remains available when storage is disabled. */ }
  return null;
}

function saveRecord(chain, record) {
  records.set(chain.chainId, record);
  try { localStorage.setItem(`panda-eth-deploy-${chain.chainId}`, JSON.stringify(record)); } catch { /* The session record is still kept. */ }
}

function render() {
  const chain = selectedChain();
  const saved = getRecord(chain);
  const completed = isAddress(saved?.address);
  network.disabled = busy;
  button.disabled = busy;
  button.textContent = completed ? 'Deploy new contract' : saved?.hash ? 'Check deployment' : `Deploy on ${chain === mainnet ? 'mainnet' : 'testnet'}`;
  txLink.hidden = !saved?.hash;
  if (saved?.hash) txLink.href = `${chain.blockExplorerUrls[0]}/tx/${saved.hash}`;
  contractLink.hidden = !completed;
  address.hidden = !completed;
  copy.hidden = !completed;
  if (completed) {
    contractLink.href = `${chain.blockExplorerUrls[0]}/address/${saved.address}`;
    address.textContent = saved.address;
  }
}

async function confirmDeployment(chain, wallet, hash, expectedCode) {
  const receipt = await getReceipt(chain, wallet, hash);
  if (!receipt) {
    status.textContent = 'Confirmation is pending. Follow the transaction on the explorer.';
    return;
  }
  if (receipt.status !== '0x1' || !isAddress(receipt.contractAddress)) {
    saveRecord(chain, null);
    throw new Error('Deployment reverted. See your wallet activity for the transaction details.');
  }
  let deployedCode;
  try {
    deployedCode = await rpc(chain, 'eth_getCode', [receipt.contractAddress, 'latest']);
  } catch (error) {
    if (!wallet || await wallet.request({ method: 'eth_chainId' }) !== chain.chainId) throw error;
    deployedCode = await wallet.request({ method: 'eth_getCode', params: [receipt.contractAddress, 'latest'] });
  }
  if (deployedCode?.toLowerCase() !== expectedCode.toLowerCase()) throw new Error('Could not match the deployed bytecode. Follow the transaction on the explorer before retrying.');
  saveRecord(chain, { hash, address: receipt.contractAddress });
  localStorage.setItem('pandalzero-eth-contract', receipt.contractAddress);
  localStorage.setItem('pandalzero-paid-mainnet', receipt.contractAddress);
  status.textContent = `Deployment confirmed on ${chain.chainName}.`;
}

network.addEventListener('change', () => {
  status.textContent = 'Your wallet shows the deployment gas before you sign.';
  render();
});

copy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(address.textContent);
    status.textContent = 'Contract address copied.';
  } catch {
    status.textContent = 'Select and copy the contract address above.';
  }
});

button.addEventListener('click', async () => {
  if (busy) return;
  const chain = selectedChain();
  const saved = getRecord(chain);
  busy = true;
  render();
  try {
    const response = await fetch('./pandalzero-contract.json');
    if (!response.ok) throw new Error('Could not load the compiled contract.');
    const contract = await response.json();
    if (!/^0x[0-9a-f]{100,}$/i.test(contract.bytecode) || !/^0x[0-9a-f]{100,}$/i.test(contract.runtimeBytecode)) throw new Error('The contract artifact is invalid.');
    if (saved?.hash && !isAddress(saved.address)) {
      status.textContent = 'Checking deployment confirmation…';
      await confirmDeployment(chain, window.ethereum, saved.hash, contract.runtimeBytecode);
      return;
    }
    const wallet = ethereum();
    const [from] = await wallet.request({ method: 'eth_requestAccounts' });
    if (!isAddress(from)) throw new Error('Select an account in your wallet.');
    if (from.toLowerCase() !== treasury.toLowerCase()) throw new Error(`Connect the configured owner wallet ${treasury}.`);
    await switchNetwork(wallet, chain);
    const transaction = { from, data: contract.bytecode, value: '0x0' };
    await wallet.request({ method: 'eth_estimateGas', params: [transaction] });
    const [current] = await wallet.request({ method: 'eth_accounts' });
    if (current?.toLowerCase() !== from.toLowerCase() || await wallet.request({ method: 'eth_chainId' }) !== chain.chainId) {
      throw new Error('Your wallet account or network changed. Review it and try again.');
    }
    status.textContent = `Confirm contract deployment on ${chain.chainName} in your wallet.`;
    const hash = await wallet.request({ method: 'eth_sendTransaction', params: [transaction] });
    if (!isHash(hash)) throw new Error('The wallet did not return a valid transaction hash. Check wallet activity.');
    saveRecord(chain, { hash });
    render();
    status.textContent = 'Deployment submitted. Waiting for confirmation…';
    await confirmDeployment(chain, wallet, hash, contract.runtimeBytecode);
  } catch (error) {
    status.textContent = walletError(error);
  } finally {
    busy = false;
    render();
  }
});

render();
