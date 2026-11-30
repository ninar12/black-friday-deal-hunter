// Bot protection shared by the paid AI routes (live search, gift finder):
// only our own pages may call them, each visitor gets a handful of calls per
// 10 minutes, and there's a daily ceiling per route.
export function makeLimiter({ perIp = 6, windowMs = 10 * 60 * 1000, dailyCap = 60, label = "web searches", resting = "Web search is resting for today. Saved deals still work." } = {}) {
  const hits = new Map();
  let day = "", dayCount = 0;
  return function allowed(req) {
    const origin = req.headers.get("origin") || req.headers.get("referer") || "";
    const host = req.headers.get("host") || "";
    try { if (new URL(origin).host !== host) return "This only works from the site itself."; } catch { return "This only works from the site itself."; }
    if (/bot|crawl|spider|curl|wget|python|scrapy|httpclient/i.test(req.headers.get("user-agent") || "")) return "Automated requests aren't allowed.";
    const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
    const now = Date.now();
    const recent = (hits.get(ip) || []).filter((t) => now - t < windowMs);
    if (recent.length >= perIp) return `You've done a lot of ${label}. Try again in a few minutes.`;
    const today = new Date().toISOString().slice(0, 10);
    if (today !== day) { day = today; dayCount = 0; }
    if (dayCount >= dailyCap) return resting;
    recent.push(now); hits.set(ip, recent); dayCount++;
    if (hits.size > 5000) hits.clear();
    return null;
  };
}
