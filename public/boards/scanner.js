const CATEGORIES = ["Crypto", "Indices & Commodities", "Weather", "Economics", "Sports"];
const state = { data: null, category: "all", loading: false, error: "" };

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
  return value < 0 ? `−$${abs}` : `+$${abs}`;
}

function plainMoney(value) {
  if (value == null || Number.isNaN(value)) return "—";
  return `$${Number(value).toFixed(2)}`;
}

function pct(value) {
  if (value == null) return "—";
  return `${value > 0 ? "+" : ""}${Number(value).toFixed(1)}%`;
}

function closeLabel(iso) {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(iso));
}

function typeClass(type) {
  return type === "threshold" ? "threshold" : type === "bucket" ? "bucket" : "complement";
}

function renderLegs(item) {
  const legs = item.legs ?? [];
  if (!legs.length) return "";
  const rows = legs
    .map((leg) => `
      <li class="signal-leg">
        <span class="leg-side leg-side--buy">${esc(leg.side)}</span>
        <span class="leg-name">${esc(leg.label)}</span>
        <span class="leg-ticker mono">${esc(leg.ticker)}</span>
        <span class="leg-price mono">${plainMoney(leg.price)}</span>
      </li>
    `)
    .join("");
  return `
    <details class="signal-legs" ${legs.length <= 6 ? "open" : ""}>
      <summary>${legs.length <= 6 ? `${legs.length} legs` : `Show all ${legs.length} legs`}</summary>
      <ul>${rows}</ul>
    </details>
  `;
}

function renderSignal(item, isOpportunity) {
  return `
    <article class="signal-card ${isOpportunity ? "signal-card--live" : ""}">
      <div class="signal-head">
        <div class="signal-title">
          <div class="signal-tags">
            <span class="signal-type signal-type--${typeClass(item.type)}">${esc(item.typeLabel)}</span>
            <span class="signal-category">${esc(item.category)}</span>
          </div>
          <h3>${esc(item.title)}</h3>
          <p class="signal-event mono">${esc(item.eventTicker)} · closes ${esc(closeLabel(item.closeTime))}</p>
        </div>
        <div class="signal-edge">
          <span>${isOpportunity ? "Net edge" : "Raw edge"}</span>
          <strong class="${item.profit > 0 ? "pos" : "neg"}">${money(item.profit)}</strong>
          <small>${isOpportunity ? "per set, after fees" : "per set, before executable edge check"}</small>
        </div>
      </div>
      <div class="signal-stats">
        <div><span>Cost</span><b class="mono">${plainMoney(item.cost)}</b></div>
        <div><span>Payout</span><b class="mono">${plainMoney(item.payout)}</b></div>
        <div><span>Return</span><b class="mono ${item.profit > 0 ? "pos" : "neg"}">${pct(item.edgePct)}</b></div>
        <div><span>Top size</span><b class="mono">${item.maxContracts == null ? "—" : `${Number(item.maxContracts).toLocaleString("en-US")} sets`}</b></div>
      </div>
      ${isOpportunity ? renderLegs(item) : ""}
      <p class="signal-note">${esc(item.note)}</p>
    </article>
  `;
}

function filtered(items) {
  return items.filter((item) => state.category === "all" || item.category === state.category);
}

function renderTabs() {
  const host = $("scanner-tabs");
  if (!host) return;
  const restoreCategory = document.activeElement?.closest?.("#scanner-tabs")
    ? document.activeElement.dataset.category
    : null;
  const options = [{ id: "all", label: "All" }, ...CATEGORIES.map((category) => ({ id: category, label: category }))];
  host.innerHTML = options
    .map((option) => `
      <button type="button" data-category="${esc(option.id)}" aria-pressed="${state.category === option.id}">
        ${esc(option.label)}
      </button>
    `)
    .join("");
  host.querySelectorAll("button").forEach((button) => {
    button.addEventListener("click", () => {
      state.category = button.dataset.category;
      renderAll();
    });
  });
  if (restoreCategory) {
    [...host.querySelectorAll("button")].find((button) => button.dataset.category === restoreCategory)?.focus();
  }
}

function renderSummary() {
  const data = state.data;
  if (!data) return;
  const closest = data.nearMisses[0];
  $("scanner-summary").innerHTML = `
    <div class="scanner-stat"><span>Markets scanned</span><strong>${data.counts.markets.toLocaleString("en-US")}</strong></div>
    <div class="scanner-stat"><span>Events</span><strong>${data.counts.events.toLocaleString("en-US")}</strong></div>
    <div class="scanner-stat"><span>Live edges</span><strong class="${data.counts.opportunities ? "pos" : ""}">${data.counts.opportunities ?? data.opportunities.length}</strong></div>
    <div class="scanner-stat"><span>Closest edge</span><strong class="${closest ? (closest.profit > 0 ? "pos" : "neg") : ""}">${closest ? money(closest.profit) : "—"}</strong></div>
  `;
}

function renderAll() {
  const data = state.data;
  if (!data) return;
  renderTabs();
  renderSummary();

  const opportunities = filtered(data.opportunities);
  const nearMisses = filtered(data.nearMisses);
  const filterLabel = state.category === "all" ? "the scanned feeds" : state.category;

  $("scanner-opportunities").innerHTML = opportunities.length
    ? opportunities.map((item) => renderSignal(item, true)).join("")
    : `<div class="scanner-empty">
        <strong>No positive edge right now</strong>
        <p>The scanner checked top-of-book prices against estimated Kalshi fees across ${esc(filterLabel)}. Nothing clears the fee and size hurdle at this refresh.</p>
      </div>`;

  $("scanner-near").innerHTML = nearMisses.length
    ? nearMisses.slice(0, 8).map((item) => renderSignal(item, false)).join("")
    : `<div class="scanner-empty scanner-empty--small"><p>No near misses in ${esc(filterLabel)}.</p></div>`;

  const errors = data.errors?.length ? ` Some feeds were slow or rate-limited: ${data.errors.join("; ")}.` : "";
  $("scanner-status").textContent = `Scanned ${data.counts.events} events and ${data.counts.markets.toLocaleString("en-US")} markets. Fees are estimated with the standard Kalshi taker schedule. Quotes refresh about every 30 seconds.${errors}`;
}

async function load() {
  if (state.loading) return;
  state.loading = true;
  const button = $("scanner-refresh");
  button.disabled = true;
  button.textContent = "Scanning…";
  if (!state.data) {
    $("scanner-opportunities").innerHTML = `<div class="scanner-empty"><strong>Scanning Kalshi order books…</strong><p>Checking threshold, range, and winner ladders for fee-aware structural edges.</p></div>`;
  }
  try {
    const response = await fetch("/api/scanner");
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "The scanner is unavailable");
    state.data = data;
    state.error = "";
    $("scanner-banner").innerHTML = "";
    $("scanner-time").textContent = new Date(data.fetchedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    renderAll();
  } catch (error) {
    state.error = error.message || "The scanner is unavailable";
    $("scanner-banner").innerHTML = `<p class="banner error">${esc(state.error)}</p>`;
  } finally {
    state.loading = false;
    button.disabled = false;
    button.textContent = "Scan again";
  }
}

export function mountScanner(root) {
  root.innerHTML = `
    <main class="app scanner">
      <nav class="board-nav" aria-label="Breadcrumb">
        <a class="back-link" href="/">← All strategies</a>
        <span class="board-nav-brand">Kalshi Strategy Lab</span>
      </nav>
      <header class="scanner-head">
        <div>
          <p class="eyebrow">Structural checks</p>
          <h1>Kalshi arbitrage scanner</h1>
          <p class="subhead">Fee-aware checks across threshold ladders, range buckets, and winner sets.</p>
        </div>
        <div class="scanner-actions">
          <div class="countdown">
            <span class="countdown-label">Last scan</span>
            <b id="scanner-time">—</b>
          </div>
          <button class="refresh-btn" id="scanner-refresh" type="button">Scan again</button>
        </div>
      </header>
      <div id="scanner-banner"></div>
      <section class="scanner-summary" id="scanner-summary" aria-label="Scan summary"></section>
      <div class="scanner-tabs" id="scanner-tabs" role="group" aria-label="Filter by category"></div>
      <section class="scanner-section" aria-labelledby="scanner-live-title">
        <div class="section-head">
          <div>
            <p class="step">Signals</p>
            <h2 class="section-title" id="scanner-live-title">Live opportunities</h2>
          </div>
          <p class="section-hint">Only positive edges after estimated Kalshi fees and top-of-book size.</p>
        </div>
        <div class="signal-list" id="scanner-opportunities"></div>
      </section>
      <section class="scanner-section" aria-labelledby="scanner-near-title">
        <div class="section-head">
          <div>
            <p class="step">Closest checks</p>
            <h2 class="section-title" id="scanner-near-title">Near misses</h2>
          </div>
          <p class="section-hint">Best raw edges that still fall short of an executable arbitrage.</p>
        </div>
        <div class="signal-list" id="scanner-near"></div>
      </section>
      <p class="status" id="scanner-status"></p>
    </main>
  `;
  $("scanner-refresh").addEventListener("click", () => load());
  load();
  setInterval(() => load(), 30000);
}
