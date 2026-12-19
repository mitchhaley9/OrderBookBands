const BASE = "https://external-api.kalshi.com/trade-api/v2";

async function getJson(url) {
  const response = await fetch(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    throw new Error(`Kalshi responded ${response.status}`);
  }
  return response.json();
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function newYorkClock(iso) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return { weekday: get("weekday"), hour: get("hour"), minute: get("minute") };
}

export function is5pm(iso) {
  if (!iso) return false;
  const clock = newYorkClock(iso);
  return clock.hour === "17" && clock.minute === "00";
}

export function isFridayAt5pm(iso) {
  if (!iso) return false;
  const clock = newYorkClock(iso);
  return clock.weekday === "Fri" && clock.hour === "17" && clock.minute === "00";
}

export function is4pm(iso) {
  if (!iso) return false;
  const clock = newYorkClock(iso);
  return clock.hour === "16" && clock.minute === "00";
}

async function listEvents(seriesTicker) {
  const events = [];
  let cursor = "";
  do {
    const url = new URL(`${BASE}/events`);
    url.searchParams.set("series_ticker", seriesTicker);
    url.searchParams.set("status", "open");
    url.searchParams.set("limit", "200");
    if (cursor) url.searchParams.set("cursor", cursor);
    const data = await getJson(url);
    events.push(...(data.events ?? []));
    cursor = data.cursor || "";
  } while (cursor);
  return events;
}

async function listMarkets(eventTicker) {
  const markets = [];
  let cursor = "";
  do {
    const url = new URL(`${BASE}/markets`);
    url.searchParams.set("event_ticker", eventTicker);
    url.searchParams.set("status", "open");
    url.searchParams.set("limit", "200");
    if (cursor) url.searchParams.set("cursor", cursor);
    const data = await getJson(url);
    markets.push(...(data.markets ?? []));
    cursor = data.cursor || "";
  } while (cursor);
  return markets;
}

function normalizeEvent(event) {
  return {
    ticker: event.event_ticker,
    title: event.title,
    subtitle: event.sub_title || "",
    closeTime: event.strike_date || event.close_time,
  };
}

function normalizeMarket(market) {
  return {
    ticker: market.ticker,
    label: market.yes_sub_title || market.subtitle || market.title,
    floorStrike: num(market.floor_strike),
    capStrike: num(market.cap_strike),
    strikeType: market.strike_type,
    yesBid: num(market.yes_bid_dollars),
    yesAsk: num(market.yes_ask_dollars),
    noBid: num(market.no_bid_dollars),
    noAsk: num(market.no_ask_dollars),
    yesBidSize: num(market.yes_bid_size_fp),
    yesAskSize: num(market.yes_ask_size_fp),
    volume: num(market.volume_fp),
    notional: num(market.notional_value_dollars) ?? 1,
  };
}

export async function loadKalshiProduct({
  aboveSeriesTicker,
  rangeSeriesTicker,
  eventTicker,
  matchEvent,
  missingMessage = "No market is open",
}) {
  const [aboveSeries, rangeSeries, aboveEvents, rangeEvents] = await Promise.all([
    getJson(`${BASE}/series/${aboveSeriesTicker}`),
    rangeSeriesTicker ? getJson(`${BASE}/series/${rangeSeriesTicker}`) : Promise.resolve(null),
    listEvents(aboveSeriesTicker),
    rangeSeriesTicker ? listEvents(rangeSeriesTicker) : Promise.resolve([]),
  ]);

  const matches = aboveEvents
    .map(normalizeEvent)
    .filter((event) => matchEvent(event))
    .sort((a, b) => new Date(a.closeTime) - new Date(b.closeTime));

  if (!matches.length) throw new Error(missingMessage);

  const event = eventTicker ? matches.find((item) => item.ticker === eventTicker) : matches[0];
  if (!event) throw new Error(`Market ${eventTicker} is not open`);

  const markets = (await listMarkets(event.ticker))
    .map(normalizeMarket)
    .filter(
      (market) =>
        ["greater", "greater_or_equal"].includes(market.strikeType) && market.floorStrike != null,
    );

  const rangeByClose = new Map(
    rangeEvents.map(normalizeEvent).map((item) => [new Date(item.closeTime).getTime(), item]),
  );
  const rangeEvent = rangeByClose.get(new Date(event.closeTime).getTime());
  let rangeMarkets = [];
  if (rangeEvent) {
    rangeMarkets = (await listMarkets(rangeEvent.ticker))
      .map(normalizeMarket)
      .filter((market) => market.strikeType === "between" && market.floorStrike != null && market.capStrike != null);
  }

  return {
    feeMultiplier: num(aboveSeries.series?.fee_multiplier) ?? 1,
    rangeFeeMultiplier: num(rangeSeries?.series?.fee_multiplier) ?? num(aboveSeries.series?.fee_multiplier) ?? 1,
    events: matches,
    event,
    markets,
    rangeMarkets,
  };
}

export async function loadKalshi(eventTicker, cadence = "weekly") {
  const daily = cadence === "daily";
  return loadKalshiProduct({
    aboveSeriesTicker: "KXBTCD",
    rangeSeriesTicker: "KXBTC",
    eventTicker,
    matchEvent: (event) => (daily ? is5pm(event.closeTime) : isFridayAt5pm(event.closeTime)),
    missingMessage: daily ? "No 5pm Bitcoin market is open" : "No Friday 5pm Bitcoin market is open",
  });
}
