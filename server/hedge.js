// Balanced sizes the option and the opposite Kalshi contract so the two worst
// spots lose about the same. That usually leaves a flat Bitcoin finish near
// that loss. The other strategies instead pay when price stays near today.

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

function evaluateBalanced(spec) {
  const gap = spec.right === "call" ? spec.mapped - spec.strike : spec.strike - spec.mapped;
  if (!(gap > 0) || !(spec.ask > 0) || !tradable(spec.kalshiAsk)) return null;

  const intrinsic = 100 * gap;
  const counts = [...new Set([Math.floor(intrinsic), Math.ceil(intrinsic)])].filter((n) => n >= 1);
  if (!counts.length) return null;

  const optionDebit = 100 * spec.ask;
  let best = null;
  for (const contracts of counts) {
    const fee = kalshiFee(contracts, spec.kalshiAsk, spec.feeMultiplier);
    const kalshiDebit = contracts * spec.kalshiAsk;
    const totalDebit = cents(optionDebit + kalshiDebit + fee);
    const pnlWorthless = contracts * (1 - spec.kalshiAsk) - fee - optionDebit;
    const pnlJustBeyond = intrinsic - optionDebit - kalshiDebit - fee;
    const worstCase = Math.min(pnlWorthless, pnlJustBeyond);
    const legs = [
      optionLeg({
        right: spec.right,
        strike: spec.strike,
        ask: spec.ask,
        bid: spec.bid,
        expiration: spec.expiration,
      }),
      kalshiLeg({
        side: spec.kalshiSide,
        market: spec.market,
        ask: spec.kalshiAsk,
        contracts,
      }),
    ];
    const spotPnl = cents(settle(spec.spot, legs, spec.btcPerShare, totalDebit));
    const pack = {
      legs,
      illiquid: !(spec.bid > 0),
      sizeShort: sizeShort(legs),
      fee,
      totalDebit,
      worstCase: cents(worstCase),
      spotPnl,
      covered: worstCase >= -0.005,
      summary: `1× ${spec.strike} ${spec.right} + ${contracts} ${spec.kalshiSide.toUpperCase()}`,
      story: spec.right === "call"
        ? "Each extra $1 GBTC finishes above the mapped price adds $100. A flat finish is near the worst case, because the NO payout is spent covering the call."
        : "Each extra $1 GBTC finishes below the mapped price adds $100. A flat finish is near the worst case, because the YES payout is spent covering the put.",
      metrics: [
        { label: "If price is unchanged", value: spotPnl },
        { label: "Worst case", value: cents(worstCase) },
        { label: spec.right === "call" ? "Call expires worthless" : "Put expires worthless", value: cents(pnlWorthless) },
        { label: spec.right === "call" ? "Just above the Kalshi line" : "At the Kalshi line", value: cents(pnlJustBeyond) },
        { label: "All-in debit", value: totalDebit },
        { label: "Taker fee", value: fee },
      ],
    };
    if (
      !best ||
      pack.worstCase > best.worstCase + 0.001 ||
      (Math.abs(pack.worstCase - best.worstCase) <= 0.001 && pack.totalDebit < best.totalDebit)
    ) {
      best = pack;
    }
  }
  return best;
}

function preferWorst(current, next) {
  if (!next) return current;
  if (!current) return next;
  if (next.worstCase > current.worstCase + 0.001) return next;
  if (current.worstCase > next.worstCase + 0.001) return current;
  return next.totalDebit < current.totalDebit ? next : current;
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

function buildBalanced({ markets, options, spot, btcPerShare, expiration, feeMultiplier }) {
  const rows = markets.map((market) => {
    const mapped = market.floorStrike * btcPerShare;
    const packs = [];
    for (const option of options) {
      packs.push(evaluateBalanced({
        right: "call",
        strike: option.strike,
        bid: option.callBid,
        ask: option.callAsk,
        mapped,
        kalshiSide: "no",
        kalshiAsk: market.noAsk,
        market,
        spot,
        btcPerShare,
        expiration,
        feeMultiplier,
      }));
      packs.push(evaluateBalanced({
        right: "put",
        strike: option.strike,
        bid: option.putBid,
        ask: option.putAsk,
        mapped,
        kalshiSide: "yes",
        kalshiAsk: market.yesAsk,
        market,
        spot,
        btcPerShare,
        expiration,
        feeMultiplier,
      }));
    }
    const found = packs.filter(Boolean);
    const executable = found.filter((pack) => !pack.illiquid).reduce(preferWorst, null);
    const illiquid = found.filter((pack) => pack.illiquid).reduce(preferWorst, null);
    const trade = executable || illiquid;
    const alternate = executable && illiquid && illiquid.worstCase > executable.worstCase + 0.01 ? illiquid : null;
    const sortWorst = Math.max(trade?.worstCase ?? -Infinity, alternate?.worstCase ?? -Infinity);
    return marketRow(market, btcPerShare, trade, alternate, Number.isFinite(sortWorst) ? sortWorst : null);
  });

  rows.sort((a, b) => {
    if (a.sortWorst == null && b.sortWorst == null) return a.floorStrike - b.floorStrike;
    if (a.sortWorst == null) return 1;
    if (b.sortWorst == null) return -1;
    return b.sortWorst - a.sortWorst || a.floorStrike - b.floorStrike;
  });

  const recommendation = recommend(rows, (pack) => pack.worstCase, (pack) => !pack.illiquid);
  return {
    id: "balanced",
    name: "Smallest loss",
    blurb: "Caps the worst two spots. A flat Friday is near that loss, not a profit.",
    stayLabel: "If unchanged",
    layout: "market",
    rows,
    recommendedId: recommendation.id,
    recommendedIlliquid: recommendation.illiquid,
    preview: preview(rows, recommendation.id, "worst"),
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
      const line = market.label.replace(" or above", "");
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
        line,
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
    buildBalanced(input),
  ];
  return Object.fromEntries(strategies.map((strategy) => [strategy.id, strategy]));
}
