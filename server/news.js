import { cached, errorMessage, fetchJson, fetchText, num, parseRss, round } from "./feeds.js";

const BASE = "https://external-api.kalshi.com/trade-api/v2";

const WATCH_SERIES = [
  { ticker: "KXBTCD", category: "Crypto", name: "Bitcoin" },
  { ticker: "KXETHD", category: "Crypto", name: "Ethereum" },
  { ticker: "KXINXU", category: "Indices", name: "S&P 500" },
  { ticker: "KXNASDAQ100U", category: "Indices", name: "Nasdaq-100" },
  { ticker: "KXFED", category: "Economics", name: "Fed funds" },
  { ticker: "KXCPI", category: "Economics", name: "CPI" },
];

const FEEDS = [
  { name: "Federal Reserve", url: "https://www.federalreserve.gov/feeds/press_all.xml" },
  { name: "SEC", url: "https://www.sec.gov/news/pressreleases.rss" },
  { name: "Cointelegraph", url: "https://cointelegraph.com/rss" },
  {
    name: "Google News · Fed",
    url: "https://news.google.com/rss/search?q=federal+reserve+rates+when:2d&hl=en-US&gl=US&ceid=US:en",
  },
];

const snapshots = new Map();
let lastSnapshotAt = 0;

function normalizeMarket(market, event, series) {
  const yesBid = num(market.yes_bid_dollars);
  const yesAsk = num(market.yes_ask_dollars);
  const lastPrice = num(market.last_price_dollars);
  const midpoint = yesBid != null && yesAsk != null ? (yesBid + yesAsk) / 2 : lastPrice;
  return {
    ticker: market.ticker,
    label: market.yes_sub_title || market.subtitle || market.title || market.ticker,
    eventTicker: event.event_ticker,
    eventTitle: event.title || event.event_ticker,
    category: series.category,
    seriesName: series.name,
    closeTime: market.close_time || event.strike_date || null,
    strikeType: market.strike_type,
    floorStrike: num(market.floor_strike),
    capStrike: num(market.cap_strike),
    yesBid,
    yesAsk,
    midpoint: midpoint == null ? null : round(midpoint, 4),
    lastPrice,
    volume: num(market.volume_fp),
    previousPrice: num(market.previous_price_dollars),
  };
}

async function loadSeries(series) {
  const payload = await fetchJson(
    `${BASE}/events?series_ticker=${series.ticker}&status=open&limit=20&with_nested_markets=true`,
    { timeout: 15000 },
  );
  return (payload.events ?? [])
    .map((event) => {
      const markets = (event.markets ?? []).map((market) => normalizeMarket(market, event, series));
      const closeTime =
        event.strike_date ||
        markets.map((market) => market.closeTime).filter(Boolean).sort()[0] ||
        event.close_time ||
        null;
      return {
        ticker: event.event_ticker,
        title: event.title || event.event_ticker,
        subtitle: event.sub_title || "",
        closeTime,
        markets,
      };
    })
    .filter((event) => event.markets.length)
    .sort((a, b) => new Date(a.closeTime || 0) - new Date(b.closeTime || 0));
}

function selectWatchedMarkets(events) {
  const selected = [];
  for (const event of events.slice(0, 1)) {
    const markets = [...event.markets]
      .filter((market) => market.midpoint != null && market.midpoint > 0 && market.midpoint < 1)
      .sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0))
      .slice(0, 12);
    for (const market of markets) {
      selected.push({
        ...market,
        eventTitle: event.title,
        closeTime: event.closeTime,
      });
    }
  }
  return selected;
}

async function loadHeadlinesFromFeeds() {
  const errors = [];
  const results = await Promise.all(
    FEEDS.map(async (feed) => {
      try {
        const xml = await fetchText(feed.url, { timeout: 12000 });
        return parseRss(xml, feed.name, 10);
      } catch (error) {
        errors.push(`${feed.name}: ${errorMessage(error)}`);
        return [];
      }
    }),
  );
  const items = results.flat().sort((a, b) => {
    const aTime = a.publishedAt ? new Date(a.publishedAt).getTime() : 0;
    const bTime = b.publishedAt ? new Date(b.publishedAt).getTime() : 0;
    return bTime - aTime;
  });
  return { items: items.slice(0, 30), errors };
}

async function loadHeadlines() {
  return cached("news:headlines", 120000, loadHeadlinesFromFeeds);
}

async function loadAll() {
  const errors = [];
  const seriesResults = await Promise.all(
    WATCH_SERIES.map(async (series) => {
      try {
        return { series, events: await loadSeries(series) };
      } catch (error) {
        errors.push(`${series.name} markets: ${errorMessage(error)}`);
        return { series, events: [] };
      }
    }),
  );

  const now = new Date();
  const nowMs = now.getTime();
  const watched = seriesResults.flatMap(({ events }) => selectWatchedMarkets(events));

  const markets = [];
  const alerts = [];
  for (const market of watched) {
    const previous = snapshots.get(market.ticker);
    let moveCents = null;
    let moveSince = null;
    if (previous?.midpoint != null && market.midpoint != null) {
      moveCents = round((market.midpoint - previous.midpoint) * 100, 2);
      moveSince = previous.at;
    }
    snapshots.set(market.ticker, {
      midpoint: market.midpoint,
      at: now.toISOString(),
    });
    const entry = {
      ...market,
      moveCents,
      moveSince,
      baseline: moveCents == null,
    };
    markets.push(entry);
    if (moveCents != null && Math.abs(moveCents) >= 2) {
      alerts.push({
        kind: "market-move",
        ticker: market.ticker,
        eventTicker: market.eventTicker,
        title: market.eventTitle,
        category: market.category,
        label: market.label,
        midpoint: market.midpoint,
        moveCents,
        moveSince,
        severity: Math.abs(moveCents) >= 5 ? "large" : "move",
        note:
          Math.abs(moveCents) >= 5
            ? "Large top-of-book midpoint move since the previous refresh."
            : "Notable midpoint move since the previous refresh.",
      });
    }
  }
  const baseline = lastSnapshotAt === 0;
  lastSnapshotAt = nowMs;

  const catalysts = seriesResults
    .filter(({ series }) => ["KXFED", "KXCPI"].includes(series.ticker))
    .flatMap(({ series, events }) =>
      events
        .filter((event) => event.closeTime && new Date(event.closeTime).getTime() > nowMs - 3600000)
        .slice(0, 6)
        .map((event) => ({
          type: series.ticker === "KXFED" ? "Fed decision" : "CPI release",
          title: event.title,
          eventTicker: event.ticker,
          time: event.closeTime,
          source: `Kalshi ${series.ticker}`,
        })),
    )
    .sort((a, b) => new Date(a.time) - new Date(b.time))
    .slice(0, 10);

  const headlines = await loadHeadlines();
  errors.push(...headlines.errors);

  const sortedMarkets = [...markets].sort((a, b) => {
    const aMove = a.moveCents == null ? -1 : Math.abs(a.moveCents);
    const bMove = b.moveCents == null ? -1 : Math.abs(b.moveCents);
    return bMove - aMove;
  });

  return {
    fetchedAt: now.toISOString(),
    baseline,
    watchedCount: markets.length,
    snapshotAt: now.toISOString(),
    alerts: alerts.sort((a, b) => Math.abs(b.moveCents) - Math.abs(a.moveCents)),
    markets: sortedMarkets,
    catalysts,
    headlines: headlines.items,
    errors,
    note: baseline
      ? "Baseline captured. Price moves will populate after the next refresh."
      : "Moves compare the current top-of-book midpoint with the previous poll. Refresh the page or wait for the 30-second poll.",
  };
}

export async function loadNewsWatcher() {
  return loadAll();
}
