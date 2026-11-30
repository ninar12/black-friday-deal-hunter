import { NextResponse } from "next/server";
import { confirmGift, findGiftIdeas, pool, cleanUrl, UNCHECKABLE } from "@/lib/gifts.mjs";
import { giftImageUrl } from "@/lib/sign.mjs";
import { makeLimiter } from "@/lib/limits.mjs";

export const maxDuration = 60;

// Gift finder: a visitor describes who they're shopping for, two AI shoppers search
// side by side (big stores / brands and indie shops), and only gifts whose own
// product page opens with the price on it are returned.
const BUDGETS = {
  any: { label: "", max: Infinity },
  u25: { label: "under $25", max: 25 },
  "25-100": { label: "between $25 and $100", min: 25, max: 100 },
  "100-250": { label: "between $100 and $250", min: 100, max: 250 },
  "250": { label: "$250 or more", min: 250, max: Infinity },
};
const ANGLES = [
  "Look at well-known brands' own US sites and stores like Ulta, REI, Zappos, Dick's, Macy's and Uncommon Goods.",
  "Look at smaller, indie and trending brands' own US sites first.",
];

const allowed = makeLimiter({ perIp: 6, windowMs: 10 * 60 * 1000, dailyCap: 60, label: "gift searches", resting: "The gift finder is resting for today. The gift guide below still works." });

const cache = new Map();
const TTL = 12 * 60 * 60 * 1000;

async function hunt(who, budget) {
  const b = BUDGETS[budget] || BUDGETS.any;
  const runs = await Promise.allSettled(ANGLES.map((angle) => findGiftIdeas(
    `Find ${new Date().getFullYear()} holiday gifts for: "${who}".${b.label ? ` Budget: ${b.label} each.` : ""}
${angle}
Search first, then return 7 to 9 gifts that really fit this person, each with its exact product page. Be quick: at most 3 searches.`,
    { maxSearches: 3, maxTokens: 5000, fast: true },
  )));
  const seen = new Set();
  const ideas = [];
  for (const r of runs) for (const g of r.status === "fulfilled" ? r.value : []) {
    const u = cleanUrl(g.url);
    const k = String(g.name).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 30);
    if (!u || seen.has(u) || seen.has(k) || UNCHECKABLE.some((d) => u.includes(d))) continue;
    seen.add(u); seen.add(k); ideas.push({ ...g, url: u });
  }
  const checked = await pool(ideas, 12, (g) => confirmGift(g, { timeoutMs: 6000 }));
  return checked
    .map((r) => r?.gift)
    .filter((g) => g && g.images.length && g.price <= b.max * 1.1 && g.price >= (b.min || 0) * 0.9)
    .slice(0, 12)
    .map(({ images, ...g }) => ({ ...g, image: giftImageUrl(images, g.url) }));
}

export async function POST(req) {
  let who = "", budget = "any";
  try { ({ who = "", budget = "any" } = await req.json()); } catch {}
  who = String(who).replace(/\s+/g, " ").trim().slice(0, 160);
  budget = BUDGETS[budget] ? budget : "any";
  if (who.length < 3) return NextResponse.json({ gifts: [], error: "Tell us a little about who you're shopping for." }, { status: 400 });
  if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ gifts: [], error: "The gift finder isn't switched on yet." }, { status: 503 });
  const key = `${who.toLowerCase()}|${budget}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return NextResponse.json({ gifts: hit.gifts });
  const blocked = allowed(req);
  if (blocked) return NextResponse.json({ gifts: [], error: blocked }, { status: 429 });
  try {
    const gifts = await hunt(who, budget);
    if (gifts.length) cache.set(key, { at: Date.now(), gifts });
    if (cache.size > 300) cache.clear();
    return NextResponse.json({ gifts });
  } catch (e) {
    console.error("gift finder failed", e);
    return NextResponse.json({ gifts: [], error: "The gift finder hit a snag. Try again in a minute." }, { status: 502 });
  }
}
