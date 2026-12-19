import { cached, errorMessage, fetchJson, num, round } from "./feeds.js";
import { listOptionExpirations, loadEtfSpot, loadOptionChain, newYorkDate } from "./options.js";

const BASE = "https://external-api.kalshi.com/trade-api/v2";

const WATCHLIST = [
  {
    id: "btc-eoy",
    category: "Crypto",
    label: "Bitcoin EOY range",
    seriesTicker: "KXBTCY",
    optionSymbol: "GBTC",
    underlyingName: "Bitcoin",
  },
  {
    id: "eth-eoy",
    category: "Crypto",
    label: "Ethereum EOY range",
    seriesTicker: "KXETHY",
    optionSymbol: "ETHA",
    underlyingName: "Ethereum",
  },
  {
    id: "btc-next",
    category: "Crypto",
    label: "Bitcoin next 5pm",
    seriesTicker: "KXBTCD",
    optionSymbol: "GBTC",
    underlyingName: "Bitcoin",
  },
  {
    id: "eth-next",
    category: "Crypto",
    label: "Ethereum next 5pm",
    seriesTicker: "KXETHD",
    optionSymbol: "ETHA",
    underlyingName: "Ethereum",
  },
  {
    id: "spx-next",
    category: "Indices",
    label: "S&P 500 next 4pm",
    seriesTicker: "KXINXU",
    optionSymbol: "SPY",
    underlyingName: "S&P 500",
  },
  {
    id: "ndx-next",
    category: "Indices",
    label: "Nasdaq-100 next 4pm",
    seriesTicker: "KXNASDAQ100U",
    optionSymbol: "QQQ",
    underlyingName: "Nasdaq-100",
  },
  {
    id: "fed-decision",
    category: "Macro",
    label: "Fed decision",
    seriesTicker: "KXFED",
    optionSymbol: "SPY",
    underlyingName: "S&P 500",
  },
  {
    id: "cpi-release",
    category: "Macro",
    label: "CPI release",
    seriesTicker: "KXCPI",
    optionSymbol: "SPY",
    underlyingName: "S&P 500",
  },
  {
    id: "wti",
    category: "Commodities",
    label: "WTI crude threshold",
    seriesTicker: "KXWTI",
    optionSymbol: "USO",
    underlyingName: "Crude oil",
  },
];

function normalizeMarket(market) {
  const yesBid = num(market.yes_bid_dollars);
  const yesAsk = num(market.yes_ask_dollars);
  return {
    ticker: market.ticker,
    label: market.yes_sub_title || market.subtitle || market.title || market.ticker,
    strikeType: market.strike_type,
    floorStrike: num(market.floor_strike),
    capStrike: num(market.cap_strike),
    yesBid,
    yesAsk,
    midpoint: yesBid != null && yesAsk != null ? (yesBid + yesAsk) / 2 : num(market.last_price_dollars),
    closeTime: market.close_time || null,
  };
}

async function loadSeriesEvent(seriesTicker) {
  return cached(`catalysts:kalshi:${seriesTicker}`, 20000, async () => {
    const payload = await fetchJson(
      `${BASE}/events?series_ticker=${seriesTicker}&status=open&limit=20&with_nested_markets=true`,
      { timeout: 15000 },
    );
    const events = (payload.events ?? [])
      .map((event) => {
        const markets = (event.markets ?? []).map(normalizeMarket);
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
    if (!events.length) throw new Error(`No open ${seriesTicker} event is listed`);
    return events[0];
  });
}

function pickSetupMarket(event, spot) {
  const markets = event.markets.filter((market) => market.midpoint != null && market.midpoint > 0 && market.midpoint < 1);
  if (!markets.length) return null;
  if (spot != null) {
    const containing = markets.find(
      (market) =>
        market.floorStrike != null &&
        market.capStrike != null &&
        spot >= market.floorStrike &&
        spot <= market.capStrike,
    );
    if (containing) return containing;
    const threshold = [...markets]
      .filter((market) => market.floorStrike != null && market.capStrike == null)
      .sort((a, b) => Math.abs(a.floorStrike - spot) - Math.abs(b.floorStrike - spot))[0];
    if (threshold) return threshold;
  }
  return [...markets].sort((a, b) => Math.abs(a.midpoint - 0.5) - Math.abs(b.midpoint - 0.5))[0];
}

function buildTicket(kind, option, spot) {
  if (!option || option.ask == null || option.ask <= 0) return null;
  const isCall = kind === "call";
  const breakeven = isCall ? option.strike + option.ask : option.strike - option.ask;
  return {
    kind,
    strike: option.strike,
    symbol: option.symbol,
    bid: option.bid,
    ask: round(option.ask, 4),
    costPerContract: round(option.ask * 100, 2),
    maxLossPerContract: round(option.ask * 100, 2),
    breakeven: round(breakeven, 4),
    breakevenMovePct: spot > 0 ? round(((breakeven - spot) / spot) * 100, 2) : null,
  };
}

function optionRows(option) {
  const call = option.callAsk != null && option.callAsk > 0
    ? { side: "call", bid: option.callBid, ask: option.callAsk, symbol: option.callSymbol }
    : null;
  const put = option.putAsk != null && option.putAsk > 0
    ? { side: "put", bid: option.putBid, ask: option.putAsk, symbol: option.putSymbol }
    : null;
  return { call, put };
}

async function buildItem(config) {
  const event = await loadSeriesEvent(config.seriesTicker);
  if (!event.closeTime) throw new Error("The event has no listed settlement time");
  const eventDate = newYorkDate(event.closeTime);
  const expirations = await cached(`catalysts:expirations:${config.optionSymbol}`, 60000, () =>
    listOptionExpirations(config.optionSymbol),
  );
  const expiration = expirations.find((item) => item >= eventDate);
  if (!expiration) {
    throw new Error(`No ${config.optionSymbol} expiry is listed on or after ${eventDate}`);
  }

  const chain = await loadOptionChain(config.optionSymbol, expiration);
  const spot = chain.lastPrice ?? (await loadEtfSpot(config.optionSymbol));
  if (!(spot > 0)) throw new Error(`No spot price is available for ${config.optionSymbol}`);
  const setupMarket = pickSetupMarket(event, spot);

  const validOptions = chain.options
    .map((option) => {
      const sides = optionRows(option);
      return {
        strike: option.strike,
        callBid: sides.call?.bid ?? null,
        callAsk: sides.call?.ask ?? null,
        callSymbol: sides.call?.symbol ?? null,
        putBid: sides.put?.bid ?? null,
        putAsk: sides.put?.ask ?? null,
        putSymbol: sides.put?.symbol ?? null,
      };
    })
    .filter((option) => option.callAsk != null || option.putAsk != null);
  if (!validOptions.length) throw new Error(`No quoted ${config.optionSymbol} options were found for ${expiration}`);

  const atm = [...validOptions].sort((a, b) => Math.abs(a.strike - spot) - Math.abs(b.strike - spot))[0];
  const otmCall = [...validOptions]
    .filter((option) => option.strike > spot && option.callAsk != null)
    .sort((a, b) => a.strike - b.strike)[0];
  const otmPut = [...validOptions]
    .filter((option) => option.strike < spot && option.putAsk != null)
    .sort((a, b) => b.strike - a.strike)[0];

  const tickets = [
    buildTicket("call", atm && { strike: atm.strike, ask: atm.callAsk, bid: atm.callBid, symbol: atm.callSymbol }, spot),
    buildTicket("put", atm && { strike: atm.strike, ask: atm.putAsk, bid: atm.putBid, symbol: atm.putSymbol }, spot),
    buildTicket(
      "call",
      otmCall && { strike: otmCall.strike, ask: otmCall.callAsk, bid: otmCall.callBid, symbol: otmCall.callSymbol },
      spot,
    ),
    buildTicket(
      "put",
      otmPut && { strike: otmPut.strike, ask: otmPut.putAsk, bid: otmPut.putBid, symbol: otmPut.putSymbol },
      spot,
    ),
  ].filter(Boolean);

  if (!tickets.length) throw new Error(`No quoted tickets were found for ${config.optionSymbol}`);
  for (const ticket of tickets) {
    ticket.moneyness =
      Math.abs(ticket.strike - spot) < Math.min(0.01, spot * 0.0001)
        ? "ATM"
        : ticket.strike > spot
          ? "OTM"
          : "OTM";
  }

  const straddleDebit =
    atm?.callAsk != null && atm?.putAsk != null ? atm.callAsk + atm.putAsk : null;
  const eventMs = new Date(event.closeTime).getTime();
  const expiryMs = new Date(`${expiration}T20:00:00Z`).getTime();
  const calendarDays = Math.max(0, Math.ceil((expiryMs - eventMs) / 86400000));
  const eventGapDays = Math.max(
    0,
    Math.round((new Date(`${expiration}T00:00:00Z`).getTime() - new Date(`${eventDate}T00:00:00Z`).getTime()) / 86400000),
  );

  return {
    ...config,
    status: "live",
    event: {
      ticker: event.ticker,
      title: event.title,
      subtitle: event.subtitle,
      closeTime: event.closeTime,
      settlementDate: eventDate,
    },
    setup: setupMarket
      ? {
          label: setupMarket.label,
          ticker: setupMarket.ticker,
          yesBid: setupMarket.yesBid,
          yesAsk: setupMarket.yesAsk,
          midpoint: round(setupMarket.midpoint, 4),
        }
      : null,
    expiration,
    expirationGapDays: eventGapDays,
    calendarDaysToExpiry: calendarDays,
    spot: round(spot, 4),
    spotSource: `${config.optionSymbol} ${chain.lastPrice != null ? "chain quote" : "spot quote"}`,
    expectedMovePct: straddleDebit != null && spot > 0 ? round((straddleDebit / spot) * 100, 2) : null,
    straddleDebit: straddleDebit == null ? null : round(straddleDebit, 4),
    tickets,
    note:
      eventGapDays > 1
        ? `Nearest listed ${config.optionSymbol} expiry is ${eventGapDays} day${eventGapDays === 1 ? "" : "s"} after the Kalshi settlement date, so this is a catalyst-window option, not a same-day expiry.`
        : "Option expiry is aligned to the catalyst date within the listed chain.",
  };
}

async function loadAll() {
  const results = await Promise.all(
    WATCHLIST.map(async (config) => {
      try {
        return await buildItem(config);
      } catch (error) {
        return {
          ...config,
          status: "unavailable",
          reason: errorMessage(error),
        };
      }
    }),
  );
  return {
    fetchedAt: new Date().toISOString(),
    items: results,
    errors: results.filter((item) => item.status !== "live").map((item) => `${item.label}: ${item.reason}`),
  };
}

export async function loadCatalystOptions() {
  return cached("catalysts", 30000, loadAll);
}
