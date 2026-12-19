import {
  cents,
  esc,
  formatDate,
  formatDateTime,
  pct,
  plainPrice,
  requestJson,
  riskBanner,
} from "./experimental-utils.js";

const state = { data: null, loading: false, error: "" };
const $ = (id) => document.getElementById(id);

function renderTicket(ticket) {
  return `
    <tr>
      <td data-label="Ticket">
        <strong>${ticket.moneyness} ${ticket.kind}</strong>
        <span>${esc(ticket.symbol)}</span>
      </td>
      <td class="mono" data-label="Strike">$${ticket.strike.toFixed(2)}</td>
      <td class="mono" data-label="Ask">${cents(ticket.ask)}</td>
      <td class="mono" data-label="Cost / contract">${plainPrice(ticket.costPerContract, 2)}</td>
      <td class="mono" data-label="Breakeven">$${ticket.breakeven.toFixed(2)}</td>
      <td class="mono" data-label="BE move">${ticket.breakevenMovePct == null ? "—" : pct(ticket.breakevenMovePct, 2, true)}</td>
      <td class="mono neg" data-label="Max loss">−${plainPrice(ticket.maxLossPerContract, 2)}</td>
    </tr>
  `;
}

function renderItem(item) {
  if (item.status !== "live") {
    return `
      <article class="exp-card exp-catalyst-card exp-catalyst-card--off">
        <div class="exp-panel-head">
          <div>
            <span class="exp-tag">${esc(item.category)}</span>
            <h2 class="section-title">${esc(item.label)}</h2>
            <p class="exp-sub">${esc(item.underlyingName)} × ${esc(item.optionSymbol)} options</p>
          </div>
          <span class="exp-pill exp-pill--off">Unavailable</span>
        </div>
        <p class="exp-placeholder">${esc(item.reason)}</p>
      </article>
    `;
  }
  const gapWarning = item.expirationGapDays > 1;
  return `
    <article class="exp-card exp-catalyst-card">
      <div class="exp-panel-head">
        <div>
          <span class="exp-tag">${esc(item.category)}</span>
          <h2 class="section-title">${esc(item.label)}</h2>
          <p class="exp-sub">${esc(item.underlyingName)} × ${esc(item.optionSymbol)} options</p>
        </div>
        <span class="exp-pill ${gapWarning ? "exp-pill--warn" : ""}">${esc(item.optionSymbol)} · ${esc(formatDate(item.expiration))}</span>
      </div>
      <p class="exp-event-line"><strong>${esc(item.event.title)}</strong> · settles ${esc(formatDateTime(item.event.closeTime))}</p>
      <div class="exp-ticket-grid">
        <div><span>Kalshi setup</span><strong>${item.setup ? `${esc(item.setup.label)} · ${pct(item.setup.midpoint * 100, 1)}` : "—"}</strong></div>
        <div><span>Underlying spot</span><strong>${plainPrice(item.spot, 2)}</strong></div>
        <div><span>ATM straddle</span><strong>${item.straddleDebit == null ? "—" : plainPrice(item.straddleDebit, 2)}</strong></div>
        <div><span>Expected move</span><strong>${item.expectedMovePct == null ? "—" : `±${pct(item.expectedMovePct, 1)}`}</strong></div>
      </div>
      <p class="exp-note ${gapWarning ? "exp-note--warn" : ""}">${esc(item.note)} Options stop trading at 4:00pm ET on the listed expiration; the Kalshi event may settle later.</p>
      <div class="exp-table-wrap">
        <table class="exp-table">
          <thead>
            <tr><th>Ticket</th><th>Strike</th><th>Ask</th><th>Cost / contract</th><th>Breakeven</th><th>BE move</th><th>Max loss</th></tr>
          </thead>
          <tbody>${item.tickets.map(renderTicket).join("")}</tbody>
        </table>
      </div>
      <p class="exp-note">Quotes are delayed Cboe option values, priced at the ask. Max loss is the full premium paid if the option expires worthless, before fees and slippage. Illustrative only — not a recommendation.</p>
    </article>
  `;
}

function renderAll() {
  const data = state.data;
  if (!data) return;
  const live = data.items.filter((item) => item.status === "live");
  const unavailable = data.items.length - live.length;
  const highest = [...live]
    .filter((item) => item.expectedMovePct != null)
    .sort((a, b) => b.expectedMovePct - a.expectedMovePct)[0];
  $("cat-risk").innerHTML = riskBanner(
    "Directional option tickets · total-loss risk",
    "These are event-window option ideas around Kalshi setups, not hedges or arbitrage. Premium can go to zero, implied volatility can collapse, and option expiry may not align with the Kalshi settlement. Illustrative only.",
  );
  $("cat-time").textContent = new Date(data.fetchedAt).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
  $("cat-summary").innerHTML = `
    <div class="scanner-stat"><span>Live setups</span><strong>${live.length}</strong></div>
    <div class="scanner-stat"><span>Unavailable</span><strong class="${unavailable ? "warn" : ""}">${unavailable}</strong></div>
    <div class="scanner-stat"><span>Widest expected move</span><strong>${highest ? `±${pct(highest.expectedMovePct, 1)}` : "—"}</strong></div>
    <div class="scanner-stat"><span>Underlyings covered</span><strong>${new Set(live.map((item) => item.optionSymbol)).size}</strong></div>
  `;
  $("cat-banner").innerHTML = data.errors.length
    ? `<p class="banner">Some setups are unavailable: ${esc(data.errors.join("; "))}</p>`
    : "";
  $("cat-grid").innerHTML = data.items.map(renderItem).join("");
  $("cat-status").textContent =
    "Sources: Kalshi open events (KXBTCY/KXETHY/KXBTCD/KXETHD/KXINXU/KXNASDAQ100U/KXFED/KXCPI/KXWTI) and delayed Cboe option chains. Expiries are chosen as the first listed expiry on or after the Kalshi settlement date. Quotes refresh about every 30 seconds.";
}

async function load() {
  if (state.loading) return;
  state.loading = true;
  const button = $("cat-refresh");
  button.disabled = true;
  button.textContent = "Refreshing…";
  try {
    const data = await requestJson("/api/catalysts");
    state.data = data;
    state.error = "";
    renderAll();
  } catch (error) {
    state.error = error.message || "Catalyst options are unavailable";
    $("cat-banner").innerHTML = `<p class="banner error">${esc(state.error)}</p>`;
  } finally {
    state.loading = false;
    button.disabled = false;
    button.textContent = "Refresh";
  }
}

export function mountCatalystOptions(root) {
  root.innerHTML = `
    <main class="app experimental exp-catalysts">
      <nav class="board-nav" aria-label="Breadcrumb">
        <a class="back-link" href="/">← All strategies</a>
        <span class="board-nav-brand">Kalshi Strategy Lab</span>
      </nav>
      <header class="scanner-head">
        <div>
          <p class="eyebrow">Experimental &amp; gambling</p>
          <h1>Directional catalyst options</h1>
          <p class="subhead">Event-driven option tickets around Kalshi setups across crypto, indices, macro, and commodities.</p>
        </div>
        <div class="scanner-actions">
          <div class="countdown">
            <span class="countdown-label">Last refresh</span>
            <b id="cat-time">—</b>
          </div>
          <button class="refresh-btn" id="cat-refresh" type="button">Refresh</button>
        </div>
      </header>
      <div id="cat-risk"></div>
      <section class="scanner-summary" id="cat-summary" aria-label="Catalyst options summary"></section>
      <div id="cat-banner"></div>
      <section class="exp-catalyst-grid" id="cat-grid" aria-label="Catalyst option setups"></section>
      <p class="status" id="cat-status"></p>
    </main>
  `;
  $("cat-refresh").addEventListener("click", () => load());
  load();
  setInterval(load, 30000);
}
