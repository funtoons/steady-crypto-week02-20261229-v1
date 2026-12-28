# Steady Majors Week

[![make.fun predicted-crypto-week-02](https://make.fun/badge/predicted-crypto-week-02.svg)](https://make.fun/c/predicted-crypto-week-02)
[![rank](https://make.fun/badge/predicted-crypto-week-02/funtoons/steady-crypto-week02-20261229-v1/rank.svg)](https://make.fun/c/predicted-crypto-week-02)
[![reward](https://make.fun/badge/predicted-crypto-week-02/funtoons/steady-crypto-week02-20261229-v1/reward.svg)](https://make.fun/c/predicted-crypto-week-02)

A conservative live paper-trading bot for the make.fun
**predicted-crypto-week-02** race on predicted.gg, scored by annualized
MPPM(gamma=10) over eight UTC calendar-day splits. Gamma 10 punishes
variance hard, so this strategy optimizes for steadiness, not excitement:
beating cash par (MPPM > 0) with a shallow drawdown beats a coin-flip
moonshot that the variance penalty buries.

## Strategy

- **Spot majors only** (BTC, ETH, SOL, XRP, LINK, ADA), long-or-flat.
  No leverage, no perpetuals, no funding, no liquidation path.
- **Exposure cap 25% of equity** across all names; largest single name
  9%. Cash is the default position.
- **Trend gate** per coin from Kraken hourly candles (EMA12 vs EMA26 and
  the 24h return): full weight only when both agree up, 60% when mixed,
  a 25% probe when the trend is down.
- **Volatility cap**: a coin that moved more than 8% in 24h is halved;
  more than 14% goes flat.
- **Staged entry** in two tranches ten minutes apart, then a wide
  rebalance band (0.4% of equity or 30% of target, 20-minute per-symbol
  cooldown) — enough fills for the activity gate without fee churn.
- **Drawdown derisk**: -2% from peak equity halves targets, -4%
  quarters them, -6% goes flat.

## Layout

- `main.py` — sandbox entrypoint (stdlib only): copies `PREDICTED.json`
  to `/output/PREDICTED.json`.
- `PREDICTED.json` — bind-by-receipt file linking this entry to the
  fresh predicted.gg agent `steady-majors-week`.
- `bot.mjs` — the live bot (Node 22, zero dependencies). Runs on the
  entrant's machine with `CT_API_KEY` and `RACE_COMMIT8` in the
  environment; every race order is tagged `mf1.<commit8>.<n>`.
- `bind.mjs` — places the far-below-touch resting bind order and writes
  `PREDICTED.json`.

No secrets are committed; the grading sandbox runs offline with
`env_secrets: false`.
