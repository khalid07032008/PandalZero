const API = "https://li.quest/v1/";
const ZERO_ID = 33002;
const NATIVE = "0x0000000000000000000000000000000000000000";
const BASE = { id: 8453, name: "Base", nativeToken: { address: NATIVE, symbol: "ETH", decimals: 18, name: "Ether" } };
const KALEIDO_CHAINS = new Set([8453, 42161, 1, 56, 10, 137, 43114]);
const EVM_ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const CHECK_KALEIDO = "Check the current quote and fees on Kaleido.";
const UNSIGNED = /^\d+$/;
const $ = (id) => document.getElementById(id);

const amount = $("amount");
const routeButton = $("route-button");
const picker = $("picker");
const search = $("picker-search");
const walletDialog = $("wallet-dialog");
const walletLabel = document.querySelector("[data-wallet-label]");
const providers = new Map();
let source = BASE;
let token = BASE.nativeToken;
let registry;
let registryRequest;
let selectedProvider;
let account;
let currentRequest;
let expiryTimer;
let pickerMode;
let pickerItems = [];
let pickerLoad = 0;

function showView() {
  const hash = location.hash.toLowerCase();
  if (["#about", "#quests", "#collection", "#top"].includes(hash)) {
    location.replace(`waitlist.html${location.search}${hash}`);
    return;
  }
  const view = hash === "#mint" ? "mint" : "swap";
  document.querySelectorAll("[data-view]").forEach((section) => {
    section.hidden = section.dataset.view !== view;
  });
  document.querySelectorAll("[data-nav]").forEach((link) => {
    if (link.dataset.nav === view) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  document.title = view === "mint" ? "PandalZero — Mint" : "PandalZero — Swap to ZRO";
}
window.addEventListener("hashchange", showView);
showView();

function status(message, kind = "neutral") {
  $("route-message").textContent = message;
  $("route-status").dataset.kind = kind;
}

function resetQuote(message = "Enter an amount to check for a route.") {
  currentRequest?.abort();
  currentRequest = null;
  clearTimeout(expiryTimer);
  routeButton.disabled = false;
  routeButton.textContent = "Check routes";
  $("receive").textContent = "—";
  $("quote-details").hidden = true;
  $("quote-details").replaceChildren();
  status(registry && !registry.zero ? CHECK_KALEIDO : message);
}

async function get(path, parameters = {}, signal) {
  const url = new URL(path, API);
  url.search = new URLSearchParams(parameters);
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(13000)]) : AbortSignal.timeout(13000)
  });
  if (!response.ok) throw Object.assign(new Error("LI.FI request failed"), { status: response.status });
  return response.json();
}

function validToken(asset) {
  return asset && typeof asset.symbol === "string" && EVM_ADDRESS.test(asset.address) &&
    Number.isInteger(asset.decimals) && asset.decimals >= 0 && asset.decimals <= 36;
}

function getRegistry() {
  if (registry) return Promise.resolve(registry);
  if (!registryRequest) {
    registryRequest = get("chains", { chainTypes: "EVM" }).then(({ chains }) => {
      if (!Array.isArray(chains)) throw new Error("Missing network registry");
      const evm = chains.filter((chain) => chain.chainType === "EVM" && Number.isSafeInteger(chain.id) &&
        typeof chain.name === "string" && validToken(chain.nativeToken));
      const zero = evm.find((chain) => chain.id === ZERO_ID && /^zero/i.test(chain.name) &&
        chain.nativeToken.symbol.toUpperCase() === "ZRO" && chain.nativeToken.address.toLowerCase() === NATIVE);
      registry = { sources: evm.filter((chain) => chain.id !== ZERO_ID && (zero || KALEIDO_CHAINS.has(chain.id))), zero };
      return registry;
    }).finally(() => { registryRequest = null; });
  }
  return registryRequest;
}

async function getTokens(chain) {
  const response = await get("tokens", { chains: chain.id, chainTypes: "EVM" });
  const tokens = response.tokens?.[chain.id];
  if (!Array.isArray(tokens)) throw new Error("Missing token list");
  const distinct = new Map([[chain.nativeToken.address.toLowerCase(), chain.nativeToken]]);
  tokens.filter(validToken).forEach((asset) => {
    const address = asset.address.toLowerCase();
    if (!distinct.has(address)) distinct.set(address, asset);
  });
  return [...distinct.values()];
}

function badge(symbol) {
  return symbol === "ETH" ? "♦" : [...symbol][0]?.toUpperCase() || "•";
}

function syncSelection() {
  $("source-chain-name").textContent = source.name;
  $("source-chain-icon").textContent = badge(source.name);
  $("token-name").textContent = token.symbol.slice(0, 12);
  $("token-icon").textContent = badge(token.symbol);
}

function renderOptions() {
  const query = search.value.trim().toLowerCase();
  const matches = pickerItems.filter((entry) =>
    [entry.name, entry.symbol, entry.address].some((value) => String(value ?? "").toLowerCase().includes(query)));
  const fragment = document.createDocumentFragment();
  for (const entry of matches.slice(0, 100)) {
    const name = entry.symbol ?? entry.name;
    const option = document.createElement("button");
    option.type = "button";
    option.className = "picker-option";
    const icon = document.createElement("span");
    icon.className = "coin";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = badge(name);
    const label = document.createElement("span");
    label.textContent = name;
    if (entry.symbol && entry.name && entry.name !== name) {
      const secondary = document.createElement("small");
      const address = entry.address.toLowerCase();
      const isNative = address === source.nativeToken.address.toLowerCase();
      secondary.textContent = isNative ? `${entry.name} · Native` : `${entry.name} · ${entry.address.slice(0, 6)}…${entry.address.slice(-4)}`;
      label.append(secondary);
    }
    option.append(icon, label);
    option.addEventListener("click", () => {
      if (pickerMode === "chain") {
        source = entry;
        token = source.nativeToken;
      } else {
        token = entry;
      }
      syncSelection();
      resetQuote();
      picker.close();
    });
    fragment.append(option);
  }
  $("picker-list").replaceChildren(fragment);
  $("picker-status").textContent = !matches.length ? "No results." :
    matches.length > 100 ? "Search by name, symbol or contract to narrow the results." : "";
}

async function openPicker(mode) {
  const load = ++pickerLoad;
  pickerMode = mode;
  pickerItems = [];
  $("picker-list").replaceChildren();
  $("picker-title").textContent = mode === "chain" ? "Select a network" : `Select a token on ${source.name}`;
  search.placeholder = mode === "chain" ? "Search networks" : "Search tokens or paste a contract";
  search.disabled = true;
  search.value = "";
  $("picker-status").textContent = "Loading…";
  picker.showModal();
  try {
    const results = mode === "chain" ? (await getRegistry()).sources : await getTokens(source);
    if (load !== pickerLoad || !picker.open) return;
    pickerItems = results;
    renderOptions();
  } catch {
    if (load !== pickerLoad || !picker.open) return;
    $("picker-status").textContent = "The list could not load. Close and try again.";
  } finally {
    if (load === pickerLoad && picker.open) {
      search.disabled = false;
      if (picker.contains(document.activeElement)) search.focus();
    }
  }
}

$("choose-chain").addEventListener("click", () => openPicker("chain"));
$("choose-token").addEventListener("click", () => openPicker("token"));
search.addEventListener("input", renderOptions);
amount.addEventListener("input", () => resetQuote());
$("route-info").addEventListener("click", () => $("info-dialog").showModal());
document.querySelectorAll(".close-modal").forEach((button) => {
  button.addEventListener("click", () => button.closest("dialog").close());
});

function displayAccount(value) {
  account = EVM_ADDRESS.test(value ?? "") && value.toLowerCase() !== NATIVE ? value : undefined;
  walletLabel.textContent = account ? `${account.slice(0, 6)}…${account.slice(-4)}` : "Connect wallet";
  $("disconnect-wallet").hidden = !account;
  resetQuote();
}

function onAccountsChange(accounts) {
  displayAccount(Array.isArray(accounts) ? accounts[0] : undefined);
}

async function connect(provider) {
  $("wallet-message").textContent = "Open your wallet to approve the connection.";
  const options = [...$("wallet-options").querySelectorAll("button")];
  options.forEach((button) => { button.disabled = true; });
  try {
    const accounts = await provider.request({ method: "eth_requestAccounts" });
    if (!Array.isArray(accounts) || !EVM_ADDRESS.test(accounts[0] ?? "") || accounts[0].toLowerCase() === NATIVE) {
      throw new Error("No wallet account returned");
    }
    selectedProvider?.removeListener?.("accountsChanged", onAccountsChange);
    selectedProvider = provider;
    selectedProvider.on?.("accountsChanged", onAccountsChange);
    displayAccount(accounts[0]);
    walletDialog.close();
  } catch {
    $("wallet-message").textContent = "Wallet connection was canceled or unavailable. Try again from your wallet.";
  } finally {
    options.forEach((button) => { button.disabled = false; });
  }
}

function drawWallets() {
  const list = $("wallet-options");
  list.replaceChildren();
  $("wallet-message").textContent = account ? "Your wallet is connected for quotes." :
    "Your public wallet address is shared with LI.FI when you request a quote.";
  if (account) return;
  const choices = [...providers.values()];
  if (choices.length === 0 && typeof window.ethereum?.request === "function") {
    choices.push({ provider: window.ethereum, name: "Browser wallet" });
  }
  if (!choices.length) {
    $("wallet-message").textContent = "No browser wallet found. Open this page in an EVM wallet browser to request a quote.";
    return;
  }
  for (const { provider, name } of choices) {
    const button = document.createElement("button");
    button.className = "picker-option";
    button.type = "button";
    button.textContent = name;
    button.addEventListener("click", () => connect(provider));
    list.append(button);
  }
}

window.addEventListener("eip6963:announceProvider", ({ detail }) => {
  const { info, provider } = detail ?? {};
  if (typeof info?.uuid !== "string" || typeof info.name !== "string" || typeof provider?.request !== "function") return;
  providers.set(info.uuid, { provider, name: info.name.slice(0, 60) });
  if (walletDialog.open && !account && !$("wallet-options").querySelector(":disabled")) drawWallets();
});
window.dispatchEvent(new Event("eip6963:requestProvider"));

function openWallet() {
  drawWallets();
  walletDialog.showModal();
}
document.querySelector("[data-wallet]").addEventListener("click", openWallet);
$("disconnect-wallet").addEventListener("click", () => {
  selectedProvider?.removeListener?.("accountsChanged", onAccountsChange);
  selectedProvider = undefined;
  displayAccount(undefined);
  walletDialog.close();
});

function toUnits(input, decimals) {
  const normalized = input.trim().replace(",", ".");
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return;
  const [whole, fraction = ""] = normalized.split(".");
  if (fraction.length > decimals) return;
  const units = BigInt((whole || "0") + fraction.padEnd(decimals, "0"));
  if (units > 0n && units < 2n ** 256n) return units.toString();
}

function formatUnits(units, decimals) {
  const digits = units.padStart(decimals + 1, "0");
  if (decimals === 0) return digits;
  const whole = digits.slice(0, -decimals);
  const fractional = digits.slice(-decimals).replace(/0+$/, "");
  if (!fractional) return whole;
  if (whole === "0" && /^0{6}/.test(fractional)) return "<0.000001";
  return `${whole}.${fractional.slice(0, 6)}`;
}

function verifyQuote(quote, target, fromAmount, quoteAccount) {
  const { action, estimate } = quote;
  if (action?.toChainId !== ZERO_ID || action.fromChainId !== source.id ||
      action.fromAmount !== fromAmount || action.fromAddress?.toLowerCase() !== quoteAccount.toLowerCase() ||
      action.toAddress?.toLowerCase() !== quoteAccount.toLowerCase() ||
      action.fromToken?.address?.toLowerCase() !== token.address.toLowerCase() ||
      action.toToken?.address?.toLowerCase() !== target.nativeToken.address.toLowerCase() ||
      action.toToken.decimals !== target.nativeToken.decimals || action.toToken.symbol?.toUpperCase() !== "ZRO" ||
      typeof estimate?.toAmount !== "string" || !UNSIGNED.test(estimate.toAmount) ||
      typeof estimate.toAmountMin !== "string" || !UNSIGNED.test(estimate.toAmountMin) ||
      BigInt(estimate.toAmountMin) <= 0n || BigInt(estimate.toAmountMin) > BigInt(estimate.toAmount)) {
    throw new Error("Invalid quote");
  }
  return estimate;
}

function showQuote(quote, target, fromAmount, quoteAccount) {
  const estimate = verifyQuote(quote, target, fromAmount, quoteAccount);
  const decimals = target.nativeToken.decimals;
  const details = $("quote-details");
  $("receive").textContent = formatUnits(estimate.toAmount, decimals);
  const list = document.createElement("dl");
  const routeName = typeof quote.toolDetails?.name === "string" ? quote.toolDetails.name.slice(0, 50) : "LI.FI";
  for (const [label, value] of [["Minimum received", `${formatUnits(estimate.toAmountMin, decimals)} ZRO`], ["Route provider", routeName]]) {
    const row = document.createElement("div");
    const term = document.createElement("dt");
    const definition = document.createElement("dd");
    term.textContent = label;
    definition.textContent = value;
    row.append(term, definition);
    list.append(row);
  }
  const jumper = new URL("https://jumper.xyz/");
  jumper.search = new URLSearchParams({
    fromChain: String(source.id), fromToken: token.address, toChain: String(ZERO_ID),
    toToken: target.nativeToken.address, fromAmount: amount.value.trim().replace(",", ".")
  });
  const link = document.createElement("a");
  link.className = "outline-button";
  link.href = jumper.href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = "Review on Jumper";
  details.replaceChildren(list, link);
  details.hidden = false;
  status("Route found. Jumper refreshes the quote and shows fees before you sign.", "success");
  expiryTimer = setTimeout(() => resetQuote("Quote expired. Check routes again."), 30000);
}

function openKaleido() {
  status(CHECK_KALEIDO);
  $("bridge-selection").textContent = `You selected ${amount.value.trim().replace(",", ".")} ${token.symbol} on ${source.name} → ZRO on Zero.`;
  $("bridge-dialog").showModal();
}

$("swap-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  resetQuote();
  const request = new AbortController();
  const fromAmount = toUnits(amount.value, token.decimals);
  if (!fromAmount) {
    status(`Enter a positive amount with up to ${token.decimals} decimal places.`, "warning");
    amount.focus();
    return;
  }
  currentRequest = request;
  routeButton.disabled = true;
  routeButton.textContent = "Checking…";
  status("Checking Zero network availability…");
  try {
    const { zero, sources } = await getRegistry();
    if (request.signal.aborted) return;
    if (!zero) {
      openKaleido();
      return;
    }
    if (!sources.some((chain) => chain.id === source.id)) {
      status("Choose a supported source network.", "warning");
      return;
    }
    if (!account) {
      status("Connect a wallet to continue.");
      openWallet();
      return;
    }
    const quoteAccount = account;
    status("Looking for a route to ZRO on Zero…");
    const quote = await get("quote", {
      fromChain: source.id, toChain: ZERO_ID, fromToken: token.address, toToken: zero.nativeToken.address,
      fromAddress: quoteAccount, toAddress: quoteAccount, fromAmount, slippage: "0.005"
    }, request.signal);
    if (!request.signal.aborted) showQuote(quote, zero, fromAmount, quoteAccount);
  } catch (error) {
    if (!request.signal.aborted) {
      if (KALEIDO_CHAINS.has(source.id)) openKaleido();
      else status(error.status === 404 ? "No route found for this token and amount." : "A route could not be verified. Try again later.", "warning");
    }
  } finally {
    if (currentRequest === request) {
      currentRequest = null;
      routeButton.disabled = false;
      routeButton.textContent = "Check routes";
    }
  }
});

getRegistry().then(({ zero }) => {
  if (!zero && !currentRequest && !$("amount").matches(":focus")) status(CHECK_KALEIDO);
}).catch(() => {});
