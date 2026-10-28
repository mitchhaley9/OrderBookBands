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

export function settle(btc, legs, btcPerShare, totalDebit) {
  const gbtc = btc * btcPerShare;
  let value = 0;
  for (const leg of legs) {
    if (leg.kind === "option") {
      const intrinsic = leg.right === "call"
        ? Math.max(gbtc - leg.strike, 0)
        : Math.max(leg.strike - gbtc, 0);
      value += 100 * (leg.contracts || 1) * intrinsic;
    } else if (leg.side === "yes") {
      if (btc > leg.floorStrike) value += leg.contracts;
    } else if (btc <= leg.floorStrike) {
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

function optionLeg({ right, strike, ask, bid, expiration }) {
  return {
    kind: "option",
    right,
    strike,
    ask,
    bid,
    contracts: 1,
    symbol: occSymbol(expiration, right, strike),
    illiquid: !(bid > 0),
  };
}

function kalshiLeg({ side, market, ask, contracts }) {
  return {
    kind: "kalshi",
    side,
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

function bandQuote(low, high, contracts, feeMultiplier) {
  const unit = low.yesAsk + high.noAsk;
  const fee = cents(kalshiFee(contracts, low.yesAsk, feeMultiplier) + kalshiFee(contracts, high.noAsk, feeMultiplier));
  const totalDebit = cents(contracts * unit + fee);
  return {
    fee,
    totalDebit,
    inside: cents(2 * contracts - totalDebit),
    outside: cents(contracts - totalDebit),
  };
}

function limitContracts(low, high, want) {
  let contracts = want;
  if (low.yesAskSize != null && low.yesAskSize >= 1) contracts = Math.min(contracts, Math.floor(low.yesAskSize));
  if (high.yesBidSize != null && high.yesBidSize >= 1) contracts = Math.min(contracts, Math.floor(high.yesBidSize));
  return contracts;
}

function makeBandRow(low, high, spot, contracts, feeMultiplier, story) {
  const quote = bandQuote(low, high, contracts, feeMultiplier);
  const lowName = low.label.replace(" or above", "");
  const highName = high.label.replace(" or above", "");
  const width = high.floorStrike - low.floorStrike;
  const legs = [
    kalshiLeg({ side: "yes", market: low, ask: low.yesAsk, contracts }),
    kalshiLeg({ side: "no", market: high, ask: high.noAsk, contracts }),
  ];
  return {
    id: `${low.ticker}|${high.ticker}`,
    label: `${lowName} to ${highName}`,
    sublabel: `$${dollars(width)} wide`,
    width,
    cushion: Math.min(spot - low.floorStrike, high.floorStrike - spot),
    package: {
      legs,
      illiquid: false,
      sizeShort: sizeShort(legs),
      fee: quote.fee,
      totalDebit: quote.totalDebit,
      worstCase: quote.outside,
      spotPnl: quote.inside,
      covered: quote.outside >= -0.005,
      summary: `${contracts} YES ${lowName} + ${contracts} NO ${highName}`,
      story,
      metrics: [
        { label: "If it stays inside", value: quote.inside },
        { label: "If it leaves the band", value: quote.outside },
        { label: "Band width", value: width, whole: true },
        { label: "All-in debit", value: quote.totalDebit },
        { label: "Taker fee", value: quote.fee },
      ],
    },
  };
}

function buildSmallWin({ markets, spot, feeMultiplier }) {
  const usable = markets.filter((market) => tradable(market.yesAsk) && tradable(market.noAsk));
  const pairs = [];
  for (const low of usable) {
    for (const high of usable) {
      if (!(low.floorStrike < spot && high.floorStrike > spot)) continue;
      const one = bandQuote(low, high, 1, feeMultiplier);
      if (one.inside <= 0.02) continue;
      pairs.push({ low, high, one });
    }
  }

  let cushion = 0;
  for (const pct of [0.06, 0.05, 0.04, 0.03, 0.025, 0.02]) {
    const distance = spot * pct;
    if (pairs.some((pair) => spot - pair.low.floorStrike >= distance && pair.high.floorStrike - spot >= distance)) {
      cushion = distance;
      break;
    }
  }

  const smallWinStory = "You win a few dollars if Friday’s print stays inside this wide band. That is the likely case, not a lock. If Bitcoin leaves the band, the loss is larger than the win. The count is capped so that loss stays near $100.";
  const rows = [];
  for (const pair of pairs) {
    const down = spot - pair.low.floorStrike;
    const up = pair.high.floorStrike - spot;
    if (cushion > 0 && (down < spot * 0.02 || up < spot * 0.02)) continue;
    const byWin = Math.ceil(10 / pair.one.inside);
    const byLoss = pair.one.outside >= 0 ? byWin : Math.floor(100 / Math.max(0.01, -pair.one.outside));
    const contracts = limitContracts(pair.low, pair.high, Math.max(1, Math.min(200, byWin, byLoss)));
    if (contracts < 1) continue;
    const row = makeBandRow(pair.low, pair.high, spot, contracts, feeMultiplier, smallWinStory);
    if (row.package.spotPnl < 1) continue;
    rows.push(row);
  }

  rows.sort((a, b) => b.cushion - a.cushion || b.package.spotPnl - a.package.spotPnl);
  const locked = rows.filter((row) => row.package.covered);
  const roomy = rows.filter((row) => row.cushion + 1 >= cushion);
  const recommended = locked[0] || roomy[0] || rows[0] || null;
  const kept = rows.slice(0, 20);
  if (recommended && !kept.some((row) => row.id === recommended.id)) kept.unshift(recommended);

  return {
    id: "smallwin",
    name: "Small win",
    blurb: "Widest band that still pays a few dollars if Friday stays inside. Leaving it loses more. Likely, not locked.",
    stayLabel: "If it stays inside",
    layout: "band",
    rows: kept,
    recommendedId: recommended?.id ?? null,
    recommendedIlliquid: false,
    preview: recommended
      ? `${moneyText(recommended.package.spotPnl)} inside ${recommended.sublabel}`
      : "No small win",
  };
}

function dollars(value) {
  return Math.round(value).toLocaleString("en-US");
}

function buildRange({ markets, spot, feeMultiplier }) {
  const usable = markets.filter((market) => tradable(market.yesAsk) && tradable(market.noAsk));
  const lows = usable.filter((market) => market.floorStrike < spot);
  const highs = usable.filter((market) => market.floorStrike > spot);
  const minWidth = 1000;
  const cushion = Math.max(2000, spot * 0.025);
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
          story: "Both contracts pay if Friday’s print stays inside the band. If it leaves, only one pays. The count spends about $500, so a flat finish shows up as dollars rather than cents. Nothing here needs Bitcoin to rise.",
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
    blurb: "YES under today’s price and NO over it. Both pay when Friday lands between them.",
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
  const rally = direction === "rally";
  const cushion = spot * 0.015;
  const budget = 500;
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
      let contracts = Math.min(1500, Math.floor(room / ask));
      const quotedSize = side === "yes" ? market.yesAskSize : market.yesBidSize;
      if (quotedSize != null && quotedSize >= 1) contracts = Math.min(contracts, Math.floor(quotedSize));
      if (contracts < 1) continue;

      const fee = kalshiFee(contracts, ask, feeMultiplier);
      const totalDebit = cents(optionDebit + contracts * ask + fee);
      const legs = [
        optionLeg({ right, strike: option.strike, ask: optionAsk, bid: optionBid, expiration }),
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
            ? "The YES pays if Bitcoin stays above the line, even when the call expires. The call adds $100 per extra $1 of GBTC above its strike. Falling through the line can lose the debit."
            : "The NO pays if Bitcoin stays below the line, even when the put expires. The put adds $100 per extra $1 of GBTC below its strike. Rallying through the line can lose the debit.",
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
      ? "YES under today’s price, plus a call. Flat or up can pay. A drop through the line loses the debit."
      : "NO over today’s price, plus a put. Flat or down can pay. A rally through the line loses the debit.",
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
  const up = direction === "up";
  const packs = [];

  for (const market of markets) {
    const mapped = market.floorStrike * btcPerShare;
    const side = up ? "yes" : "no";
    const ask = up ? market.yesAsk : market.noAsk;
    const betHolds = up ? market.floorStrike < spot : market.floorStrike > spot;
    if (!betHolds || !tradable(ask)) continue;
    const breakPrice = up ? market.floorStrike : market.floorStrike + 0.5;

    for (const option of options) {
      const right = up ? "put" : "call";
      const optionAsk = up ? option.putAsk : option.callAsk;
      const optionBid = up ? option.putBid : option.callBid;
      const protects = up ? option.strike > mapped : option.strike < mapped;
      if (!(optionAsk > 0) || !protects) continue;

      const gap = up ? option.strike - mapped : mapped - option.strike;
      const cover = 100 * gap;
      const optionDebit = 100 * optionAsk;
      if (cover <= optionDebit) continue;

      const intrinsicNow = up
        ? 100 * Math.max(option.strike - spot * btcPerShare, 0)
        : 100 * Math.max(spot * btcPerShare - option.strike, 0);
      let contracts = Math.max(1, Math.round(cover - intrinsicNow));
      const quotedSize = side === "yes" ? market.yesAskSize : market.yesBidSize;
      if (quotedSize != null && quotedSize >= 1) contracts = Math.min(contracts, Math.floor(quotedSize));
      contracts = Math.min(1500, contracts);
      if (contracts < 1) continue;

      const counts = [...new Set([contracts, Math.max(1, contracts - 1), contracts + 1])];
      let best = null;
      for (const count of counts) {
        if (quotedSize != null && count > quotedSize) continue;
        const fee = kalshiFee(count, ask, feeMultiplier);
        const totalDebit = cents(optionDebit + count * ask + fee);
        const legs = [
          optionLeg({ right, strike: option.strike, ask: optionAsk, bid: optionBid, expiration }),
          kalshiLeg({ side, market, ask, contracts: count }),
        ];
        const held = cents(settle(spot, legs, btcPerShare, totalDebit));
        const broke = cents(settle(breakPrice, legs, btcPerShare, totalDebit));
        const worstCase = Math.min(held, broke);
        const pack = {
          legs,
          illiquid: !(optionBid > 0),
          sizeShort: sizeShort(legs),
          fee,
          totalDebit,
          worstCase: cents(worstCase),
          spotPnl: held,
          covered: held > 0 && broke >= -0.5,
          summary: `1× ${option.strike} ${right} protects ${count} ${side.toUpperCase()}`,
          story: up
            ? "The YES is the bet that Bitcoin stays above the line. The put is the protection: its strike is above the mapped price of that line, so the put is already in the money if the bet loses. The count is set so that protection covers the YES cost there, while a finish at today’s price still clears the put premium."
            : "The NO is the bet that Bitcoin stays below the line. The call is the protection: its strike is below the mapped price of that line, so the call is already in the money if the bet loses. The count is set so that protection covers the NO cost there, while a finish at today’s price still clears the call premium.",
          metrics: [
            { label: "If the bet holds", value: held },
            { label: "If the line breaks", value: broke },
            { label: "All-in debit", value: totalDebit },
            { label: "Taker fee", value: fee },
          ],
        };
        if (!best || pack.worstCase > best.worstCase + 0.01 || (Math.abs(pack.worstCase - best.worstCase) <= 0.01 && pack.spotPnl > best.spotPnl)) {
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
  rows.sort((a, b) => {
    if (a.package.covered !== b.package.covered) return a.package.covered ? -1 : 1;
    return b.package.worstCase - a.package.worstCase || b.package.spotPnl - a.package.spotPnl;
  });
  const kept = rows.slice(0, 25);
  const recommendation = recommend(kept, (pack) => pack.worstCase, (pack) => !pack.illiquid && pack.covered);
  const fallback = recommendation.id ? recommendation : recommend(kept, (pack) => pack.worstCase, (pack) => !pack.illiquid);

  return {
    id: up ? "hedgeup" : "hedgedown",
    name: up ? "Hedged up" : "Hedged down",
    blurb: up
      ? "Bet YES that Bitcoin stays above a line. A put pays if that bet loses."
      : "Bet NO that Bitcoin stays below a line. A call pays if that bet loses.",
    stayLabel: "If the bet holds",
    layout: "market",
    rows: kept,
    recommendedId: fallback.id,
    recommendedIlliquid: fallback.illiquid,
    preview: fallback.id
      ? `${moneyText(kept.find((row) => row.id === fallback.id)?.package.spotPnl ?? 0)} if the bet holds`
      : "No hedge",
  };
}

function hedgeBetter(next, current) {
  if (!current) return true;
  if (next.illiquid !== current.illiquid) return !next.illiquid;
  if (next.covered !== current.covered) return next.covered;
  if (next.worstCase > current.worstCase + 0.01) return true;
  if (current.worstCase > next.worstCase + 0.01) return false;
  return next.spotPnl > current.spotPnl;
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
  const strategies = [
    buildRange(input),
    buildCarry("rally", input),
    buildCarry("drop", input),
    buildHedge("up", input),
    buildHedge("down", input),
    buildSmallWin(input),
  ];
  return Object.fromEntries(strategies.map((strategy) => [strategy.id, strategy]));
}
