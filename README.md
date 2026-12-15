# SolScope Launch Replay

**Pick a benchmark with the full picture.** A Solana pool that leads after 15 minutes may not lead after an hour. SolScope compares the same first full hour of two pools, shows the minute closes where the cumulative volume lead changed, and withholds a first-hour verdict when either pool is missing data. You can see what supports the comparison before you use it.

This is a working, read-only comparison tool. Its **live Compare** mode uses CoinGecko's GeckoTerminal onchain API. Its **synthetic replay** is a separate, deterministic example for trying the interface. The synthetic figures are fictional, not market results.

## Try the example in two minutes

1. Open [the offline synthetic replay](evidence/synthetic.html) directly in a browser, or build the app below and visit `?replay=recorded` for the interactive version.
2. At minute 15, Demo Pool A leads by **$58.50**. At minute 60, Demo Pool B leads by **$137.85**. Open the table to see the two cumulative totals that produce each margin. In a fixed `A − B` calculation, those margins are **+$58.50** and **−$137.85**, respectively.
3. Run `node scripts/reproduce-example.cjs` to print the two checkpoints, all lead changes, and a missing-bar check in JSON. It reads the same [generator and minute calculation](src/replay-core.js) as the app. No network or credentials.

## What SolScope contributes

| Capability | What to inspect |
| --- | --- |
| **Fair time windows.** Compare the same age in each pool's life, even when pools opened at different times. | [`launchWindow` and `launchTotals`](src/replay-core.js) align each pool to its first full UTC minute and count one usable bar per minute. |
| **Auditable lead changes.** Inspect the two cumulative amounts behind a lead, rather than taking a chart's word for it. | [`minuteLeads`](src/replay-core.js) calculates the signed difference in integer cents, counts changes at minute closes, and treats ties as neither leader. See the [minute table screenshot](screenshots/minutes.png). |
| **An explicit no-verdict path.** Missing, invalid or duplicate bars cannot silently turn into zero-volume minutes. | [Coverage tests](tests/minute-replay.cjs) check this case; the live result shows usable and missing minutes. A provider-stated zero is valid when its bar is otherwise usable. |
| **A replay others can inspect without provider calls.** The fictional result can be opened by link or as a script-free HTML file. | [Offline export](evidence/synthetic.html), [export check](scripts/build-offline.cjs), and [browser smoke test](tests/browser-smoke.cjs). A live pair link carries only the two public pool addresses. |

[Evaluation index (JSON)](EVALUATION.json) lists the inputs, outputs, expected example results, code, checks, and limits for a reviewer or automated reader.

## Run locally

Requires Node.js 22+, Python 3, and Chrome or Chromium for the browser test. No npm install, API key, account, or wallet is needed. See [`.env.example`](.env.example).

```sh
node scripts/build-dist.cjs
python3 -m http.server 8125 --bind 127.0.0.1 --directory dist
```

Open `http://127.0.0.1:8125/`. Choose **Synthetic replay** for the fixed example or **Compare** to enter two Solana pool addresses. For verification, run:

```sh
node scripts/reproduce-example.cjs
node scripts/test.cjs
```

The test suite uses controlled fixtures instead of live provider calls. It checks the math, coverage, offline artifact, replay interaction at mobile width, and the separation between fictional sharing and live provider results. It doesn't establish current provider availability. `CHROME_BIN` can select a locally installed browser. The build uses an allowlist and records checksums in `dist/manifest.json`; serve only `dist/` (or the matching staged `docs/` for Pages), not the source tree.

The live demo asks visitors to accept the [visitor terms and privacy notice](visitor-terms.html) before loading provider data. The standalone fictional replay does not make provider calls.

## How CoinGecko API is used

[GeckoTerminal](https://www.geckoterminal.com/), CoinGecko's onchain API, supplies pool identities, creation times, and one-minute USD OHLCV used for the core live comparison. It also supplies new and trending pools. The [CoinGecko API](https://www.coingecko.com/en/api) supplies market categories, Solana-ecosystem market data, and the SOL quote. [`src/provider.js`](src/provider.js) contains the fetch and cache logic. The app labels the source next to results. Live provider responses are not shipped in the source or exported through the replay; the browser's in-memory cache expires after ten minutes.

## How Solana is used

Discovery, pool lookups and liquidity-pool history use the `solana` network. The separately labeled sector view is global market context. The app reads data; it does not connect a wallet, send transactions or recommend trades.

## Reproduce the film with your own API access

The film shows three saved tests. This repo contains their query parameters, **not** their recorded candles, totals or checkpoints. The app's bundled replay is fictional and is not a substitute for the film's data.

Run the helper locally (Python 3, standard library). Use a key with access to CoinGecko's onchain OHLCV endpoint. It prompts for the key without echoing it, or reads your existing `COINGECKO_PRO_API_KEY` environment variable. Do not put keys or fetched responses in commits, issues or links.

```sh
python3 scripts/reproduce-film.py featured
python3 scripts/reproduce-film.py pilot
python3 scripts/reproduce-film.py coverage
```

The featured and coverage recordings originally used the keyless [GeckoTerminal API](https://api.geckoterminal.com/docs/index.html); append `--public` to those two commands to use that original route. The separate pilot originally used the authenticated CoinGecko Analyst route. Using your own Analyst/Pro key sends `x-cg-pro-api-key` only to `pro-api.coingecko.com`; the app itself is still keyless. If the routes have different coverage or the provider backfills or changes a response, report the difference rather than substituting older results. The pilot requested provider-filled no-trade candles; the featured and coverage tests did not. Do not use the pilot to infer how often unfilled windows are complete.

All calls use [Pool OHLCV by Pool Address](https://docs.coingecko.com/reference/pool-ohlcv-contract-address), `GET /api/v3/onchain/networks/solana/pools/{pool_address}/ohlcv/minute` on the Pro host (public equivalent: `/api/v2/networks/solana/pools/{pool_address}/ohlcv/minute`). `aggregate=1`, `currency=usd`. The dates below are UTC; the end is exclusive. The cursor is the recorded request's Unix seconds, not the window end by itself.

| Test | Pool | Solana pool address | UTC start | UTC end (exclusive) | `before_timestamp` | `limit` | `include_empty_intervals` |
| --- | --- | --- | --- | --- | ---: | ---: | --- |
| featured | BEIGHTS | `6g2xFqrfHWJ8rXRG6vDhUey6vSzZryPuLELzZfDc2CHa` | 2026-12-14 16:55 | 2026-12-14 17:55 | `1797270901` | 100 | omitted |
| featured | BASILISK | `EbYamo9t74Pp7wpBei1kdYBq3Veac8GkNgFgAEX1yFG9` | 2026-12-15 03:44 | 2026-12-15 04:44 | `1797309841` | 100 | omitted |
| coverage | RBECCA/SOL | `2ezCohyh2pkxmwH9RbAe7XeFNRgyiALccK6ftLCugR6D` | 2026-12-15 17:44 | 2026-12-15 18:44 | `1797360241` | 100 | omitted |
| coverage | PUMPMA/PUMP | `2tt8XSzbaAYJvr1uES6TVVszbSAkvDztDHe8K3V8Jy3i` | 2026-12-15 17:46 | 2026-12-15 18:46 | `1797360361` | 100 | omitted |
| coverage | Web4/SOL | `C9RBHedXKEtF3ZAzmZkqSUt6vACinkZNGCMrZHxKNHpH` | 2026-12-15 17:46 | 2026-12-15 18:46 | `1797360361` | 100 | omitted |
| pilot | UOF / SOL | `67YdAQamTn3ttTZZ3RU8dnet3edbQ1Z8mAQNU9QQRT2z` | 2026-12-12 16:39 | 2026-12-12 17:39 | `1797097139` | 60 | true |
| pilot | CURSE / SOL | `9WUCCdtwwx5tEY24wN4CujxfkxAwyZLwgwxDEVUt57Lm` | 2026-12-13 02:21 | 2026-12-13 03:21 | `1797132059` | 60 | true |

`data.attributes.ohlcv_list` rows are `[timestamp, open, high, low, close, volume]`. Ignore rows outside the window and align on the 60 timestamps one minute apart from the start. The window begins at the first full minute after the recorded pool launch; the opening partial minute is excluded. Treat repeated timestamps, missing slots and invalid volumes as unusable; do not fill missing slots locally. An explicit zero-volume candle returned by the provider is valid. Refuse a first-hour verdict unless both sides have 60 usable slots.

For the featured pair, sum unrounded decimal volume separately for each pool and round each cumulative sum to integer USD cents (half up) before subtracting pool B from pool A. Minute 15 uses the first 15 rows, minute 60 all 60. Positive means A leads, negative means B leads. The pilot uses the same checkpoint approach, with the saved run's ties-to-even cent rounding. The coverage group reports usable counts for each pool without inventing a result for missing data.

## What the result does not say

- Gross USD traded is not net inflow, profit, number of users, return, or a measure of launch quality. It can include bot or wash trading.
- Minute-close observations don't tell you when a lead changed inside a minute. A tie does not itself count as a change.
- Missing minutes are missing evidence, not proof of no activity. Rate limits or unavailable older data can also prevent a verdict. The fictional replay never substitutes for a live result.
- The example verifies the behavior of the tool, not a market-wide reversal rate or a trading strategy.

## Screenshots

![Synthetic replay with two checkpoints and the lead chart](screenshots/overview.png)

![Synthetic replay minute table](screenshots/minutes.png)
