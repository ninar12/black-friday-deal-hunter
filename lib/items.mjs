// Single items must link to the product's own page, with the price checked on it.
// confirmItem() opens a candidate product page and keeps the deal only when the
// sale price is printed there. Used by the daily hunt (scripts/items.mjs) and live search.
import { haystack, pageHasPrice } from "./verify.mjs";
import { productLinkOk } from "./shop.js";

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

async function openPage(url, timeoutMs) {
  try {
    const res = await fetch(url, {
      headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml", "accept-language": "en-US,en;q=0.9" },
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok || !/html/i.test(res.headers.get("content-type") || "text/html")) return null;
    const html = (await res.text()).slice(0, 2_000_000);
    if (html.length < 2000) return null;
    return { html, final: res.url || url, ...haystack(html) };
  } catch { return null; }
}

const pages = new Map();
function getPage(url, timeoutMs) {
  if (!pages.has(url)) pages.set(url, openPage(url, timeoutMs));
  if (pages.size > 500) pages.clear();
  return pages.get(url);
}

// One product's page, not a listing: product markup, or a product-style address.
const PRODUCT_MARKUP = /"@type"\s*:\s*"Product"|og:type["']\s+content=["'](og:)?product|itemtype=["']https?:\/\/schema\.org\/Product/i;
const PRODUCT_PATH = /\/(products?|p|dp|ip|item|pd|prd)\/|\.html?$|\/[\w-]*\d{5,}[\w-]*\/?$|[?&](pid|sku|productid)=/i;

function ogImage(html, base) {
  const m = html.match(/<meta[^>]+(?:property|name)=["'](?:og:image(?::secure_url)?|twitter:image)["'][^>]*>/i);
  const c = m && (m[0].match(/content=["']([^"']+)["']/i) || [])[1];
  if (!c) return null;
  try {
    const u = new URL(c.replace(/&amp;/g, "&"), base);
    return /^https:/.test(u.href) && !/logo|favicon|placeholder|default[-_]?share|sprite/i.test(u.pathname) ? u.href : null;
  } catch { return null; }
}

export const itemStats = { opened: 0, confirmed: 0, blocked: 0, no_price: 0, not_product: 0 };

// Opens url as the deal's product page. Returns the confirmed deal, or null.
// prices: extra sale/original prices to try (e.g. what the link finder read on the page).
export async function confirmItem(d, url, { timeoutMs = 8000, today = new Date().toISOString().slice(0, 10), sale = [], original = [], why = {} } = {}) {
  if (!productLinkOk(url, d)) { itemStats.not_product++; why.reason = "not_product"; return null; }
  itemStats.opened++;
  const page = await getPage(url, timeoutMs);
  if (!page) { itemStats.blocked++; why.reason = "blocked"; return null; }
  // Redirected to a homepage, a search, or another site: not the product.
  if (!productLinkOk(page.final, d)) { itemStats.not_product++; why.reason = "not_product"; return null; }
  if (!PRODUCT_MARKUP.test(page.html) && !PRODUCT_PATH.test(new URL(page.final).pathname + new URL(page.final).search)) { itemStats.not_product++; why.reason = "not_product"; return null; }
  const price = [d.sale_price, ...sale].map((p) => (p == null ? null : Number(p))).find((p) => p > 0 && pageHasPrice(page, p));
  if (price == null) { itemStats.no_price++; why.reason = "no_price"; return null; }
  const orig = [d.original_price, ...original].map((p) => (p == null ? null : Number(p))).find((p) => p > price && pageHasPrice(page, p)) ?? null;
  // The percent: worked out from both prices, or a percent printed on the page itself.
  let pct = orig ? Math.round(((orig - price) / orig) * 100) : null;
  if (pct == null && d.discount_pct && new RegExp(`(^|\\D)${d.discount_pct}\\s?%`).test(page.text)) pct = d.discount_pct;
  itemStats.confirmed++;
  return {
    ...d, item: true, product_link: page.final, sale_price: price, original_price: orig, discount_pct: pct,
    price_ok: true, price_checked: today, price_checked_price: price, price_note: null,
    image: d.image || ogImage(page.html, page.final),
  };
}

// Free step: try the links the deal already has.
export async function confirmFromOwnLinks(d, opts) {
  for (const url of [...new Set([d.product_link, d.link, d.source].filter(Boolean))]) {
    const ok = await confirmItem(d, url, opts);
    if (ok) return ok;
  }
  return null;
}

export async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; try { out[k] = await fn(items[k], k); } catch { out[k] = null; } } }));
  return out;
}
