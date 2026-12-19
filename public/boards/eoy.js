import {
  cents,
  compactNumber,
  esc,
  formatDate,
  formatDateTime,
  pct,
  plainPrice,
  requestJson,
  riskBanner,
} from "./experimental-utils.js";

const state = {
  asset: "bitcoin",
  data: null,
  selectedTicker: null,
  contracts: 10,
  loading: false,
  error: "",
};

const $ = (id) => document.getElementById(id);

function order(bucket) {
  if (bucket.strikeType === "less") return -Infinity;
  if (bucket.floorStrike != null) return bucket.floorStrike;
  if (bucket.capStrike != null) return bucket.capStrike - 1e-9;
  return Infinity;
}

function bucketContains(bucket, spot) {
  if (spot == null) return false;
  if (bucket.strikeType === "less") return spot <= bucket.capStrike;
  if (bucket.strikeType === "greater") return spot >= bucket.floorStrike;
  return spot >= bucket.floorStrike && spot <= bucket.capStrike;
}

function spotDistance(bucket, spot) {
  if (spot == null) return "—";
  if (bucketContains(bucket, spot)) return "Spot is inside";
  if (bucket.strikeType === "less") {
    return `Spot ${pct(((spot - bucket.capStrike) / bucket.capStrike) * 100, 1)} above cap`;
  }
  if (bucket.strikeType === "greater") {
    return `Spot ${pct(((spot - bucket.floorStrike) / bucket.floorStrike) * 100, 1)} vs floor`;
  }
  if (spot < bucket.floorStrike) {
    return `${pct(((bucket.floorStrike - spot) / spot) * 100, 1)} up to bucket`;
  }
  return `${pct(((spot - bucket.capStrike) / spot) * 100, 1)} down to bucket`;
}

function selectedBucket() {
  if (!state.data) return null;
  return (
    state.data.buckets.find((bucket) => bucket.ticker === state.selectedTicker) ??
    state.data.buckets.find((bucket) => bucketContains(bucket, state.data.spot)) ??
    state.data.buckets[0] ??
    null
  );
}

function ensureSelection() {
  if (!state.data) return;
  const exists = state.data.buckets.some((bucket) => bucket.ticker === state.selectedTicker);
  if (!exists) {
    const inside = state.data.buckets.find((bucket) => bucketContains(bucket, state.data.spot));
    state.selectedTicker = inside?.ticker ?? state.data.buckets[0]?.ticker ?? null;
  }
}

function renderSummary() {
  const data = state.data;
  if (!data) return;
  $("eoy-summary").innerHTML = `
    <div class="scanner-stat"><span>${esc(data.asset.name)} spot</span><strong>${data.spot == null ? "—" : plainPrice(data.spot, 2)}</strong></div>
    <div class="scanner-stat"><span>Settlement</span><strong>${esc(formatDate(data.event.settlementTime))}</strong></div>
    <div class="scanner-stat"><span>Open buckets</span><strong>${data.buckets.length}</strong></div>
    <div class="scanner-stat"><span>Kalshi fee multiplier</span><strong>${data.feeMultiplier}</strong></div>
  `;
}

function renderLadder() {
  const data = state.data;
  if (!data) return;
  const buckets = [...data.buckets].sort((a, b) => order(b) - order(a));
  $("eoy-ladder").innerHTML = buckets
    .map((bucket) => {
      const active = bucket.ticker === state.selectedTicker;
      const inside = bucketContains(bucket, data.spot);
      const noBid = !(bucket.yesBid > 0);
      return `
        <button class="eoy-row ${active ? "eoy-row--active" : ""} ${inside ? "eoy-row--inside" : ""}" type="button" data-ticker="${esc(bucket.ticker)}" aria-pressed="${active}">
          <span class="eoy-range">
            <strong>${esc(bucket.label)}</strong>
            <small>${esc(spotDistance(bucket, data.spot))}${noBid ? " · no bid" : ""}</small>
          </span>
          <span class="eoy-quote">
            <b>${cents(bucket.yesAsk)}</b>
            <small>ask · ${bucket.yesAskSize == null ? "—" : compactNumber(bucket.yesAskSize)} size</small>
          </span>
          <span class="eoy-quote">
            <b>${bucket.midpoint == null ? "—" : pct(bucket.midpoint * 100, 1)}</b>
            <small>mid implied</small>
          </span>
          <span class="eoy-quote eoy-quote--wide">
            <b>${bucket.yesAsk > 0 && bucket.yesAsk < 1 ? `${((1 - bucket.yesAsk) / bucket.yesAsk).toFixed(1)}×` : "—"}</b>
            <small>gross return at ask</small>
          </span>
        </button>
      `;
    })
    .join("");
  $("eoy-ladder").querySelectorAll("button[data-ticker]").forEach((button) => {
    button.addEventListener("click", () => {
      state.selectedTicker = button.dataset.ticker;
      renderLadder();
      renderTicket();
    });
  });
}

function renderTicket() {
  const data = state.data;
  const bucket = selectedBucket();
  const host = $("eoy-ticket");
  if (!data || !bucket) {
    host.innerHTML = `<p class="exp-placeholder">Select a bucket to size a ticket.</p>`;
    return;
  }
  const qty = Math.max(0, Math.floor(Number(state.contracts) || 0));
  const ask = bucket.yesAsk;
  const executable = ask != null && ask > 0 && ask < 1;
  const cost = executable ? qty * ask : null;
  const payout = qty;
  const profit = cost == null ? null : payout - cost;
  const midProbability = bucket.midpoint == null ? null : bucket.midpoint * 100;
  host.innerHTML = `
    <div class="exp-panel-head">
      <div>
        <p class="step">Lottery ticket</p>
        <h2 class="section-title">${esc(bucket.label)}</h2>
      </div>
      <span class="exp-pill exp-pill--warn">Total-loss risk</span>
    </div>
    <div class="exp-pair">
      <label class="eoy-field">Contracts
        <input id="eoy-contracts" type="number" min="1" step="1" inputmode="numeric" value="${qty || 1}" />
      </label>
      <div class="exp-kv"><span>Ask</span><b>${cents(ask)}</b></div>
      <div class="exp-kv"><span>Buy YES midpoint</span><b>${midProbability == null ? "—" : pct(midProbability, 1)}</b></div>
      <div class="exp-kv"><span>Break-even win chance</span><b>${executable ? pct(ask * 100, 1) : "—"}</b></div>
    </div>
    <div class="exp-ticket-grid">
      <div><span>Ticket cost</span><strong>${cost == null ? "—" : plainPrice(cost, 2)}</strong></div>
      <div><span>Pays if inside</span><strong>${plainPrice(payout, 2)}</strong></div>
      <div><span>Profit if inside</span><strong class="pos">${profit == null ? "—" : `+${plainPrice(profit, 2)}`}</strong></div>
      <div><span>Max loss</span><strong class="neg">${cost == null ? "—" : `−${plainPrice(cost, 2)}`}</strong></div>
    </div>
    <p class="exp-note">${esc(
      executable
        ? `Kalshi’s fee multiplier is ${data.feeMultiplier}, so there is no Kalshi trading fee on this ticket. The ask already embeds the spread. If the settlement print lands outside this bucket, the ticket expires worth $0.`
        : "There is no executable YES ask below $1 right now, so this bucket cannot be priced at the top of book.",
    )}</p>
    <p class="exp-note">${esc(
      bucket.yesBid > 0
        ? `Top bid is ${cents(bucket.yesBid)}. Selling before expiry is not guaranteed to fill at that price.`
        : "There is no top-of-book bid, so assume you may have to hold this to expiry.",
    )}</p>
  `;
  const input = $("eoy-contracts");
  input.addEventListener("input", () => {
    state.contracts = Math.max(1, Math.floor(Number(input.value) || 1));
    const caret = input.selectionStart;
    renderTicket();
    $("eoy-contracts")?.focus();
    $("eoy-contracts")?.setSelectionRange(caret, caret);
  });
}

function renderAll() {
  const data = state.data;
  if (!data) return;
  document.querySelectorAll("#eoy-assets button").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.asset === state.asset));
  });
  $("eoy-risk").innerHTML = riskBanner(
    "Lottery, not arbitrage",
    "These are fee-free range buckets, not a hedged or structural edge. Most buckets settle worthless, the ask is the price you pay, and an illiquid bucket may have no bid. Size every ticket as a total loss.",
  );
  const warnings = [];
  if (data.feeMultiplier !== 0) warnings.push(`Kalshi fee multiplier is ${data.feeMultiplier}, not 0.`);
  if (data.spotError) warnings.push(data.spotError);
  $("eoy-banner").innerHTML = warnings.length
    ? `<p class="banner">${esc(warnings.join(" "))}</p>`
    : "";
  renderSummary();
  renderLadder();
  renderTicket();
  $("eoy-status").textContent = `${data.asset.name} EOY event ${data.event.ticker} settles ${formatDateTime(data.event.settlementTime)}.${data.spotSource ? ` Spot source: ${data.spotSource}.` : ""} Quotes refresh about every 30 seconds.`;
}

async function load() {
  if (state.loading) return;
  state.loading = true;
  const button = $("eoy-refresh");
  button.disabled = true;
  button.textContent = "Refreshing…";
  try {
    const data = await requestJson(`/api/eoy?asset=${encodeURIComponent(state.asset)}`);
    if (state.asset !== data.asset.id) return;
    state.data = data;
    state.error = "";
    ensureSelection();
    renderAll();
    $("eoy-time").textContent = new Date(data.fetchedAt).toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
    });
  } catch (error) {
    state.error = error.message || "The EOY buckets are unavailable";
    $("eoy-banner").innerHTML = `<p class="banner error">${esc(state.error)}</p>`;
  } finally {
    state.loading = false;
    button.disabled = false;
    button.textContent = "Refresh";
  }
}

export function mountEoyBuckets(root) {
  root.innerHTML = `
    <main class="app experimental exp-eoy">
      <nav class="board-nav" aria-label="Breadcrumb">
        <a class="back-link" href="/">← All strategies</a>
        <span class="board-nav-brand">Kalshi Strategy Lab</span>
      </nav>
      <header class="scanner-head">
        <div>
          <p class="eyebrow">Experimental &amp; gambling</p>
          <h1>Fee-free EOY range buckets</h1>
          <p class="subhead">Compare end-of-year BTC and ETH range buckets. Kalshi’s fee multiplier is zero, but most buckets expire worthless.</p>
        </div>
        <div class="scanner-actions">
          <div class="countdown">
            <span class="countdown-label">Last refresh</span>
            <b id="eoy-time">—</b>
          </div>
          <button class="refresh-btn" id="eoy-refresh" type="button">Refresh</button>
        </div>
      </header>
      <div id="eoy-risk"></div>
      <section class="scanner-summary" id="eoy-summary" aria-label="EOY summary"></section>
      <div class="scanner-tabs" id="eoy-assets" role="group" aria-label="Choose crypto asset">
        <button type="button" data-asset="bitcoin" aria-pressed="true">Bitcoin</button>
        <button type="button" data-asset="ethereum" aria-pressed="false">Ethereum</button>
      </div>
      <div id="eoy-banner"></div>
      <section class="exp-layout" aria-label="EOY buckets and ticket">
        <section class="exp-panel exp-panel--flush">
          <div class="exp-panel-head exp-panel-head--pad">
            <div>
              <p class="step">Bucket ladder</p>
              <h2 class="section-title">Every open range at top of book</h2>
            </div>
            <p class="section-hint">Click a bucket to price a ticket.</p>
          </div>
          <div class="eoy-ladder" id="eoy-ladder"></div>
        </section>
        <aside class="exp-panel eoy-ticket" id="eoy-ticket" aria-label="Selected bucket ticket"></aside>
      </section>
      <p class="status" id="eoy-status"></p>
    </main>
  `;
  $("eoy-assets").querySelectorAll("button").forEach((button) => {
    button.addEventListener("click", () => {
      if (state.asset === button.dataset.asset) return;
      state.asset = button.dataset.asset;
      state.data = null;
      state.selectedTicker = null;
      document.querySelectorAll("#eoy-assets button").forEach((item) => {
        item.setAttribute("aria-pressed", String(item.dataset.asset === state.asset));
      });
      $("eoy-ladder").innerHTML = `<p class="exp-placeholder">Loading buckets…</p>`;
      $("eoy-banner").innerHTML = "";
      load();
    });
  });
  $("eoy-refresh").addEventListener("click", () => load());
  load();
  setInterval(() => {
    if (document.activeElement?.id !== "eoy-contracts") load();
  }, 30000);
}
