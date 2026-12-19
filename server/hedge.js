// The range trades buy YES below today and NO above today. Both pay inside the
// band, and only one pays outside it. A wide band is a small win when Friday
// stays inside, and a larger loss if Bitcoin leaves.

function cents(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function kalshiFee(contracts, price, multiplier) {
  if (contracts <= 0 || !(price > 0) || price >= 1) return 0;
  const raw = multiplier * 0.07 * contracts * price * (1 - price);
  return Math.ceil(raw * 100 - 1e-9) / 100;
}

function occSymbol(expiration, right, strike) {
  const [year, month, day] = expiration.split("-");
  const code = right === "call" ? "C" : "P";
  const strikeCode = String(Math.round(strike * 1000)).padStart(8, "0");
  return `GBTC${year.slice(2)}${month}${day}${code}${strikeCode}`;
}

function tradable(price) {
  return price > 0.01 && price < 0.99;
}

function legWins(leg, btc) {
  if (leg.strikeType === "between") {
    return btc >= leg.floorStrike && btc <= leg.capStrike;
  }
  if (leg.strikeType === "greater_or_equal") {
    return leg.side === "yes" ? btc >= leg.floorStrike : btc < leg.floorStrike;
  }
  if (leg.side === "yes") return btc > leg.floorStrike;
  return btc <= leg.floorStrike;
}

export function settle(btc, legs, btcPerShare, totalDebit) {
  const gbtc = btc * btcPerShare;
  let value = 0;
  for (const leg of legs) {
    if (leg.kind === "option") {
      const intrinsic = leg.right === "call"
        ? Math.max(gbtc - leg.strike, 0)
        : Math.max(leg.strike - gbtc, 0);
      value += 100 * (leg.contracts || 1) * intrinsic;
    } else if (legWins(leg, btc)) {
      value += leg.contracts;
    }
  }
  return value - totalDebit;
}

function worstSample(legs, btcPerShare, totalDebit, spot) {
  const points = [spot * 0.45, spot, spot * 1.55];
  for (const leg of legs) {
    if (leg.kind === "kalshi") {
      points.push(leg.floorStrike - 0.01, leg.floorStrike, leg.floorStrike + 0.01);
    } else {
      const atStrike = leg.strike / btcPerShare;
      points.push(atStrike - 1, atStrike, atStrike + 1);
    }
  }
  let worst = Infinity;
  for (const price of points) {
    if (!(price > 0)) continue;
    worst = Math.min(worst, settle(price, legs, btcPerShare, totalDebit));
  }
  return cents(worst);
}

function optionLeg({ right, strike, ask, bid, expiration, symbol }) {
  return {
    kind: "option",
    right,
    strike,
    ask,
    bid,
    contracts: 1,
    symbol: symbol || occSymbol(expiration, right, strike),
    illiquid: !(bid > 0),
  };
}

function kalshiLeg({ side, market, ask, contracts }) {
  return {
    kind: "kalshi",
    side,
    strikeType: market.strikeType,
    floorStrike: market.floorStrike,
    label: market.label,
    ask,
    contracts,
    size: side === "yes" ? market.yesAskSize : market.yesBidSize,
  };
}

function sizeShort(legs) {
  return legs.some((leg) => leg.kind === "kalshi" && leg.size != null && leg.size + 1e-9 < leg.contracts);
}

function marketRow(market, btcPerShare, trade, alternate, sortWorst) {
  return {
    id: market.ticker,
    label: market.label,
    sublabel: market.volume != null ? `${Math.round(market.volume).toLocaleString("en-US")} contracts` : "",
    floorStrike: market.floorStrike,
    mappedGbtc: cents(market.floorStrike * btcPerShare),
    yesBid: market.yesBid,
    yesAsk: market.yesAsk,
    noBid: market.noBid,
    noAsk: market.noAsk,
    package: trade,
    alternate,
    sortWorst,
  };
}

function nearestAbove(markets, strike) {
  let best = null;
  let bestDiff = Infinity;
  for (const market of markets) {
    if (!["greater", "greater_or_equal"].includes(market.strikeType) || market.floorStrike == null) continue;
    const diff = Math.abs(market.floorStrike - strike);
    if (diff < bestDiff) {
      best = market;
      bestDiff = diff;
    }
  }
  return bestDiff <= 1 ? best : null;
}

function buildBox({ markets, rangeMarkets, spot, feeMultiplier, rangeFeeMultiplier, minBoxWidth, maxBoxRatio }) {
  const aboveFee = feeMultiplier ?? 1;
  const rangeFee = rangeFeeMultiplier ?? aboveFee;
  const minWidth = minBoxWidth ?? 1000;
  const maxWidth = maxBoxRatio != null ? spot * maxBoxRatio : spot * 0.12;
  const usable = markets.filter(
    (market) => ["greater", "greater_or_equal"].includes(market.strikeType) && tradable(market.yesAsk) && tradable(market.noAsk),
  );
  const lows = usable.filter((market) => market.floorStrike < spot);
  const highs = usable.filter((market) => market.floorStrike > spot);
  const buckets = (rangeMarkets ?? []).filter((market) => market.strikeType === "between" && tradable(market.yesAsk));
  const story = "Buy YES under the band and NO over it, same as Paid if it stays, and also buy the range buckets inside that band. Staying in the band pays. Landing in one bucket pays an extra $1 per contract. Leaving the band loses the premium. The loss is the risk; the band is the profit.";
  const rows = [];

  for (const low of lows) {
    for (const high of highs) {
      const width = high.floorStrike - low.floorStrike;
      if (width < minWidth || width > maxWidth) continue;
      const insideBuckets = buckets.filter((bucket) => bucket.floorStrike > low.floorStrike && bucket.capStrike <= high.floorStrike);
      if (!insideBuckets.length) continue;
      const unit = low.yesAsk + high.noAsk + insideBuckets.reduce((sum, bucket) => sum + bucket.yesAsk, 0);
      let contracts = Math.max(1, Math.min(800, Math.floor(500 / unit)));
      const sizes = [low.yesAskSize, high.yesBidSize, ...insideBuckets.map((bucket) => bucket.yesAskSize)];
      for (const size of sizes) {
        if (size != null && size >= 1) contracts = Math.min(contracts, Math.floor(size));
      }
      if (contracts < 1) continue;

      const legs = [
        kalshiLeg({ side: "yes", market: low, ask: low.yesAsk, contracts }),
        kalshiLeg({ side: "no", market: high, ask: high.noAsk, contracts }),
        ...insideBuckets.map((bucket) => ({
          kind: "kalshi",
          side: "yes",
          strikeType: "between",
          floorStrike: bucket.floorStrike,
          capStrike: bucket.capStrike,
          label: bucket.label,
          ask: bucket.yesAsk,
          contracts,
          size: bucket.yesAskSize,
        })),
      ];
      const fee = cents(
        kalshiFee(contracts, low.yesAsk, aboveFee)
        + kalshiFee(contracts, high.noAsk, aboveFee)
        + insideBuckets.reduce((sum, bucket) => sum + kalshiFee(contracts, bucket.yesAsk, rangeFee), 0),
      );
      const totalDebit = cents(contracts * unit + fee);
      const leaveLow = settle(
        low.strikeType === "greater_or_equal" ? low.floorStrike - 0.01 : low.floorStrike,
        legs,
        1,
        totalDebit,
      );
      const leaveHigh = settle(
        high.strikeType === "greater_or_equal" ? high.floorStrike : high.floorStrike + 1,
        legs,
        1,
        totalDebit,
      );
      const leave = cents(Math.min(leaveLow, leaveHigh));
      let stay = Infinity;
      let hit = -Infinity;
      for (const bucket of insideBuckets) {
        const value = settle((bucket.floorStrike + bucket.capStrike) / 2, legs, 1, totalDebit);
        stay = Math.min(stay, value);
        hit = Math.max(hit, value);
      }
      stay = cents(stay);
      hit = cents(hit);
      if (!(stay > 0)) continue;
      const lowName = low.label.replace(" or above", "");
      const highName = high.label.replace(" or above", "");
      rows.push({
        id: `${low.ticker}|${high.ticker}`,
        label: `${lowName} to ${highName}`,
        sublabel: `${insideBuckets.length} range bucket${insideBuckets.length === 1 ? "" : "s"} inside`,
        package: {
          legs,
          illiquid: false,
          sizeShort: sizeShort(legs),
          fee,
          totalDebit,
          worstCase: leave,
          spotPnl: stay,
          covered: leave >= -0.005,
          summary: `${contracts} YES + ${contracts} NO + ${insideBuckets.length} buckets`,
          story,
          metrics: [
            { label: "If it stays in the band", value: stay },
            { label: "If it lands in a bucket", value: hit },
            { label: "If it leaves the band", value: leave },
            { label: "All-in debit", value: totalDebit },
            { label: "Taker fee", value: fee },
          ],
        },
      });
    }
  }

  rows.sort((a, b) => b.package.spotPnl - a.package.spotPnl || b.package.worstCase - a.package.worstCase);
  const kept = rows.filter((row) => -row.package.worstCase <= row.package.spotPnl * 1.25).slice(0, 20);
  const shown = kept.length ? kept : rows.slice(0, 20);
  const recommendation = recommend(shown, (pack) => pack.spotPnl, (pack) => !pack.sizeShort);
  const best = shown.find((row) => row.id === recommendation.id);

  return {
    id: "box",
    name: "Range boost",
    blurb: "Paid if it stays, plus the range buckets inside the band. Staying pays. Hitting a bucket pays more. Leaving loses more.",
    stayLabel: "If it stays",
    layout: "band",
    rows: shown,
    recommendedId: recommendation.id,
    recommendedIlliquid: false,
    preview: best ? `${moneyText(best.package.spotPnl)} if it stays` : "No range boost",
  };
}

function dollars(value) {
  return Math.round(value).toLocaleString("en-US");
}

function buildRange(input) {
  const { markets, spot, feeMultiplier, daily } = input;
  const asset = input.asset ?? { name: "Bitcoin", share: "GBTC" };
  const usable = markets.filter((market) => tradable(market.yesAsk) && tradable(market.noAsk));
  const lows = usable.filter((market) => market.floorStrike < spot);
  const highs = usable.filter((market) => market.floorStrike > spot);
  const minWidth = input.minBandWidth ?? 1000;
  const cushion = Math.max(input.minCushion ?? 2000, spot * (input.cushionPct ?? 0.025));
  const bands = [];

  for (const low of lows) {
    for (const high of highs) {
      const width = high.floorStrike - low.floorStrike;
      if (width < minWidth) continue;
      const unit = low.yesAsk + high.noAsk;
      let contracts = Math.max(1, Math.min(1500, Math.floor(500 / unit)));
      const yesSize = low.yesAskSize;
      const noSize = high.yesBidSize;
      if (yesSize != null && yesSize >= 1) contracts = Math.min(contracts, Math.floor(yesSize));
      if (noSize != null && noSize >= 1) contracts = Math.min(contracts, Math.floor(noSize));
      if (contracts < 1) continue;
      const yesFee = kalshiFee(contracts, low.yesAsk, feeMultiplier);
      const noFee = kalshiFee(contracts, high.noAsk, feeMultiplier);
      const fee = cents(yesFee + noFee);
      const totalDebit = cents(contracts * unit + fee);
      const legs = [
        kalshiLeg({ side: "yes", market: low, ask: low.yesAsk, contracts }),
        kalshiLeg({ side: "no", market: high, ask: high.noAsk, contracts }),
      ];
      const inside = cents(2 * contracts - totalDebit);
      const outside = cents(contracts - totalDebit);
      if (inside <= 0) continue;
      const lowName = low.label.replace(" or above", "");
      const highName = high.label.replace(" or above", "");
      bands.push({
        id: `${low.ticker}|${high.ticker}`,
        label: `${lowName} to ${highName}`,
        sublabel: `$${dollars(width)} wide`,
        width,
        package: {
          legs,
          illiquid: false,
          sizeShort: sizeShort(legs),
          fee,
          totalDebit,
          worstCase: outside,
          spotPnl: inside,
          covered: outside >= -0.005,
          summary: `1 YES ${lowName} + 1 NO ${highName}`,
          story: input.rangeStory
            ?? (asset.name === "Bitcoin"
              ? (daily
                ? "Both contracts pay if the 5pm settlement stays inside the band. If it leaves, only one pays. The count spends about $500, so a flat finish shows up as dollars rather than cents. Nothing here needs Bitcoin to rise."
                : "Both contracts pay if Friday’s print stays inside the band. If it leaves, only one pays. The count spends about $500, so a flat finish shows up as dollars rather than cents. Nothing here needs Bitcoin to rise.")
              : `Both contracts pay if the settlement stays inside the band. If it leaves, only one pays. The count spends about $500, so a flat finish shows up as dollars rather than cents. Nothing here needs ${asset.name} to rise.`),
          metrics: [
            { label: "If it stays inside", value: inside },
            { label: "If it leaves the band", value: outside },
            { label: "Band width", value: width, whole: true },
            { label: "All-in debit", value: totalDebit },
            { label: "Taker fee", value: fee },
          ],
        },
      });
    }
  }

  bands.sort((a, b) => b.package.spotPnl - a.package.spotPnl || b.width - a.width);
  const roomy = bands.filter((band) => band.width >= cushion);
  const recommended = roomy[0] || bands[0] || null;
  const rows = bands.slice(0, 30);
  if (recommended && !rows.some((band) => band.id === recommended.id)) rows.unshift(recommended);

  return {
    id: "range",
    name: "Paid if it stays",
    blurb: daily || asset.name !== "Bitcoin"
      ? "YES under today’s price and NO over it. Both pay when the settlement lands between them."
      : "YES under today’s price and NO over it. Both pay when Friday lands between them.",
    stayLabel: "If it stays inside",
    layout: "band",
    rows,
    recommendedId: recommended?.id ?? null,
    recommendedIlliquid: false,
    preview: recommended
      ? `${moneyText(recommended.package.spotPnl)} inside ${recommended.sublabel}`
      : "No band pays",
  };
}

function buildCarry(direction, input) {
  const { markets, options, spot, btcPerShare, expiration, feeMultiplier } = input;
  const asset = input.asset ?? { name: "Bitcoin", share: "GBTC" };
  const rally = direction === "rally";
  const cushion = spot * (input.carryCushionPct ?? 0.015);
  const budget = input.budget ?? 500;
  const maxContracts = input.maxCarryContracts ?? 1500;
  const packs = [];

  for (const market of markets) {
    const distanceOk = rally
      ? market.floorStrike <= spot - cushion
      : market.floorStrike >= spot + cushion;
    if (!distanceOk) continue;
    const ask = rally ? market.yesAsk : market.noAsk;
    const side = rally ? "yes" : "no";
    if (!tradable(ask)) continue;

    for (const option of options) {
      const right = rally ? "call" : "put";
      const optionAsk = rally ? option.callAsk : option.putAsk;
      const optionBid = rally ? option.callBid : option.putBid;
      if (!(optionAsk > 0)) continue;
      const optionDebit = 100 * optionAsk;
      const room = budget - optionDebit;
      if (!(room > ask)) continue;
      let contracts = Math.min(maxContracts, Math.floor(room / ask));
      const quotedSize = side === "yes" ? market.yesAskSize : market.yesBidSize;
      if (quotedSize != null && quotedSize >= 1) contracts = Math.min(contracts, Math.floor(quotedSize));
      if (contracts < 1) continue;

      const fee = kalshiFee(contracts, ask, feeMultiplier);
      const totalDebit = cents(optionDebit + contracts * ask + fee);
      const optionSymbol = rally ? option.callSymbol : option.putSymbol;
      const legs = [
        optionLeg({ right, strike: option.strike, ask: optionAsk, bid: optionBid, expiration, symbol: optionSymbol }),
        kalshiLeg({ side, market, ask, contracts }),
      ];
      const spotPnl = cents(settle(spot, legs, btcPerShare, totalDebit));
      if (spotPnl <= 0) continue;
      const worstCase = worstSample(legs, btcPerShare, totalDebit, spot);
      packs.push({
        market,
        pack: {
          legs,
          illiquid: !(optionBid > 0),
          sizeShort: sizeShort(legs),
          fee,
          totalDebit,
          worstCase,
          spotPnl,
          covered: worstCase >= -0.005,
          summary: `1× ${option.strike} ${right} + ${contracts} ${side.toUpperCase()}`,
          story: rally
            ? `The YES pays if ${asset.name} stays above the line, even when the call expires. The call adds $100 per extra $1 of ${asset.share} above its strike. Falling through the line can lose the debit.`
            : `The NO pays if ${asset.name} stays below the line, even when the put expires. The put adds $100 per extra $1 of ${asset.share} below its strike. Rallying through the line can lose the debit.`,
          metrics: [
            { label: rally ? "If it stays above the line" : "If it stays below the line", value: spotPnl },
            { label: rally ? "If it falls through" : "If it rallies through", value: worstCase },
            { label: "All-in debit", value: totalDebit },
            { label: "Taker fee", value: fee },
          ],
        },
      });
    }
  }

  const rowsByMarket = new Map();
  for (const item of packs) {
    const current = rowsByMarket.get(item.market.ticker);
    const better = !current || preferCarry(item.pack, current.pack) === item.pack;
    if (better) rowsByMarket.set(item.market.ticker, item);
  }

  const rows = [...rowsByMarket.values()].map((item) => marketRow(
    item.market,
    btcPerShare,
    item.pack,
    null,
    item.pack.spotPnl,
  ));
  rows.sort((a, b) => b.package.spotPnl - a.package.spotPnl || b.package.worstCase - a.package.worstCase);
  const kept = rows.slice(0, 25);
  const recommendation = recommend(kept, (pack) => pack.spotPnl, (pack) => !pack.illiquid);

  return {
    id: rally ? "rally" : "drop",
    name: rally ? "Stay or rally" : "Stay or drop",
    blurb: rally
      ? `YES under today’s ${asset.name} price, plus a call. Flat or up can pay. A drop through the line loses the debit.`
      : `NO over today’s ${asset.name} price, plus a put. Flat or down can pay. A rally through the line loses the debit.`,
    stayLabel: rally ? "If it stays up" : "If it stays down",
    layout: "market",
    rows: kept,
    recommendedId: recommendation.id,
    recommendedIlliquid: recommendation.illiquid,
    preview: preview(kept, recommendation.id, "spot"),
  };
}

function preferCarry(current, next) {
  if (!current) return next;
  if (!next) return current;
  if (current.illiquid !== next.illiquid) return current.illiquid ? next : current;
  if (next.spotPnl > current.spotPnl + 0.01) return next;
  if (current.spotPnl > next.spotPnl + 0.01) return current;
  return next.worstCase > current.worstCase ? next : current;
}

function buildHedge(direction, input) {
  const { markets, options, spot, btcPerShare, expiration, feeMultiplier } = input;
  const asset = input.asset ?? { name: "Bitcoin", share: "GBTC" };
  const up = direction === "up";
  const budget = input.budget ?? 500;
  const maxContracts = input.maxHedgeContracts ?? 800;
  const packs = [];

  for (const market of markets) {
    const mapped = market.floorStrike * btcPerShare;
    const side = up ? "yes" : "no";
    const ask = up ? market.yesAsk : market.noAsk;
    const betHolds = up ? market.floorStrike < spot : market.floorStrike > spot;
    if (!betHolds || !tradable(ask)) continue;
    const breakPrice = up
      ? (market.strikeType === "greater_or_equal" ? market.floorStrike - 0.01 : market.floorStrike)
      : (market.strikeType === "greater_or_equal" ? market.floorStrike : market.floorStrike + 0.5);

    for (const option of options) {
      const right = up ? "put" : "call";
      const optionAsk = up ? option.putAsk : option.callAsk;
      const optionBid = up ? option.putBid : option.callBid;
      const protects = up ? option.strike > mapped : option.strike < mapped;
      if (!(optionAsk > 0) || !protects) continue;

      const optionDebit = 100 * optionAsk;
      const room = budget - optionDebit;
      if (!(room > ask)) continue;
      const quotedSize = side === "yes" ? market.yesAskSize : market.yesBidSize;
      const nakedCap = Math.min(maxContracts, Math.floor(room / ask));
      let best = null;
      const limit = quotedSize != null && quotedSize >= 1 ? Math.min(nakedCap, Math.floor(quotedSize)) : nakedCap;
      const optionSymbol = up ? option.putSymbol : option.callSymbol;
      for (let count = 1; count <= limit; count += Math.max(1, Math.floor(limit / 40))) {
        const fee = kalshiFee(count, ask, feeMultiplier);
        const totalDebit = cents(optionDebit + count * ask + fee);
        const legs = [
          optionLeg({ right, strike: option.strike, ask: optionAsk, bid: optionBid, expiration, symbol: optionSymbol }),
          kalshiLeg({ side, market, ask, contracts: count }),
        ];
        const held = cents(settle(spot, legs, btcPerShare, totalDebit));
        const broke = cents(settle(breakPrice, legs, btcPerShare, totalDebit));
        const nakedBroke = cents(settle(breakPrice, [kalshiLeg({ side, market, ask, contracts: count })], btcPerShare, cents(count * ask + fee)));
        if (!(held > 0) || !(broke > nakedBroke + 0.5)) continue;
        const worstCase = worstSample(legs, btcPerShare, totalDebit, spot);
        const pack = {
          legs,
          illiquid: !(optionBid > 0),
          sizeShort: sizeShort(legs),
          fee,
          totalDebit,
          worstCase,
          spotPnl: held,
          covered: worstCase >= -0.005,
          summary: `1× ${option.strike} ${right} protects ${count} ${side.toUpperCase()}`,
          story: up
            ? `The YES is the bet. It pays if ${asset.name} stays above the line. The put is only protection: it cuts the loss if price falls through, and it does not need to erase that loss. You still profit if the bet holds.`
            : `The NO is the bet. It pays if ${asset.name} stays below the line. The call is only protection: it cuts the loss if price rallies through, and it does not need to erase that loss. You still profit if the bet holds.`,
          metrics: [
            { label: "If the bet holds", value: held },
            { label: "If the line breaks", value: broke },
            { label: "Severe adverse move", value: worstCase },
            { label: "All-in debit", value: totalDebit },
            { label: "Taker fee", value: fee },
          ],
        };
        if (!best || pack.spotPnl > best.spotPnl + 0.01 || (Math.abs(pack.spotPnl - best.spotPnl) <= 0.01 && pack.worstCase > best.worstCase)) {
          best = pack;
        }
      }
      if (!best) continue;
      packs.push({ market, pack: best });
    }
  }

  const rowsByMarket = new Map();
  for (const item of packs) {
    const current = rowsByMarket.get(item.market.ticker);
    if (!current || hedgeBetter(item.pack, current.pack)) rowsByMarket.set(item.market.ticker, item);
  }

  const rows = [...rowsByMarket.values()].map((item) => marketRow(
    item.market,
    btcPerShare,
    item.pack,
    null,
    item.pack.worstCase,
  ));
  rows.sort((a, b) => b.package.spotPnl - a.package.spotPnl || b.package.worstCase - a.package.worstCase);
  const kept = rows.slice(0, 25);
  const recommendation = recommend(kept, (pack) => pack.spotPnl, (pack) => !pack.illiquid);

  return {
    id: up ? "hedgeup" : "hedgedown",
    name: up ? "Hedged up" : "Hedged down",
    blurb: up
      ? `Bet YES that ${asset.name} stays above a line. A put trims the loss if it falls through. You still profit if the bet holds.`
      : `Bet NO that ${asset.name} stays below a line. A call trims the loss if it rallies through. You still profit if the bet holds.`,
    stayLabel: "If the bet holds",
    layout: "market",
    rows: kept,
    recommendedId: recommendation.id,
    recommendedIlliquid: recommendation.illiquid,
    preview: preview(kept, recommendation.id, "spot"),
  };
}

function hedgeBetter(next, current) {
  if (!current) return true;
  if (next.illiquid !== current.illiquid) return !next.illiquid;
  if (next.spotPnl > current.spotPnl + 0.01) return true;
  if (current.spotPnl > next.spotPnl + 0.01) return false;
  return next.worstCase > current.worstCase;
}

function recommend(rows, score, ok) {
  let best = null;
  let id = null;
  let illiquid = false;
  const pool = rows.filter((row) => row.package && ok(row.package));
  const source = pool.length ? pool : rows.filter((row) => row.package);
  for (const row of source) {
    const value = score(row.package);
    if (!best || value > score(best) + 0.001) {
      best = row.package;
      id = row.id;
      illiquid = !pool.length;
    }
  }
  return { id, illiquid };
}

function moneyText(value) {
  const abs = Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return value < 0 ? `−$${abs}` : `+$${abs}`;
}

function preview(rows, id, field) {
  const row = rows.find((item) => item.id === id);
  if (!row?.package) return "No trade";
  if (field === "worst") return `${moneyText(row.package.worstCase)} worst case`;
  return `${moneyText(row.package.spotPnl)} if it stays`;
}

export function buildStrategies(input) {
  const optionStrategies = input.includeOptions === false
    ? []
    : [
      buildCarry("rally", input),
      buildCarry("drop", input),
      buildHedge("up", input),
      buildHedge("down", input),
    ];
  const strategies = [
    buildRange(input),
    ...optionStrategies,
    ...(input.includeBox === false ? [] : [buildBox(input)]),
  ];
  return Object.fromEntries(strategies.map((strategy) => [strategy.id, strategy]));
}
