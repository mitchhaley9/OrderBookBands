import { cached, errorMessage, fetchJson, fetchText, num, round } from "./feeds.js";

const BASE = "https://external-api.kalshi.com/trade-api/v2";
const TREASURY =
  "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv";
const CLEVELAND = "https://www.clevelandfed.org/-/media/files/webcharts/inflationnowcasting";

function normalizeMarket(market) {
  return {
    ticker: market.ticker,
    label: market.yes_sub_title || market.subtitle || market.title || market.ticker,
    floorStrike: num(market.floor_strike),
    capStrike: num(market.cap_strike),
    strikeType: market.strike_type,
    yesBid: num(market.yes_bid_dollars),
    yesAsk: num(market.yes_ask_dollars),
    midpoint:
      num(market.yes_bid_dollars) != null && num(market.yes_ask_dollars) != null
        ? (num(market.yes_bid_dollars) + num(market.yes_ask_dollars)) / 2
        : num(market.last_price_dollars),
    volume: num(market.volume_fp),
    closeTime: market.close_time || null,
  };
}

function formatThreshold(value, unit) {
  const n = Number(value);
  const sign = n > 0 && unit === "%" ? "+" : "";
  return `${sign}${n.toFixed(unit === "%" ? 2 : 2)}${unit}`;
}

function buildDistribution(rawMarkets, unit) {
  const thresholds = rawMarkets
    .filter(
      (market) =>
        ["greater", "greater_or_equal"].includes(market.strikeType) &&
        market.floorStrike != null &&
        market.midpoint != null,
    )
    .map((market) => ({
      ...market,
      probabilityAbove: Math.min(1, Math.max(0, market.midpoint)),
    }))
    .sort((a, b) => a.floorStrike - b.floorStrike);

  if (thresholds.length < 2) return { thresholds, bins: [], mean: null, mode: null };

  const step =
    thresholds.slice(1).reduce((sum, item, index) => sum + (item.floorStrike - thresholds[index].floorStrike), 0) /
    (thresholds.length - 1);
  const first = thresholds[0];
  const last = thresholds[thresholds.length - 1];

  const bins = [];
  bins.push({
    low: null,
    high: first.floorStrike,
    label: `≤ ${formatThreshold(first.floorStrike, unit)}`,
    rawProbability: 1 - first.probabilityAbove,
    center: first.floorStrike - step / 2,
  });
  for (let i = 1; i < thresholds.length; i += 1) {
    const low = thresholds[i - 1].floorStrike;
    const high = thresholds[i].floorStrike;
    bins.push({
      low,
      high,
      label: `${formatThreshold(low, unit)} to ${formatThreshold(high, unit)}`,
      rawProbability: thresholds[i - 1].probabilityAbove - thresholds[i].probabilityAbove,
      center: (low + high) / 2,
    });
  }
  bins.push({
    low: last.floorStrike,
    high: null,
    label: `> ${formatThreshold(last.floorStrike, unit)}`,
    rawProbability: last.probabilityAbove,
    center: last.floorStrike + step / 2,
  });

  const totalWeight = bins.reduce((sum, bin) => sum + Math.max(0, bin.rawProbability), 0);
  const normalized = bins.map((bin) => ({
    ...bin,
    probability: totalWeight > 0 ? Math.max(0, bin.rawProbability) / totalWeight : 0,
  }));
  const mean = normalized.reduce((sum, bin) => sum + bin.center * bin.probability, 0);
  const mode = [...normalized].sort((a, b) => b.probability - a.probability)[0] ?? null;
  const hasNegativeBin = bins.some((bin) => bin.rawProbability < -0.005);

  return {
    thresholds: thresholds.map((item) => ({
      ticker: item.ticker,
      label: item.label,
      floorStrike: item.floorStrike,
      yesBid: item.yesBid,
      yesAsk: item.yesAsk,
      midpoint: round(item.midpoint, 4),
      probabilityAbove: round(item.probabilityAbove, 4),
    })),
    bins: normalized.map((bin) => ({
      label: bin.label,
      low: bin.low,
      high: bin.high,
      probability: round(bin.probability, 4),
      rawProbability: round(bin.rawProbability, 4),
    })),
    mean: round(mean, 4),
    mode,
    hasNegativeBin,
  };
}

async function loadSeriesEvent(seriesTicker) {
  const payload = await fetchJson(
    `${BASE}/events?series_ticker=${seriesTicker}&status=open&limit=20&with_nested_markets=true`,
  );
  const events = (payload.events ?? [])
    .map((event) => {
      const markets = (event.markets ?? []).map(normalizeMarket);
      const closeTime =
        event.strike_date ||
        markets.map((market) => market.closeTime).filter(Boolean).sort()[0] ||
        null;
      return {
        ticker: event.event_ticker,
        title: event.title || event.event_ticker,
        subtitle: event.sub_title || "",
        closeTime,
        markets,
      };
    })
    .filter((event) => event.markets.length > 1)
    .sort((a, b) => new Date(a.closeTime || 0) - new Date(b.closeTime || 0));
  if (!events.length) throw new Error(`No open ${seriesTicker} event is listed`);
  return events[0];
}

const MONTH_CODES = ["F", "G", "H", "J", "K", "M", "N", "Q", "U", "V", "X", "Z"];

function fedContractSymbol(closeTime) {
  if (!closeTime) return "CBOT:ZQ1!";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "numeric",
  }).formatToParts(new Date(closeTime));
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  if (!year || !month) return "CBOT:ZQ1!";
  return `CBOT:ZQ${MONTH_CODES[month - 1]}${year}`;
}

async function tradingViewFuturesQuote(symbol) {
  const response = await fetch("https://scanner.tradingview.com/futures/scan", {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      origin: "https://www.tradingview.com",
      referer: "https://www.tradingview.com/",
      "user-agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
    },
    body: JSON.stringify({
      symbols: { tickers: [symbol], query: { types: [] } },
      columns: ["name", "close", "description", "update_mode"],
    }),
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error(`TradingView responded ${response.status}`);
  const payload = await response.json();
  const row = payload.data?.[0]?.d;
  const price = num(row?.[1]);
  if (price == null) throw new Error(`TradingView returned no quote for ${symbol}`);
  return {
    symbol,
    price: round(price, 4),
    description: row?.[2] || "30-day Fed funds futures",
    updateMode: row?.[3] || null,
  };
}

async function cboeVixQuote() {
  const payload = await fetchJson("https://www-api.cboe.com/delayed_quote/api/v2/quote/VIX", {
    timeout: 12000,
  });
  const price = num(payload.data?.current_price);
  if (price == null) throw new Error("Cboe returned no VIX quote");
  return { price: round(price, 3), marketTime: payload.timestamp || null };
}

function parseCsvLine(line) {
  const cells = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        quoted = !quoted;
      }
    } else if (ch === "," && !quoted) {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

async function treasuryCurve(type) {
  const year = new Date().getUTCFullYear();
  const url = `${TREASURY}/${year}/all?type=${type}&field_tdr_date_value=${year}&page&_format=csv`;
  const text = await fetchText(url, { timeout: 15000 });
  const lines = text.trim().split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) throw new Error("Treasury returned no rows");
  const header = parseCsvLine(lines[0]);
  const row = parseCsvLine(lines[1]);
  const values = Object.fromEntries(header.map((name, index) => [name, num(row[index])]));
  return { date: row[0], values };
}

function latestClevelandSeries(items, seriesName) {
  let best = null;
  for (const item of items) {
    const match = /^(\d{4})-(\d{1,2})$/.exec(item.chart?.subcaption ?? "");
    if (!match) continue;
    const order = Number(match[1]) * 100 + Number(match[2]);
    if (!best || order > best.order) best = { order, item };
  }
  const series = best?.item?.dataset?.find((entry) => entry.seriesname === seriesName);
  if (!series) return null;
  const categories = best.item.categories?.[0]?.category ?? [];
  for (let i = series.data.length - 1; i >= 0; i -= 1) {
    const value = num(series.data[i]?.value);
    if (value != null) {
      return {
        month: best.item.chart.subcaption,
        label: categories[i]?.label || null,
        value: round(value, 4),
      };
    }
  }
  return null;
}

async function loadClevelandNowcast() {
  const file = `${CLEVELAND}/nowcast_month.json`;
  const data = await fetchJson(file, { timeout: 15000 });
  if (!Array.isArray(data)) throw new Error("Cleveland Fed returned an unexpected payload");
  const headline = latestClevelandSeries(data, "CPI Inflation");
  const core = latestClevelandSeries(data, "Core CPI Inflation");
  if (!headline) throw new Error("Cleveland Fed CPI nowcast was not found");
  return { headline, core };
}

async function loadAll() {
  const errors = [];
  const [fedEvent, cpiEvent, vix, nominal, real, nowcast] = await Promise.all([
    loadSeriesEvent("KXFED").catch((error) => {
      errors.push(`Kalshi Fed event: ${errorMessage(error)}`);
      return null;
    }),
    loadSeriesEvent("KXCPI").catch((error) => {
      errors.push(`Kalshi CPI event: ${errorMessage(error)}`);
      return null;
    }),
    cboeVixQuote().catch((error) => {
      errors.push(`VIX: ${errorMessage(error)}`);
      return null;
    }),
    treasuryCurve("daily_treasury_yield_curve").catch((error) => {
      errors.push(`Treasury nominal curve: ${errorMessage(error)}`);
      return null;
    }),
    treasuryCurve("daily_treasury_real_yield_curve").catch((error) => {
      errors.push(`Treasury real curve: ${errorMessage(error)}`);
      return null;
    }),
    loadClevelandNowcast().catch((error) => {
      errors.push(`Cleveland Fed nowcast: ${errorMessage(error)}`);
      return null;
    }),
  ]);

  const futuresSymbol = fedContractSymbol(fedEvent?.closeTime);
  const zq = await tradingViewFuturesQuote(futuresSymbol).catch((error) => {
    errors.push(`Fed funds futures: ${errorMessage(error)}`);
    return null;
  });

  const fedDistribution = fedEvent ? buildDistribution(fedEvent.markets, "%") : null;
  const cpiDistribution = cpiEvent ? buildDistribution(cpiEvent.markets, "%") : null;
  const fedFundsRate = zq ? 100 - zq.price : null;
  const fedDivergencePp =
    fedDistribution?.mean != null && fedFundsRate != null
      ? round(fedDistribution.mean - fedFundsRate, 3)
      : null;
  const cpiDivergencePp =
    cpiDistribution?.mean != null && nowcast?.headline?.value != null
      ? round(cpiDistribution.mean - nowcast.headline.value, 3)
      : null;

  const nominal10 = nominal?.values?.["10 Yr"] ?? null;
  const real10 = real?.values?.["10 YR"] ?? null;
  const breakeven10 = nominal10 != null && real10 != null ? round(nominal10 - real10, 3) : null;

  return {
    fetchedAt: new Date().toISOString(),
    fed: fedEvent
      ? {
          event: {
            ticker: fedEvent.ticker,
            title: fedEvent.title,
            subtitle: fedEvent.subtitle,
            closeTime: fedEvent.closeTime,
          },
          ...fedDistribution,
          benchmark: {
            kind: "30-day Fed funds futures",
            symbol: zq?.symbol ?? futuresSymbol,
            label: zq?.description ?? null,
            price: zq?.price ?? null,
            impliedRate: fedFundsRate == null ? null : round(fedFundsRate, 3),
            marketTime: null,
            updateMode: zq?.updateMode ?? null,
            caveat:
              "The meeting-month futures contract implies the average policy rate for that month, not a meeting-specific target distribution. Compare direction and rough level, not exact cents.",
          },
          divergencePp: fedDivergencePp,
        }
      : null,
    cpi: cpiEvent
      ? {
          event: {
            ticker: cpiEvent.ticker,
            title: cpiEvent.title,
            subtitle: cpiEvent.subtitle,
            closeTime: cpiEvent.closeTime,
          },
          ...cpiDistribution,
          benchmark: {
            kind: "Cleveland Fed CPI nowcast (MoM)",
            month: nowcast?.headline?.month ?? null,
            headlineMoM: nowcast?.headline?.value ?? null,
            coreMoM: nowcast?.core?.value ?? null,
            asOf: nowcast?.headline?.label ?? null,
            caveat:
              "The nowcast is a model estimate updated daily; Kalshi bins are a market-implied distribution for the named release. Different construction, not an arbitrage.",
          },
          divergencePp: cpiDivergencePp,
        }
      : null,
    rates: {
      treasuryDate: nominal?.date ?? real?.date ?? null,
      nominal2y: nominal?.values?.["2 Yr"] ?? null,
      nominal10y: nominal10,
      real10y: real10,
      breakeven10y: breakeven10,
      vix: vix?.price ?? null,
      vixTime: vix?.marketTime ?? null,
    },
    errors,
  };
}

export async function loadMacroDivergence() {
  return cached("macro", 30000, loadAll);
}
