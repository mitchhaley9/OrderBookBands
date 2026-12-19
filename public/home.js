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
          Compare hedged payoff structures against listed options, or scan Kalshi’s own ladders for
          structural arbitrage. Every board has its own live prices and risk checks.
        </p>
      </header>

      <section class="home-section" aria-labelledby="hedge-boards-title">
        <div class="home-section-head">
          <p class="step">Hedge boards</p>
          <h2 class="section-title" id="hedge-boards-title">Kalshi × listed options</h2>
        </div>
        <div class="board-grid">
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

          <a class="board-card board-card--live" href="/ethereum">
            <div class="board-card-head">
              <span class="board-badge">ETH</span>
              <div class="board-meta">
                <span class="status-badge status-live">Live</span>
                <span>Ethereum × ETHA options</span>
              </div>
            </div>
            <h2>Ethereum / ETHA hedge</h2>
            <p>Compare ETH price ladders against ETHA options with the same payoff toolkit.</p>
            <span class="board-card-action">Open Ethereum board <span aria-hidden="true">→</span></span>
          </a>

          <a class="board-card board-card--live" href="/sp500">
            <div class="board-card-head">
              <span class="board-badge">SPX</span>
              <div class="board-meta">
                <span class="status-badge status-live">Live</span>
                <span>S&amp;P 500 × SPY options</span>
              </div>
            </div>
            <h2>S&amp;P 500 / SPY hedge</h2>
            <p>Test S&amp;P 500 threshold markets against SPY options around the 4pm ET close.</p>
            <span class="board-card-action">Open S&amp;P 500 board <span aria-hidden="true">→</span></span>
          </a>

          <a class="board-card board-card--live" href="/nasdaq">
            <div class="board-card-head">
              <span class="board-badge">NDX</span>
              <div class="board-meta">
                <span class="status-badge status-live">Live</span>
                <span>Nasdaq-100 × QQQ options</span>
              </div>
            </div>
            <h2>Nasdaq-100 / QQQ hedge</h2>
            <p>Map Nasdaq-100 price ranges to QQQ options and compare the payoff.</p>
            <span class="board-card-action">Open Nasdaq board <span aria-hidden="true">→</span></span>
          </a>
        </div>
      </section>

      <section class="home-section" aria-labelledby="scanner-boards-title">
        <div class="home-section-head">
          <p class="step">Pure Kalshi</p>
          <h2 class="section-title" id="scanner-boards-title">Structural arbitrage</h2>
        </div>
        <a class="board-card board-card--live" href="/scanner">
          <div class="board-card-head">
            <span class="board-badge">ARB</span>
            <div class="board-meta">
              <span class="status-badge status-live">Live</span>
              <span>Thresholds · ranges · winner sets</span>
            </div>
          </div>
          <h2>Kalshi arbitrage scanner</h2>
          <p>Scan threshold, range, and winner ladders for fee-aware structural mispricings.</p>
          <span class="board-card-action">Open scanner <span aria-hidden="true">→</span></span>
        </a>
      </section>

      <section class="home-section home-section--experimental" aria-labelledby="experimental-title">
        <div class="home-section-head">
          <p class="step step--warn">Experimental &amp; Gambling</p>
          <h2 class="section-title" id="experimental-title">High risk · not arbitrage</h2>
        </div>
        <p class="home-risk">
          These ideas are directional, model-driven, or lottery-like. They can lose the entire ticket,
          depend on outside markets or forecasts, and are not covered by the hedged or structural checks above.
        </p>
        <div class="board-grid">
          <a class="board-card board-card--experimental board-card--experimental-live" href="/eoy-buckets">
            <div class="board-card-head">
              <span class="board-badge">EOY</span>
              <div class="board-meta">
                <span class="status-badge status-experimental">Live · Experimental</span>
                <span>Seasonal lottery</span>
              </div>
            </div>
            <h2>Fee-free EOY range buckets</h2>
            <p>Buy end-of-year BTC or ETH range buckets. Kalshi’s fee multiplier is zero, but most buckets expire worthless.</p>
            <span class="board-card-action">Open EOY buckets <span aria-hidden="true">→</span></span>
          </a>

          <a class="board-card board-card--experimental board-card--experimental-live" href="/news-watcher">
            <div class="board-card-head">
              <span class="board-badge">NEWS</span>
              <div class="board-meta">
                <span class="status-badge status-experimental">Live · Research</span>
                <span>Alerts + judgment</span>
              </div>
            </div>
            <h2>News divergence watcher</h2>
            <p>Alert-only monitor for slow Kalshi repricing around scheduled news, RSS, and catalyst windows.</p>
            <span class="board-card-action">Open news watcher <span aria-hidden="true">→</span></span>
          </a>

          <a class="board-card board-card--experimental board-card--experimental-live" href="/macro-divergence">
            <div class="board-card-head">
              <span class="board-badge">MACRO</span>
              <div class="board-meta">
                <span class="status-badge status-experimental">Live · Research</span>
                <span>Macro + futures</span>
              </div>
            </div>
            <h2>Fed &amp; CPI divergence</h2>
            <p>Compare Kalshi rate and inflation bins with futures-implied expectations and macro benchmarks.</p>
            <span class="board-card-action">Open macro divergence <span aria-hidden="true">→</span></span>
          </a>

          <a class="board-card board-card--experimental board-card--experimental-live" href="/catalyst-options">
            <div class="board-card-head">
              <span class="board-badge">OPT</span>
              <div class="board-meta">
                <span class="status-badge status-experimental">Live · Gambling</span>
                <span>Crypto · indices · macro</span>
              </div>
            </div>
            <h2>Directional catalyst options</h2>
            <p>Event-driven option tickets around Kalshi setups. High variance, IV bleed, and total-loss risk.</p>
            <span class="board-card-action">Open catalyst options <span aria-hidden="true">→</span></span>
          </a>
        </div>
        <p class="home-foot home-foot--warn">
          Deliberately excluded from build plans: sub-10¢ longshots, KXMVE parlay combos, and cross-venue pairs.
          The evidence currently argues against deploying them.
        </p>
      </section>
    </main>
  `;
}
