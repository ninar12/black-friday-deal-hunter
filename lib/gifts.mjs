// Gift guide + gift finder.
// Same accuracy rule as single items: a gift is shown only when its link opens
// the product's own page and the price is printed on that page. Anything we
// can't confirm is skipped.
import Anthropic from "@anthropic-ai/sdk";
import { pageHasPrice } from "./verify.mjs";
import { MODEL } from "./claude.mjs";

// ---------- Clean links: no affiliate or tracking bits ----------
const TRACKING = /^(_pos|_sid|_ss|_psq|_v|utm_.*|tag|ascsubtag|linkcode|linkid|creative|creativeasin|camp|psc|th|smid|pd_rd_.*|pf_rd_.*|_encoding|qid|sr|keywords|crid|sprefix|dib|dib_tag|content-id|ref|ref_|irclickid|irgwc|afsrc|loc|acampid|mpid|affgroup|clickid|cjevent|cjdata|ranmid|raneaid|ransiteid|ransitename|sscid|srsltid|gclid|gbraid|wbraid|fbclid|msclkid|mc_cid|mc_eid|epik|rfsn|ic_.*|aff.*|subid.*|sharedid|irpid|iradid|irmpname|cid|cmp|cmpid|source|src|campaign|adid|adgroupid|zanpid|awc|sv1|sv_campaign_id|clickref|partnerid|publisherid|sid|s_kwcid|ef_id|_branch_match_id|_ga|_gl|yclid|dclid|trk|trkid|tracking|share|shared)$/i;

export function cleanUrl(input) {
  let u;
  try { u = new URL(String(input).trim()); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  u.protocol = "https:";
  u.hash = "";
  const host = u.hostname.replace(/^www\./, "");
  // Amazon: the product number is all that matters.
  if (/(^|\.)amazon\.com$/.test(host)) {
    const asin = (u.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})/i) || [])[1];
    return asin ? `https://www.amazon.com/dp/${asin.toUpperCase()}` : null;
  }
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  // Best Buy and Target product pages don't need any query at all.
  if (/(^|\.)(bestbuy|target)\.com$/.test(host)) u.search = "";
  return u.href.replace(/\?$/, "");
}

// Stores whose product pages our price checker can't open (bot walls, prices drawn by
// JavaScript). The gift finder is told to pick other stores.
export const UNCHECKABLE = ["amazon.com", "walmart.com", "bestbuy.com", "target.com", "sephora.com", "nordstrom.com", "williams-sonoma.com", "homedepot.com", "loungefly.com", "abebooks.com", "macys.com", "overstock.com", "fishersfinery.com", "ebay.com", "etsy.com"];

export const storeName = (url, siteName) => {
  siteName = /\/|https?:|www\./i.test(siteName || "") ? "" : String(siteName || "").replace(/[®™]/g, "").replace(/\.com$|\s+(US|USA)$/i, "").trim();
  if (siteName && siteName.length <= 30 && !/\b(shop|official|online|store|home)\b.*\b(for|of|with)\b/i.test(siteName)) return siteName.replace(/\s*(\||-|–).*$/, "").trim();
  try {
    const h = new URL(url).hostname.replace(/^www\.|^shop\.|^us\./, "");
    const KNOWN = { "amazon.com": "Amazon", "bestbuy.com": "Best Buy", "target.com": "Target", "walmart.com": "Walmart", "nordstrom.com": "Nordstrom", "sephora.com": "Sephora", "ulta.com": "Ulta", "rei.com": "REI", "williams-sonoma.com": "Williams Sonoma", "uncommongoods.com": "Uncommon Goods", "macys.com": "Macy's", "crateandbarrel.com": "Crate & Barrel", "anthropologie.com": "Anthropologie", "urbanoutfitters.com": "Urban Outfitters", "dickssportinggoods.com": "Dick's", "lululemon.com": "lululemon", "nike.com": "Nike", "apple.com": "Apple", "hottopic.com": "Hot Topic", "boxlunch.com": "BoxLunch", "surlatable.com": "Sur La Table", "kohls.com": "Kohl's", "costco.com": "Costco", "zappos.com": "Zappos", "revolve.com": "Revolve", "freepeople.com": "Free People", "lecreuset.com": "Le Creuset", "zappos.com": "Zappos", "therabody.com": "Therabody", "dermstore.com": "Dermstore" };
    if (KNOWN[h]) return KNOWN[h];
    const base = h.split(".").slice(-2, -1)[0] || h;
    return base.charAt(0).toUpperCase() + base.slice(1);
  } catch { return ""; }
};

// ---------- Reading a product page ----------
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const BOT_WALL = /captcha|robot check|access denied|are you a human|enable javascript and cookies|px-captcha|cf-chl|automated access|request blocked/i;

function hay(html) {
  const text = html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ").replace(/&#36;|&dollar;/g, "$").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
  return { text, raw: html.replace(/&quot;/g, '"').replace(/&#36;/g, "$") };
}

export async function openPage(url, timeoutMs = 8000) {
  try {
    const res = await fetch(url, {
      headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml", "accept-language": "en-US,en;q=0.9" },
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return { blocked: `HTTP ${res.status}` };
    if (!/html/i.test(res.headers.get("content-type") || "text/html")) return { blocked: "not html" };
    const html = (await res.text()).slice(0, 3_000_000);
    if (html.length < 2000 || (BOT_WALL.test(html.slice(0, 30000)) && !/\$\s?\d/.test(html))) return { blocked: "bot wall" };
    return { html, final: res.url || url, ...hay(html) };
  } catch (e) { return { blocked: e?.name === "TimeoutError" ? "timeout" : "fetch failed" }; }
}

const decode = (s) => String(s || "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
const absolute = (u, base) => { try { const x = new URL(decode(u), base); return /^https:/.test(x.href) ? x.href : null; } catch { return null; } };
const NOT_PRODUCT_IMG = /logo|favicon|placeholder|default[-_]?share|sprite|icon|banner|social|og[-_]default|badge/i;

// Product facts from the page's structured data and meta tags.
export function productFacts(page) {
  const out = { names: [], brand: null, images: [], prices: [], highs: [], outOfStock: false, isProduct: false };
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(walk);
    const type = [].concat(node["@type"] || []).join(" ");
    if (/\bProduct(Group)?\b/.test(type)) {
      out.isProduct = true;
      if (node.name) out.names.push(decode(node.name));
      const b = node.brand; if (b && !out.brand) out.brand = decode(typeof b === "string" ? b : b.name);
      for (const im of [].concat(node.image || [])) { const s = typeof im === "string" ? im : im?.url || im?.contentUrl; if (s) out.images.push(s); }
      for (const o of [].concat(node.offers || [])) {
        for (const off of [o, ...[].concat(o?.offers || [])]) {
          if (!off || typeof off !== "object") continue;
          if (off.priceCurrency && off.priceCurrency !== "USD") continue;
          for (const p of [off.price, off.lowPrice, off.priceSpecification?.price]) if (p != null && +p > 0) out.prices.push(+p);
          if (off.highPrice != null) out.highs.push(+off.highPrice);
          if (/OutOfStock|SoldOut|Discontinued/i.test(String(off.availability || ""))) out.outOfStock = true;
        }
      }
      for (const v of [].concat(node.hasVariant || [])) walk(v);
    }
    if (node["@graph"]) walk(node["@graph"]);
  };
  for (const m of page.html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { walk(JSON.parse(m[1].trim())); } catch {}
  }
  const meta = (re) => { const m = page.html.match(re); return m && (m[0].match(/content=["']([^"']+)["']/i) || [])[1]; };
  if (/og:type["']\s+content=["'](og:)?product/i.test(page.html)) out.isProduct = true;
  const ogTitle = meta(/<meta[^>]+property=["']og:title["'][^>]*>/i);
  if (ogTitle) out.names.push(decode(ogTitle));
  const metaPrice = meta(/<meta[^>]+(?:property|name)=["'](?:product:price:amount|og:price:amount)["'][^>]*>/i);
  if (metaPrice && +metaPrice > 0) out.prices.push(+metaPrice);
  // Amazon keeps its big product shots in a script, all on white.
  const host = new URL(page.final).hostname;
  if (/amazon\.com$/.test(host)) {
    out.isProduct = true;
    for (const m of page.html.matchAll(/"hiRes":"(https:[^"]+)"/g)) out.images.push(m[1]);
    const old = page.html.match(/data-old-hires=["'](https:[^"']+)["']/); if (old) out.images.push(old[1]);
    const t = page.html.match(/id=["']productTitle["'][^>]*>([\s\S]*?)<\/span>/); if (t) out.names.unshift(decode(t[1].replace(/<[^>]+>/g, "")));
  }
  const og = meta(/<meta[^>]+(?:property|name)=["'](?:og:image(?::secure_url)?)["'][^>]*>/i);
  const tw = meta(/<meta[^>]+(?:property|name)=["']twitter:image["'][^>]*>/i);
  out.images.push(...[og, tw].filter(Boolean));
  out.images = [...new Set(out.images.map((u) => absolute(u, page.final)).filter((u) => u && !NOT_PRODUCT_IMG.test(new URL(u).pathname)))];
  return out;
}

const PRODUCT_PATH = /\/(products?|p|dp|ip|item|pd|prd|site)\/|\.html?$|\/[\w-]*\d{5,}[\w-]*\/?$|\/[A-Z0-9]{8,}\/?$|[?&](pid|sku|productid|skuid)=/i;
const NOT_PRODUCT_PAGE = /\/(search|sr|browse|category|categories|collections?\/?$|shop\/?$|blog|blogs|article|articles|news|gift-?guides?)\b|[?&](q|k|keyword|searchterm|st)=/i;
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
const mainDomain = (u) => hostOf(u).split(".").slice(-2).join(".");

const cleanName = (s) => decode(s).replace(/\s*[|–—-]\s*(amazon\.com|best buy|target|walmart\.com|nordstrom|sephora|ulta beauty|[\w .'&]+ official (site|store))\s*$/i, "").replace(/^amazon\.com\s*:\s*/i, "").replace(/\s+/g, " ").trim();

// Opens the gift's link and returns the confirmed gift, or { skip: reason }.
export async function confirmGift(g, { timeoutMs = 8000, today = new Date().toISOString().slice(0, 10) } = {}) {
  const url = cleanUrl(g.url);
  if (!url) return { skip: "no product link" };
  if (NOT_PRODUCT_PAGE.test(new URL(url).pathname + new URL(url).search)) return { skip: "not a product page" };
  const page = await openPage(url, timeoutMs);
  if (page.blocked) return { skip: `page blocked (${page.blocked})`, url };
  // Sent somewhere else (homepage, search, another site): not the product.
  if (mainDomain(page.final) !== mainDomain(url)) return { skip: "redirected off the store", url };
  const finalPath = new URL(page.final).pathname;
  if (finalPath === "/" || NOT_PRODUCT_PAGE.test(finalPath + new URL(page.final).search)) return { skip: "redirected to a non-product page", url };
  const facts = productFacts(page);
  if (!facts.isProduct && !PRODUCT_PATH.test(finalPath)) return { skip: "not a product page", url };
  if (facts.outOfStock && !facts.prices.length) return { skip: "sold out", url };
  // The price must be printed on the page. The AI's number is tried first, then the page's own.
  const tries = [g.price, ...facts.prices].map((p) => (p == null || p === "" ? null : Number(String(p).replace(/[$,]/g, "")))).filter((p) => p > 0);
  const price = tries.find((p) => pageHasPrice(page, p));
  if (price == null) return { skip: "price not on the page", url };
  const origTries = [g.original_price, ...facts.highs].map((p) => (p == null || p === "" ? null : Number(String(p).replace(/[$,]/g, "")))).filter((p) => p > price && p < price * 6);
  const original = origTries.find((p) => pageHasPrice(page, p)) ?? null;
  const name = cleanName(g.name || facts.names[0] || "");
  if (!name) return { skip: "no product name", url };
  return {
    gift: {
      name: name.slice(0, 120),
      brand: g.brand || facts.brand || null,
      store: storeName(page.final, decode((page.html.match(/<meta[^>]+property=["']og:site_name["'][^>]*>/i)?.[0].match(/content=["']([^"']+)["']/i) || [])[1] || "")),
      url: cleanUrl(page.final) || url,
      price,
      original_price: original,
      why: g.why ? String(g.why).slice(0, 140) : null,
      images: facts.images.slice(0, 6),
      checked: today,
    },
  };
}

// ---------- Finding gift ideas with Claude + web search ----------
const SYSTEM = `You are a sharp, tasteful gift shopper. You suggest specific gifts and find the exact product page to buy each one, using web search.
Rules:
- Each gift is ONE specific, real, new product (a named model, scent, size or set), not a category, gift card, subscription, experience or used item.
- url is that exact product's own page, best on the brand's own US site, or a US store such as Ulta, REI, Zappos, Uncommon Goods, Dick's, Anthropologie, Urban Outfitters or Kohl's. Our price checker can't open Amazon, Walmart, Best Buy, Target, Sephora, Nordstrom, Williams Sonoma, Home Depot, Macy's, Overstock, Etsy or eBay pages, so don't use those. Never a search page, review, gift guide, roundup or news article. Copy URLs exactly as they appear in search results; never build or guess one. If you know the product but didn't see its own page, give the brand's or store's homepage or the collection page you saw it on: we look the product up there. Always return gifts; don't hold back because a page or price wasn't in the results.
- price is the current USD price shown for that product in what you found. Every price is checked against the product page afterwards and wrong ones are thrown out, so copy it exactly; use null if you're unsure.
- original_price only when the page shows a crossed-out "was" price; else null.
- brand is the maker. why is one short line (under 12 words) on why it suits this person. Plain words, no emojis, no exclamation marks.
- Mix price points and stores, prefer things on sale for Black Friday / Cyber Monday right now, and never repeat a product.
Reply with ONLY a JSON array (no prose, no code fences) of objects with keys: name, brand, url, price, original_price, why.`;

function jsonArray(text) {
  const s = text.indexOf("["), e = text.lastIndexOf("]");
  if (s < 0 || e <= s) return [];
  try { const v = JSON.parse(text.slice(s, e + 1)); return Array.isArray(v) ? v : []; } catch {}
  const out = [];
  for (const m of text.slice(s).matchAll(/\{[^{}]*\}/g)) { try { out.push(JSON.parse(m[0])); } catch {} }
  return out;
}

let _last = "";
export const lastText = () => _last;
export const giftUsage = { calls: 0, input: 0, output: 0, searches: 0 };
export async function findGiftIdeas(prompt, { maxSearches = 4, maxTokens = 6000, fast = true } = {}) {
  const client = new Anthropic();
  const messages = [{ role: "user", content: prompt }];
  let r;
  for (let i = 0; i < 4; i++) {
    r = await client.messages.create({
      model: MODEL,
      max_tokens: maxTokens,
      ...(fast ? { thinking: { type: "disabled" }, output_config: { effort: "low" } } : {}),
      system: SYSTEM,
      tools: [{ type: "web_search_20250305", name: "web_search", max_uses: maxSearches, user_location: { type: "approximate", country: "US" } }],
      messages,
    });
    giftUsage.calls++;
    giftUsage.input += (r.usage?.input_tokens || 0) + (r.usage?.cache_read_input_tokens || 0) + (r.usage?.cache_creation_input_tokens || 0);
    giftUsage.output += r.usage?.output_tokens || 0;
    giftUsage.searches += r.usage?.server_tool_use?.web_search_requests || 0;
    if (r.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: r.content });
  }
  const text = r.stop_reason === "refusal" ? "" : r.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  _last = `${r.stop_reason}: ${text}`;
  return jsonArray(text).filter((g) => g && typeof g === "object" && g.url && g.name);
}

export async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; try { out[k] = await fn(items[k], k); } catch { out[k] = null; } } }));
  return out;
}

export const BUDGETS = {
  any: { label: "", max: Infinity },
  u25: { label: "under $25", max: 25 },
  "25-100": { label: "between $25 and $100", min: 25, max: 100 },
  "100-250": { label: "between $100 and $250", min: 100, max: 250 },
  "250": { label: "$250 or more", min: 250, max: Infinity },
};
const ANGLES = [
  "Favor well-known brands that sell on their own US sites (e.g. for grilling: Weber, Traeger, Solo Stove, Meater, Yeti) and stores like REI, Zappos, Dick's, Ulta, Uncommon Goods.",
  "Favor smaller, indie and trending brands with their own online shops.",
  "Favor practical, highly rated things people actually use and love, from the maker's own site.",
  "Favor thoughtful, giftable finds: sets, small-batch makers, and specialty shops (e.g. Uncommon Goods, Food52, Etsy-style makers with their own sites).",
];

// The live gift finder: ideas from several AI shoppers, then each product page checked.
// Aims for 5 to 8 confirmed gifts: if the first round comes up short, a second round
// asks for more, steering away from shops that blocked the checker.
const ask = (who, b, angle, avoid = "") => findGiftIdeas(
  `Find ${new Date().getFullYear()} holiday gifts for: "${who}".${b.label ? ` Budget: ${b.label} each.` : ""}
${angle}${avoid}
Search for specific products (e.g. "Meater Plus wireless meat thermometer"), not gift lists. Then return 10 gifts that really fit this person, each from a different brand. Be quick: at most 3 searches.`,
  { maxSearches: 3, maxTokens: 7000, fast: true },
);
export async function generateGifts(who, budget = "any", { timeoutMs = 6000, want = 5, budgetMs = 30000 } = {}) {
  const t0 = Date.now();
  const b = BUDGETS[budget] || BUDGETS.any;
  const seen = new Set(), seenGift = new Set(), blocked = new Set();
  const ideas = [], gifts = [], skips = [], raw = [];
  const fits = (g) => g.images.length && g.price <= b.max * 1.1 && g.price >= (b.min || 0) * 0.9;
  async function round(angles, avoid) {
    const runs = await Promise.allSettled(angles.map((a) => ask(who, b, a, avoid)));
    raw.push(...runs.map((r) => (r.status === "fulfilled" ? r.value.length : String(r.reason))));
    const fresh = [];
    for (const r of runs) for (const g of r.status === "fulfilled" ? r.value : []) {
      const u = cleanUrl(g.url);
      const k = String(g.name).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 30);
      if (!u || seen.has(u) || seen.has(k) || UNCHECKABLE.some((d) => u.includes(d))) continue;
      seen.add(u); seen.add(k); fresh.push({ ...g, url: u });
    }
    ideas.push(...fresh);
    const checked = await pool(fresh, 14, (g) => confirmSmart(g, { timeoutMs }));
    checked.forEach((r, i) => {
      if (!r?.gift) {
        skips.push({ name: fresh[i].name, url: fresh[i].url, why: r?.skip || "error" });
        if (/blocked|timeout/.test(r?.skip || "")) try { blocked.add(new URL(fresh[i].url).hostname.replace(/^www\./, "")); } catch {}
        return;
      }
      const g = r.gift;
      // The same product twice, or near-twins from one shop (FELCO 2 and FELCO 6 pruners).
      const k1 = g.url, k2 = g.name.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 30);
      let host = ""; try { host = new URL(g.url).hostname.replace(/^www\./, ""); } catch {}
      const k3 = `${host}|${(g.name.toLowerCase().match(/[a-z0-9]+/) || [""])[0]}`;
      if (seenGift.has(k1) || seenGift.has(k2) || seenGift.has(k3)) { skips.push({ name: g.name, url: g.url, why: "duplicate" }); return; }
      seenGift.add(k1); seenGift.add(k2); seenGift.add(k3);
      if (fits(g)) gifts.push(g);
    });
  }
  await round(ANGLES, "");
  if (gifts.length < want && Date.now() - t0 < budgetMs) {
    const have = gifts.map((g) => g.name).join("; ");
    const avoid = `\nWe already have: ${have || "nothing yet"}. Suggest different gifts.${blocked.size ? ` These stores block our price checker, so use other stores: ${[...blocked].join(", ")}.` : ""} Brands' own online shops (most run on Shopify) work best.`;
    await round(ANGLES.slice(0, 2), avoid);
  }
  return { gifts: gifts.slice(0, 8), ideas, skips, raw };
}

// Most brand shops run on Shopify, whose search answers with real product pages and
// prices. Turns "Meater Plus" + meater.com into that product's own page.
const STOP = new Set("the and for with set kit gift of a an in by to from new pack edition".split(" "));
const words = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));
export async function findInShop(g, timeoutMs = 6000) {
  let origin;
  try { origin = new URL(g.url).origin; } catch { return null; }
  const want = words(g.name).filter((w) => !words(g.brand).includes(w));
  const q = want.slice(0, 6).join(" ") || words(g.name).slice(0, 6).join(" ");
  if (!q) return null;
  try {
    const res = await fetch(`${origin}/search/suggest.json?q=${encodeURIComponent(q)}&resources[type]=product&resources[limit]=5`, {
      headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const list = (await res.json())?.resources?.results?.products || [];
    // The best match must share at least half of the idea's key words.
    let best = null, score = 0;
    for (const p of list) {
      if (p.available === false) continue;
      const have = new Set(words(p.title));
      const hits = want.filter((w) => have.has(w)).length;
      if (hits > score) { best = p; score = hits; }
    }
    if (!best || score < Math.max(1, Math.ceil(want.length / 2))) return null;
    return { ...g, name: best.title, url: cleanUrl(new URL(best.url, origin).href), price: best.price ?? g.price, original_price: null, resolved: true };
  } catch { return null; }
}

// Checks a gift; when the link is a homepage or collection (or the price isn't on it),
// looks the product up in that shop and checks the page it finds instead.
export async function confirmSmart(g, opts = {}) {
  const timeoutMs = opts.timeoutMs || 6000;
  let url;
  try { url = new URL(cleanUrl(g.url) || g.url); } catch { return { skip: "no product link" }; }
  if (!PRODUCT_PATH.test(url.pathname)) {
    const found = await findInShop(g, timeoutMs);
    if (!found) return { skip: "no product page found in that shop" };
    return confirmGift(found, opts);
  }
  const r = await confirmGift(g, opts);
  if (r.skip && /price not on the page|not a product page/.test(r.skip)) {
    const found = await findInShop(g, timeoutMs);
    if (found && found.url !== cleanUrl(g.url)) return confirmGift(found, opts);
  }
  return r;
}
