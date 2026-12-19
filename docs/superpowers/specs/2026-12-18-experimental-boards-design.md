# Experimental Boards — Design

## Intent

Turn the four homepage **Experimental & Gambling** cards into live Strategy Lab boards without mixing them with the hedged or structural-arbitrage sections. Every board is explicitly labeled as research-only, directional, or lottery-like.

## Routes

- `/eoy-buckets` — fee-free EOY BTC/ETH range bucket ladder and ticket sizer.
- `/news-watcher` — alert-only top-of-book move monitor, catalyst calendar, and RSS headlines.
- `/macro-divergence` — Kalshi Fed/CPI implied bins versus external benchmarks.
- `/catalyst-options` — event-window option tickets around Kalshi setups.

Each route lives in `public/boards/` and calls its own server endpoint and Netlify function. The existing hedge and scanner boards are unchanged except that the Cboe option-symbol parser now accepts prefixed weekly symbols such as `B1SPY...`.

## Approaches considered

1. **Dedicated API per board (chosen).** Each board has its own server module (`eoy.js`, `news.js`, `macro.js`, `catalysts.js`), endpoint, and Netlify function. A failed outside feed degrades one card or source instead of taking down every experimental tool.
2. One combined experimental endpoint. Fewer files, but one slow feed would delay all four boards and shared payloads would mix unrelated data shapes.
3. Client-side direct external fetches. No server routes, but CORS, browser rate limits, and inconsistent behavior on Netlify make it unsuitable.

## Board designs

### EOY range buckets

- Source: Kalshi open `KXBTCY` / `KXETHY` events with nested markets; Coinbase spot via the existing crypto loader.
- Shows every bucket with ask, ask size, midpoint-implied probability, gross return at ask, no-bid warning, and distance from spot.
- Selecting a bucket sizes a contract quantity and shows cost, payout if inside, profit if inside, and full debit as max loss.
- Fee multiplier is read from the series metadata and displayed. Warning copy states that fee-free is not an edge and most buckets expire worthless.

### News divergence watcher

- Watches 72 near-term markets across `KXBTCD`, `KXETHD`, `KXINXU`, `KXNASDAQ100U`, `KXFED`, and `KXCPI`.
- Each poll compares current top-of-book midpoint against the previous poll's snapshot. Moves of 2¢ or more become alert cards; 5¢ or more is marked large.
- Catalysts come from open Kalshi Fed and CPI events. Headlines come from public RSS feeds (Federal Reserve, SEC, Cointelegraph, Google News Fed query).
- No trade ticket or recommendation. Copy makes clear that moves can be noise and headlines may already be priced.

### Fed & CPI divergence

- Kalshi `KXFED` / `KXCPI` threshold ladders are converted from adjacent “above” probabilities into normalized implied bins.
- Fed benchmark: meeting-month 30-day Fed funds futures from TradingView scanner (`CBOT:ZQ...`), compared with the Kalshi bin mean.
- CPI benchmark: Cleveland Fed monthly CPI nowcast, compared with Kalshi MoM bin mean.
- Context: U.S. Treasury daily nominal/real curves (including 10Y breakeven) and Cboe VIX. Caveats explain that tenors and constructions differ, so divergence is not arbitrage.

### Directional catalyst options

- Tracks Kalshi setups in crypto (EOY and next 5pm), indices (S&P 500 and Nasdaq-100 4pm), macro (Fed, CPI), and WTI crude.
- For each setup, selects the first listed Cboe option expiry on or after the Kalshi settlement date, loads the chain, and shows spot, ATM straddle debit/expected move, and ATM/OTM call and put tickets.
- Tickets show ask, cost per contract, breakeven, breakeven move, and max loss. Copy states that option expiry may not align with settlement, premium can go to zero, and tickets are illustrative only.

## Constraints

- Plain static ES modules, no build step or new dependencies.
- External feeds use timeouts and per-source error messages. Unavailable sources render an explicit unavailable state rather than fabricated values.
- Existing dark theme and board navigation are reused; mobile layouts avoid horizontal overflow.
- After merge to `main`, deployment follows the repository's connected Netlify site.
