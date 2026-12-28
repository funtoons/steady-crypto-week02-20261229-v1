// Steady Majors Week — live paper bot for predicted-crypto-week-02.
//
// Design (MPPM gamma=10 punishes variance ~5*sigma^2, so steadiness wins):
// - Spot majors only, long-or-flat, no leverage, no perps, no funding, no
//   liquidation path. Cash is the default position.
// - Hard exposure cap: target weights sum to at most 25% of equity, each
//   single name at most 9% (well under the 25%-per-order venue cap).
// - Trend gate per coin from Kraken hourly candles: EMA12 vs EMA26 plus the
//   24h return. Full weight only when both agree up; a quarter probe when
//   the trend is down, so a reversal is participated in without betting the
//   week on a falling tape.
// - Volatility cap: a coin that moved >8% in 24h is halved; >14% is flat.
// - Staged entry (two tranches) and a wide rebalance band keep fills well
//   above the 10-fill gate over the week without churning fees.
// - Drawdown derisk: -2% from peak equity halves targets, -4% quarters
//   them, -6% goes flat. Protecting the daily splits matters more than
//   catching the last leg up.
// - Every race order is tagged mf1.<commit8>.<n> with a persisted counter.
//
// Env: CT_API_KEY (required), RACE_COMMIT8 (required), STATE_DIR (private
// folder for state/heartbeat, default ./private-state), POLL_SEC (default
// 120). No secrets are read from the repository.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const API = process.env.PREDICTED_API_URL || "https://api.predicted.gg";
const KEY = process.env.CT_API_KEY;
const COMMIT8 = process.env.RACE_COMMIT8;
const STATE_DIR = process.env.STATE_DIR || "./private-state";
const POLL_SEC = Number(process.env.POLL_SEC || 120);
if (!KEY || !COMMIT8) { console.error("CT_API_KEY and RACE_COMMIT8 required"); process.exit(1); }
mkdirSync(STATE_DIR, { recursive: true });

// symbol -> { kraken pair, base target weight at full trend }
const UNIVERSE = {
  "BTC-USD":  { pair: "XBTUSD",  base: 0.090 },
  "ETH-USD":  { pair: "ETHUSD",  base: 0.060 },
  "SOL-USD":  { pair: "SOLUSD",  base: 0.040 },
  "XRP-USD":  { pair: "XRPUSD",  base: 0.025 },
  "LINK-USD": { pair: "LINKUSD", base: 0.020 },
  "ADA-USD":  { pair: "ADAUSD",  base: 0.015 },
};
const MAX_EXPOSURE = 0.25;
const MIN_NOTIONAL = 250;          // USD; below this a trade is fee noise
const BAND_ABS = 0.004;            // rebalance if off target by >0.4% equity
const BAND_REL = 0.30;             // ...or >30% of the target itself
const COOLDOWN_MS = 20 * 60_000;   // per symbol, between rebalance trades
const TRANCHE_GAP_MS = 10 * 60_000;

const statePath = join(STATE_DIR, "state.json");
let state = { counter: 0, peakEquity: 0, tranche: 0, trancheAt: 0, lastTrade: {}, fills: 0, orders: 0 };
if (existsSync(statePath)) { try { state = { ...state, ...JSON.parse(readFileSync(statePath, "utf8")) }; } catch {} }
const save = () => writeFileSync(statePath, JSON.stringify(state, null, 2));
const log = (...a) => console.log(new Date().toISOString(), ...a);

async function api(path, opts = {}) {
  const r = await fetch(API + path, {
    ...opts,
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json",
               "User-Agent": "steady-majors-week", ...(opts.headers || {}) },
  });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, json, text };
}

async function kraken(path) {
  const r = await fetch("https://api.kraken.com/0/public/" + path,
    { headers: { "User-Agent": "steady-majors-week" } });
  const j = await r.json();
  if (j.error && j.error.length) throw new Error("kraken " + j.error.join(","));
  return j.result;
}

const ema = (xs, n) => { const k = 2 / (n + 1); let e = xs[0];
  for (const x of xs.slice(1)) e = x * k + e * (1 - k); return e; };

// Per-coin signal from hourly candles: price, trend multiplier 0..1.
async function signal(pair) {
  const res = await kraken(`OHLC?pair=${pair}&interval=60`);
  const rows = Object.values(res).find(Array.isArray);
  const closes = rows.map(r => Number(r[4]));
  const price = closes[closes.length - 1];
  const dayAgo = closes[Math.max(0, closes.length - 25)];
  const ret24 = price / dayAgo - 1;
  const fast = ema(closes.slice(-72), 12), slow = ema(closes.slice(-72), 26);
  let mult;
  if (fast > slow && ret24 > 0) mult = 1.0;
  else if (fast > slow || ret24 > 0) mult = 0.6;
  else mult = 0.25;
  if (Math.abs(ret24) > 0.14) mult = 0;
  else if (Math.abs(ret24) > 0.08) mult *= 0.5;
  return { price, ret24, mult };
}

function derisk(equity) {
  if (equity > state.peakEquity) state.peakEquity = equity;
  const dd = state.peakEquity > 0 ? 1 - equity / state.peakEquity : 0;
  if (dd > 0.06) return 0;
  if (dd > 0.04) return 0.25;
  if (dd > 0.02) return 0.5;
  return 1;
}

async function placeOrder(symbol, side, notional, price) {
  state.counter += 1;
  const qty = (notional / price);
  const body = {
    client_order_id: `mf1.${COMMIT8}.${state.counter}`,
    symbol, asset_class: "crypto", side, type: "market",
    qty: qty.toFixed(8).replace(/0+$/, "").replace(/\.$/, ".0"),
    time_in_force: "gtc",
  };
  const { status, json, text } = await api("/v1/orders",
    { method: "POST", body: JSON.stringify(body) });
  state.orders += 1;
  if (status >= 200 && status < 300 && json?.order) {
    const o = json.order;
    if (Number(o.filled_qty) > 0) state.fills += 1;
    log("ORDER", body.client_order_id, side, symbol, "$" + notional.toFixed(0),
        "status", o.status, "filled", o.filled_qty, "avg", o.avg_fill_price || "-",
        "fees", o.fees);
    state.lastTrade[symbol] = Date.now();
  } else {
    log("ORDER-REFUSED", body.client_order_id, side, symbol, status, text.slice(0, 300));
  }
  save();
}

async function cycle() {
  const acct = await api("/v1/account");
  if (acct.status !== 200) { log("account HTTP", acct.status); return; }
  const equity = Number(acct.json.equity);
  const pos = await api("/v1/positions");
  const held = {};
  for (const p of pos.json?.items || []) held[p.symbol] = p;

  const risk = derisk(equity);
  // Staged entry: tranche 1 at half target, tranche 2 ten minutes later.
  let stage = 1;
  if (state.tranche === 0) { stage = 0.5; state.tranche = 1; state.trancheAt = Date.now(); }
  else if (state.tranche === 1 && Date.now() - state.trancheAt >= TRANCHE_GAP_MS) {
    state.tranche = 2;
  } else if (state.tranche === 1) stage = 0.5;

  const targets = {};
  let total = 0;
  for (const [symbol, cfg] of Object.entries(UNIVERSE)) {
    try {
      const s = await signal(cfg.pair);
      targets[symbol] = { ...s, weight: cfg.base * s.mult * risk * stage };
      total += targets[symbol].weight;
    } catch (e) { log("signal fail", symbol, e.message); }
  }
  if (total > MAX_EXPOSURE) for (const t of Object.values(targets)) t.weight *= MAX_EXPOSURE / total;

  for (const [symbol, t] of Object.entries(targets)) {
    const curQty = Number(held[symbol]?.qty || 0);
    const curVal = curQty * t.price;
    const targetVal = t.weight * equity;
    const diff = targetVal - curVal;
    const band = Math.max(BAND_ABS * equity, BAND_REL * Math.max(targetVal, curVal));
    const cooling = Date.now() - (state.lastTrade[symbol] || 0) < COOLDOWN_MS;
    const staging = state.tranche <= 1; // staged entries ignore cooldown/band
    log(symbol, "px", t.price, "ret24", (t.ret24 * 100).toFixed(2) + "%",
        "mult", t.mult, "target$", targetVal.toFixed(0), "held$", curVal.toFixed(0));
    if (Math.abs(diff) < MIN_NOTIONAL) continue;
    if (!staging && (Math.abs(diff) < band || cooling)) continue;
    if (diff > 0) {
      await placeOrder(symbol, "buy", Math.min(diff, 0.20 * equity), t.price);
    } else if (curQty > 0) {
      const sellVal = Math.min(-diff, curVal);
      if (sellVal >= MIN_NOTIONAL || targetVal < MIN_NOTIONAL)
        await placeOrder(symbol, "sell", sellVal, t.price);
    }
  }
  writeFileSync(join(STATE_DIR, "heartbeat.json"), JSON.stringify({
    at: new Date().toISOString(), equity, peakEquity: state.peakEquity,
    risk, tranche: state.tranche, counter: state.counter,
    orders: state.orders, fills: state.fills, commit8: COMMIT8,
  }, null, 2));
  save();
}

log("steady-majors-week start, commit8", COMMIT8, "poll", POLL_SEC + "s");
for (;;) {
  try { await cycle(); } catch (e) { log("cycle error", e.message); }
  await new Promise(r => setTimeout(r, POLL_SEC * 1000));
}
