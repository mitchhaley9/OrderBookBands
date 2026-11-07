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

export async function loadGbtcSpot() {
  try {
    return await yahooPrice("GBTC");
  } catch {
    return nasdaqLastSale("GBTC");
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

export async function loadGbtcChain(expiration) {
  const url = new URL("https://api.nasdaq.com/api/quote/GBTC/option-chain");
  url.searchParams.set("assetclass", "etf");
  url.searchParams.set("limit", "500");
  url.searchParams.set("fromdate", expiration);
  url.searchParams.set("todate", expiration);
  url.searchParams.set("excode", "oprac");
  url.searchParams.set("callput", "callput");
  url.searchParams.set("money", "all");
  url.searchParams.set("type", "all");

  const response = await fetch(url, {
    headers: BROWSER,
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    throw new Error(`Nasdaq option chain responded ${response.status}`);
  }
  const payload = await response.json();
  const data = payload.data;
  if (!data?.table?.rows) {
    throw new Error("Nasdaq returned no GBTC option chain");
  }

  const options = [];
  for (const row of data.table.rows) {
    const strike = parseMoney(row.strike);
    if (strike == null) continue;
    options.push({
      strike,
      callBid: parseMoney(row.c_Bid),
      callAsk: parseMoney(row.c_Ask),
      putBid: parseMoney(row.p_Bid),
      putAsk: parseMoney(row.p_Ask),
    });
  }
  if (!options.length) {
    throw new Error(`No GBTC options are listed for ${expiration}`);
  }

  const lastMatch = String(data.lastTrade || "").match(/\$([0-9,]+\.?[0-9]*)/);
  return {
    expiration,
    lastPrice: lastMatch ? parseMoney(lastMatch[1]) : null,
    options,
  };
}
