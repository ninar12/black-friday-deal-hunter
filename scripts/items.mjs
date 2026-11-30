// Single items: every card must go to the product's own page, with the price
// checked on that page. Runs in the daily hunt after collect.mjs.
//   1. Items already confirmed are re-opened every 2 days to make sure the price still holds.
//   2. Free: try the links the item already has.
//   3. Claude with web search finds the product page for the rest (ITEM_LIMIT per run).
//   4. Items still without a product page and a checked price are taken off the site.
// DRY_RUN=1 prints only.
import fs from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { MODEL } from "../lib/claude.mjs";
import { isItemDeal, itemReady } from "../lib/shop.js";
import { confirmItem, confirmFromOwnLinks, itemStats, pool } from "../lib/items.mjs";

const DEALS = "data/deals.json";
const today = new Date().toISOString().slice(0, 10);
const LIMIT = +(process.env.ITEM_LIMIT || 120);
const BATCH = 8;
const deals = JSON.parse(fs.readFileSync(DEALS, "utf8"));
const label = (d) => `${d.retailer}${d.via ? " at " + d.via : ""}: ${d.title}`;

const items = deals.filter(isItemDeal);
const result = new Map(); // deal -> confirmed deal

// 1. Re-check confirmed items whose check is 2+ days old. A blocked page keeps the item.
const stale = new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10);
const ready = items.filter(itemReady);
const recheck = ready.filter((d) => (d.price_checked || "") <= stale);
let lapsed = 0;
await pool(recheck, 12, async (d) => {
  const why = {};
  const ok = await confirmItem(d, d.product_link || d.link, { today, why });
  // Only drop a confirmed item when its page opened and the price is gone (or it's no longer the product).
  if (ok) result.set(d, ok);
  else if (why.reason === "blocked") result.set(d, d);
  else lapsed++;
});
for (const d of ready) if (!recheck.includes(d)) result.set(d, d);

// 2. Free: the links the item already has.
let pending = items.filter((d) => !itemReady(d));
const free = await pool(pending, 12, (d) => confirmFromOwnLinks(d, { today }));
pending.forEach((d, i) => { if (free[i]) result.set(d, free[i]); });
pending = pending.filter((d) => !result.has(d));
console.log(`Items: ${items.length} total, ${ready.length} already confirmed (${recheck.length} re-checked, ${lapsed} price gone), ${free.filter(Boolean).length} confirmed from their own links, ${pending.length} need their product page found.`);

// 3. Claude finds the product page. Newest first; each item is only looked up once.
const toFind = pending
  .filter((d) => !d.item_search)
  .sort((a, b) => String(b.first_seen || b.last_checked).localeCompare(String(a.first_seen || a.last_checked)))
  .slice(0, LIMIT);
let searches = 0;
if (process.env.ANTHROPIC_API_KEY && toFind.length) {
  const client = new Anthropic();
  const batches = [];
  for (let i = 0; i < toFind.length; i += BATCH) batches.push(toFind.slice(i, i + BATCH));
  await pool(batches, 4, async (group) => {
    const list = group.map((d, i) => `${i + 1}. ${d.retailer} — ${d.title}${d.via ? ` — sold at ${d.via}` : ""}${d.sale_price != null ? ` — reported at $${d.sale_price}` : d.discount_pct ? ` — reported ${d.discount_pct}% off` : ""}`).join("\n");
    let text = "";
    try {
      let messages = [{ role: "user", content: `Find the exact product page for each Black Friday deal below, on the brand's official US website or on the US website of the store named (for example nike.com/t/..., amazon.com/dp/..., sephora.com/product/...).
Not a news article, roundup, search results, category or sale page, Google Shopping, or a reseller. US site only.
Then read the price printed on that page right now: sale_price is the current price, original_price the crossed-out or regular price if shown. Copy them exactly; never estimate, and never reuse the reported price unless the page shows it.
If you can't find the page, use null for url.
Reply with ONLY a JSON array: [{"n":1,"url":"https://...","sale_price":49.99,"original_price":79.99}]

${list}` }];
      let res;
      for (let k = 0; k < 3; k++) {
        res = await client.messages.create({
          model: MODEL, max_tokens: 4000, thinking: { type: "disabled" },
          tools: [{ type: "web_search_20250305", name: "web_search", max_uses: group.length + 2, user_location: { type: "approximate", country: "US" } }],
          messages,
        });
        searches += res.usage?.server_tool_use?.web_search_requests || 0;
        if (res.stop_reason !== "pause_turn") break;
        messages = [...messages, { role: "assistant", content: res.content }];
      }
      text = res.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    } catch (e) { console.log("link finder failed:", e.message); return; }
    let found = [];
    try { found = JSON.parse(text.slice(text.indexOf("["), text.lastIndexOf("]") + 1)); } catch { console.log("could not read link finder answer"); }
    for (const d of group) d.item_search = today;
    await pool(found.filter((f) => f && typeof f.url === "string" && group[f.n - 1]), 8, async (f) => {
      const d = group[f.n - 1];
      const ok = await confirmItem(d, f.url, { today, sale: [f.sale_price], original: [f.original_price] });
      if (ok) result.set(d, ok);
      else console.log(`  not confirmed: ${label(d)} -> ${f.url}`);
    });
  });
}

// 4. Sales stay as they are; single items stay only when confirmed.
const out = [];
let dropped = 0;
for (const d of deals) {
  if (!isItemDeal(d)) { out.push(d); continue; }
  const r = result.get(d);
  if (r) out.push(r);
  else { dropped++; if (process.env.DRY_RUN) console.log(`  taken off: ${label(d)}`); }
}
console.log(`Link finder: ${toFind.length} looked up, ${searches} web searches. Pages: ${itemStats.confirmed} confirmed, ${itemStats.no_price} price not on page, ${itemStats.blocked} wouldn't open, ${itemStats.not_product} not a product page.`);
console.log(`Single items: ${items.length - dropped} kept with a product page and checked price, ${dropped} taken off.`);
if (!process.env.DRY_RUN) fs.writeFileSync(DEALS, JSON.stringify(out, null, 2) + "\n");
