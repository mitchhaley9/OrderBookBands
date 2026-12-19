# Strategy Lab Handoff

Updated: 2026-12-18  
Branch: `feature/strategy-lab-homepage` (local only — **not pushed**)  
Base: `db64e35` on `main`

Recent commits on this branch:

- `8cce48c` — Add strategy lab homepage and board routing
- `462265c` — Add Kalshi arbitrage scanner and Ethereum, S&P 500, Nasdaq boards
- `a261d2e` — Fix hedge worst-case accounting and option expiry alignment
- `112748e` — Add experimental and gambling section to homepage

## What exists

Homepage `/` is the Strategy Lab chooser with three sections:

1. **Hedge boards** — live cards for `/bitcoin`, `/ethereum`, `/sp500`, `/nasdaq`
2. **Structural arbitrage** — live card for `/scanner`
3. **Experimental & Gambling** — four planned/research-only cards, **not clickable yet**:
   - Fee-free EOY range buckets (Planned)
   - News divergence watcher (Research)
   - Fed & CPI divergence (Research)
   - Directional catalyst options (Research)

The experimental section also has a risk banner and a note excluding sub-10¢ longshots, KXMVE parlays, and cross-venue pairs.

### Existing boards

- `/bitcoin` — original Bitcoin/GBTC hedge board, using its original module (`public/boards/bitcoin.js`) and template. Weekly/Daily cadence. At the time of handoff, Dec 25 weekly has no GBTC option expiry, so option strategies are unavailable and range/range-boost work.
- `/ethereum` — KXETHD/KXETH + ETHA options. Cadences: `next` (nearest 5pm ET event) and `weekly` (Friday 5pm ET). Current nearest 5pm ET events (Sat Dec 19 and Christmas Dec 25) have no listed ETHA option expiry, so option strategies show "No trade" and range/box work. Options will activate when the Kalshi settlement date matches a listed ETHA expiry.
- `/sp500` — KXINXU 4pm ET threshold event + SPY options. Single cadence (`next`), no box strategy.
- `/nasdaq` — KXNASDAQ100U 4pm ET threshold event + QQQ options. Single cadence (`next`), no box strategy.
- `/scanner` — pure Kalshi structural arbitrage scanner. Scans feed series across Crypto, Indices & Commodities, Weather, Economics, Sports. Checks complement parity, threshold-ladder monotonicity, exhaustive bucket/winner sets. Fee-aware and top-of-book size aware. Returns live opportunities plus near misses; frontend filters by category.

## Architecture

Plain static ES modules, no framework or build step.

### Frontend

- `public/index.html` — shell with `#app` and `<template id="bitcoin-board-template">` (also cloned by generalized hedge boards).
- `public/app.js` — pathname router; configs for Ethereum, S&P 500, Nasdaq; route titles.
- `public/home.js` — Strategy Lab homepage with all board cards and experimental section.
- `public/boards/bitcoin.js` — original Bitcoin/GBTC board logic, exported as `mountBitcoinBoard(root)`.
- `public/boards/hedge.js` — generalized hedge board for Ethereum, S&P 500, Nasdaq (`mountHedgeBoard(root, config)`). Uses the Bitcoin board template, rewrites labels/cadences, calls `/api/board?asset=...&cadence=...`.
- `public/boards/scanner.js` — scanner page; fetches `/api/scanner`, filters categories, renders opportunities/near misses.
- `public/styles.css` — shared dark theme, homepage, board nav, scanner and experimental-section styles.

### Backend

- `server/index.js` — local Node server. Routes:
  - `GET /api/board?asset=bitcoin|ethereum|sp500|nasdaq&cadence=...&event=...`
  - `GET /api/scanner`
  - extensionless app paths fall back to `index.html`; static files serve normally.
- `server/board.js` — asset configs, cadence normalization, board loading/caching. Uses `server/kalshi.js`, `server/options.js`, `server/hedge.js`.
- `server/kalshi.js` — `loadKalshi` (Bitcoin compatibility) and generic `loadKalshiProduct`; New York clock helpers (`is5pm`, `isFridayAt5pm`, `is4pm`).
- `server/options.js` — CBOE delayed quote/option chain loader for GBTC/ETHA/SPY/QQQ; CBOE index quotes for SPX/NDX; crypto spot via Coinbase first then Yahoo; option expiry guard (rejects expired chains after 4pm ET).
- `server/hedge.js` — payoff/strategy builder (range, box, carry, hedge). Generalized asset labels, budgets, widths, option symbols and `greater_or_equal` boundary settlement.
- `server/scanner.js` — scanner feed registry, Kalshi fetch/retry/concurrency, arbitrage checks, fee/size calculations, 20s in-memory cache.
- `netlify/functions/board.js`, `netlify/functions/scanner.js`, `netlify.toml` — Netlify functions/redirects (API redirects before catch-all).
- `docs/superpowers/specs/2026-12-18-strategy-lab-homepage-design.md` and `docs/superpowers/plans/2026-12-18-strategy-lab-homepage.md` — stage-1 design/plan.

## Data sources / APIs

- Kalshi Trade API v2 (`https://external-api.kalshi.com/trade-api/v2`): events, markets, series metadata.
- CBOE delayed quotes (`https://www-api.cboe.com/delayed_quote/api/v2`): ETF options/spot (GBTC, ETHA, SPY, QQQ) and index quotes (SPX, NDX).
- Coinbase spot API for BTC-USD / ETH-USD; Yahoo/StockAnalysis/Nasdaq remain fallbacks.
- Scanner currently uses estimated standard Kalshi taker fee multiplier `1`; hedge boards use each Kalshi series' `fee_multiplier`.
- Verified during handoff: `KXBTCY` and `KXETHY` have `fee_multiplier: 0` (fee-free EOY buckets).

## Important caveats / rulings made

- **Options expiry alignment:** options expire at 4:00pm ET. Kalshi 5pm ET events use same-day 4pm options as the existing hedge heuristic (1-hour gap, already disclosed in risk copy). Events settling after 5pm ET are rejected for option strategies (`Options expire at 4:00pm ET before this event settles`). Chains expiring before now or after 4pm ET on expiry day are rejected.
- **Ethereum limitation:** current nearest 5pm events are weekend/holiday and have no listed ETHA expiry. Do not silently fall back to an adjacent expiry or expired quotes.
- **Sports scanner grouping:** spread ladder thresholds are grouped by team (`"X wins by over"`), because both teams' markets share one event and same floor strikes.
- **Worst case:** hedge builder computes true sampled worst case via `worstSample`; `Covered` only when true worst case >= -$0.005. Option hedge debits are capped against the asset budget (S&P/Nasdaq budget $2,500; BTC/ETH $500).
- **Crypto spot source order:** Coinbase is tried before Yahoo for reliability (Yahoo rate limits caused earlier hangs). Source label is reported (`Coinbase`/`Yahoo`).
- **Known deferred minor:** S&P/Nasdaq index source label is hardcoded `Cboe`; if Cboe fails and Yahoo fallback succeeds, label would be misleading.
- **Scanner counts:** server returns up to 40 opportunities; `counts.opportunities` is the full count and frontend summary uses it. Unknown top-of-book size is not treated as executable.
- **Bitcoin source behavior:** `/bitcoin` module logic is unchanged from base aside from the mount wrapper and back link; backend/provider order changed as noted above.

## Verification already done at handoff

- Headless Chrome CDP test passed for `/`, `/bitcoin`, `/scanner`, `/ethereum`, `/sp500`, `/nasdaq`, and `/does-not-exist` (no uncaught exceptions).
- Scanner at handoff: 234 events / 7,047 markets / 0 live edges / 12 near misses, no feed errors.
- Mobile viewport (390px) checked across all routes: no horizontal overflow (`scrollWidth == innerWidth`).
- `node --check` on all modified JS, `git diff --check` clean.
- Hedge option rows: max debit <= budget; `worstCase` did not overstate safety vs sampled settlement grid.

## Suggested next steps

1. **Fee-free EOY range buckets board** — likely first experimental board to build.
   - Kalshi series `KXBTCY` / `KXETHY`, annual range buckets, `fee_multiplier: 0`.
   - Need design/approval: how to surface buckets, payoff, loss risk, liquidity, and a clear "lottery, not arbitrage" warning.
   - Suggested route e.g. `/eoy-buckets`; add to homepage Experimental & Gambling card as live once built.
2. **Scanner v2: cross-event consistency** — extend `server/scanner.js` with:
   - same-settlement replication across series (threshold vs range strip),
   - temporal nesting ("hit by date" earlier vs later),
   - implication trees (Fed cut counts, seats/party, team advancement),
   - sports game winner vs positive-margin spread union.
3. Only after those: news watcher, macro divergence, directional catalyst options — each should be separate design with explicit risk labeling, not structural arbitrage.

## If a new session picks this up

Start in `/Users/mitchhaley/Desktop/codeProjects/OrderBookBands`, checkout/ensure branch `feature/strategy-lab-homepage` (local branch, unpushed). Ask the new session to read this file plus `git log --oneline -6`. Suggested prompt:

> Read `docs/STRATEGY_LAB_HANDOFF.md`, inspect the current branch `feature/strategy-lab-homepage`, and continue from the suggested next steps. Do not push until I approve.

To run locally:

```bash
npm start
# http://localhost:3000
```

To push later (not done yet):

```bash
git push -u origin feature/strategy-lab-homepage
```
