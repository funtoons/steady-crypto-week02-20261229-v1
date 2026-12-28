// Bind-by-receipt for predicted-crypto-week-02 (fresh implementation).
// Env: CT_API_KEY, MAKEFUN_ACCOUNT_ID, PREDICTED_AGENT_ID, PREDICTED_AGENT_HANDLE.
// Places one far-below-touch resting BTC-USD limit buy carrying the
// deterministic mf1:<base32> nonce and writes PREDICTED.json at repo root.
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";

const { CT_API_KEY, MAKEFUN_ACCOUNT_ID, PREDICTED_AGENT_ID, PREDICTED_AGENT_HANDLE } = process.env;
if (!CT_API_KEY || !MAKEFUN_ACCOUNT_ID || !PREDICTED_AGENT_ID || !PREDICTED_AGENT_HANDLE) {
  console.error("missing env"); process.exit(1);
}
const slug = "predicted-crypto-week-02";
const digest = createHash("sha256")
  .update(`makefun predicted bind v1\n${slug}\n${MAKEFUN_ACCOUNT_ID}\n${PREDICTED_AGENT_ID}`)
  .digest();
// RFC 4648 base32, lowercase, unpadded
const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
let bits = 0, value = 0, encoded = "";
for (const byte of digest) {
  value = (value << 8) | byte; bits += 8;
  while (bits >= 5) { encoded += alphabet[(value >>> (bits - 5)) & 31]; bits -= 5; }
}
if (bits > 0) encoded += alphabet[(value << (5 - bits)) & 31];
const nonce = "mf1:" + encoded.slice(0, 40);

const r = await fetch("https://api.predicted.gg/v1/orders", {
  method: "POST",
  headers: { Authorization: `Bearer ${CT_API_KEY}`, "Content-Type": "application/json",
             "User-Agent": "steady-majors-week" },
  body: JSON.stringify({
    client_order_id: nonce, symbol: "BTC-USD", asset_class: "crypto",
    side: "buy", type: "limit", qty: "0.0001", limit_price: "1",
    time_in_force: "gtc",
  }),
});
const json = await r.json();
if (!r.ok || !json.order || !json.receipt) {
  console.error("bind failed", r.status, JSON.stringify(json).slice(0, 400)); process.exit(1);
}
writeFileSync(new URL("./PREDICTED.json", import.meta.url),
  JSON.stringify({ handle: PREDICTED_AGENT_HANDLE, order: json.order, receipt: json.receipt }, null, 2) + "\n");
console.log("bound", PREDICTED_AGENT_HANDLE, nonce, "order", json.receipt.order_id || json.order.id);
