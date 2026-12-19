import { kalshiFee } from "./hedge.js";

const BASE = "https://external-api.kalshi.com/trade-api/v2";

const FEEDS = [
  { category: "Crypto", series: ["KXBTCD", "KXBTC", "KXETHD", "KXETH"] },
  {
    category: "Indices & Commodities",
    series: ["KXINXU", "KXNASDAQ100U", "KXGOLDTHRESHOLD", "KXBRENTTHRESHOLD", "KXNATGASW", "KXCOPPERMON"],
  },
  { category: "Weather", series: ["KXHIGHNY", "KXHIGHLAX", "KXHIGHMIA", "KXHIGHCHI", "KXHIGHOU", "KXHIGHTSAN"] },
  { category: "Economics", series: ["KXFED", "KXCPI", "KXU3"] },
  {
    category: "Sports",
    series: ["KXNBAGAME", "KXNBASPREAD", "KXNBATOTAL", "KXNFLGAME", "KXNFLSPREAD", "KXNFLTOTAL", "KXNHLGAME"],
  },
];

const cache = { at: 0, inflight: null, data: null };

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function round(value, digits = 4) {
  const scale = 10 ** digits;
  return Math.round((value + Number.EPSILON) * scale) / scale;
}

function normalizeMarket(market, closeTime) {
  return {
    ticker: market.ticker,
    label: market.yes_sub_title || market.subtitle || market.title || market.ticker,
    strikeType: market.strike_type,
    floorStrike: num(market.floor_strike),
    capStrike: num(market.cap_strike),
    yesBid: num(market.yes_bid_dollars),
    yesAsk: num(market.yes_ask_dollars),
    noBid: num(market.no_bid_dollars),
    noAsk: num(market.no_ask_dollars),
    yesBidSize: num(market.yes_bid_size_fp),
    yesAskSize: num(market.yes_ask_size_fp),
    volume: num(market.volume_fp),
    closeTime,
  };
}

function normalizeEvent(event, category) {
  const rawMarkets = event.markets ?? [];
  const closeTime =
    event.strike_date ||
    rawMarkets.map((market) => market.close_time).filter(Boolean).sort()[0] ||
    null;
  return {
    ticker: event.event_ticker,
    series: event.series_ticker,
    title: event.title || event.event_ticker,
    subtitle: event.sub_title || "",
    category,
    mutuallyExclusive: Boolean(event.mutually_exclusive),
    closeTime,
    markets: rawMarkets.map((market) => normalizeMarket(market, market.close_time || closeTime)),
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function getJson(url, attempt = 0) {
  const response = await fetch(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(12000),
  });
  if (response.status === 429 && attempt < 3) {
    await sleep(800 * (attempt + 1));
    return getJson(url, attempt + 1);
  }
  if (!response.ok) throw new Error(`Kalshi responded ${response.status}`);
  return response.json();
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let index = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = index;
      index += 1;
      try {
        results[current] = { status: "fulfilled", value: await worker(items[current]) };
      } catch (error) {
        results[current] = { status: "rejected", reason: error };
      }
    }
  });
  await Promise.all(runners);
  return results;
}

async function loadSeries(series, category) {
  const events = [];
  let cursor = "";
  for (let page = 0; page < 5; page += 1) {
    const url = new URL(`${BASE}/events`);
    url.searchParams.set("series_ticker", series);
    url.searchParams.set("status", "open");
    url.searchParams.set("limit", "200");
    url.searchParams.set("with_nested_markets", "true");
    if (cursor) url.searchParams.set("cursor", cursor);
    const data = await getJson(url);
    events.push(...(data.events ?? []));
    cursor = data.cursor || "";
    if (!cursor) break;
  }
  return events.map((event) => normalizeEvent(event, category));
}

function yesFee(price) {
  return kalshiFee(1, price, 1);
}

function payoutSize(legs) {
  const sizes = legs.map((leg) => (leg.size == null ? Infinity : Math.floor(leg.size)));
  const min = Math.min(...sizes);
  return Number.isFinite(min) ? min : null;
}

function makeCandidate({ type, typeLabel, event, category, profit, cost, payout, fee, legs, note }) {
  const maxContracts = payoutSize(legs);
  return {
    id: `${type}:${event.ticker}`,
    type,
    typeLabel,
    eventTicker: event.ticker,
    title: event.title,
    subtitle: event.subtitle,
    category,
    closeTime: event.closeTime,
    profit: round(profit),
    cost: round(cost),
    payout: round(payout),
    fee: round(fee),
    edgePct: cost > 0 ? round((profit / cost) * 100, 1) : null,
    maxContracts,
    legs,
    note,
  };
}

function thresholdGroup(market) {
  const team = /^(.+?) wins by over/i.exec(market.label || "");
  if (team) return team[1];
  return "all";
}

function analyzeThreshold(event, category) {
  const all = event.markets.filter(
    (market) => ["greater", "greater_or_equal"].includes(market.strikeType) && market.floorStrike != null,
  );
  const groups = new Map();
  for (const market of all) {
    const key = thresholdGroup(market);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(market);
  }

  let bestPair = null;
  for (const markets of groups.values()) {
    markets.sort((a, b) => a.floorStrike - b.floorStrike);
    if (markets.length < 2) continue;
    let bestLow = null;
    let bestLowCost = Infinity;
    for (let j = 1; j < markets.length; j += 1) {
      const previous = markets[j - 1];
      if (previous.yesAsk > 0 && previous.yesAsk < 1) {
        const cost = previous.yesAsk + yesFee(previous.yesAsk);
        if (cost < bestLowCost) {
          bestLowCost = cost;
          bestLow = previous;
        }
      }
      const high = markets[j];
      if (!bestLow || !(high.noAsk > 0 && high.noAsk < 1)) continue;
      const fee = yesFee(bestLow.yesAsk) + yesFee(high.noAsk);
      const total = bestLow.yesAsk + high.noAsk + fee;
      if (total < (bestPair?.cost ?? Infinity)) {
        bestPair = {
          cost: total,
          fee,
          legs: [
            {
              ticker: bestLow.ticker,
              label: bestLow.label,
              side: "Buy YES",
              price: bestLow.yesAsk,
              size: bestLow.yesAskSize,
            },
            {
              ticker: high.ticker,
              label: high.label,
              side: "Buy NO",
              price: high.noAsk,
              size: high.yesBidSize,
            },
          ],
        };
      }
    }
  }
  if (!bestPair) return null;
  return makeCandidate({
    type: "threshold",
    typeLabel: "Threshold ladder",
    event,
    category,
    profit: 1 - bestPair.cost,
    cost: bestPair.cost,
    payout: 1,
    fee: bestPair.fee,
    legs: bestPair.legs,
    note: "Higher strike implies lower strike. The lower-strike YES and higher-strike NO pay at least $1 together.",
  });
}

function analyzeExhaustive(event, category) {
  if (!event.mutuallyExclusive || event.markets.length < 2) return null;
  const markets = event.markets;
  let best = null;

  if (markets.every((market) => market.yesAsk > 0 && market.yesAsk < 1)) {
    const fee = markets.reduce((sum, market) => sum + yesFee(market.yesAsk), 0);
    const cost = markets.reduce((sum, market) => sum + market.yesAsk, 0) + fee;
    const candidate = makeCandidate({
      type: "bucket",
      typeLabel: "Range / winner set",
      event,
      category,
      profit: 1 - cost,
      cost,
      payout: 1,
      fee,
      legs: markets.map((market) => ({
        ticker: market.ticker,
        label: market.label,
        side: "Buy YES",
        price: market.yesAsk,
        size: market.yesAskSize,
      })),
      note: "Buy every listed outcome. Exactly one should pay $1; assumes the listed outcomes cover every result.",
    });
    if (!best || candidate.profit > best.profit) best = candidate;
  }

  if (markets.every((market) => market.noAsk > 0 && market.noAsk < 1)) {
    const fee = markets.reduce((sum, market) => sum + yesFee(market.noAsk), 0);
    const cost = markets.reduce((sum, market) => sum + market.noAsk, 0) + fee;
    const payout = markets.length - 1;
    const candidate = makeCandidate({
      type: "bucket",
      typeLabel: "Range / winner set",
      event,
      category,
      profit: payout - cost,
      cost,
      payout,
      fee,
      legs: markets.map((market) => ({
        ticker: market.ticker,
        label: market.label,
        side: "Buy NO",
        price: market.noAsk,
        size: market.yesBidSize,
      })),
      note: "Buy NO on every listed outcome. All but one should pay $1; assumes one of the listed outcomes must occur.",
    });
    if (!best || candidate.profit > best.profit) best = candidate;
  }

  return best;
}

function analyzeComplements(event, category) {
  let best = null;
  for (const market of event.markets) {
    if (!(market.yesAsk > 0 && market.yesAsk < 1 && market.noAsk > 0 && market.noAsk < 1)) continue;
    const fee = yesFee(market.yesAsk) + yesFee(market.noAsk);
    const cost = market.yesAsk + market.noAsk + fee;
    const candidate = makeCandidate({
      type: "complement",
      typeLabel: "YES + NO",
      event,
      category,
      profit: 1 - cost,
      cost,
      payout: 1,
      fee,
      legs: [
        { ticker: market.ticker, label: market.label, side: "Buy YES", price: market.yesAsk, size: market.yesAskSize },
        { ticker: market.ticker, label: market.label, side: "Buy NO", price: market.noAsk, size: market.yesBidSize },
      ],
      note: "Buying both sides of one binary market pays $1 at settlement.",
    });
    if (!best || candidate.profit > best.profit) best = candidate;
  }
  return best;
}

async function loadAll() {
  const jobs = FEEDS.flatMap((feed) => feed.series.map((series) => ({ series, category: feed.category })));
  const results = await mapLimit(jobs, 3, async (job) => ({
    category: job.category,
    events: await loadSeries(job.series, job.category),
  }));
  const events = [];
  const errors = [];
  results.forEach((result, index) => {
    if (result.status === "fulfilled") events.push(...result.value.events);
    else errors.push(`${jobs[index].series}: ${result.reason?.message || "feed failed to load"}`);
  });

  const opportunities = [];
  const nearMisses = [];
  let marketsScanned = 0;

  for (const event of events) {
    if (!event.markets.length) continue;
    marketsScanned += event.markets.length;
    const candidates = [analyzeThreshold(event, event.category), analyzeExhaustive(event, event.category), analyzeComplements(event, event.category)]
      .filter(Boolean)
      .sort((a, b) => b.profit - a.profit);
    for (const candidate of candidates) {
      const executable = candidate.profit > 0.004 && (candidate.maxContracts == null || candidate.maxContracts >= 1);
      if (executable) opportunities.push(candidate);
      else if (candidate.profit > -0.04) nearMisses.push(candidate);
    }
  }

  opportunities.sort((a, b) => b.profit - a.profit || (b.edgePct ?? 0) - (a.edgePct ?? 0));
  nearMisses.sort((a, b) => b.profit - a.profit);
  return {
    fetchedAt: new Date().toISOString(),
    counts: { events: events.length, markets: marketsScanned, opportunities: opportunities.length },
    errors: [...new Set(errors)].slice(0, 5),
    opportunities: opportunities.slice(0, 40),
    nearMisses: nearMisses.slice(0, 12),
  };
}

export function scanKalshi() {
  if (cache.data && Date.now() - cache.at < 20_000) return Promise.resolve(cache.data);
  if (cache.inflight) return cache.inflight;
  cache.inflight = loadAll()
    .then((data) => {
      cache.at = Date.now();
      cache.data = data;
      return data;
    })
    .finally(() => {
      cache.inflight = null;
    });
  return cache.inflight;
}
