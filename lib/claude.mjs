// Finds Black Friday deals with Claude + web search. Used by the live search
// API route and by the daily collector script.
import Anthropic from "@anthropic-ai/sdk";
import { fixPrices } from "./normalize.mjs";

export const MODEL = "claude-haiku-5-5";
export const CATEGORIES = [
  "Athleisure", "Fashion", "Shoes & Accessories", "Beauty", "Tech",
  "Home & Kitchen", "Baking & Food", "Toys & Kids", "Outdoor", "Horror & Pop Culture",
];

const SYSTEM = `You find current Black Friday / Cyber Monday ${new Date().getFullYear()} sales using web search.
Rules:
- Only report deals you found in a search result for THIS year's sale. Never guess or reuse past years.
- link must be the brand's or store's OWN page for the sale or product (e.g. nike.com, walmart.com), never a news or coupon article. Use null if you don't have one.
- A single product is only worth reporting with BOTH: link = that exact product's own page on the brand's or store's US site (not a search, category or sale page), and sale_price = the price printed on that page. Each item's page is opened afterwards; items without both are thrown away, so skip them.
- Every deal must include source: the full https:// URL of the page where you found it (not a site name).
- Leave a field null if the source doesn't say it. Do not invent end dates, prices or codes.
- sale_price and original_price only for ONE specific product whose current price the source page prints right now (this year). Copy the numbers exactly as the page shows them. Never take a price from memory, never estimate, never round, never work one out from a percent, never reuse a price from an older article or a different size/color/bundle, never use an "e.g." example price for a store-wide sale; use null instead.
- Every price is checked automatically against the source page afterwards. A price that isn't printed on that page gets the whole deal thrown away, so when in doubt leave prices null.
- discount_pct must also come from the page. Don't compute it from a "list price" you remember.
- Dates are YYYY-MM-DD. discount_pct is the headline "up to" percent as a number.
- US deals only, prices in USD. Skip UK, EU, Canadian or Australian sales.
- Skip anything the page says is sold out, out of stock, waitlist-only or no longer available. Prefer sitewide or category sales over single items that sell out fast.
- retailer is the BRAND whose products are on sale, spelled the way the brand spells it (e.g. "Birkenstock", "amika", "I Am Delilah"). Never add notes in parentheses or "at Store" to it.
- via is the store selling it when that isn't the brand's own site (e.g. "Nordstrom Rack", "Sephora", "Amazon"), otherwise null. If a store sale covers many brands, retailer is the store and via is null.
- category must be exactly one of these, picked by what is on sale (not by where it is sold):
  Fashion: clothing, denim, dresses, outerwear, intimates.
  Athleisure: activewear, leggings, gym and running clothes, sportswear brands like Nike, Adidas, Lululemon.
  Shoes & Accessories: shoes, bags, luggage, jewelry, watches, sunglasses.
  Beauty: makeup, skincare, haircare, fragrance, supplements sold as beauty.
  Tech: electronics, TVs, laptops, phones, headphones, smart home, video games that aren't horror.
  Home & Kitchen: furniture, bedding, decor, cookware, small appliances.
  Baking & Food: baking tools and ingredients, bakeware, specialty food and food gifts. Not ordinary groceries.
  Toys & Kids: toys, LEGO, kids' and baby clothes and gear.
  Outdoor: camping, hiking, ski, coolers, outdoor gear.
  Horror & Pop Culture: horror films, games and streaming, collectibles like Funko and Loungefly, fandom merch.
- item is true when the deal is about ONE named product (e.g. "Lip Sleeping Mask", "AirPods Pro 2"), even with no price; false for a brand, store, sitewide or category sale.
- title is one short line in your own words. For an item, title starts with the product's name.
When done, reply with ONLY a JSON array (no prose, no code fences) of objects with keys:
retailer, via, category, title, item, discount_pct, original_price, sale_price, code, starts, ends, link, source.
If nothing is found, reply [].`;

function extractJsonArray(text) {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start === -1 || end <= start) return [];
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    if (Array.isArray(parsed)) return parsed;
  } catch {}
  // Fallback: pull out each {...} object that parses on its own.
  const out = [];
  for (const m of text.slice(start).matchAll(/\{[^{}]*\}/g)) {
    try { out.push(JSON.parse(m[0])); } catch {}
  }
  return out;
}

const isUrl = (s) => typeof s === "string" && /^https?:\/\//.test(s);
const isDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const num = (v) => (typeof v === "number" && isFinite(v) ? v : v != null && !isNaN(+v) ? +v : null);

// Safety checks that replace manual review.
export function cleanDeal(d, today = new Date().toISOString().slice(0, 10), { strict = true } = {}) {
  if (!d || typeof d !== "object") return null;
  // A source link is required. If the model wrote a site name instead of a URL, use the deal link.
  if (!isUrl(d.source) && isUrl(d.link)) d = { ...d, source: d.link };
  if (!d.retailer || !d.title || !isUrl(d.source)) return null;
  // Daily hunt: unknown category is skipped. Live search: keep it, file under Fashion.
  if (!CATEGORIES.includes(d.category)) { if (strict) return null; d = { ...d, category: "Fashion" }; }
  let { sale_price: sale, original_price: orig, discount_pct: pct } = fixPrices({ ...d, sale_price: num(d.sale_price), original_price: num(d.original_price), discount_pct: num(d.discount_pct) });
  // Work out the percent from the prices when the source only lists prices.
  if (pct == null && sale != null && orig > sale) pct = Math.round(((orig - sale) / orig) * 100);
  if (pct != null && (pct <= 0 || pct > 90)) return null; // >90% held back as suspicious
  return {
    retailer: String(d.retailer).slice(0, 60),
    via: d.via && String(d.via).toLowerCase() !== String(d.retailer).toLowerCase() ? String(d.via).slice(0, 60) : null,
    category: d.category,
    title: String(d.title).slice(0, 140),
    item: d.item === true || sale != null,
    discount_pct: pct,
    original_price: orig,
    sale_price: sale,
    code: d.code ? String(d.code).slice(0, 40) : null,
    starts: isDate(d.starts) ? d.starts : null,
    ends: isDate(d.ends) ? d.ends : null,
    link: isUrl(d.link) ? d.link : d.source,
    source: d.source,
    last_checked: today,
    notes: d.notes ? String(d.notes).slice(0, 140) : null,
    found_by: "ai",
  };
}

export const lastRun = { info: null };
// Running total for this process, so the hunt can log what it cost.
export const usage = { calls: 0, input: 0, output: 0, searches: 0 };
export async function findDeals(query, { maxSearches = 4, maxTokens = 16000, strict = true, fast = false } = {}) {
  const client = new Anthropic();
  const messages = [{ role: "user", content: query }];
  let response;
  // Loop only to resume a server-side search turn that paused.
  for (let i = 0; i < 4; i++) {
    response = await client.messages.create({
      model: MODEL,
      max_tokens: maxTokens,
      // Live search: skip the thinking step and keep effort low so answers come back sooner.
      ...(fast ? { thinking: { type: "disabled" }, output_config: { effort: "low" } } : {}),
      system: SYSTEM,
      tools: [{ type: "web_search_20250305", name: "web_search", max_uses: maxSearches, user_location: { type: "approximate", country: "US" } }],
      messages,
    });
    usage.calls++;
    usage.input += (response.usage?.input_tokens || 0) + (response.usage?.cache_read_input_tokens || 0) + (response.usage?.cache_creation_input_tokens || 0);
    usage.output += response.usage?.output_tokens || 0;
    usage.searches += response.usage?.server_tool_use?.web_search_requests || 0;
    if (response.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: response.content });
  }
  const text = response.stop_reason === "refusal" ? "" : response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  const raw = extractJsonArray(text);
  const deals = raw.map((d) => cleanDeal(d, undefined, { strict })).filter(Boolean);
  // Why a search came back empty, for the logs.
  lastRun.info = { stop: response.stop_reason, searches: response.usage?.server_tool_use?.web_search_requests, raw: raw.length, text: text.slice(0, 400), types: response.content.map((b) => b.type) };
  if (!deals.length) console.log("findDeals empty", JSON.stringify({ query: query.slice(0, 80), stop: response.stop_reason, searches: response.usage?.server_tool_use?.web_search_requests, raw: raw.length, text: text.slice(0, 300) }));
  return deals;
}
