import { cached, fetchJson, num, round } from "./feeds.js";
import { loadBitcoin, loadEthereum } from "./options.js";

const BASE = "https://external-api.kalshi.com/trade-api/v2";

const ASSETS = {
  bitcoin: {
    id: "bitcoin",
    name: "Bitcoin",
    unit: "BTC",
    seriesTicker: "KXBTCY",
    loadSpot: loadBitcoin,
  },
  ethereum: {
    id: "ethereum",
    name: "Ethereum",
    unit: "ETH",
    seriesTicker: "KXETHY",
    loadSpot: loadEthereum,
  },
};

function normalizeBucket(market) {
  const yesBid = num(market.yes_bid_dollars);
  const yesAsk = num(market.yes_ask_dollars);
  const midpoint = yesBid != null && yesAsk != null ? (yesBid + yesAsk) / 2 : yesBid ?? yesAsk ?? null;
  return {
    ticker: market.ticker,
    label: market.yes_sub_title || market.subtitle || market.title || market.ticker,
    strikeType: market.strike_type,
    floorStrike: num(market.floor_strike),
    capStrike: num(market.cap_strike),
    yesBid,
    yesAsk,
    yesBidSize: num(market.yes_bid_size_fp),
    yesAskSize: num(market.yes_ask_size_fp),
    lastPrice: num(market.last_price_dollars),
    midpoint: midpoint == null ? null : round(midpoint, 4),
    volume: num(market.volume_fp),
    openInterest: num(market.open_interest_fp),
    updatedAt: market.updated_time || null,
  };
}

function bucketOrder(bucket) {
  if (bucket.strikeType === "less") return -Infinity;
  if (bucket.floorStrike != null) return bucket.floorStrike;
  if (bucket.capStrike != null) return bucket.capStrike - 1e-9;
  return Infinity;
}

async function loadAsset(assetId) {
  const asset = ASSETS[assetId];
  if (!asset) throw new Error("That EOY market is not supported");

  const [series, eventsPayload, spotResult] = await Promise.all([
    fetchJson(`${BASE}/series/${asset.seriesTicker}`),
    fetchJson(
      `${BASE}/events?series_ticker=${asset.seriesTicker}&status=open&limit=20&with_nested_markets=true`,
    ),
    asset.loadSpot().then(
      (value) => ({ value }),
      (error) => ({ error }),
    ),
  ]);

  const events = (eventsPayload.events ?? [])
    .filter((event) => event.markets?.length)
    .sort((a, b) => {
      const aTime = new Date(a.strike_date || a.markets[0]?.close_time || 0).getTime();
      const bTime = new Date(b.strike_date || b.markets[0]?.close_time || 0).getTime();
      return aTime - bTime;
    });
  if (!events.length) throw new Error(`No open ${asset.name} EOY event is listed`);

  const event = events[0];
  const buckets = (event.markets ?? [])
    .filter((market) => ["less", "between", "greater"].includes(market.strike_type))
    .map(normalizeBucket)
    .sort((a, b) => bucketOrder(a) - bucketOrder(b));

  if (!buckets.length) throw new Error(`No ${asset.name} EOY buckets are open`);

  const spot = spotResult.value?.price ?? null;
  const settlementTime =
    event.strike_date ||
    event.markets?.map((market) => market.close_time).filter(Boolean).sort()[0] ||
    null;

  return {
    fetchedAt: new Date().toISOString(),
    asset: {
      id: asset.id,
      name: asset.name,
      unit: asset.unit,
      seriesTicker: asset.seriesTicker,
    },
    feeMultiplier: num(series.series?.fee_multiplier) ?? 1,
    spot,
    spotSource: spotResult.value?.source ?? null,
    spotError: spotResult.error
      ? "Live spot is unavailable, so distance from spot is hidden."
      : null,
    event: {
      ticker: event.event_ticker,
      title: event.title,
      subtitle: event.sub_title || "",
      settlementTime,
    },
    buckets,
  };
}

export async function loadEoyBuckets(assetId = "bitcoin") {
  const id = ASSETS[assetId] ? assetId : "bitcoin";
  return cached(`eoy:${id}`, 20000, () => loadAsset(id));
}
