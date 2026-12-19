import {
  cents,
  esc,
  formatDateTime,
  pct,
  requestJson,
  riskBanner,
} from "./experimental-utils.js";

const state = { data: null, loading: false, error: "" };
const $ = (id) => document.getElementById(id);

function signedPp(value) {
  if (value == null || Number.isNaN(Number(value))) return "—";
  const n = Number(value);
  return `${n > 0 ? "+" : ""}${n.toFixed(2)} pp`;
}

function divergenceClass(value, threshold = 0.2) {
  if (value == null) return "";
  return Math.abs(value) >= threshold ? "warn" : "";
}

function renderDistribution(distribution) {
  if (!distribution?.bins?.length) return `<p class="exp-placeholder">No threshold ladder is available.</p>`;
  const bins = distribution.bins.filter((bin) => bin.probability >= 0.01);
  if (!bins.length) return `<p class="exp-placeholder">No meaningful probability mass is quoted.</p>`;
  return `
    <div class="exp-bars">
      ${bins
        .map(
          (bin) => `
            <div class="exp-bar-row">
              <span class="exp-bar-label">${esc(bin.label)}</span>
              <div class="exp-bar-track"><span style="width:${Math.max(1, Math.min(100, bin.probability * 100)).toFixed(1)}%"></span></div>
              <b class="mono">${pct(bin.probability * 100, 1)}</b>
            </div>
          `,
        )
        .join("")}
    </div>
  `;
}

function renderThresholds(thresholds) {
  if (!thresholds?.length) return "";
  return `
    <details class="exp-details">
      <summary>Show ${thresholds.length} underlying “above” thresholds</summary>
      <div class="exp-table-wrap">
        <table class="exp-table">
          <thead><tr><th>Contract</th><th>Bid</th><th>Ask</th><th>Mid implied</th></tr></thead>
          <tbody>
            ${thresholds
              .map(
                (item) => `
                  <tr>
                    <td><strong>${esc(item.label)}</strong><span>${esc(item.ticker)}</span></td>
                    <td class="mono">${cents(item.yesBid)}</td>
                    <td class="mono">${cents(item.yesAsk)}</td>
                    <td class="mono">${pct(item.probabilityAbove * 100, 1)}</td>
                  </tr>
                `,
              )
              .join("")}
          </tbody>
        </table>
      </div>
    </details>
  `;
}

function renderFed(fed) {
  if (!fed) {
    return `<div class="exp-panel"><h2 class="section-title">Fed funds</h2><p class="exp-placeholder">Kalshi Fed data or its benchmark is unavailable right now.</p></div>`;
  }
  return `
    <article class="exp-panel exp-macro-card">
      <div class="exp-panel-head">
        <div>
          <p class="step">KXFED</p>
          <h2 class="section-title">${esc(fed.event.title)}</h2>
          <p class="exp-sub">Settles ${esc(formatDateTime(fed.event.closeTime))}</p>
        </div>
        <span class="exp-pill ${divergenceClass(fed.divergencePp, 0.25)}">${esc(signedPp(fed.divergencePp))} vs futures</span>
      </div>
      <div class="exp-ticket-grid">
        <div><span>Kalshi mean</span><strong>${fed.mean == null ? "—" : pct(fed.mean, 2)}</strong></div>
        <div><span>Most likely bin</span><strong>${fed.mode ? `${esc(fed.mode.label)} · ${pct(fed.mode.probability * 100, 1)}` : "—"}</strong></div>
        <div><span>Futures implied rate</span><strong>${fed.benchmark.impliedRate == null ? "—" : pct(fed.benchmark.impliedRate, 2)}</strong></div>
        <div><span>Futures price</span><strong>${fed.benchmark.price == null ? "—" : fed.benchmark.price.toFixed(3)}</strong></div>
      </div>
      <p class="exp-note">${esc(fed.benchmark.caveat)}</p>
      <div class="exp-chart-head"><span>Kalshi implied distribution</span><small>Derived from adjacent “above” thresholds</small></div>
      ${renderDistribution(fed)}
      ${renderThresholds(fed.thresholds)}
    </article>
  `;
}

function renderCpi(cpi, rates) {
  if (!cpi) {
    return `<div class="exp-panel"><h2 class="section-title">CPI</h2><p class="exp-placeholder">Kalshi CPI data or the Cleveland Fed nowcast is unavailable right now.</p></div>`;
  }
  return `
    <article class="exp-panel exp-macro-card">
      <div class="exp-panel-head">
        <div>
          <p class="step">KXCPI</p>
          <h2 class="section-title">${esc(cpi.event.title)}</h2>
          <p class="exp-sub">Settles ${esc(formatDateTime(cpi.event.closeTime))}</p>
        </div>
        <span class="exp-pill ${divergenceClass(cpi.divergencePp, 0.05)}">${esc(signedPp(cpi.divergencePp))} vs nowcast</span>
      </div>
      <div class="exp-ticket-grid">
        <div><span>Kalshi mean MoM</span><strong>${cpi.mean == null ? "—" : pct(cpi.mean, 2)}</strong></div>
        <div><span>Most likely bin</span><strong>${cpi.mode ? `${esc(cpi.mode.label)} · ${pct(cpi.mode.probability * 100, 1)}` : "—"}</strong></div>
        <div><span>Cleveland Fed headline</span><strong>${cpi.benchmark.headlineMoM == null ? "—" : pct(cpi.benchmark.headlineMoM, 2)}</strong></div>
        <div><span>Cleveland Fed core</span><strong>${cpi.benchmark.coreMoM == null ? "—" : pct(cpi.benchmark.coreMoM, 2)}</strong></div>
      </div>
      <p class="exp-note">${esc(cpi.benchmark.caveat)}${cpi.benchmark.asOf ? ` Latest nowcast point: ${esc(cpi.benchmark.asOf)} (${esc(cpi.benchmark.month)}).` : ""}${rates.breakeven10y != null ? ` 10Y breakeven context: ${pct(rates.breakeven10y, 2)}.` : ""}</p>
      <div class="exp-chart-head"><span>Kalshi implied MoM distribution</span><small>Derived from adjacent “above” thresholds</small></div>
      ${renderDistribution(cpi)}
      ${renderThresholds(cpi.thresholds)}
    </article>
  `;
}

function renderAll() {
  const data = state.data;
  if (!data) return;
  $("macro-risk").innerHTML = riskBanner(
    "Research comparison, not arbitrage",
    "Kalshi bins and external benchmarks differ in tenor, construction, and update time. A gap can reflect a stale model, risk premium, or mismatched contract — not a free edge.",
  );
  $("macro-time").textContent = new Date(data.fetchedAt).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
  $("macro-summary").innerHTML = `
    <div class="scanner-stat"><span>Fed Kalshi mean</span><strong>${data.fed?.mean == null ? "—" : pct(data.fed.mean, 2)}</strong></div>
    <div class="scanner-stat"><span>Fed futures implied</span><strong>${data.fed?.benchmark?.impliedRate == null ? "—" : pct(data.fed.benchmark.impliedRate, 2)}</strong></div>
    <div class="scanner-stat"><span>CPI Kalshi mean MoM</span><strong>${data.cpi?.mean == null ? "—" : pct(data.cpi.mean, 2)}</strong></div>
    <div class="scanner-stat"><span>Cleveland Fed nowcast</span><strong>${data.cpi?.benchmark?.headlineMoM == null ? "—" : pct(data.cpi.benchmark.headlineMoM, 2)}</strong></div>
  `;
  $("macro-banner").innerHTML = data.errors.length
    ? `<p class="banner">Some sources were unavailable: ${esc(data.errors.join("; "))}</p>`
    : "";
  $("macro-cards").innerHTML = `${renderFed(data.fed)}${renderCpi(data.cpi, data.rates)}`;
  const rates = data.rates;
  $("macro-context").innerHTML = `
    <div class="exp-panel-head">
      <div>
        <p class="step">Macro backdrop</p>
        <h2 class="section-title">Treasury yields &amp; volatility</h2>
      </div>
      <p class="section-hint">${rates.treasuryDate ? `Treasury curve as of ${esc(rates.treasuryDate)}` : "Treasury curve unavailable"}</p>
    </div>
    <div class="exp-context-grid">
      <div><span>2Y Treasury</span><strong>${rates.nominal2y == null ? "—" : pct(rates.nominal2y, 2)}</strong></div>
      <div><span>10Y Treasury</span><strong>${rates.nominal10y == null ? "—" : pct(rates.nominal10y, 2)}</strong></div>
      <div><span>10Y real yield</span><strong>${rates.real10y == null ? "—" : pct(rates.real10y, 2)}</strong></div>
      <div><span>10Y breakeven</span><strong>${rates.breakeven10y == null ? "—" : pct(rates.breakeven10y, 2)}</strong></div>
      <div><span>VIX</span><strong>${rates.vix == null ? "—" : rates.vix.toFixed(2)}</strong></div>
    </div>
  `;
  $("macro-status").textContent =
    "Sources: Kalshi KXFED and KXCPI threshold ladders, TradingView 30-day Fed funds futures, Cboe VIX, U.S. Treasury daily nominal and real yield curves, and the Cleveland Fed inflation nowcast. Quotes refresh about every 30 seconds; external benchmarks may update less often.";
}

async function load() {
  if (state.loading) return;
  state.loading = true;
  const button = $("macro-refresh");
  button.disabled = true;
  button.textContent = "Refreshing…";
  try {
    const data = await requestJson("/api/macro");
    state.data = data;
    state.error = "";
    renderAll();
  } catch (error) {
    state.error = error.message || "Macro divergence data is unavailable";
    $("macro-banner").innerHTML = `<p class="banner error">${esc(state.error)}</p>`;
  } finally {
    state.loading = false;
    button.disabled = false;
    button.textContent = "Refresh";
  }
}

export function mountMacroDivergence(root) {
  root.innerHTML = `
    <main class="app experimental exp-macro">
      <nav class="board-nav" aria-label="Breadcrumb">
        <a class="back-link" href="/">← All strategies</a>
        <span class="board-nav-brand">Kalshi Strategy Lab</span>
      </nav>
      <header class="scanner-head">
        <div>
          <p class="eyebrow">Experimental &amp; research</p>
          <h1>Fed &amp; CPI divergence</h1>
          <p class="subhead">Compare Kalshi rate and inflation bins with futures-implied expectations and macro benchmarks.</p>
        </div>
        <div class="scanner-actions">
          <div class="countdown">
            <span class="countdown-label">Last refresh</span>
            <b id="macro-time">—</b>
          </div>
          <button class="refresh-btn" id="macro-refresh" type="button">Refresh</button>
        </div>
      </header>
      <div id="macro-risk"></div>
      <section class="scanner-summary" id="macro-summary" aria-label="Macro summary"></section>
      <div id="macro-banner"></div>
      <section class="exp-macro-grid" id="macro-cards" aria-label="Fed and CPI comparisons"></section>
      <section class="exp-panel" id="macro-context" aria-label="Macro context"></section>
      <p class="status" id="macro-status"></p>
    </main>
  `;
  $("macro-refresh").addEventListener("click", () => load());
  load();
  setInterval(load, 30000);
}
