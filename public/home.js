export function mountHome(root) {
  root.innerHTML = `
    <main class="app home">
      <header class="home-head">
        <div class="home-brand-row">
          <span class="home-mark" aria-hidden="true">SL</span>
          <p class="eyebrow">Kalshi Strategy Lab</p>
        </div>
        <h1>Choose a market strategy</h1>
        <p class="home-subhead">
          Start with a live board, or see what’s being built next. Each board gets its own prices,
          order logic, and risk checks.
        </p>
      </header>

      <section class="home-section" aria-labelledby="live-boards-title">
        <div class="home-section-head">
          <p class="step">Live now</p>
          <h2 class="section-title" id="live-boards-title">Available board</h2>
        </div>
        <a class="board-card board-card--live" href="/bitcoin">
          <div class="board-card-head">
            <span class="board-badge">BTC</span>
            <div class="board-meta">
              <span class="status-badge status-live">Live</span>
              <span>Bitcoin × GBTC options</span>
            </div>
          </div>
          <h2>Bitcoin / GBTC hedge</h2>
          <p>Compare six payoff structures against live Kalshi Bitcoin markets and GBTC options.</p>
          <span class="board-card-action">Open Bitcoin board <span aria-hidden="true">→</span></span>
        </a>
      </section>

      <section class="home-section" aria-labelledby="next-boards-title">
        <div class="home-section-head">
          <p class="step">On deck</p>
          <h2 class="section-title" id="next-boards-title">Coming next</h2>
        </div>
        <div class="board-grid">
          <article class="board-card board-card--planned">
            <div class="board-card-head">
              <span class="board-badge">ARB</span>
              <div class="board-meta">
                <span class="status-badge status-next">Next</span>
                <span>Pure Kalshi</span>
              </div>
            </div>
            <h2>Kalshi arbitrage scanner</h2>
            <p>Scan threshold, range, and winner ladders for fee-aware structural mispricings.</p>
            <span class="board-card-action">In progress</span>
          </article>

          <article class="board-card board-card--planned">
            <div class="board-card-head">
              <span class="board-badge">ETH</span>
              <div class="board-meta">
                <span class="status-badge status-planned">Planned</span>
                <span>Crypto × options</span>
              </div>
            </div>
            <h2>Ethereum / ETHA hedge</h2>
            <p>Compare ETH price ladders against ETHA options with the same payoff toolkit.</p>
            <span class="board-card-action">Planned</span>
          </article>

          <article class="board-card board-card--planned">
            <div class="board-card-head">
              <span class="board-badge">SPX</span>
              <div class="board-meta">
                <span class="status-badge status-planned">Planned</span>
                <span>Index × options</span>
              </div>
            </div>
            <h2>S&amp;P 500 / SPY hedge</h2>
            <p>Test S&amp;P 500 range markets against SPY options around the 4pm ET close.</p>
            <span class="board-card-action">Planned</span>
          </article>

          <article class="board-card board-card--planned">
            <div class="board-card-head">
              <span class="board-badge">NDX</span>
              <div class="board-meta">
                <span class="status-badge status-planned">Planned</span>
                <span>Index × options</span>
              </div>
            </div>
            <h2>Nasdaq-100 / QQQ hedge</h2>
            <p>Map Nasdaq-100 price ranges to QQQ options and compare the payoff.</p>
            <span class="board-card-action">Planned</span>
          </article>
        </div>
      </section>

      <p class="home-foot">More boards will appear here as they are built.</p>
    </main>
  `;
}
