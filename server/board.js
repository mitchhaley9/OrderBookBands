import { loadKalshi } from "./kalshi.js";
import { loadBitcoin, loadGbtcChain, loadGbtcSpot, newYorkDate } from "./options.js";
import { buildStrategies } from "./hedge.js";

const cache = new Map();
const inflight = new Map();

function expirationLabel(iso) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(iso));
}

async function loadBoard(eventTicker, cadence) {
  const daily = cadence === "daily";
  const [kalshi, bitcoin] = await Promise.all([
    loadKalshi(eventTicker, cadence),
    loadBitcoin(),
  ]);
  const btc = bitcoin.price;

  const expiration = newYorkDate(kalshi.event.closeTime);
  let chain = null;
  let optionsError = null;
  if (!daily) {
    try {
      chain = await loadGbtcChain(expiration);
    } catch (error) {
      optionsError = error.message;
    }
  }

  let gbtc = chain?.lastPrice ?? null;
  if (!gbtc) {
    try {
      gbtc = await loadGbtcSpot();
    } catch {
      gbtc = null;
    }
  }
  if (!(gbtc > 0)) {
    throw new Error(optionsError || "GBTC price is unavailable");
  }
  const btcPerShare = gbtc / btc;
  const strategies = buildStrategies({
    markets: kalshi.markets,
    options: chain?.options ?? [],
    spot: btc,
    gbtc,
    btcPerShare,
    expiration,
    feeMultiplier: kalshi.feeMultiplier,
    rangeMarkets: kalshi.rangeMarkets,
    rangeFeeMultiplier: kalshi.rangeFeeMultiplier,
    includeOptions: !daily,
    daily,
  });

  return {
    fetchedAt: new Date().toISOString(),
    cadence,
    btc,
    btcSource: bitcoin.source,
    gbtc,
    btcPerShare,
    feeMultiplier: kalshi.feeMultiplier,
    expiration,
    expirationLabel: expirationLabel(kalshi.event.closeTime),
    event: kalshi.event,
    events: kalshi.events,
    optionsError,
    strategies,
    rangeFeeMultiplier: kalshi.rangeFeeMultiplier,
    ladder: {
      above: kalshi.markets.map(compactAbove),
      ranges: (kalshi.rangeMarkets ?? []).map(compactRange),
    },
  };
}

function compactAbove(market) {
  return {
    ticker: market.ticker,
    label: market.label,
    floorStrike: market.floorStrike,
    yesAsk: market.yesAsk,
    noAsk: market.noAsk,
    yesAskSize: market.yesAskSize,
    yesBidSize: market.yesBidSize,
  };
}

function compactRange(market) {
  return {
    ticker: market.ticker,
    label: market.label,
    floorStrike: market.floorStrike,
    capStrike: market.capStrike,
    yesAsk: market.yesAsk,
    yesAskSize: market.yesAskSize,
  };
}

export function boardFor(eventTicker, cadence = "weekly") {
  const mode = cadence === "daily" ? "daily" : "weekly";
  const key = `${mode}:${eventTicker || ""}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 20_000) return Promise.resolve(hit.data);
  if (inflight.has(key)) return inflight.get(key);

  const pending = loadBoard(eventTicker || undefined, mode)
    .then((data) => {
      cache.set(key, { at: Date.now(), data });
      return data;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, pending);
  return pending;
}

export function explainFetchError(error) {
  const code = error?.cause?.code || "";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "ECONNRESET" || code === "ECONNREFUSED") {
    return "A market host could not be reached. That is a connection problem, not a rate limit. Refresh in a moment.";
  }
  if (String(error?.message || "").includes("429")) {
    return "A market host rate-limited the request. Wait a minute and refresh.";
  }
  return error?.message || "Market data is unavailable";
}
