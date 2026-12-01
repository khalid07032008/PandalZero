{
  const payPanel = $("live-checkout");
  const payForm = $("checkout-form");
  const chainField = $("checkout-chain");
  const networkGrid = $("checkout-network-grid");
  const tokenField = $("checkout-token");
  const amountField = $("checkout-amount");
  const maxButton = $("checkout-max");
  const switchButton = $("checkout-switch-network");
  const quoteButton = $("checkout-quote");
  const payButton = $("checkout-pay");
  const retryButton = $("checkout-retry");
  const recoveryReference = $("checkout-reference");
  const recoveryHash = $("checkout-hash");
  const storageKey = "pandalzero-payment";
  const hashPattern = /^0x[\da-f]{64}$/i;
  const quoteReferencePattern = /^[\da-f-]{36}$/i;
  const nativeAsset = "0x0000000000000000000000000000000000000000";
  const hexQuantity = /^0x[\da-f]{1,64}$/i;
  const baseSettlement = { chain: 8453, network: "Base", currency: "USDC", decimals: 6 };
  let config;
  let tokenLoad = 0;
  let quoteVersion = 0;
  let order;
  let registeringApproval;
  let pendingPayment;
  let timer;
  let verifying = false;
  let activeWalletAddress;
  let sourceBalance;
  let balanceVersion = 0;
  let calculatingMax = false;
  let switchingNetwork = false;
  let openingCheckout = false;

  function showPaymentStatus(message) {
    $("checkout-status").textContent = message;
  }

  async function callCheckout(path, body) {
    const options = body ? {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
    } : {};
    const response = await fetch("/api/zero/" + path, { ...options, signal: AbortSignal.timeout(30000) });
    const result = await response.json();
    if (!response.ok) throw Object.assign(new Error(result.error || "Checkout is temporarily unavailable."), { status: response.status });
    return result;
  }

  function formatUnits(value, decimals) {
    const scale = 10n ** BigInt(decimals);
    const units = BigInt(value);
    const whole = (units / scale).toLocaleString("en-US");
    const fraction = decimals === 0 ? "" : (units % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
    return whole + (fraction ? "." + fraction : "");
  }

  function formatSettlement(units, route) {
    return formatUnits(units, route.decimals) + " " + route.currency + " on " + route.network;
  }

  async function refreshMarketRate() {
    const label = $("checkout-live-rate");
    try {
      const { pointsPerEth } = await callCheckout("rate");
      const rounded = (BigInt(pointsPerEth) + 500000n) / 1000000n;
      const whole = (rounded / 100n).toLocaleString("en-US");
      const fraction = (rounded % 100n).toString().padStart(2, "0");
      label.textContent = "1 ETH ≈ " + whole + "." + fraction + " ZERO at the live ZRO price.";
    } catch {
      label.textContent = "Live ZRO price is temporarily unavailable.";
    }
  }

  function showBalance(balance) {
    const box = $("checkout-balance");
    box.hidden = balance === undefined;
    box.textContent = balance === undefined ? "" : "Your balance: " + formatUnits(balance, 8) + " Zero";
  }

  async function refreshBalance(payer) {
    showBalance(undefined);
    if (!payer) return;
    try {
      const data = await callCheckout("balance?payer=" + encodeURIComponent(payer));
      if (browserWallet?.address.toLowerCase() === payer) showBalance(data.balance);
    } catch {
      // The checkout status is reserved for payment and verification progress.
    }
  }

  function clearQuote() {
    quoteVersion++;
    order = undefined;
    $("checkout-points").textContent = "—";
    $("checkout-quote-summary").hidden = true;
    quoteButton.hidden = false;
    payButton.hidden = true;
  }

  function showOrder() {
    $("checkout-points").textContent = formatUnits(order.points, 8);
    const asset = tokenField.selectedOptions[0];
    const summary = $("checkout-quote-summary");
    summary.textContent = "You send " + formatUnits(order.input, Number(asset.dataset.decimals)) + " " + asset.textContent +
      " on " + selectedChainName() + ". Network fees apply. You receive site points after the payment confirms.";
    summary.hidden = false;
    recoveryReference.value = order.id;
    quoteButton.hidden = true;
    payButton.hidden = false;
  }

  function updateMaxButton() {
    maxButton.disabled = calculatingMax || !sourceBalance?.units || Boolean(pendingPayment);
  }

  function selectedChainName() {
    return chainField.selectedOptions[0]?.textContent || "the selected network";
  }

  switchButton.addEventListener("click", async () => {
    const session = browserWallet;
    const chain = Number(chainField.value);
    const chainName = selectedChainName();
    if (!session || !Number.isSafeInteger(chain) || chain <= 0 || switchingNetwork) return;
    const { provider } = session;
    const chainId = "0x" + chain.toString(16);
    const switchRequest = { method: "wallet_switchEthereumChain", params: [{ chainId }] };
    switchingNetwork = true;
    switchButton.disabled = true;
    try {
      try {
        await provider.request(switchRequest);
      } catch (error) {
        const code = Number(error?.data?.originalError?.code ?? error?.code);
        const network = config?.sourceNetworks?.find((entry) => entry.id === chain);
        if (code !== 4902 || !network) throw error;
        await provider.request({
          method: "wallet_addEthereumChain",
          params: [{ chainName: network.name, chainId, rpcUrls: [network.rpcUrl],
            nativeCurrency: { name: network.symbol === "ETH" ? "Ether" : network.symbol, symbol: network.symbol, decimals: 18 } }]
        });
        if (browserWallet !== session || Number(chainField.value) !== chain) return;
        const current = await provider.request({ method: "eth_chainId" });
        if (!hexQuantity.test(current) || BigInt(current) !== BigInt(chain)) await provider.request(switchRequest);
      }
      if (browserWallet !== session || Number(chainField.value) !== chain) return;
      await refreshSourceBalance();
      showPaymentStatus(switchButton.hidden ? chainName + " selected in your wallet." :
        "Switch to " + chainName + " in your wallet to continue.");
    } catch (error) {
      if (browserWallet !== session || Number(chainField.value) !== chain) return;
      const code = Number(error?.data?.originalError?.code ?? error?.code);
      showPaymentStatus(code === 4001 ? "Network switch canceled." :
        "Select " + chainName + " in your wallet, then return to the checkout.");
    } finally {
      switchingNetwork = false;
      switchButton.disabled = false;
    }
  });

  async function refreshSourceBalance() {
    const version = ++balanceVersion;
    const box = $("checkout-source-balance");
    const session = browserWallet;
    const asset = tokenField.selectedOptions[0];
    sourceBalance = undefined;
    updateMaxButton();
    switchButton.hidden = true;
    box.textContent = "Balance —";
    if (!session || !asset) return;
    try {
      const chain = Number(chainField.value);
      const { provider, address } = session;
      const current = await provider.request({ method: "eth_chainId" });
      if (version !== balanceVersion) return;
      if (!hexQuantity.test(current) || BigInt(current) !== BigInt(chain)) {
        box.textContent = "Balance — · wallet on another network";
        switchButton.textContent = "Switch to " + selectedChainName();
        switchButton.hidden = false;
        return;
      }
      const token = asset.value.toLowerCase();
      const decoded = token === nativeAsset ?
        await provider.request({ method: "eth_getBalance", params: [address, "latest"] }) :
        await provider.request({ method: "eth_call", params: [{
          to: token, data: "0x70a08231" + address.slice(2).toLowerCase().padStart(64, "0")
        }, "latest"] });
      if (version !== balanceVersion) return;
      if (!hexQuantity.test(decoded)) throw new Error("Invalid wallet balance");
      const units = BigInt(decoded);
      const decimals = Number(asset.dataset.decimals);
      sourceBalance = { units, decimals, chain, token, session };
      box.textContent = "Balance " + formatUnits(units, decimals) + " " + asset.textContent;
      updateMaxButton();
    } catch {
      if (version === balanceVersion) box.textContent = "Balance unavailable";
    }
  }

  async function requestQuote(session, chain, token, value) {
    const plan = await callCheckout("quote", { payer: session.address, chain, token, amount: value });
    if (plan.settlement?.chain !== baseSettlement.chain || plan.settlement.currency !== baseSettlement.currency) {
      throw new Error("A USDC quote on Base is unavailable. Get a fresh quote to continue.");
    }
    if (plan.pricing !== "zro") throw new Error("A live ZRO quote is unavailable. Get a fresh quote to continue.");
    return plan;
  }

  function inputUnits(units, decimals) {
    return formatUnits(units, decimals).replaceAll(",", "");
  }

  maxButton.addEventListener("click", async () => {
    const balance = sourceBalance;
    if (!balance?.units || calculatingMax || pendingPayment) return;
    const { units, decimals, chain, token, session } = balance;
    const original = amountField.value;
    let usable = units;
    calculatingMax = true;
    updateMaxButton();
    try {
      if (token === nativeAsset) {
        showPaymentStatus("Estimating the amount available after network fees…");
        const probe = units * 9n / 10n;
        if (!probe) throw new Error("Not enough balance");
        const plan = await requestQuote(session, chain, token, inputUnits(probe, decimals));
        if (balance !== sourceBalance || original !== amountField.value) return;
        const { provider } = session;
        const [gas, price] = await Promise.all([
          provider.request({ method: "eth_estimateGas", params: [plan.tx] }),
          provider.request({ method: "eth_gasPrice" })
        ]);
        if (!hexQuantity.test(gas) || !hexQuantity.test(price)) throw new Error("Unknown network fee");
        const extraValue = BigInt(plan.tx.value) - probe;
        const reserve = BigInt(gas) * BigInt(price) * 2n + (extraValue > 0n ? extraValue : 0n);
        usable = units - reserve;
        if (usable <= 0n) throw new Error("Not enough balance for fees");
      }
      if (balance !== sourceBalance || original !== amountField.value) return;
      amountField.value = inputUnits(usable, decimals);
      clearQuote();
      showPaymentStatus(token === nativeAsset ?
        "Estimated MAX leaves room for fees. Get a fresh quote before paying." : "Wallet balance entered. Get a quote to continue.");
    } catch {
      if (balance === sourceBalance && original === amountField.value) {
        showPaymentStatus("Could not calculate MAX. Enter an amount and leave room for network fees.");
      }
    } finally {
      calculatingMax = false;
      updateMaxButton();
    }
  });

  function replaceOptions(field, values) {
    const options = values.map(({ value, name, decimals }) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = name;
      if (decimals !== undefined) option.dataset.decimals = decimals;
      return option;
    });
    field.replaceChildren(...options);
  }

  async function loadTokens() {
    clearQuote();
    markNetworkTiles(networkGrid, chainField.value);
    const load = ++tokenLoad;
    quoteButton.disabled = true;
    retryButton.hidden = true;
    replaceOptions(tokenField, []);
    void refreshSourceBalance();
    try {
      const assets = await callCheckout("tokens?chain=" + encodeURIComponent(chainField.value));
      if (load !== tokenLoad) return;
      replaceOptions(tokenField, assets.map((asset) => ({ value: asset.address, name: asset.symbol, decimals: asset.decimals })));
      if (Number(chainField.value) === config.chain) {
        const option = [...tokenField.options].find((candidate) => candidate.value.toLowerCase() === config.token);
        if (option) tokenField.value = option.value;
      } else {
        const native = assets.find((asset) => asset.address.toLowerCase() === nativeAsset);
        if (native) tokenField.value = native.address;
      }
      showPaymentStatus(browserWallet ? "Enter an amount to get a quote." : "Connect your wallet to get a quote.");
    } catch (error) {
      if (load === tokenLoad) {
        showPaymentStatus(error.message);
        retryButton.hidden = false;
      }
    } finally {
      if (load === tokenLoad) {
        quoteButton.disabled = !tokenField.value || Boolean(pendingPayment);
        void refreshSourceBalance();
      }
    }
  }

  function syncWallet() {
    payPanel.hidden = false;
    if (!config) return;
    quoteButton.textContent = browserWallet ? "Get quote" : "Connect Wallet";
    const payer = browserWallet?.address.toLowerCase();
    if (payer !== activeWalletAddress) {
      activeWalletAddress = payer;
      clearQuote();
      void refreshBalance(payer);
      void refreshSourceBalance();
      if (!pendingPayment) showPaymentStatus(payer ? "Enter an amount to get a quote." : "Connect a browser wallet to request a quote.");
    }
  }

  chainField.addEventListener("change", loadTokens);
  tokenField.addEventListener("change", () => {
    clearQuote();
    void refreshSourceBalance();
  });
  amountField.addEventListener("input", () => {
    if (order) showPaymentStatus("Get a new quote for this amount.");
    clearQuote();
  });
  window.addEventListener("pandalzero:wallet-change", syncWallet);
  window.addEventListener("pandalzero:network-change", refreshSourceBalance);

  payForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!config || pendingPayment || payButton.disabled || !tokenField.value) return;
    clearQuote();
    if (!browserWallet) {
      walletButton.click();
      return;
    }
    const version = quoteVersion;
    quoteButton.disabled = true;
    showPaymentStatus("Checking routes…");
    try {
      const result = await requestQuote(browserWallet, Number(chainField.value), tokenField.value, amountField.value);
      if (version !== quoteVersion) return;
      order = result;
      showOrder();
      showPaymentStatus("Select Swap, then review the payment in your wallet.");
    } catch (error) {
      if (version === quoteVersion) showPaymentStatus(error.message);
    } finally {
      quoteButton.disabled = !tokenField.value || Boolean(pendingPayment);
    }
  });

  async function assertWallet(plan, walletSession) {
    const { provider } = walletSession;
    const [accounts, chain] = await Promise.all([
      provider.request({ method: "eth_accounts" }), provider.request({ method: "eth_chainId" })
    ]);
    if (browserWallet !== walletSession || readWalletAddress(accounts)?.toLowerCase() !== plan.payer) {
      throw new Error("Reconnect the wallet that requested this quote.");
    }
    if (!/^0x[\da-f]+$/i.test(chain) || BigInt(chain) !== BigInt(plan.chain)) {
      void refreshSourceBalance();
      throw new Error("Switch to " + selectedChainName() + " in your wallet before paying.");
    }
    if (order !== plan || Date.now() >= plan.expires) throw new Error("Get a fresh quote before sending.");
  }

  async function checkTransaction(plan, walletSession, transaction) {
    try {
      const gas = await walletSession.provider.request({ method: "eth_estimateGas", params: [transaction] });
      if (!hexQuantity.test(gas) || BigInt(gas) <= 0n) throw Error();
    } catch (error) {
      const message = String(error?.message ?? "");
      throw new Error(/insufficient funds|gas required exceeds allowance/i.test(message) ?
        "Your wallet needs enough of the network's gas token for this transaction." :
        "The wallet could not simulate this transaction. Check your balance or get a fresh quote.");
    }
    await assertWallet(plan, walletSession);
  }

  async function ensureAllowance(plan, walletSession) {
    if (!plan.spender) return true;
    const { provider } = walletSession;
    const key = [plan.chain, plan.payer, plan.token, plan.spender.toLowerCase()].join(":");
    if (registeringApproval?.key === key) {
      const receipt = await provider.request({ method: "eth_getTransactionReceipt", params: [registeringApproval.hash] });
      if (!receipt) {
        showPaymentStatus("Token approval is pending. Try Pay again after it confirms.");
        return false;
      }
      registeringApproval = undefined;
      if (receipt.status !== "0x1") throw new Error("Token approval failed. Check your wallet and try again.");
    }
    const toWord = (value) => value.slice(2).toLowerCase().padStart(64, "0");
    const allowance = await provider.request({ method: "eth_call", params: [{
      to: plan.token,
      data: "0xdd62ed3e" + toWord(plan.payer) + toWord(plan.spender)
    }, "latest"] });
    if (!/^0x[\da-f]{64}$/i.test(allowance)) throw new Error("Could not verify the token allowance.");
    if (BigInt(allowance) >= BigInt(plan.input)) return true;
    await assertWallet(plan, walletSession);
    const allowanceAmount = BigInt(allowance) === 0n ? BigInt(plan.input) : 0n;
    const approval = {
      from: plan.payer, to: plan.token, value: "0x0",
      data: "0x095ea7b3" + toWord(plan.spender) + allowanceAmount.toString(16).padStart(64, "0")
    };
    await checkTransaction(plan, walletSession, approval);
    showPaymentStatus(allowanceAmount === 0n ? "Confirm the allowance reset in your wallet." : "Approve the quoted token amount in your wallet.");
    const txHash = await provider.request({ method: "eth_sendTransaction", params: [approval] });
    if (!hashPattern.test(txHash)) throw new Error("Check your wallet activity before retrying the approval.");
    registeringApproval = { key, hash: txHash };
    showPaymentStatus("Approval submitted. Select Pay again after it confirms, or get a fresh quote if this one expires.");
    return false;
  }

  payButton.addEventListener("click", async () => {
    const plan = order;
    const session = browserWallet;
    if (!plan || !session || pendingPayment) return;
    payButton.disabled = true;
    quoteButton.disabled = true;
    let awaitingWallet = false;
    try {
      await assertWallet(plan, session);
      if (!await ensureAllowance(plan, session)) return;
      await assertWallet(plan, session);
      showPaymentStatus("Checking the transaction with your wallet…");
      await checkTransaction(plan, session, plan.tx);
      saveTracking({ id: plan.id });
      showPaymentStatus("Check the payment details and confirm the real payment in your wallet.");
      awaitingWallet = true;
      const txHash = await session.provider.request({ method: "eth_sendTransaction", params: [plan.tx] });
      if (!hashPattern.test(txHash)) throw Error();
      track({ id: plan.id, txHash });
    } catch (error) {
      if (!awaitingWallet && Date.now() >= plan.expires) clearQuote();
      if (awaitingWallet && Number(error?.code) === 4001) {
        saveTracking();
        showPaymentStatus("Payment canceled in your wallet.");
      } else {
        showPaymentStatus(awaitingWallet ? "Payment confirmation was not received. Check your wallet activity before trying again." : error.message);
      }
    } finally {
      payButton.disabled = false;
      quoteButton.disabled = Boolean(pendingPayment) || !tokenField.value;
    }
  });

  function saveTracking(value) {
    const saved = value ? JSON.stringify(value) : null;
    try {
      if (saved) localStorage.setItem(storageKey, saved);
      else localStorage.removeItem(storageKey);
    } catch {
      try {
        if (saved) sessionStorage.setItem(storageKey, saved);
        else sessionStorage.removeItem(storageKey);
      } catch {}
      return;
    }
    try { sessionStorage.removeItem(storageKey); } catch {}
  }

  function restoreTracking() {
    for (const name of ["localStorage", "sessionStorage"]) {
      try {
        const saved = JSON.parse(window[name].getItem(storageKey) || "null");
        if (!quoteReferencePattern.test(saved?.id)) continue;
        if (hashPattern.test(saved.txHash)) track(saved);
        else {
          recoveryReference.value = saved.id;
          recoveryReference.closest("details").open = true;
          showPaymentStatus("If your wallet sent the payment, paste its transaction hash to check it.");
        }
        return;
      } catch {}
    }
  }

  function track(payment) {
    pendingPayment = payment;
    recoveryReference.value = payment.id;
    recoveryHash.value = payment.txHash;
    recoveryHash.closest("details").open = true;
    quoteButton.disabled = true;
    updateMaxButton();
    clearQuote();
    saveTracking(payment);
    void verifyPayment();
  }

  function endTracking(keepReference = false) {
    const reference = pendingPayment?.id;
    pendingPayment = undefined;
    saveTracking(keepReference && reference ? { id: reference } : undefined);
    quoteButton.disabled = !tokenField.value;
    void refreshSourceBalance();
  }

  async function verifyPayment() {
    if (verifying || !pendingPayment) return;
    clearTimeout(timer);
    verifying = true;
    showPaymentStatus("Checking the payment. Points are credited after the network finalizes it.");
    try {
      const result = await callCheckout("verify", pendingPayment);
      if (result.status === "pending") {
        showPaymentStatus("Payment is pending. Checking again automatically.");
        timer = setTimeout(verifyPayment, 20000);
        return;
      }
      showPaymentStatus(formatSettlement(result.received, result.settlement ?? baseSettlement) +
        " received. " + formatUnits(result.points, 8) + " Zero points credited.");
      if (browserWallet?.address.toLowerCase() === result.payer) showBalance(result.balance);
      endTracking();
    } catch (error) {
      const retry = !error.status || error.status >= 500 || error.status === 429;
      showPaymentStatus(retry ? "Payment verification is temporarily unavailable. Checking again automatically." : error.message);
      if (retry) timer = setTimeout(verifyPayment, 20000);
      else endTracking(true);
    } finally {
      verifying = false;
    }
  }

  $("checkout-check").addEventListener("click", () => {
    if (verifying) return;
    const id = recoveryReference.value.trim();
    const txHash = recoveryHash.value.trim();
    if (!quoteReferencePattern.test(id) || !hashPattern.test(txHash)) {
      showPaymentStatus("Enter the checkout reference and transaction hash.");
      return;
    }
    track({ id, txHash });
  });

  async function openCheckout() {
    if (openingCheckout) return;
    openingCheckout = true;
    syncWallet();
    retryButton.hidden = true;
    showPaymentStatus("Connecting to the payment service…");
    try {
      const [settings, available] = await Promise.all([callCheckout("config"), callCheckout("chains")]);
      config = settings;
      replaceOptions(chainField, available.map((entry) => ({ value: entry.id, name: entry.name })));
      chainField.value = String(settings.chain);
      const featured = networks.filter((network) => available.some((entry) => entry.id === network.id));
      renderNetworkTiles(networkGrid, featured, chainField.value, (chain) => {
        if (Number(chainField.value) === chain.id) return;
        chainField.value = String(chain.id);
        void loadTokens();
      });
      syncWallet();
      await loadTokens();
      restoreTracking();
    } catch {
      config = undefined;
      quoteButton.disabled = true;
      retryButton.hidden = false;
      showPaymentStatus("Real payments are temporarily unavailable. Retry the connection before sending funds.");
    } finally {
      openingCheckout = false;
    }
  }

  retryButton.addEventListener("click", () => void (config ? loadTokens() : openCheckout()));
  void refreshMarketRate();
  setInterval(() => { if (!document.hidden) void refreshMarketRate(); }, 30000);
  void openCheckout();
}
