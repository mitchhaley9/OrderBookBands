import {
  cents,
  compactNumber,
  esc,
  formatDateTime,
  pct,
  requestJson,
  riskBanner,
  timeAgo,
} from "./experimental-utils.js";

const state = { data: null, loading: false, error: "" };
const $ = (id) => document.getElementById(id);

function renderSummary(data) {
  const nextCatalyst = data.catalysts[0];
  $("news-summary").innerHTML = `
    <div class="scanner-stat"><span>Markets watched</span><strong>${data.watchedCount}</strong></div>
    <div class="scanner-stat"><span>Move alerts</span><strong class="${data.alerts.length ? "warn" : ""}">${data.alerts.length}</strong></div>
    <div class="scanner-stat"><span>Next catalyst</span><strong>${nextCatalyst ? esc(timeAgo(nextCatalyst.time)) : "—"}</strong></div>
    <div class="scanner-stat"><span>Headlines loaded</span><strong>${data.headlines.length}</strong></div>
  `;
}

function renderAlerts(data) {
  if (!data.alerts.length) {
    $("news-alerts").innerHTML = `
      <div class="scanner-empty">
        <strong>${data.baseline ? "Baseline captured" : "No top-of-book moves above 2¢"}</strong>
        <p>${esc(data.note)} This is an alert-only monitor. A move here is not a trade signal, and a headline may already be priced in.</p>
      </div>
    `;
    return;
  }
  $("news-alerts").innerHTML = data.alerts
    .map((alert) => {
      const up = alert.moveCents > 0;
      return `
        <article class="exp-card exp-alert">
          <div class="signal-head">
            <div class="signal-title">
              <div class="signal-tags">
                <span class="signal-type ${alert.severity === "large" ? "signal-type--complement" : "signal-type--threshold"}">${alert.severity === "large" ? "Large move" : "Move"}</span>
                <span class="signal-category">${esc(alert.category)}</span>
              </div>
              <h3>${esc(alert.title)}</h3>
              <p class="signal-event">${esc(alert.label)} · ${esc(alert.ticker)}</p>
            </div>
            <div class="signal-edge">
              <span>Midpoint move</span>
              <strong class="${up ? "pos" : "neg"}">${up ? "+" : ""}${alert.moveCents.toFixed(1)}¢</strong>
              <small>since ${esc(timeAgo(alert.moveSince))}</small>
            </div>
          </div>
          <div class="signal-stats">
            <div><span>Current mid</span><b class="mono">${pct(alert.midpoint * 100, 1)}</b></div>
            <div><span>Event</span><b class="mono">${esc(alert.eventTicker)}</b></div>
            <div><span>Window</span><b class="mono">${esc(timeAgo(alert.moveSince))}</b></div>
            <div><span>Confirmation</span><b class="mono">Headline / catalyst review</b></div>
          </div>
          <p class="signal-note">${esc(alert.note)} Check the catalyst calendar and headlines before treating this as divergence; thin books can gap on small trades.</p>
        </article>
      `;
    })
    .join("");
}

function renderCatalysts(data) {
  $("news-catalysts").innerHTML = data.catalysts.length
    ? data.catalysts
        .map(
          (item) => `
            <li class="exp-list-item">
              <div>
                <span class="exp-tag">${esc(item.type)}</span>
                <strong>${esc(item.title)}</strong>
                <small>${esc(item.source)} · ${esc(item.eventTicker)}</small>
              </div>
              <div class="exp-right">
                <b>${esc(formatDateTime(item.time))}</b>
                <small>${esc(timeAgo(item.time))}</small>
              </div>
            </li>
          `,
        )
        .join("")
    : `<li class="exp-placeholder">No scheduled Fed or CPI catalysts are open.</li>`;
}

function renderHeadlines(data) {
  $("news-headlines").innerHTML = data.headlines.length
    ? data.headlines
        .slice(0, 18)
        .map(
          (item) => `
            <li class="exp-news-item">
              <div>
                <span class="exp-tag">${esc(item.source)}</span>
                <a href="${esc(item.link)}" target="_blank" rel="noreferrer noopener">${esc(item.title)}</a>
              </div>
              <small>${esc(item.publishedAt ? timeAgo(item.publishedAt) : "time unavailable")}</small>
            </li>
          `,
        )
        .join("")
    : `<li class="exp-placeholder">No headlines were returned by the configured RSS feeds.</li>`;
}

function renderMarkets(data) {
  $("news-markets").innerHTML = data.markets
    .map((market) => {
      const move = market.moveCents;
      const moveText = move == null ? "baseline" : `${move > 0 ? "+" : ""}${move.toFixed(1)}¢`;
      const moveClass = move == null ? "" : move > 0 ? "pos" : "neg";
      return `
        <tr>
          <td><strong>${esc(market.seriesName)}</strong><span>${esc(market.label)}</span></td>
          <td class="mono">${pct(market.midpoint * 100, 1)}</td>
          <td class="mono">${cents(market.yesBid)} / ${cents(market.yesAsk)}</td>
          <td class="mono ${moveClass}">${moveText}</td>
          <td class="mono">${compactNumber(market.volume)}</td>
        </tr>
      `;
    })
    .join("");
}

function renderAll() {
  const data = state.data;
  if (!data) return;
  $("news-risk").innerHTML = riskBanner(
    "Alert-only, not a signal service",
    "This monitor compares top-of-book midpoints and public headlines around scheduled catalysts. Correlation is not causation, quotes can be stale, and nothing here is an arbitrage or trade recommendation.",
  );
  $("news-time").textContent = new Date(data.fetchedAt).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
  renderSummary(data);
  renderAlerts(data);
  renderCatalysts(data);
  renderHeadlines(data);
  renderMarkets(data);
  $("news-banner").innerHTML = data.errors.length
    ? `<p class="banner">Some feeds were unavailable: ${esc(data.errors.join("; "))}</p>`
    : "";
  $("news-status").textContent = `${data.note} The watched set covers near-term crypto, index, Fed, and CPI markets. Refresh about every 30 seconds.`;
}

async function load() {
  if (state.loading) return;
  state.loading = true;
  const button = $("news-refresh");
  button.disabled = true;
  button.textContent = "Polling…";
  try {
    const data = await requestJson("/api/news");
    state.data = data;
    state.error = "";
    renderAll();
  } catch (error) {
    state.error = error.message || "The news watcher is unavailable";
    $("news-banner").innerHTML = `<p class="banner error">${esc(state.error)}</p>`;
  } finally {
    state.loading = false;
    button.disabled = false;
    button.textContent = "Poll now";
  }
}

export function mountNewsWatcher(root) {
  root.innerHTML = `
    <main class="app experimental exp-news">
      <nav class="board-nav" aria-label="Breadcrumb">
        <a class="back-link" href="/">← All strategies</a>
        <span class="board-nav-brand">Kalshi Strategy Lab</span>
      </nav>
      <header class="scanner-head">
        <div>
          <p class="eyebrow">Experimental &amp; research</p>
          <h1>News divergence watcher</h1>
          <p class="subhead">Alert-only monitor for Kalshi repricing around scheduled macro and crypto catalysts, plus public RSS headlines.</p>
        </div>
        <div class="scanner-actions">
          <div class="countdown">
            <span class="countdown-label">Last poll</span>
            <b id="news-time">—</b>
          </div>
          <button class="refresh-btn" id="news-refresh" type="button">Poll now</button>
        </div>
      </header>
      <div id="news-risk"></div>
      <section class="scanner-summary" id="news-summary" aria-label="Watcher summary"></section>
      <div id="news-banner"></div>
      <section class="scanner-section" aria-labelledby="news-alerts-title">
        <div class="section-head">
          <div>
            <p class="step">Alerts</p>
            <h2 class="section-title" id="news-alerts-title">Top-of-book moves since the last poll</h2>
          </div>
          <p class="section-hint">Threshold: 2¢ midpoint move. Review catalysts and headlines before drawing conclusions.</p>
        </div>
        <div class="signal-list" id="news-alerts"></div>
      </section>
      <section class="exp-two-col">
        <div class="exp-panel">
          <div class="exp-panel-head">
            <div>
              <p class="step">Catalyst window</p>
              <h2 class="section-title">Scheduled Fed &amp; CPI dates</h2>
            </div>
          </div>
          <ul class="exp-list" id="news-catalysts"></ul>
        </div>
        <div class="exp-panel">
          <div class="exp-panel-head">
            <div>
              <p class="step">Headlines</p>
              <h2 class="section-title">Public RSS feed</h2>
            </div>
          </div>
          <ul class="exp-list exp-news-list" id="news-headlines"></ul>
        </div>
      </section>
      <section class="exp-panel exp-panel--flush">
        <div class="exp-panel-head exp-panel-head--pad">
          <div>
            <p class="step">Watchlist</p>
            <h2 class="section-title">Tracked Kalshi markets</h2>
          </div>
          <p class="section-hint">Midpoints from the current top of book.</p>
        </div>
        <div class="exp-table-wrap">
          <table class="exp-table">
            <thead><tr><th>Market</th><th>Mid</th><th>Bid / ask</th><th>Move</th><th>Volume</th></tr></thead>
            <tbody id="news-markets"><tr><td colspan="5">Loading tracked markets…</td></tr></tbody>
          </table>
        </div>
      </section>
      <p class="status" id="news-status"></p>
    </main>
  `;
  $("news-refresh").addEventListener("click", () => load());
  load();
  setInterval(load, 30000);
}
