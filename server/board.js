import { is4pm, is5pm, isFridayAt5pm, loadKalshi, loadKalshiProduct, newYorkClock } from "./kalshi.js";
import {
  loadBitcoin,
  loadEthereum,
  loadEtfSpot,
  loadIndexSpot,
  loadOptionChain,
  newYorkDate,
} from "./options.js";
import { buildStrategies } from "./hedge.js";

const cache = new Map();
const inflight = new Map();

const ASSETS = {
  bitcoin: {
    id: "bitcoin",
    name: "Bitcoin",
    shareName: "GBTC",
    unit: "BTC",
    optionSymbol: "GBTC",
    cadences: ["weekly", "daily"],
    defaultCadence: "weekly",
    loadUnderlying: loadBitcoin,
    loadKalshi: (eventTicker, cadence) => loadKalshi(eventTicker, cadence),
    optionsEnabled: (cadence) => cadence !== "daily",
    hedge: {
      asset: { name: "Bitcoin", share: "GBTC" },
      minBandWidth: 1000,
      minCushion: 2000,
      cushionPct: 0.025,
      minBoxWidth: 1000,
      maxBoxRatio: 0.12,
      includeBox: true,
    },
  },
  ethereum: {
    id: "ethereum",
    name: "Ethereum",
    shareName: "ETHA",
    unit: "ETH",
    optionSymbol: "ETHA",
    cadences: ["next", "weekly"],
    defaultCadence: "next",
    loadUnderlying: loadEthereum,
    loadKalshi: (eventTicker, cadence) =>
      loadKalshiProduct({
        aboveSeriesTicker: "KXETHD",
        rangeSeriesTicker: "KXETH",
        eventTicker,
        matchEvent: (event) => (cadence === "weekly" ? isFridayAt5pm(event.closeTime) : is5pm(event.closeTime)),
        missingMessage:
          cadence === "weekly" ? "No Friday 5pm Ethereum market is open" : "No 5pm Ethereum market is open",
      }),
    optionsEnabled: () => true,
    hedge: {
      asset: { name: "Ethereum", share: "ETHA" },
      minBandWidth: 20,
      minCushion: 15,
      cushionPct: 0.012,
      minBoxWidth: 20,
      maxBoxRatio: 0.1,
      includeBox: true,
    },
  },
  sp500: {
    id: "sp500",
    name: "S&P 500",
    shareName: "SPY",
    unit: "SPX pts",
    optionSymbol: "SPY",
    cadences: ["next"],
    defaultCadence: "next",
    loadUnderlying: async () => ({ price: await loadIndexSpot("SPX"), source: "Cboe" }),
    loadKalshi: (eventTicker) =>
      loadKalshiProduct({
        aboveSeriesTicker: "KXINXU",
        rangeSeriesTicker: null,
        eventTicker,
        matchEvent: (event) => is4pm(event.closeTime),
        missingMessage: "No S&P 500 4pm market is open",
      }),
    optionsEnabled: () => true,
    hedge: {
      asset: { name: "S&P 500", share: "SPY" },
      minBandWidth: 25,
      minCushion: 25,
      cushionPct: 0.006,
      minBoxWidth: 25,
      maxBoxRatio: 0.05,
      includeBox: false,
      budget: 2500,
      maxCarryContracts: 1500,
      maxHedgeContracts: 1500,
      carryCushionPct: 0.008,
    },
  },
  nasdaq: {
    id: "nasdaq",
    name: "Nasdaq-100",
    shareName: "QQQ",
    unit: "NDX pts",
    optionSymbol: "QQQ",
    cadences: ["next"],
    defaultCadence: "next",
    loadUnderlying: async () => ({ price: await loadIndexSpot("NDX"), source: "Cboe" }),
    loadKalshi: (eventTicker) =>
      loadKalshiProduct({
        aboveSeriesTicker: "KXNASDAQ100U",
        rangeSeriesTicker: null,
        eventTicker,
        matchEvent: (event) => is4pm(event.closeTime),
        missingMessage: "No Nasdaq-100 4pm market is open",
      }),
    optionsEnabled: () => true,
    hedge: {
      asset: { name: "Nasdaq-100", share: "QQQ" },
      minBandWidth: 50,
      minCushion: 50,
      cushionPct: 0.008,
      minBoxWidth: 50,
      maxBoxRatio: 0.06,
      includeBox: false,
      budget: 2500,
      maxCarryContracts: 1500,
      maxHedgeContracts: 1500,
      carryCushionPct: 0.01,
    },
  },
};

function expirationLabel(iso) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(iso));
}

async function loadBoard(eventTicker, cadence, config) {
  const [kalshi, underlying] = await Promise.all([
    config.loadKalshi(eventTicker, cadence),
    config.loadUnderlying(),
  ]);
  const price = underlying.price;

  const expiration = newYorkDate(kalshi.event.closeTime);
  const clock = newYorkClock(kalshi.event.closeTime);
  const nearOptionClose = Number(clock.hour) < 17 || (clock.hour === "17" && clock.minute === "00");
  let chain = null;
  let optionsError = null;
  if (config.optionsEnabled(cadence) && !nearOptionClose) {
    optionsError = "Options expire at 4:00pm ET before this event settles";
  } else if (config.optionsEnabled(cadence)) {
    try {
      chain = await loadOptionChain(config.optionSymbol, expiration);
    } catch (error) {
      optionsError = error.message;
    }
  }

  let sharePrice = chain?.lastPrice ?? null;
  if (!sharePrice) {
    try {
      sharePrice = await loadEtfSpot(config.optionSymbol);
    } catch {
      sharePrice = null;
    }
  }
  if (!(sharePrice > 0)) {
    throw new Error(optionsError || `${config.shareName} price is unavailable`);
  }
  const ratio = sharePrice / price;
  const strategies = buildStrategies({
    ...config.hedge,
    markets: kalshi.markets,
    options: chain?.options ?? [],
    spot: price,
    btcPerShare: ratio,
    expiration,
    feeMultiplier: kalshi.feeMultiplier,
    rangeMarkets: kalshi.rangeMarkets,
    rangeFeeMultiplier: kalshi.rangeFeeMultiplier,
    includeOptions: config.optionsEnabled(cadence),
    daily: cadence === "daily",
  });

  return {
    fetchedAt: new Date().toISOString(),
    cadence,
    asset: config.id,
    product: {
      id: config.id,
      name: config.name,
      shareName: config.shareName,
      unit: config.unit,
      optionSymbol: config.optionSymbol,
      cadences: config.cadences,
      defaultCadence: config.defaultCadence,
    },
    btc: price,
    btcSource: underlying.source,
    gbtc: sharePrice,
    btcPerShare: ratio,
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
      ranges: kalshi.rangeMarkets.map(compactRange),
    },
  };
}

function compactAbove(market) {
  return {
    ticker: market.ticker,
    label: market.label,
    strikeType: market.strikeType,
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
    yesBidSize: market.yesBidSize,
  };
}

export function boardFor(eventTicker, cadence, assetId = "bitcoin") {
  const config = ASSETS[assetId] ?? ASSETS.bitcoin;
  const mode = cadence && config.cadences.includes(cadence) ? cadence : config.defaultCadence;
  const key = `${config.id}:${mode}:${eventTicker || ""}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 20_000) return Promise.resolve(hit.data);
  if (inflight.has(key)) return inflight.get(key);

  const pending = loadBoard(eventTicker || undefined, mode, config)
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
