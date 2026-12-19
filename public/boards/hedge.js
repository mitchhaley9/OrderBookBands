let config = null;

const state = {
  board: null,
  cadence: null,
  strategy: "range",
  eventTicker: "",
  selected: null,
  useAlternate: false,
  sliderValue: null,
  sliderTouched: false,
  bounds: null,
  loading: false,
};

const ORDER = ["range", "rally", "drop", "hedgeup", "hedgedown", "box"];

function settlementClock(iso) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour: "numeric",
    minute: "2-digit",
  })
    .format(new Date(iso))
    .toLowerCase();
}

const $ = (id) => document.getElementById(id);

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]));
}

function money(value, digits = 2) {
  if (value == null || Number.isNaN(value)) return "—";
  const abs = Math.abs(value).toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return value < 0 ? `−$${abs}` : `$${abs}`;
}

function px(value) {
  if (value == null) return "—";
  return `$${Number(value).toFixed(2)}`;
}

function contracts(value) {
  if (value == null) return "—";
  return Number(value).toLocaleString("en-US", { maximumFractionDigits: 0 });
}

function cls(value) {
  return value > 0.005 ? "pos" : value < -0.005 ? "neg" : "";
}

function view() {
  return state.board?.strategies?.[state.strategy] ?? null;
}

function activePackage(row) {
  if (!row) return null;
  if (state.useAlternate && row.alternate) return row.alternate;
  return row.package;
}

function selectedRow() {
  if (state.forecastRow && usesForecast()) return state.forecastRow;
  return view()?.rows.find((row) => row.id === state.selected) ?? null;
}

function usesForecast() {
  return state.strategy === "range" || state.strategy === "box";
}

function quoteFee(contracts, price, multiplier) {
  if (contracts <= 0 || !(price > 0) || price >= 1) return 0;
  const raw = (multiplier ?? 1) * 0.07 * contracts * price * (1 - price);
  return Math.ceil(raw * 100 - 1e-9) / 100;
}

function quoteCents(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function lineName(label) {
  return String(label || "").replace(" or above", "");
}

function buildForecast() {
  const board = state.board;
  const low = Number(state.forecastLow);
  const high = Number(state.forecastHigh);
  if (!board?.ladder || !usesForecast() || !(low > 0) || !(high > low)) return null;
  const above = board.ladder.above.filter((market) => market.yesAsk > 0.01 && market.yesAsk < 0.99 && market.noAsk > 0.01 && market.noAsk < 0.99);
  const yes = above.filter((market) => market.floorStrike < low).sort((a, b) => b.floorStrike - a.floorStrike)[0];
  const no = above.filter((market) => market.floorStrike >= high).sort((a, b) => a.floorStrike - b.floorStrike)[0];
  if (!yes || !no) {
    return { error: "No open strikes cover that range." };
  }
  const buckets = state.strategy === "box"
    ? board.ladder.ranges.filter((bucket) => bucket.yesAsk > 0.01 && bucket.yesAsk < 0.99 && bucket.floorStrike > yes.floorStrike && bucket.capStrike <= no.floorStrike)
    : [];
  const unit = yes.yesAsk + no.noAsk + buckets.reduce((sum, bucket) => sum + bucket.yesAsk, 0);
  let contracts = Math.max(1, Math.min(800, Math.floor(500 / unit)));
  for (const size of [yes.yesAskSize, no.yesBidSize, ...buckets.map((bucket) => bucket.yesAskSize)]) {
    if (size != null && size >= 1) contracts = Math.min(contracts, Math.floor(size));
  }
  if (contracts < 1) return { error: "Not enough size at the ask for that range." };

  const rangeFee = board.rangeFeeMultiplier ?? board.feeMultiplier;
  const fee = quoteCents(
    quoteFee(contracts, yes.yesAsk, board.feeMultiplier)
    + quoteFee(contracts, no.noAsk, board.feeMultiplier)
    + buckets.reduce((sum, bucket) => sum + quoteFee(contracts, bucket.yesAsk, rangeFee), 0),
  );
  const totalDebit = quoteCents(contracts * unit + fee);
  const legs = [
    {
      kind: "kalshi",
      side: "yes",
      strikeType: yes.strikeType,
      floorStrike: yes.floorStrike,
      label: yes.label,
      ask: yes.yesAsk,
      contracts,
      size: yes.yesAskSize,
    },
    {
      kind: "kalshi",
      side: "no",
      strikeType: no.strikeType,
      floorStrike: no.floorStrike,
      label: no.label,
      ask: no.noAsk,
      contracts,
      size: no.yesBidSize,
    },
    ...buckets.map((bucket) => ({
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
  const stay = quoteCents(2 * contracts - totalDebit);
  const hit = quoteCents(stay + (buckets.length ? contracts : 0));
  const leave = quoteCents(contracts - totalDebit);
  const lowName = lineName(yes.label);
  const highName = lineName(no.label);
  return {
    id: "forecast",
    label: `${lowName} to ${highName}`,
    package: {
      legs,
      illiquid: false,
      sizeShort: legs.some((leg) => leg.size != null && leg.size < leg.contracts),
      fee,
      totalDebit,
      worstCase: leave,
      spotPnl: stay,
      story: buckets.length
        ? `Sized to your range. Both wing contracts pay anywhere inside it, and a range bucket pays an extra $1 per contract if ${config.settlementWord} lands in that slice. Outside the strikes, only one wing pays.`
        : `Sized to your range. Both contracts pay if ${config.settlementWord} finishes inside these strikes. Outside, only one pays.`,
      metrics: [
        { label: "If it finishes in your range", value: stay },
        ...(buckets.length ? [{ label: "If it also hits a bucket", value: hit }] : []),
        { label: "If it leaves the strikes", value: leave },
        { label: "All-in debit", value: totalDebit },
        { label: "Taker fee", value: fee },
      ],
    },
    note: `Uses YES above ${lowName} and NO above ${highName}${buckets.length ? `, plus ${buckets.length} range bucket${buckets.length === 1 ? "" : "s"}` : ""}.`,
  };
}

function floorsOf(pack) {
  const points = [];
  for (const leg of pack?.legs ?? []) {
    if (leg.kind !== "kalshi") continue;
    if (leg.floorStrike != null) points.push(leg.floorStrike);
    if (leg.capStrike != null) points.push(leg.capStrike);
  }
  return points;
}

function kalshiWins(leg, btc) {
  if (leg.strikeType === "between") return btc >= leg.floorStrike && btc <= leg.capStrike;
  if (leg.strikeType === "greater_or_equal") {
    return leg.side === "no" ? btc < leg.floorStrike : btc >= leg.floorStrike;
  }
  return leg.side === "no" ? btc <= leg.floorStrike : btc > leg.floorStrike;
}

function sliderBounds(rows, board) {
  const floors = rows.flatMap((row) => floorsOf(row.package)).filter((n) => n > 0);
  const minFloor = floors.length ? Math.min(...floors) : board.btc;
  const maxFloor = floors.length ? Math.max(...floors) : board.btc;
  const min = Math.min(board.btc * 0.5, minFloor * 0.85);
  const max = Math.max(board.btc * 1.35, maxFloor * 1.15);
  const step = config.sliderStep ?? 1000;
  const minFloorValue = config.sliderMinFloor ?? 1000;
  return {
    min: Math.max(minFloorValue, Math.floor(min / step) * step),
    max: Math.ceil(max / step) * step,
  };
}

function pnlAt(btc, pack, board) {
  const gbtc = btc * board.btcPerShare;
  let optionValue = 0;
  let kalshiPayout = 0;
  const parts = [];
  for (const leg of pack.legs) {
    if (leg.kind === "option") {
      const unit = leg.right === "call" ? Math.max(gbtc - leg.strike, 0) : Math.max(leg.strike - gbtc, 0);
      optionValue += 100 * (leg.contracts || 1) * unit;
    } else {
      const wins = kalshiWins(leg, btc);
      const pay = wins ? leg.contracts : 0;
      kalshiPayout += pay;
      parts.push({ side: leg.side.toUpperCase(), pay, wins });
    }
  }
  return { gbtc, optionValue, kalshiPayout, parts, pnl: optionValue + kalshiPayout - pack.totalDebit };
}

function countdown(iso) {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return "Settling";
  const minutes = Math.floor(ms / 60000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  return days > 0 ? `${days}d ${hours}h` : `${hours}h ${mins}m`;
}

function showBanner(message, isError) {
  const banner = $("banner");
  if (!message) {
    banner.innerHTML = "";
    return;
  }
  banner.innerHTML = `<p class="banner${isError ? " error" : ""}">${esc(message)}</p>`;
}

function renderStats() {
  const board = state.board;
  $("stats").innerHTML = `
    <div class="stat"><span>${esc(config.underlyingName)} · ${esc(board.btcSource)}</span><strong>${money(board.btc, 0)}</strong></div>
    <div class="stat"><span>${esc(config.shareName)}</span><strong>${money(board.gbtc)}</strong></div>
    <div class="stat"><span>1 share</span><strong>${board.btcPerShare.toFixed(6)} ${esc(config.unit)}</strong></div>
    <div class="stat"><span>Settlement</span><strong>${esc(board.expirationLabel)}</strong></div>
  `;
}

function paintCadence() {
  document.querySelectorAll("#cadence button").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.cadence === state.cadence));
  });
  $("eyebrow").textContent = config.eyebrow;
  $("risks").textContent = config.risks;
  $("slider-label").textContent = config.sliderLabel;
  $("btc-slider").setAttribute("aria-label", `Hypothetical ${config.underlyingName} settlement price`);
  $("ladder-kicker").textContent = config.ladderLabel;
  $("chart-note").textContent = config.chartNote;
  if (state.board?.event?.closeTime) {
    $("countdown-label").textContent = `Settlement · ${settlementClock(state.board.event.closeTime)} ET`;
  }
}

function renderStrategies() {
  const host = $("strategies");
  host.innerHTML = ORDER.map((id) => {
    const item = state.board.strategies[id];
    if (!item) return "";
    return `
      <button class="strategy-card" type="button" data-strategy="${esc(id)}" aria-pressed="${id === state.strategy}">
        <span class="strategy-top">
          <strong>${esc(item.name)}</strong>
          <em class="${cls(item.rows.find((row) => row.id === item.recommendedId)?.package?.spotPnl)}">${esc(item.preview)}</em>
        </span>
        <span class="strategy-blurb">${esc(item.blurb)}</span>
      </button>
    `;
  }).join("");
  host.querySelectorAll("button").forEach((button) => {
    button.addEventListener("click", () => {
      state.strategy = button.dataset.strategy;
      state.useAlternate = false;
      state.bounds = null;
      const next = view();
      state.selected = next?.recommendedId || next?.rows[0]?.id || null;
      renderStrategies();
      syncForecast();
      renderTicket();
      renderLadder();
      updateScenario();
    });
  });
}

function renderEvents() {
  const { events, event } = state.board;
  const host = $("events");
  const row = $("event-row");
  if (!events || events.length < 2) {
    host.innerHTML = "";
    if (row) row.hidden = true;
    return;
  }
  if (row) row.hidden = false;
  host.innerHTML = events.map((item) => `
    <button type="button" data-event="${esc(item.ticker)}" aria-pressed="${item.ticker === event.ticker}">
      ${esc(item.subtitle || item.title)}
    </button>
  `).join("");
  host.querySelectorAll("button").forEach((button) => {
    button.addEventListener("click", () => {
      state.eventTicker = button.dataset.event;
      state.selected = null;
      state.useAlternate = false;
      state.bounds = null;
      load();
    });
  });
}

function orderLines(pack) {
  const expiry = state.board.expirationLabel;
  const share = state.board.product.shareName;
  return pack.legs.map((leg) => {
    if (leg.kind === "option") {
      return `
        <div class="order">
          <b>Buy 1</b>
          <div class="order-detail">
            <div>${esc(share)} ${esc(expiry)} ${money(leg.strike)} ${esc(leg.right)}</div>
            <small class="mono">${esc(leg.symbol)}</small>
          </div>
          <div class="px">${px(leg.ask)}</div>
        </div>
      `;
    }
    return `
      <div class="order">
        <b>Buy ${contracts(leg.contracts)}</b>
        <div class="order-detail">
          <div>Kalshi ${esc(leg.side.toUpperCase())} · ${esc(leg.label)}</div>
          <small>${leg.size != null && leg.size < leg.contracts ? `Top of book shows ${contracts(leg.size)}` : "Ask size covers this order"}</small>
        </div>
        <div class="px">${px(leg.ask)}</div>
      </div>
    `;
  }).join("");
}

function renderTicket() {
  const current = view();
  const row = selectedRow();
  const pack = activePackage(row);
  const ticket = $("ticket");
  if (!current) return;
  const emptyHead = (title) => `
    <div class="panel-head">
      <div>
        <p class="label">Order ticket</p>
        <p class="kicker">${esc(title)}</p>
      </div>
    </div>
  `;
  if (state.board.optionsError && !usesForecast() && !pack) {
    ticket.innerHTML = `${emptyHead(current.name)}<p class="empty">${esc(state.board.optionsError)}</p>`;
    return;
  }
  if (!pack) {
    ticket.innerHTML = `${emptyHead(current.name)}<p class="empty">No quote in this strategy is profitable on these books.</p>`;
    return;
  }

  const recommended = !state.forecastRow && row.id === current.recommendedId && !state.useAlternate && !pack.illiquid;
  const kicker = state.forecastRow && usesForecast() ? "Your range" : recommended ? current.name : "Selected trade";
  let warning = "";
  if (pack.illiquid) {
    warning = `<p class="banner">This option has an ask and no bid, so it is not an executable recommendation.</p>`;
  } else if (current.recommendedIlliquid && recommended) {
    warning = `<p class="banner">No two-sided quote is available. This ticket uses an ask with no bid.</p>`;
  }
  if (pack.sizeShort) {
    warning += `<p class="banner">The Kalshi book is thinner than this order.</p>`;
  }

  const metrics = pack.metrics.map((metric) => `
    <div>
      <span>${esc(metric.label)}</span>
      <strong class="${metric.whole ? "" : cls(metric.value)}">${metric.whole ? money(metric.value, 0) : money(metric.value)}</strong>
    </div>
  `).join("");

  const alt = !state.useAlternate && row.alternate
    ? `<div class="alt">A no-bid quote prints ${money(row.alternate.worstCase)} in the worst case, closer than the quote with a bid.
        <div><button class="linkish" id="use-alt" type="button">Price that quote</button></div>
      </div>`
    : state.useAlternate
      ? `<div class="alt"><button class="linkish" id="use-main" type="button">Back to the two-sided quote</button></div>`
      : "";

  ticket.innerHTML = `
    <div class="panel-head">
      <div>
        <p class="label">Order ticket</p>
        <p class="kicker">${esc(kicker)}</p>
      </div>
      ${recommended ? `<span class="tag">Recommended</span>` : ""}
    </div>
    ${warning}
    <div class="ticket-block">
      <p class="mini-label">What you buy</p>
      <div class="orders">${orderLines(pack)}</div>
    </div>
    <div class="ticket-block">
      <p class="mini-label">What you get</p>
      <div class="metrics">${metrics}</div>
    </div>
    <p class="story">${esc(pack.story)}</p>
    ${alt}
  `;

  $("use-alt")?.addEventListener("click", () => {
    state.useAlternate = true;
    renderTicket();
    renderLadder();
    updateScenario();
  });
  $("use-main")?.addEventListener("click", () => {
    state.useAlternate = false;
    renderTicket();
    renderLadder();
    updateScenario();
  });
}

function renderLadder() {
  const current = view();
  const host = $("ladder");
  if (!current?.rows.length) {
    host.innerHTML = `<p class="empty">Nothing in this strategy clears the quotes.</p>`;
    return;
  }

  const body = current.rows.map((row) => {
    const pack = row.package;
    const selected = row.id === state.selected ? "selected" : "";
    const recommended = row.id === current.recommendedId ? "recommended" : "";
    const badges = [];
    if (pack?.covered) badges.push(`<span class="pill good">Covered</span>`);
    if (pack?.illiquid) badges.push(`<span class="pill thin">No bid</span>`);
    if (pack?.sizeShort) badges.push(`<span class="pill bad">Thin book</span>`);
    if (recommended && !pack?.illiquid) badges.push(`<span class="pill good">Recommended</span>`);
    const stay = pack ? money(pack.spotPnl) : "—";
    const worst = pack ? money(pack.worstCase) : "—";
    if (current.layout === "band" || current.layout === "flat") {
      const leaveCell = current.layout === "flat"
        ? ""
        : `<td class="num ${pack ? cls(pack.worstCase) : ""}">${worst}</td>`;
      return `
        <tr class="${selected} ${recommended}" data-id="${esc(row.id)}" tabindex="0">
          <td>
            <div class="market-name">${esc(row.label)}</div>
            <div class="muted">${esc(row.sublabel)}</div>
            ${badges.join(" ")}
          </td>
          <td class="num ${pack ? cls(pack.spotPnl) : ""}">${stay}</td>
          ${leaveCell}
          <td class="num">${pack ? money(pack.totalDebit) : "—"}</td>
        </tr>
      `;
    }
    const trade = pack
      ? pack.legs.map((leg) => leg.kind === "option"
        ? `1× ${money(leg.strike)} ${leg.right}`
        : `${contracts(leg.contracts)} ${leg.side.toUpperCase()}`).join(" + ")
      : "No trade";
    return `
      <tr class="${selected} ${recommended}" data-id="${esc(row.id)}" tabindex="0">
        <td>
          <div class="market-name">${esc(row.label)}</div>
          <div class="muted">${esc(row.sublabel || "")}</div>
        </td>
        <td class="num mono">${px(row.yesBid)} / ${px(row.yesAsk)}</td>
        <td class="num mono">${px(row.noBid)} / ${px(row.noAsk)}</td>
        <td class="num mono">${money(row.mappedGbtc)}</td>
        <td>${esc(trade)} ${badges.join(" ")}</td>
        <td class="num ${pack ? cls(pack.spotPnl) : ""}">${stay}</td>
        <td class="num ${pack ? cls(pack.worstCase) : ""}">${worst}</td>
      </tr>
    `;
  }).join("");

  const head = current.layout === "flat"
    ? `<tr><th>Bucket</th><th class="num">Any finish</th><th class="num">Debit</th></tr>`
    : current.layout === "band"
      ? `<tr><th>Band</th><th class="num">${esc(current.stayLabel)}</th><th class="num">If it leaves</th><th class="num">Debit</th></tr>`
      : `<tr><th>Market</th><th class="num">Yes bid / ask</th><th class="num">No bid / ask</th><th class="num">Maps to</th><th>Trade</th><th class="num">${esc(current.stayLabel)}</th><th class="num">Worst case</th></tr>`;

  host.innerHTML = `<table><thead>${head}</thead><tbody>${body}</tbody></table>`;
  host.querySelectorAll("tr[data-id]").forEach((tr) => {
    const select = () => {
      state.selected = tr.dataset.id;
      state.useAlternate = false;
      renderTicket();
      renderLadder();
      updateScenario();
    };
    tr.addEventListener("click", select);
    tr.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        select();
      }
    });
  });
}

function chartSegments(pack, board, bounds) {
  const floors = floorsOf(pack).sort((a, b) => a - b);
  const samples = [];
  const steps = 90;
  for (let i = 0; i <= steps; i += 1) {
    samples.push(bounds.min + ((bounds.max - bounds.min) * i) / steps);
  }
  for (const floor of floors) samples.push(floor, floor + 0.01);
  const unique = [...new Set(samples.map((n) => Number(n.toFixed(2))))].sort((a, b) => a - b);
  const priced = unique.map((btc) => ({ btc, ...pnlAt(btc, pack, board) }));
  const groups = [];
  let current = [];
  let index = 0;
  for (const point of priced) {
    while (index < floors.length && point.btc > floors[index]) {
      if (current.length) groups.push(current);
      current = [];
      index += 1;
    }
    current.push(point);
  }
  if (current.length) groups.push(current);
  return { groups, floors };
}

function drawChart(marker) {
  const svg = $("chart");
  const board = state.board;
  const row = selectedRow();
  const pack = activePackage(row);
  if (!board || !row || !pack) {
    svg.innerHTML = "";
    return;
  }
  const bounds = state.bounds;
  const { groups, floors } = chartSegments(pack, board, bounds);
  const all = groups.flat();
  let minY = Math.min(...all.map((point) => point.pnl), 0);
  let maxY = Math.max(...all.map((point) => point.pnl), 0);
  if (minY === maxY) maxY += 1;
  const pad = Math.max(8, (maxY - minY) * 0.12);
  minY -= pad;
  maxY += pad;

  const left = 64;
  const right = 16;
  const top = 16;
  const bottom = 32;
  const width = 720;
  const height = 280;
  const xOf = (btc) => left + ((btc - bounds.min) / (bounds.max - bounds.min)) * (width - left - right);
  const yOf = (pnl) => top + ((maxY - pnl) / (maxY - minY)) * (height - top - bottom);
  const pathOf = (points) => points.map((point) => `${xOf(point.btc).toFixed(1)},${yOf(point.pnl).toFixed(1)}`).join(" ");

  const yTicks = 4;
  let grid = "";
  for (let i = 0; i <= yTicks; i += 1) {
    const value = minY + ((maxY - minY) * i) / yTicks;
    const y = yOf(value);
    grid += `<line class="chart-grid" x1="${left}" y1="${y}" x2="${width - right}" y2="${y}" />
      <text class="chart-label" x="${left - 8}" y="${y + 4}" text-anchor="end">${esc(money(value, 0))}</text>`;
  }

  const ticks = [bounds.min, ...floors, bounds.max].filter((tick, index, list) => {
    if (tick < bounds.min || tick > bounds.max) return false;
    const x = xOf(tick);
    return !list.slice(0, index).some((earlier) => earlier >= bounds.min && earlier <= bounds.max && Math.abs(xOf(earlier) - x) < 46);
  });
  let axis = "";
  for (const tick of ticks) {
    const label = tick >= 10000 ? `$${Math.round(tick / 1000)}k` : money(tick, 0);
    axis += `<text class="chart-label" x="${xOf(tick)}" y="${height - 8}" text-anchor="middle">${esc(label)}</text>`;
  }

  const lines = floors.map((floor) => {
    const x = xOf(floor);
    return `<line class="chart-floor" x1="${x}" y1="${top}" x2="${x}" y2="${height - bottom}" />`;
  }).join("");
  const paths = groups.map((group) => `<polyline class="chart-line" points="${pathOf(group)}" />`).join("");
  const markerX = xOf(Math.min(bounds.max, Math.max(bounds.min, marker.btc)));
  const markerY = yOf(marker.pnl);
  const stroke = marker.pnl >= 0 ? "#5dcaa5" : "#f07178";

  svg.innerHTML = `
    ${grid}
    <line class="chart-zero" x1="${left}" y1="${yOf(0)}" x2="${width - right}" y2="${yOf(0)}" />
    ${lines}
    ${paths}
    <line class="chart-marker" x1="${markerX}" y1="${top}" x2="${markerX}" y2="${height - bottom}" stroke="${stroke}" />
    <circle cx="${markerX}" cy="${markerY}" r="4.5" fill="${stroke}" />
    ${axis}
  `;
}

function updateScenario() {
  const board = state.board;
  const current = view();
  const row = selectedRow();
  const pack = activePackage(row);
  const slider = $("btc-slider");
  const number = $("btc-number");
  if (!board || !slider || !number) return;

  const key = `${board.event.ticker}:${state.strategy}:${Math.round(board.btc)}`;
  if (!state.bounds || state.bounds.key !== key) {
    state.bounds = { ...sliderBounds(current?.rows ?? [], board), key };
  }
  slider.min = String(state.bounds.min);
  slider.max = String(state.bounds.max);
  slider.step = "1";
  number.min = slider.min;
  number.max = slider.max;
  number.step = "1";

  if (!state.sliderTouched || state.sliderValue == null) state.sliderValue = board.btc;
  state.sliderValue = Math.min(state.bounds.max, Math.max(state.bounds.min, state.sliderValue));
  if (document.activeElement !== slider) slider.value = String(Math.round(state.sliderValue));
  if (document.activeElement !== number) number.value = String(Math.round(state.sliderValue));

  if (!row || !pack) {
    $("pnl").textContent = "—";
    $("pnl").className = "pnl";
    $("implied").textContent = "—";
    $("breakdown").innerHTML = "";
    $("chart").innerHTML = "";
    return;
  }

  const scenario = pnlAt(state.sliderValue, pack, board);
  $("pnl").textContent = money(scenario.pnl);
  $("pnl").className = `pnl ${cls(scenario.pnl)}`;
  $("implied").textContent = money(scenario.gbtc);
  const kalshi = scenario.parts.map((part) => `<span>${esc(part.side)} <b>${part.wins ? money(part.pay, 0) : "$0.00"}</b></span>`).join("");
  const option = pack.legs.some((leg) => leg.kind === "option")
    ? `<span>Option <b>${money(scenario.optionValue)}</b></span>`
    : "";
  $("breakdown").innerHTML = `
    <span>${esc(config.underlyingName)} <b>${money(state.sliderValue, 0)}</b></span>
    ${option}
    ${kalshi}
    <span>Cost <b>${money(pack.totalDebit)}</b></span>
  `;
  drawChart({ btc: state.sliderValue, pnl: scenario.pnl });
}

function syncForecast() {
  const form = $("forecast");
  if (!form) return;
  form.hidden = !usesForecast();
  const built = buildForecast();
  state.forecastRow = built && !built.error ? built : null;
  const note = $("forecast-note");
  if (!usesForecast()) {
    note.textContent = "";
    return;
  }
  const lowFilled = String(state.forecastLow ?? "") !== "";
  const highFilled = String(state.forecastHigh ?? "") !== "";
  if (!lowFilled && !highFilled) {
    note.textContent = "Leave blank to use the automatic order.";
    return;
  }
  if (!built) {
    note.textContent = "Enter a bottom below the top.";
    return;
  }
  note.textContent = built.error || built.note || "";
}

function renderBoard() {
  const board = state.board;
  paintCadence();
  $("title").textContent = board.event.title || config.title;
  $("subtitle").textContent = board.event.subtitle || "";
  $("countdown").textContent = countdown(board.event.closeTime);
  if (!board.strategies[state.strategy]) state.strategy = "range";
  renderStats();
  const step = config.placeholderStep ?? 1000;
  const offset = config.placeholderOffset ?? 2000;
  const spotRound = Math.round(board.btc / step) * step;
  $("forecast-low").placeholder = String(Math.max(step, spotRound - offset));
  $("forecast-high").placeholder = String(spotRound + offset);
  renderStrategies();
  syncForecast();
  renderEvents();
  const current = view();
  if (!state.selected || !current?.rows.some((row) => row.id === state.selected)) {
    state.selected = current?.recommendedId || current?.rows[0]?.id || null;
    state.useAlternate = false;
  }
  showBanner(board.optionsError && !usesForecast() ? board.optionsError : "", true);
  renderTicket();
  renderLadder();
  updateScenario();
  const updated = new Date(board.fetchedAt).toLocaleTimeString();
  $("status").textContent = `Updated ${updated}. Quotes refresh about every 30 seconds.`;
}

let loadGeneration = 0;

async function load() {
  const generation = ++loadGeneration;
  state.loading = true;
  $("refresh").disabled = true;
  try {
    const params = new URLSearchParams();
    params.set("cadence", state.cadence || config.defaultCadence);
    params.set("asset", config.asset);
    if (state.eventTicker) params.set("event", state.eventTicker);
    const response = await fetch(`/api/board?${params}`);
    const data = await response.json();
    if (generation !== loadGeneration) return;
    if (!response.ok) throw new Error(data.error || "Market data is unavailable");
    state.board = data;
    state.cadence = data.cadence || config.defaultCadence;
    state.eventTicker = data.event.ticker;
    showBanner("");
    renderBoard();
  } catch (error) {
    if (generation !== loadGeneration) return;
    showBanner(error.message || "Market data is unavailable", true);
    if (!state.board) {
      $("subtitle").textContent = "Market data did not load.";
      $("status").textContent = "Refresh to try again.";
    }
  } finally {
    if (generation === loadGeneration) {
      state.loading = false;
      $("refresh").disabled = false;
    }
  }
}

function setCadence(next) {
  if (state.cadence === next) return;
  state.cadence = next;
  state.eventTicker = "";
  state.selected = null;
  state.useAlternate = false;
  state.bounds = null;
  state.strategy = "range";
  paintCadence();
  $("subtitle").textContent = "Loading markets…";
  load();
}

function bind() {
  $("refresh").addEventListener("click", () => load());
  document.querySelectorAll("#cadence button").forEach((button) => {
    button.addEventListener("click", () => setCadence(button.dataset.cadence));
  });
  const slider = $("btc-slider");
  const number = $("btc-number");
  const onSlide = (value) => {
    const next = Number(value);
    if (!Number.isFinite(next)) return;
    state.sliderTouched = true;
    state.sliderValue = next;
    updateScenario();
  };
  slider.addEventListener("input", () => onSlide(slider.value));
  number.addEventListener("input", () => onSlide(number.value));
  const onForecast = () => {
    state.forecastLow = $("forecast-low").value;
    state.forecastHigh = $("forecast-high").value;
    syncForecast();
    renderTicket();
    updateScenario();
  };
  $("forecast-low").addEventListener("input", onForecast);
  $("forecast-high").addEventListener("input", onForecast);
  $("forecast-clear").addEventListener("click", () => {
    $("forecast-low").value = "";
    $("forecast-high").value = "";
    onForecast();
  });
  setInterval(() => {
    if (state.board?.event?.closeTime) {
      $("countdown").textContent = countdown(state.board.event.closeTime);
    }
  }, 1000);
  setInterval(() => load(), 30000);
}

export function mountHedgeBoard(root, boardConfig) {
  config = boardConfig;
  state.board = null;
  state.cadence = config.defaultCadence;
  state.strategy = "range";
  state.eventTicker = "";
  state.selected = null;
  state.useAlternate = false;
  state.sliderValue = null;
  state.sliderTouched = false;
  state.bounds = null;
  state.loading = false;
  state.forecastRow = null;
  state.forecastLow = "";
  state.forecastHigh = "";

  const template = document.getElementById("bitcoin-board-template");
  root.replaceChildren(template.content.cloneNode(true));

  const cadence = document.querySelector(".cadence");
  cadence.id = "cadence";
  cadence.innerHTML = config.cadences
    .map((id) => `
      <button type="button" data-cadence="${esc(id)}" aria-pressed="${id === state.cadence}">
        ${esc(config.cadenceLabels[id])}
      </button>
    `)
    .join("");
  if (config.cadences.length < 2) cadence.hidden = true;

  document.querySelector(".countdown-label").id = "countdown-label";
  document.querySelector(".implied-block .label").id = "implied-label";
  $("implied-label").textContent = `Implied ${config.shareName}`;
  document.querySelector(".forecast-title").innerHTML = `Your ${esc(config.underlyingName)} range <span>Optional</span>`;
  document.querySelector(".forecast-intro .chart-note").textContent = config.forecastNote;
  $("forecast-low").setAttribute("aria-label", `Bottom of your ${config.underlyingName} range`);
  $("forecast-high").setAttribute("aria-label", `Top of your ${config.underlyingName} range`);
  for (const id of ["forecast-low", "forecast-high"]) {
    $(id).min = String(config.forecastMin ?? 1);
    $(id).step = String(config.forecastStep ?? 1);
  }
  $("title").textContent = config.title;
  $("subtitle").textContent = "Loading markets…";
  paintCadence();

  bind();
  load();
}
