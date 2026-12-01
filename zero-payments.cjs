const { randomUUID } = require("node:crypto");
const { Pool } = require("pg");

const RECIPIENT = "0x5f395CAbBeBE9d65dC848111154f68173f8d36f2";
const BASE = 8453;
const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const NATIVE = "0x0000000000000000000000000000000000000000";
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const LEGACY_POINT_PRICE = 1200000n;
const POINT_SCALE = 100000000n;
const USD_SCALE = 1000000;
const ETH_MARKET = { priceId: "ethereum", symbol: "ETH" };
const ZRO_MARKET = { priceId: "layerzero", symbol: "ZRO" };
const COLLECTION_PRICE = 1000000n;
const COLLECTION_SUPPLY = 3333;
const QUOTE_LIFETIME = 90000;
const DEFAULT_BASE_RPC = "https://mainnet.base.org";
const BACKUP_BASE_RPC = "https://base-rpc.publicnode.com";
const MAX_UINT256 = (1n << 256n) - 1n;
const NATIVE_DECIMALS = 18;
const NATIVE_SCALE = 10n ** BigInt(NATIVE_DECIMALS);
const SOURCE_NETWORKS = new Map([
  [BASE, { name: "Base", symbol: "ETH", priceId: "ethereum", marketChain: "base" }],
  [1, { name: "Ethereum", symbol: "ETH", priceId: "ethereum", marketChain: "ethereum", rpc: "https://ethereum-rpc.publicnode.com" }],
  [42161, { name: "Arbitrum One", symbol: "ETH", priceId: "ethereum", marketChain: "arbitrum", rpc: "https://arb1.arbitrum.io/rpc" }],
  [10, { name: "Optimism", symbol: "ETH", priceId: "ethereum", marketChain: "optimism", rpc: "https://mainnet.optimism.io" }],
  [4663, { name: "Robinhood Chain", symbol: "ETH", priceId: "ethereum", marketChain: "robinhood", rpc: "https://rpc.mainnet.chain.robinhood.com" }],
  [56, { name: "BNB Chain", symbol: "BNB", priceId: "binancecoin", marketChain: "bsc", rpc: "https://bsc-rpc.publicnode.com" }],
  [137, { name: "Polygon", symbol: "POL", priceId: "polygon-ecosystem-token", marketChain: "polygon", rpc: "https://polygon-bor-rpc.publicnode.com" }],
  [43114, { name: "Avalanche", symbol: "AVAX", priceId: "avalanche-2", marketChain: "avax", rpc: "https://api.avax.network/ext/bc/C/rpc" }]
]);
const ZRO = "0x6985884c4392d348587b19cb9eaaf157f13271cd";
const OP_WETH = "0x4200000000000000000000000000000000000006";
// Known ERC-20 contracts to check in addition to the network's native balance.
const COLLECTION_TOKENS = new Map([
  [BASE, [USDC, "0xfde4c96c8593536e31f229ea8f37b2ada2699bb2", OP_WETH, ZRO, "0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf"]],
  [1, ["0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", "0xdac17f958d2ee523a2206206994597c13d831ec7",
    "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", ZRO, "0x6b175474e89094c44da98b954eedeac495271d0f"]],
  [42161, ["0xaf88d065e77c8cc2239327c5edb3a432268e5831", "0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9",
    "0x82af49447d8a07e3bd95bd0d56f35241523fbab1", ZRO, "0x912ce59144191c1204e64559fe8253a0e49e6548"]],
  [10, ["0x0b2c639c533813f4aa9d7837caf62653d097ff85", "0x01bff41798a0bcf287b996046ca68b395dbc1071",
    "0x94b008aa00579c1307b0ef2c499ad98a8ce58e58", OP_WETH, ZRO, "0x4200000000000000000000000000000000000042"]],
  [4663, ["0x0bd7d308f8e1639fab988df18a8011f41eacad73", "0x492641f648a4986844848e0befe66d14817bce34"]],
  [56, ["0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d", "0x55d398326f99059ff775485246999027b3197955",
    "0x2170ed0880ac9a755fd29b2688956bd959f933f8", ZRO]],
  [137, ["0x3c499c542cef5e3811e1192ce70d8cc03d5c3359", "0xc2132d05d31c914a87c6611c10748aeb04b58e8f",
    "0x7ceb23fd6bc0add59e62ac25578270cff1b9f619", ZRO, "0x8f3cf7ad23cd3cadbd9735aff958023239c6a063"]],
  [43114, ["0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e", "0x9702230a8ea53601f5cd2dc00fdbc13d4df4a8c7",
    "0x49d5c2bdffac6ce2bfdb6640f4f80f226bc10bab", ZRO]]
]);
const address = (value) => typeof value === "string" && /^0x[\da-f]{40}$/i.test(value);
const hash = (value) => typeof value === "string" && /^0x[\da-f]{64}$/i.test(value);
const same = (one, two) => typeof one === "string" && typeof two === "string" && one.toLowerCase() === two.toLowerCase();
const uint = (value) => typeof value === "string" && /^(?:\d{1,78}|0x[\da-f]{1,64})$/i.test(value) ? BigInt(value) : null;
const word = (value) => value.toString(16).padStart(64, "0");
const addressWord = (value) => value.slice(2).toLowerCase().padStart(64, "0");

class CheckoutError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function parseUnits(value, decimals) {
  if (typeof value !== "string" || value.length > 48) return null;
  const match = /^(\d*)(?:[.,](\d*))?$/.exec(value.trim());
  if (!match || (match[2]?.length ?? 0) > decimals) return null;
  const amount = BigInt((match[1] || "0") + (match[2] ?? "").padEnd(decimals, "0"));
  return amount > 0n && amount <= MAX_UINT256 ? amount : null;
}

function pointsFor(amount, pointPrice) {
  return amount * POINT_SCALE / pointPrice;
}

function nativePoints(amount, usdPrice) {
  return pointsFor(amount * usdPrice, NATIVE_SCALE * LEGACY_POINT_PRICE);
}

function blockTime(block) {
  const timestamp = Number(uint(block.timestamp));
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) {
    throw new CheckoutError(503, "Could not verify the payment block time.");
  }
  return timestamp;
}

function settlement(order) {
  if (order.purpose === "collection") {
    return { chain: order.chain, network: SOURCE_NETWORKS.get(order.chain).name,
      currency: order.asset.symbol, decimals: order.asset.decimals };
  }
  return order.native ? { chain: order.chain, network: order.native.name, currency: order.native.symbol, decimals: NATIVE_DECIMALS } :
    { chain: BASE, network: "Base", currency: "USDC", decimals: 6 };
}

function usableToken(token) {
  return token && address(token.address) && typeof token.symbol === "string" &&
    Number.isInteger(token.decimals) && token.decimals >= 0 && token.decimals <= 36;
}

function collectionTotal(quantity) {
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > COLLECTION_SUPPLY) {
    throw new CheckoutError(400, "Enter a whole quantity from 1 to " + COLLECTION_SUPPLY + ".");
  }
  return COLLECTION_PRICE * BigInt(quantity);
}

function createCheckout({ connectionString, fetcher = fetch, baseRpc = process.env.ZERO_BASE_RPC || DEFAULT_BASE_RPC }) {
  const baseEndpoints = baseRpc === DEFAULT_BASE_RPC ? [baseRpc, BACKUP_BASE_RPC] : [baseRpc];
  const pool = new Pool({ connectionString, max: 3, connectionTimeoutMillis: 4500 });
  pool.on("error", error => console.error("Checkout database idle client error:", error.code ?? error.name));
  let schema;
  function readyDatabase() {
    schema ??= pool.query(`
      SELECT pg_advisory_xact_lock(729842311);
      CREATE TABLE IF NOT EXISTS zero_orders (id TEXT PRIMARY KEY, plan TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS zero_credits (
        order_id TEXT PRIMARY KEY, payer TEXT NOT NULL, origin TEXT NOT NULL UNIQUE,
        destination TEXT NOT NULL UNIQUE, received TEXT NOT NULL, points TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS zero_credit_logs (destination TEXT PRIMARY KEY, order_id TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS zero_pending (id TEXT PRIMARY KEY, hash TEXT NOT NULL, next_check BIGINT NOT NULL);
      CREATE INDEX IF NOT EXISTS zero_credits_payer ON zero_credits(payer);
    `).catch(error => { schema = undefined; throw error; });
    return schema;
  }
  async function first(sql, parameters, db = pool) {
    return (await db.query(sql, parameters)).rows[0];
  }
  async function balance(payer) {
    const row = await first("SELECT COALESCE(SUM(points::numeric), 0)::text AS total FROM zero_credits WHERE payer = $1", [payer.toLowerCase()]);
    return row.total;
  }
  let cachedChains;
  let chainExpiry = 0;
  const readyUntil = new Map();
  const readiness = new Map();
  let cachedMarket;

  async function jsonRequest(url, options) {
    try {
      const response = await fetcher(url, { ...options, signal: AbortSignal.timeout(10000) });
      return { status: response.status, data: await response.json() };
    } catch {
      throw new CheckoutError(503, "The network provider is unavailable. Please try again.");
    }
  }

  async function rpc(method, params = [], chain = BASE) {
    const request = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
    };
    const endpoints = chain === BASE ? baseEndpoints : [SOURCE_NETWORKS.get(chain)?.rpc].filter(Boolean);
    for (const endpoint of endpoints) {
      try {
        const { status, data } = await jsonRequest(endpoint, request);
        if (status === 200 && data && !data.error && Object.hasOwn(data, "result") &&
            (method !== "eth_chainId" || uint(data.result) === BigInt(chain))) return data.result;
      } catch {}
    }
    throw new CheckoutError(503, (SOURCE_NETWORKS.get(chain)?.name || "Chain") + " verification is temporarily unavailable.");
  }

  async function ready(chain = BASE) {
    if (readyUntil.get(chain) > Date.now()) return;
    if (!readiness.has(chain)) {
      const check = Promise.all([rpc("eth_chainId", [], chain), rpc("eth_getBlockByNumber", ["finalized", false], chain)])
        .then(([, finalized]) => {
          if (uint(finalized?.number) === null) throw new CheckoutError(503, "Network finality is temporarily unavailable.");
          readyUntil.set(chain, Date.now() + 60000);
        }).finally(() => { readiness.delete(chain); });
      readiness.set(chain, check);
    }
    return readiness.get(chain);
  }

  async function marketPrices(assets, historicalAt) {
    const keys = assets.map((asset) => asset.priceKey ?? "coingecko:" + asset.priceId);
    const lookup = historicalAt === undefined ? "current" : "historical/" + historicalAt;
    const { status, data } = await jsonRequest("https://coins.llama.fi/prices/" + lookup + "/" + keys.join(","));
    const timestamp = historicalAt ?? Math.floor(Date.now() / 1000);
    const maxDistance = historicalAt === undefined ? 300 : 3600;
    return assets.map((asset, index) => {
      const sample = data?.coins?.[keys[index]];
      const price = Math.round(sample?.price * USD_SCALE);
      if (status !== 200 || !same(sample?.symbol, asset.symbol) || !Number.isSafeInteger(price) || price <= 0 ||
          !Number.isFinite(sample.timestamp) || Math.abs(timestamp - sample.timestamp) > maxDistance ||
          !Number.isFinite(sample.confidence) || sample.confidence < 0.8) {
        throw new CheckoutError(503, "A verified " + asset.symbol + " price is temporarily unavailable.");
      }
      return BigInt(price);
    });
  }

  function currentMarket() {
    if (cachedMarket?.expires > Date.now()) return cachedMarket.prices;
    const entry = { expires: Date.now() + 20000, prices: marketPrices([ETH_MARKET, ZRO_MARKET]) };
    cachedMarket = entry;
    entry.prices.catch(() => { if (cachedMarket === entry) cachedMarket = undefined; });
    return entry.prices;
  }

  async function lifi(endpoint, query) {
    const url = new URL(endpoint, "https://li.quest/v1/");
    url.search = new URLSearchParams(query);
    return jsonRequest(url);
  }

  async function chains() {
    if (chainExpiry > Date.now()) return cachedChains;
    const available = new Map([...SOURCE_NETWORKS].map(([id, network]) => [id, { id, name: network.name, native: network.symbol }]));
    const result = await lifi("chains", { chainTypes: "EVM" }).catch(() => null);
    if (result?.status === 200 && Array.isArray(result.data?.chains)) {
      for (const chain of result.data.chains) {
        if (chain.chainType === "EVM" && chain.mainnet === true && Number.isSafeInteger(chain.id) &&
            typeof chain.name === "string" && !available.has(chain.id)) {
          available.set(chain.id, { id: chain.id, name: chain.name });
        }
      }
    }
    cachedChains = [...available.values()];
    chainExpiry = Date.now() + (result?.status === 200 ? 300000 : 30000);
    return cachedChains;
  }

  async function tokens(chain) {
    const native = SOURCE_NETWORKS.get(chain);
    if (!native && !(await chains()).some((entry) => entry.id === chain)) throw new CheckoutError(400, "Choose a supported network.");
    const available = new Map();
    if (native) available.set(NATIVE, { address: NATIVE, symbol: native.symbol, decimals: NATIVE_DECIMALS });
    if (chain === BASE) available.set(USDC, { address: USDC, symbol: "USDC", decimals: 6 });
    const result = await lifi("tokens", { chains: chain, chainTypes: "EVM" }).catch(() => null);
    const source = result?.status === 200 ? result.data?.tokens?.[chain] : null;
    if (Array.isArray(source)) {
      for (const asset of source.filter(usableToken)) {
        const key = asset.address.toLowerCase();
        if (!available.has(key)) available.set(key, { address: asset.address, symbol: asset.symbol, decimals: asset.decimals });
      }
    } else if (!available.size) {
      throw new CheckoutError(503, "Could not load payment tokens.");
    }
    return [...available.values()];
  }

  async function quote({ payer, chain, token, amount }) {
    if (!address(payer) || same(payer, NATIVE) || same(payer, RECIPIENT) || !address(token) || !Number.isSafeInteger(chain)) {
      throw new CheckoutError(400, "Connect a payer wallet and choose a supported payment token.");
    }
    await ready();
    if (!(await chains()).some((entry) => entry.id === chain)) throw new CheckoutError(400, "Choose a supported network.");
    const direct = chain === BASE && same(token, USDC);
    const tokenResult = direct ? { status: 200, data: { address: USDC, symbol: "USDC", decimals: 6, chainId: BASE } } :
      await lifi("token", { chain, token });
    const asset = tokenResult.data;
    if (tokenResult.status !== 200 || !usableToken(asset) || !same(asset.address, token) || asset.chainId !== chain) {
      throw new CheckoutError(400, "This payment token could not be verified.");
    }
    const input = parseUnits(amount, asset.decimals);
    if (input === null) throw new CheckoutError(400, "Enter a valid positive amount for this token.");
    const opened = Date.now();
    const floor = chain === BASE ? await rpc("eth_blockNumber") : undefined;
    if (chain === BASE && uint(floor) === null) throw new CheckoutError(503, "Base verification is temporarily unavailable.");
    const order = { id: randomUUID(), payer: payer.toLowerCase(), chain, token: token.toLowerCase(),
      input: input.toString(), opened, expires: opened + QUOTE_LIFETIME, floor, pricing: "zro" };
    if (direct) {
      order.receive = order.minimum = order.input;
      order.tx = { from: payer, to: USDC, value: "0x0", data: "0xa9059cbb" + addressWord(RECIPIENT) + word(input) };
    } else {
      const { status, data } = await lifi("quote", {
        fromChain: chain, fromToken: token, fromAddress: payer, fromAmount: order.input,
        toChain: BASE, toToken: USDC, toAddress: RECIPIENT, slippage: "0.005", integrator: "pandalzero"
      });
      if (status !== 200) throw new CheckoutError(status === 429 || status >= 500 ? 503 : 422,
        status === 429 || status >= 500 ? "Routing is temporarily unavailable." : "No route for this token and amount.");
      const { action, estimate, transactionRequest: tx, tool } = data;
      const received = uint(estimate?.toAmount);
      const minimum = uint(estimate?.toAmountMin);
      const value = uint(tx?.value ?? "0x0");
      if (action?.fromChainId !== chain || action.toChainId !== BASE || !same(action.fromAddress, payer) ||
          !same(action.toAddress, RECIPIENT) || !same(action.fromToken?.address, token) ||
          !same(action.toToken?.address, USDC) || uint(action.fromAmount) !== input ||
          tx?.chainId !== chain || !same(tx.from, payer) || !address(tx.to) || same(tx.to, NATIVE) ||
          typeof tx.data !== "string" || !/^0x(?:[\da-f]{2}){4,}$/i.test(tx.data) || value === null ||
          received === null || minimum === null || minimum <= 0n || received < minimum || typeof tool !== "string") {
        throw new CheckoutError(422, "This quote could not be verified. Choose another route.");
      }
      if (!same(token, NATIVE)) {
        if (!address(estimate.approvalAddress) || same(estimate.approvalAddress, NATIVE)) {
          throw new CheckoutError(422, "This route does not support checkout approval.");
        }
        order.spender = estimate.approvalAddress;
      }
      order.receive = received.toString();
      order.minimum = minimum.toString();
      order.tool = tool;
      order.tx = { from: tx.from, to: tx.to, data: tx.data, value: "0x" + value.toString(16) };
    }
    const [, zro] = await currentMarket();
    const points = pointsFor(BigInt(order.receive), zro);
    if (points <= 0n) throw new CheckoutError(400, "Enter a larger amount to receive Zero points.");
    await pool.query("INSERT INTO zero_orders (id, plan) VALUES ($1, $2)", [order.id, JSON.stringify(order)]);
    return { ...order, settlement: settlement(order), points: points.toString() };
  }

  async function collectionDraft({ payer, chain, token, quantity = 1 }) {
    const total = collectionTotal(quantity);
    const network = SOURCE_NETWORKS.get(chain);
    if (!network || !address(payer) || same(payer, NATIVE) || same(payer, RECIPIENT) || !address(token)) {
      throw new CheckoutError(400, "Connect a wallet and choose a supported payment network and currency.");
    }
    const native = same(token, NATIVE);
    const baseUsdc = chain === BASE && same(token, USDC);
    const contract = token.toLowerCase();
    let asset = { symbol: native ? network.symbol : "USDC", decimals: native ? NATIVE_DECIMALS : 6 };
    if (!native && !baseUsdc) {
      const { status, data } = await lifi("token", { chain, token: contract });
      if (status !== 200 || !usableToken(data) || !same(data.address, contract) || data.chainId !== chain) {
        throw new CheckoutError(400, "This payment token could not be verified.");
      }
      asset = { symbol: data.symbol, decimals: data.decimals };
    }
    const market = native ? network : { symbol: asset.symbol, priceKey: network.marketChain + ":" + contract };
    const [price] = baseUsdc ? [COLLECTION_PRICE] : await marketPrices([market]);
    const scaled = total * 10n ** BigInt(asset.decimals);
    const input = (scaled + price - 1n) / price;
    if (input * price * 100n > scaled * 101n) {
      throw new CheckoutError(422, "This currency cannot represent the selected payment amount.");
    }
    const tx = native ? { from: payer, to: RECIPIENT.toLowerCase(), value: "0x" + input.toString(16), data: "0x" } :
      { from: payer, to: contract, value: "0x0", data: "0xa9059cbb" + addressWord(RECIPIENT) + word(input) };
    return { purpose: "collection", payer: payer.toLowerCase(), chain, token: contract, asset, quantity, input: input.toString(), tx };
  }

  async function finishCollectionQuote(draft) {
    const [, floor] = await Promise.all([ready(draft.chain), rpc("eth_blockNumber", [], draft.chain)]);
    if (uint(floor) === null) throw new CheckoutError(503, "Payment network verification is temporarily unavailable.");
    const opened = Date.now();
    const order = { ...draft, id: randomUUID(), opened, expires: opened + QUOTE_LIFETIME, floor };
    await pool.query("INSERT INTO zero_orders (id, plan) VALUES ($1, $2)", [order.id, JSON.stringify(order)]);
    return { ...order, recipient: RECIPIENT, settlement: settlement(order) };
  }

  async function affordableCollection(chain, payer, quantity) {
    const nativeBalance = uint(await rpc("eth_getBalance", [payer, "latest"], chain));
    if (nativeBalance === null) throw new CheckoutError(503, "Wallet balance is temporarily unavailable.");
    if (!nativeBalance) return;
    const [gasPrice, balances] = await Promise.all([
      rpc("eth_gasPrice", [], chain).then(uint),
      Promise.allSettled((COLLECTION_TOKENS.get(chain) ?? []).map(async (token) => {
        const balance = uint(await rpc("eth_call", [{ to: token, data: "0x70a08231" + addressWord(payer) }, "latest"], chain));
        return { token, balance };
      }))
    ]);
    if (gasPrice === null) throw new CheckoutError(503, "Network fees are temporarily unavailable.");
    if (nativeBalance < 21000n * gasPrice) return;
    const funded = balances.flatMap((result) => result.status === "fulfilled" && result.value.balance ? [result.value] : []);
    // Prefer Base USDC when present, then the native asset, then other funded tokens.
    const baseUsdc = chain === BASE && funded[0]?.token === USDC ? funded.shift() : null;
    const candidates = [{ token: NATIVE, balance: nativeBalance }, ...funded];
    if (baseUsdc) candidates.unshift(baseUsdc);
    let priceUnavailable = false;
    for (const { token, balance } of candidates) {
      const draft = await collectionDraft({ payer, chain, token, quantity }).catch((error) => {
        priceUnavailable ||= error.status === 503;
        return null;
      });
      if (!draft || BigInt(draft.input) > balance) continue;
      const gas = uint(await rpc("eth_estimateGas", [draft.tx], chain).catch(() => null));
      if (gas && gas * gasPrice + BigInt(draft.tx.value) <= nativeBalance) return draft;
    }
    if (priceUnavailable || balances.some((result) => result.status === "rejected")) {
      throw new CheckoutError(503, "Some wallet balances are temporarily unavailable.");
    }
  }

  async function quoteCollectionForWallet({ payer, preferredChain, quantity = 1 }) {
    collectionTotal(quantity);
    if (!address(payer) || same(payer, NATIVE) || same(payer, RECIPIENT)) {
      throw new CheckoutError(400, "Connect a payer wallet to check supported balances.");
    }
    const preferred = [preferredChain, BASE, ...SOURCE_NETWORKS.keys()];
    const [first, ...others] = [...new Set(preferred)].filter((chain) => SOURCE_NETWORKS.has(chain));
    let incomplete = false;
    try {
      const draft = await affordableCollection(first, payer, quantity);
      if (draft) return await finishCollectionQuote(draft);
    } catch { incomplete = true; }
    const alternatives = await Promise.allSettled(others.map((chain) => affordableCollection(chain, payer, quantity)));
    for (const choice of alternatives) {
      if (choice.status === "rejected") incomplete = true;
      else if (choice.value) {
        try { return await finishCollectionQuote(choice.value); } catch { incomplete = true; }
      }
    }
    if (incomplete) throw new CheckoutError(503, "Some networks could not be checked. Try again in a moment.");
    throw new CheckoutError(422, "No supported balance covers the payment and estimated network fee.");
  }

  async function creditedResult(row, order) {
    if (order.purpose === "collection") {
      return { status: "paid", payer: row.payer, received: row.received, settlement: settlement(order) };
    }
    return { status: "credited", payer: row.payer, received: row.received, points: row.points,
      balance: await balance(row.payer), settlement: settlement(order) };
  }

  async function savePayment(order, origin, transfers, price = LEGACY_POINT_PRICE) {
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      await db.query("SELECT pg_advisory_xact_lock(729842310)");
      const credited = await first("SELECT * FROM zero_credits WHERE order_id = $1", [order.id], db);
      if (credited) {
        if (credited.origin !== origin) throw new CheckoutError(409, "This checkout already has a payment.");
        await db.query("COMMIT");
        return creditedResult(credited, order);
      }
      const used = await db.query("SELECT destination FROM zero_credit_logs WHERE destination = ANY($1::text[])", [transfers.map(({destination}) => destination)]);
      const seen = new Set(used.rows.map(({destination}) => destination));
      const uncredited = transfers.filter(({ destination }) => !seen.has(destination));
      const collection = order.purpose === "collection";
      const ownTransaction = order.chain === BASE || Boolean(order.native) || collection;
      const selected = ownTransaction ? uncredited : uncredited.slice(0, 1);
      if (!selected.length || (ownTransaction && selected.length !== transfers.length)) {
        throw new CheckoutError(409, "No uncredited transfer to the checkout wallet was found.");
      }
      const received = selected.reduce((sum, log) => sum + log.amount, 0n);
      const points = collection ? 0n : order.native ? nativePoints(received, price) : pointsFor(received, price);
      const result = await db.query("INSERT INTO zero_credits VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING",
        [order.id, order.payer, origin, selected[0].destination, received.toString(), points.toString()]);
      if (!result.rowCount) throw new CheckoutError(409, "This payment has already been credited.");
      for (const transfer of selected) await db.query("INSERT INTO zero_credit_logs VALUES ($1,$2)", [transfer.destination, order.id]);
      const saved = await first("SELECT * FROM zero_credits WHERE order_id = $1", [order.id], db);
      await db.query("COMMIT");
      return creditedResult(saved, order);
    } catch (error) {
      await db.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      db.release();
    }
  }

  async function verify({ id, txHash }) {
    if (typeof id !== "string" || !/^[\da-f-]{36}$/i.test(id) || !hash(txHash)) {
      throw new CheckoutError(400, "Enter a valid checkout reference and transaction hash.");
    }
    const row = await first("SELECT plan FROM zero_orders WHERE id = $1", [id]);
    if (!row) throw new CheckoutError(404, "Checkout reference not found.");
    const order = JSON.parse(row.plan);
    const origin = order.chain + ":" + txHash.toLowerCase();
    const previous = await first("SELECT * FROM zero_credits WHERE order_id = $1", [id]);
    if (previous) {
      if (previous.origin !== origin) throw new CheckoutError(409, "This checkout already has a payment.");
      return creditedResult(previous, order);
    }
    const collection = order.purpose === "collection";
    const receivingChain = order.native || collection ? order.chain : BASE;
    await ready(receivingChain);
    let destinationHash = txHash;
    let expected = order.tool ? null : BigInt(order.input);
    if (!order.native && !collection && order.chain !== BASE) {
      const { status, data } = await lifi("status", { txHash, fromChain: order.chain, toChain: BASE, bridge: order.tool });
      if (status === 404 || ["NOT_FOUND", "PENDING"].includes(data.status)) return { status: "pending" };
      if (status !== 200) throw new CheckoutError(503, "Route verification is temporarily unavailable.");
      if (data.status !== "DONE" || !["COMPLETED", "PARTIAL"].includes(data.substatus)) {
        throw new CheckoutError(422, "The route did not deliver a confirmed USDC payment.");
      }
      if (!same(data.fromAddress, order.payer) || !same(data.toAddress, RECIPIENT) ||
          data.sending?.chainId !== order.chain || !same(data.sending.txHash, txHash) ||
          !Number.isFinite(data.sending.timestamp) || data.sending.timestamp < Math.floor(order.opened / 1000) ||
          data.receiving?.chainId !== BASE || !same(data.receiving.token?.address, USDC) || !hash(data.receiving.txHash)) {
        throw new CheckoutError(422, "This transfer does not match your checkout.");
      }
      expected = uint(data.receiving.amount);
      if (expected === null || expected <= 0n) throw new CheckoutError(422, "No verified USDC payment was found.");
      destinationHash = data.receiving.txHash;
    }
    const receipt = await rpc("eth_getTransactionReceipt", [destinationHash], receivingChain);
    if (!receipt) return { status: "pending" };
    if (receipt.status !== "0x1" || !same(receipt.transactionHash, destinationHash) || !hash(receipt.blockHash) ||
        uint(receipt.blockNumber) === null || !Array.isArray(receipt.logs)) {
      throw new CheckoutError(422, "No successful payment was found.");
    }
    const finalBlock = await rpc("eth_getBlockByNumber", ["finalized", false], receivingChain);
    if (uint(finalBlock?.number) === null) throw new CheckoutError(503, "Network finality is temporarily unavailable.");
    if (uint(finalBlock.number) < uint(receipt.blockNumber)) return { status: "pending" };
    const canonical = await rpc("eth_getBlockByNumber", [receipt.blockNumber, false], receivingChain);
    if (!same(canonical?.hash, receipt.blockHash)) return { status: "pending" };
    if (order.chain === BASE || order.native || collection) {
      const source = await rpc("eth_getTransactionByHash", [txHash], receivingChain);
      if (!same(source?.from, order.payer) || !same(source?.to, order.tx.to) || !same(source?.input, order.tx.data) ||
          uint(source?.value) !== uint(order.tx.value) || uint(receipt.blockNumber) <= uint(order.floor)) {
        throw new CheckoutError(422, "This transfer does not match your checkout.");
      }
    }
    if (order.native) {
      // Quotes issued before USDC settlement was restored still use their original payment terms.
      const network = SOURCE_NETWORKS.get(order.chain);
      if (!network) throw new CheckoutError(503, "The original payment network is temporarily unavailable.");
      const [usdPrice] = await marketPrices([network], blockTime(canonical));
      const transfer = { destination: order.chain + ":" + destinationHash.toLowerCase() + ":native",
        amount: BigInt(order.input) };
      return savePayment(order, origin, [transfer], usdPrice);
    }
    if (collection && order.token === NATIVE) {
      return savePayment(order, origin, [{ destination: order.chain + ":" + destinationHash.toLowerCase() + ":native",
        amount: BigInt(order.input) }]);
    }
    const recipientTopic = "0x" + addressWord(RECIPIENT);
    const senderTopic = "0x" + addressWord(order.payer);
    const delivered = receipt.logs.filter((log) => same(log.address, collection ? order.token : USDC) && log.topics?.length === 3 &&
      same(log.topics[0], TRANSFER) && same(log.topics[2], recipientTopic) &&
      (!collection || same(log.topics[1], senderTopic)) &&
      log.removed !== true && hash(log.data) && uint(log.data) > 0n && uint(log.logIndex) !== null &&
      (expected === null || uint(log.data) === expected));
    if (collection && delivered.length !== 1) {
      throw new CheckoutError(422, "The quoted token transfer could not be verified.");
    }
    const transfers = delivered.map((log) => ({
      destination: (collection && order.chain !== BASE ? order.chain + ":" : "") + destinationHash.toLowerCase() + ":" + uint(log.logIndex),
      amount: uint(log.data)
    }));
    if (order.pricing === "zro" && transfers.length) {
      const [zro] = await marketPrices([ZRO_MARKET], blockTime(canonical));
      return savePayment(order, origin, transfers, zro);
    }
    return savePayment(order, origin, transfers);
  }

  async function body(request) {
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers["content-type"] ?? "")) {
      throw new CheckoutError(415, "Send a JSON request.");
    }
    let size = 0;
    const chunks = [];
    for await (const chunk of request) {
      size += chunk.length;
      if (size > 2048) throw new CheckoutError(413, "Request is too large.");
      chunks.push(chunk);
    }
    try {
      const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (!data || typeof data !== "object" || Array.isArray(data)) throw Error();
      return data;
    } catch {
      throw new CheckoutError(400, "Invalid JSON request.");
    }
  }

  async function checkPayment({ id, txHash }) {
    if (typeof id !== "string" || !/^[\da-f-]{36}$/i.test(id) || !hash(txHash)) return verify({ id, txHash });
    const row = await first("SELECT plan FROM zero_orders WHERE id = $1", [id]);
    if (!row || (JSON.parse(row.plan).purpose ?? "swap") !== "swap") {
      throw new CheckoutError(404, "Payment reference not found for this checkout.");
    }
    await pool.query("INSERT INTO zero_pending VALUES ($1,$2,$3) ON CONFLICT (id) DO UPDATE SET hash = EXCLUDED.hash, next_check = EXCLUDED.next_check",
      [id, txHash, Date.now() + 45000]);
    const outcome = await verify({ id, txHash });
    if (outcome.status === "credited") await pool.query("DELETE FROM zero_pending WHERE id = $1", [id]);
    return outcome;
  }

  async function recoverPendingPayment(payer) {
    const payment = await first(`SELECT pending.id, pending.hash FROM zero_pending pending
      JOIN zero_orders orders ON orders.id = pending.id
      WHERE orders.plan::jsonb->>'payer' = $1 AND pending.next_check <= $2
      ORDER BY pending.next_check LIMIT 1`, [payer.toLowerCase(), Date.now()]);
    if (!payment) return;
    try {
      await checkPayment({ id: payment.id, txHash: payment.hash });
    } catch (error) {
      if (error instanceof CheckoutError && error.status < 500 && error.status !== 429) {
        await pool.query("DELETE FROM zero_pending WHERE id = $1 AND hash = $2", [payment.id, payment.hash]);
      }
    }
  }

  async function handle(request, response, url) {
    function send(status, data) {
      response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      response.end(JSON.stringify(data));
    }
    try {
      await readyDatabase();
      const endpoint = request.method + " " + url.pathname;
      switch (endpoint) {
        case "GET /api/zero/config":
          return send(200, { recipient: RECIPIENT, chain: BASE, currency: "USDC", token: USDC,
            sourceNetworks: [...SOURCE_NETWORKS].map(([id, { name, symbol, rpc }]) =>
              ({ id, name, symbol, rpcUrl: rpc || DEFAULT_BASE_RPC })) });
        case "GET /api/zero/rate": {
          const [eth, zro] = await currentMarket();
          return send(200, { pointsPerEth: pointsFor(eth, zro).toString() });
        }
        case "GET /api/zero/chains":
          return send(200, await chains());
        case "GET /api/zero/tokens":
          return send(200, await tokens(Number(url.searchParams.get("chain"))));
        case "GET /api/zero/balance": {
          const payer = url.searchParams.get("payer");
          if (!address(payer)) throw new CheckoutError(400, "Invalid wallet address.");
          await recoverPendingPayment(payer);
          return send(200, { balance: await balance(payer) });
        }
        case "POST /api/zero/quote":
          return send(200, await quote(await body(request)));
        case "POST /api/zero/verify":
          return send(200, await checkPayment(await body(request)));
        default:
          return send(404, { error: "Unknown checkout endpoint." });
      }
    } catch (error) {
      if (!(error instanceof CheckoutError)) console.error("Zero checkout failed:", error.name);
      return send(error.status || 500, { error: error.status ? error.message : "Checkout is temporarily unavailable." });
    }
  }
  return { handle, quote, verify, balance, close() { return pool.end(); } };
}

module.exports = { createCheckout };
