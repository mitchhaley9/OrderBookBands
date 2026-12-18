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

async function cboeGbtcSpot() {
  const payload = await cboeJson("quote/GBTC");
  const price = parseMoney(payload.data?.current_price) ?? parseMoney(payload.data?.close);
  if (!(price > 0)) {
    throw new Error("Cboe returned no price for GBTC");
  }
  return price;
}

export async function loadGbtcSpot() {
  try {
    return await cboeGbtcSpot();
  } catch {
    try {
      return await yahooPrice("GBTC");
    } catch {
      return nasdaqLastSale("GBTC");
    }
  }
}

export async function loadBitcoin() {
  try {
    return { price: await yahooPrice("BTC-USD"), source: "Yahoo" };
  } catch {
    const response = await fetch("https://api.coinbase.com/v2/prices/BTC-USD/spot", {
      headers: { accept: "application/json", "user-agent": BROWSER["user-agent"] },
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) {
      throw new Error("Bitcoin price is unavailable");
    }
    const data = await response.json();
    const price = Number(data.data?.amount);
    if (!(price > 0)) throw new Error("Bitcoin price is unavailable");
    return { price, source: "Coinbase" };
  }
}

function parseCboeOption(symbol) {
  const match = /^GBTC(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/.exec(String(symbol || ""));
  if (!match) return null;
  return {
    expiration: `20${match[1]}-${match[2]}-${match[3]}`,
    right: match[4],
    strike: Number(match[5]) / 1000,
  };
}

export async function loadGbtcChain(expiration) {
  const payload = await cboeJson("options/GBTC");
  const byStrike = new Map();
  for (const row of payload.data?.options ?? []) {
    const parsed = parseCboeOption(row.option);
    if (!parsed || parsed.expiration !== expiration) continue;
    const option = byStrike.get(parsed.strike) ?? {
      strike: parsed.strike,
      callBid: null,
      callAsk: null,
      putBid: null,
      putAsk: null,
    };
    const bid = parseMoney(row.bid);
    const ask = parseMoney(row.ask);
    if (parsed.right === "C") {
      option.callBid = bid;
      option.callAsk = ask;
    } else {
      option.putBid = bid;
      option.putAsk = ask;
    }
    byStrike.set(parsed.strike, option);
  }
  const options = [...byStrike.values()].sort((a, b) => a.strike - b.strike);
  if (!options.length) {
    throw new Error(`No GBTC options are listed for ${expiration}`);
  }

  return {
    expiration,
    lastPrice: parseMoney(payload.data?.current_price) ?? parseMoney(payload.data?.close),
    options,
  };
}
