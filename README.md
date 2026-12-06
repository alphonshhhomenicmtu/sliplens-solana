# SlipLens Solana

**Survivorship-bias-free Solana DEX execution slippage analyzer, concentrated-LP fee-vs-IL risk backtester, and LST/RWA basis monitor powered by CoinGecko data.**

- **Live Terminal:** https://alphonshhhomenicmtu.github.io/sliplens-solana/
- **Demo Video (1080p):** https://www.youtube.com/watch?v=ZQ72nHIUqjg
- **Data Attribution:** [Data provided by CoinGecko](https://www.coingecko.com/)

![SlipLens Solana Main Terminal — SOL/USDC Raydium CLMM Backtest](docs/screenshots/01-sol-usdc-clmm-terminal.png)

---

## Why SlipLens Exists

Backtests on DEX liquidity pools usually fail in two quiet ways:

1. **Survivorship bias:** dashboards showcase high-turnover blue-chip pools while omitting drawdowns, range stop-outs, and thin or dying pools where fee yield never covers impermanent loss.
2. **Flat liquidity assumptions:** constant-product slippage estimates miss the two-regime reality of Solana CLMM venues (Raydium CLMM, Orca Whirlpool, Meteora), where small orders execute cheaply inside active ticks and larger tickets fall off a liquidity cliff once core depth is exhausted.

SlipLens separates fee income from inventory drag, models exact concentrated-liquidity token balances across real historical Solana pool candles, flags thin/zombie pools fail-closed, and compares Solana liquid staking tokens (`jitoSOL`, `mSOL`, `bSOL`) and tokenized Treasury RWA (`USDY`) against CoinGecko spot reference prices.

---

## Screenshots

### Execution Slippage Curve & Solana LST / Tokenized-RWA Basis Monitor
![Execution Slippage Curve and LST/RWA Basis Monitor](docs/screenshots/02-slippage-and-basis-monitor.png)

### Survivorship-Bias Stress Test (`BOME / SOL` — Honest Negative Net LP PnL)
![BOME/SOL Survivorship Stress Test showing honest negative net LP PnL](docs/screenshots/03-bome-survivorship-stress.png)

### Deterministic SHA-256 Risk Report & Solana Devnet SPL Memo Export
![Deterministic SHA-256 Risk Report and Solana Devnet Memo Export](docs/screenshots/04-devnet-memo-export.png)

---

## Core Quantitative Modules (`src/quant/`)

- **Concentrated Liquidity Fee-vs-IL Simulator (`src/quant/clmm.ts`)**
  - Exact Uniswap-v3 / Orca-Whirlpool virtual liquidity $L$, in-range and out-of-range base/quote balances, and continuous concave inventory valuation $v_1(P)$.
  - Analytical concentrated impermanent loss converging identically to $2\sqrt{k}/(1+k) - 1$ in the full-range limit.
  - Honest active-tick fee share: $w_{\text{active}} = \frac{V_0 \cdot M_{\text{eff}}}{\text{TVL}_{\text{pool}} \cdot \kappa_{\text{pool}} + V_0 \cdot M_{\text{eff}}} < 1$, weighted by exact per-candle `[low, high]` range overlap, net of protocol fee share (12% Raydium CLMM / 13% Orca) and Solana entry/rebalance gas friction.
  - Outputs time-in-range %, max drawdown (LP vs HODL), annualized volatility, Sharpe, Sortino, Calmar, historical 95% VaR, and breakeven fee APR required to offset IL.
- **Two-Regime Execution Slippage & Zombie-Pool Audit (`src/quant/slippage.ts`)**
  - Exact CPMM ($x \cdot y = k$) and $C^1$-continuous two-regime CLMM tick-depth impact across `$1k / $10k / $50k / $250k` and interactive custom ticket sizes.
  - Fail-closed zero/missing TVL handling (`FAIL_CLOSED`) plus health tiering (`LIQUID`, `THIN`, `ILLIQUID`, `ZOMBIE`) with wash-trading (`Vol/TVL`) and historical peak-to-trough drawdown warnings.
- **LST & Tokenized-RWA Basis Monitor (`src/quant/basis.ts`)**
  - Compares live Solana DEX quote ratios (`jitoSOL/SOL`, `mSOL/SOL`, `bSOL/SOL`, and Ondo `USDY/USDC`) against CoinGecko spot reference ratios (`CG_base / CG_quote`).
  - Computes discount/premium basis in bps, deducts pool swap fee, modeled slippage at the selected ticket size, and Solana priority fee (`$0.005`), and solves maximum profitable arbitrage size via deterministic binary search.

---

## How CoinGecko API is used

SlipLens runs live out of the box with **zero API key** and also supports optional Demo or Analyst/Pro keys via environment variables or the in-app **API Key** popover (kept in `sessionStorage` only):

| Endpoint | Purpose in SlipLens |
|---|---|
| `GET /api/v3/simple/price` (`api.coingecko.com` or `pro-api.coingecko.com`) | Fetches live USD spot reference prices and 24h changes for `SOL`, `USDC`, `jitoSOL`, `mSOL`, `bSOL`, `USDY`, `JUP`, `BONK`, and `BOME` to compute LST/RWA basis spreads. |
| `GET /networks/solana/pools/multi/{addresses}` (`api.geckoterminal.com/api/v2` or `pro-api.coingecko.com/api/v3/onchain`) | Batches all 9 monitored Solana mainnet pools into a single HTTP request for live reserve TVL, 24h volume, transaction counts, and quote prices. |
| `GET /networks/solana/pools/{address}` | Hydrates any user-supplied base58 Solana pool address on demand after strict 32-byte key validation. |
| `GET /networks/solana/pools/{address}/ohlcv/{unit}` | Pulls live `1h` (7d), `4h` (30d), and `1d` (90d) quote-denominated OHLCV candles for deterministic CLMM backtesting and historical peak-to-trough drawdown scoring. |

**Rate-limit and key handling (`src/data/coingeckoClient.ts`):**
- **Zero-key public mode:** routes spot queries to `api.coingecko.com/api/v3` and Solana onchain pool queries to `api.geckoterminal.com/api/v2`.
- **Optional `COINGECKO_API_KEY` (Analyst/Pro):** sends `x-cg-pro-api-key` to `pro-api.coingecko.com/api/v3` and unified `pro-api.coingecko.com/api/v3/onchain/networks/solana/...`.
- **Resilience:** uses in-memory TTL caching, multi-pool batching, exponential backoff with `Retry-After` on HTTP `429`, and transparently labels verified Solana mainnet snapshot fallback if an unauthenticated browser session hits burst limits.

---

## How Solana is used

1. **Mainnet Pool Coverage:** Preloaded with 6 verified Solana mainnet liquidity pools across Raydium CLMM (`3ucNos...msUxv`), Orca Whirlpool (`Czfq3x...44zE`, `Hp53XE...NXQKp`, `5zpyut...KuyA9`), Meteora (`C8Gr6A...oNNwg`), and Raydium AMM (`DSUvc5...Xsrmt`), plus 3 additional basis-monitor pools (`mSOL/SOL`, `bSOL/SOL`, `USDY/USDC`). Any custom Solana pool address can be pasted and inspected live.
2. **Strict 32-Byte Base58 Key Validation (`src/solana/validation.ts`):** Decodes base58 inputs directly to raw bytes, rejecting invalid characters (`0`, `O`, `I`, `l`) and non-32-byte keys before making network calls or constructing instructions.
3. **Real Phantom & Solflare Wallet Integration (`src/solana/devnetMemo.ts`):** Detects injected Phantom and Solflare providers in the browser without custodial keys.
4. **Solana Devnet SHA-256 Risk-Report SPL Memo Anchoring (`src/solana/reportHash.ts`, `src/solana/devnetMemo.ts`):** Compiles every backtest and execution risk audit into key-sorted canonical JSON, hashes it with Web Crypto `SHA-256`, packs a compact UTF-8 memo (`<= 566` bytes), and builds a real `@solana/web3.js` transaction targeting the official SPL Memo v2 program (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`) on Solana Devnet with a direct Solana Explorer verification link.

---

## Local Setup

### Prerequisites
- Node.js `>= 20` (tested on Node `24.14.0`)
- npm `>= 10`

### Install & Run Locally

```bash
git clone https://github.com/alphonshhhomenicmtu/sliplens-solana.git
cd sliplens-solana
npm install

# Optional: copy .env.example if you want to set VITE_COINGECKO_API_KEY or VITE_SOLANA_DEVNET_RPC
cp .env.example .env

# Start the local Vite dev server (works live without any API key)
npm run dev
```

### Build & Verify

```bash
# Type-check and build production bundle into dist/
npm run build

# Run full quantitative, API client, and Solana test suite (74 tests)
npm test

# Preview the production build locally
npm run preview
```

### 60-Second Judge Verification

1. **Live Backtest & Survivorship Stress:** Open the [Live Terminal](https://alphonshhhomenicmtu.github.io/sliplens-solana/) (zero API key required), switch from `SOL / USDC` to `BOME / SOL (STRESS)`, and observe honest negative net LP PnL vs passive HODL alongside historical peak-to-trough drawdown flags.
2. **Two-Regime Tick-Cliff Slippage & Basis:** Adjust the **Swap & Arb Ticket Size** slider to compare CLMM core depth vs CPMM baseline and see `jitoSOL`, `mSOL`, `bSOL`, and Ondo `USDY` basis breakeven updates live.
3. **Cryptographic Integrity & Solana Devnet Memo v2:** Click **Devnet Memo Export**, click **Verify Digest** to recompute the canonical JSON SHA-256 in browser, inspect the `<= 566`-byte SPL Memo v2 payload targeting [`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`](https://explorer.solana.com/address/MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr?cluster=devnet), or run `npm test` locally (`74/74` passing).

---

## Project Structure

```text
sliplens-solana/
├── src/
│   ├── quant/
│   │   ├── clmm.ts            # Exact concentrated-LP token balances, IL, fee capture & backtest
│   │   ├── slippage.ts        # CPMM & C^1 two-regime CLMM slippage + zombie-pool classifier
│   │   ├── basis.ts           # Solana LST & Tokenized-RWA basis spread & arb breakeven solver
│   │   ├── riskStats.ts       # Drawdown, Sharpe, Sortino, Calmar, 95% VaR, breakeven APR
│   │   └── types.ts           # Strict TypeScript interfaces
│   ├── data/
│   │   ├── coingeckoClient.ts # Public/Demo/Pro CoinGecko + GeckoTerminal client with 429 retry
│   │   ├── presets.ts         # Verified Solana mainnet presets & basis-monitor asset configs
│   │   └── snapshots.ts       # Verified mainnet OHLCV snapshot fallback for 429 resilience
│   └── solana/
│       ├── validation.ts      # Pure 32-byte Solana base58 pubkey decoder & validator
│       ├── reportHash.ts      # Canonical JSON serializer, SHA-256 digest & SPL Memo formatter
│       └── devnetMemo.ts      # @solana/web3.js SPL Memo v2 Devnet broadcaster & wallet adapter
├── web/
│   ├── App.tsx                # Live interactive quantitative terminal
│   └── components/            # SVG charts, KPI strip, control deck, basis table, Devnet modal
├── tests/                     # 74 Vitest unit & numerical-invariant tests across 6 suites
├── docs/screenshots/          # 1440x900 headless Chromium captures
├── .env.example               # Optional API key & Devnet RPC template (zero secrets committed)
└── LICENSE                    # MIT
```

---

## Attribution & Disclaimer

[Data provided by CoinGecko](https://www.coingecko.com/). Onchain Solana pool metrics and OHLCV candles are sourced via CoinGecko / GeckoTerminal APIs. SlipLens is an analytical risk backtester for educational and research evaluation; past pool turnover and modeled liquidity depth do not guarantee future LP returns or live fill prices.
