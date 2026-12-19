const BROWSER = {
  accept: "application/json",
  "accept-language": "en-US,en;q=0.9",
  "user-agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
};

function parseMoney(value) {
  if (value == null) return null;
  const text = String(value).trim();
  if (!text || text === "--" || text === "N/A") return null;
  const n = Number(text.replace(/[$,]/g, ""));
  return Number.isFinite(n) ? n : null;
}

export function newYorkDate(iso) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

async function yahooOnce(host, symbol) {
  const url = `https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=1d`;
  const response = await fetch(url, {
    headers: BROWSER,
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    throw new Error(`Yahoo price for ${symbol} responded ${response.status}`);
  }
  const data = await response.json();
  const price = data.chart?.result?.[0]?.meta?.regularMarketPrice;
  if (!(price > 0)) {
    throw new Error(`Yahoo returned no price for ${symbol}`);
  }
  return price;
}

export async function yahooPrice(symbol) {
  try {
    return await yahooOnce("query1.finance.yahoo.com", symbol);
  } catch {
    return yahooOnce("query2.finance.yahoo.com", symbol);
  }
}

async function nasdaqLastSale(symbol) {
  const url = new URL(`https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/info`);
  url.searchParams.set("assetclass", "etf");
  const response = await fetch(url, {
    headers: BROWSER,
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    throw new Error(`Nasdaq price for ${symbol} responded ${response.status}`);
  }
  const payload = await response.json();
  const price = parseMoney(payload.data?.primaryData?.lastSalePrice);
  if (!(price > 0)) {
    throw new Error(`Nasdaq returned no price for ${symbol}`);
  }
  return price;
}

const CBOE = "https://www-api.cboe.com/delayed_quote/api/v2";

async function cboeJson(path) {
  const response = await fetch(`${CBOE}/${path}`, {
    headers: BROWSER,
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) {
    throw new Error(`Cboe responded ${response.status}`);
  }
  const payload = await response.json();
  if (!payload.success) {
    throw new Error(payload.error || "Cboe returned an error");
  }
  return payload;
}

async function cboeSpot(symbol) {
  const payload = await cboeJson(`quote/${encodeURIComponent(symbol)}`);
  const price = parseMoney(payload.data?.current_price) ?? parseMoney(payload.data?.close);
  if (!(price > 0)) {
    throw new Error(`Cboe returned no price for ${symbol}`);
  }
  return price;
}

async function stockAnalysisSpot(symbol) {
  const response = await fetch(`https://stockanalysis.com/api/quotes/s/${encodeURIComponent(symbol)}`, {
    headers: BROWSER,
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) {
    throw new Error(`StockAnalysis responded ${response.status}`);
  }
  const payload = await response.json();
  const price = parseMoney(payload.data?.p);
  if (!(price > 0)) {
    throw new Error(`StockAnalysis returned no price for ${symbol}`);
  }
  return price;
}

export async function loadEtfSpot(symbol) {
  try {
    return await cboeSpot(symbol);
  } catch {
    try {
      return await stockAnalysisSpot(symbol);
    } catch {
      try {
        return await yahooPrice(symbol);
      } catch {
        return nasdaqLastSale(symbol);
      }
    }
  }
}

export async function loadIndexSpot(symbol) {
  try {
    return await cboeSpot(symbol);
  } catch {
    return yahooPrice(`^${symbol}`);
  }
}

export async function loadGbtcSpot() {
  return loadEtfSpot("GBTC");
}

async function coinbaseSpot(pair) {
  const response = await fetch(`https://api.coinbase.com/v2/prices/${pair}/spot`, {
    headers: { accept: "application/json", "user-agent": BROWSER["user-agent"] },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    throw new Error(`${pair} price is unavailable`);
  }
  const data = await response.json();
  const price = Number(data.data?.amount);
  if (!(price > 0)) throw new Error(`${pair} price is unavailable`);
  return price;
}

async function cryptoSpot(symbol, pair) {
  try {
    return { price: await coinbaseSpot(pair), source: "Coinbase" };
  } catch {
    return { price: await yahooPrice(pair), source: "Yahoo" };
  }
}

export async function loadBitcoin() {
  return cryptoSpot("BTC", "BTC-USD");
}

export async function loadEthereum() {
  return cryptoSpot("ETH", "ETH-USD");
}

function parseCboeOption(symbol, underlying) {
  const text = String(symbol || "");
  const match = new RegExp(`^[A-Z0-9]*?${underlying}(\\d{2})(\\d{2})(\\d{2})([CP])(\\d{8})$`).exec(text);
  if (!match) return null;
  return {
    expiration: `20${match[1]}-${match[2]}-${match[3]}`,
    right: match[4],
    strike: Number(match[5]) / 1000,
    symbol: text,
  };
}

export async function listOptionExpirations(underlying) {
  const payload = await cboeJson(`options/${encodeURIComponent(underlying)}`);
  const expirations = new Set();
  for (const row of payload.data?.options ?? []) {
    const parsed = parseCboeOption(row.option, underlying);
    if (parsed && !optionExpired(parsed.expiration)) expirations.add(parsed.expiration);
  }
  return [...expirations].sort();
}

function optionExpired(expiration) {
  const now = new Date();
  const today = newYorkDate(now.toISOString());
  if (expiration < today) return true;
  if (expiration > today) return false;
  const hour = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour: "2-digit",
    hourCycle: "h23",
  }).format(now);
  return Number(hour) >= 16;
}

export async function loadOptionChain(underlying, expiration) {
  if (optionExpired(expiration)) {
    throw new Error(`Options for ${underlying} expired at 4:00pm ET on ${expiration}`);
  }
  const payload = await cboeJson(`options/${encodeURIComponent(underlying)}`);
  const byStrike = new Map();
  for (const row of payload.data?.options ?? []) {
    const parsed = parseCboeOption(row.option, underlying);
    if (!parsed || parsed.expiration !== expiration) continue;
    const option = byStrike.get(parsed.strike) ?? {
      strike: parsed.strike,
      callBid: null,
      callAsk: null,
      callSymbol: null,
      putBid: null,
      putAsk: null,
      putSymbol: null,
    };
    const bid = parseMoney(row.bid);
    const ask = parseMoney(row.ask);
    if (parsed.right === "C") {
      option.callBid = bid;
      option.callAsk = ask;
      option.callSymbol = row.option;
    } else {
      option.putBid = bid;
      option.putAsk = ask;
      option.putSymbol = row.option;
    }
    byStrike.set(parsed.strike, option);
  }
  const options = [...byStrike.values()].sort((a, b) => a.strike - b.strike);
  if (!options.length) {
    throw new Error(`No ${underlying} options are listed for ${expiration}`);
  }

  return {
    expiration,
    lastPrice: parseMoney(payload.data?.current_price) ?? parseMoney(payload.data?.close),
    options,
  };
}

export async function loadGbtcChain(expiration) {
  return loadOptionChain("GBTC", expiration);
}
