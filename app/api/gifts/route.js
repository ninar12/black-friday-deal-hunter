import { NextResponse } from "next/server";
import { generateGifts, BUDGETS } from "@/lib/gifts.mjs";
import { giftImageUrl } from "@/lib/sign.mjs";
import { makeLimiter } from "@/lib/limits.mjs";

export const maxDuration = 60;

// Gift finder: a visitor describes who they're shopping for, two AI shoppers search
// side by side (big stores / brands and indie shops), and only gifts whose own
// product page opens with the price on it are returned.
const allowed = makeLimiter({ perIp: 6, windowMs: 10 * 60 * 1000, dailyCap: 60, label: "gift searches", resting: "The gift finder is resting for today. The gift guide below still works." });

const cache = new Map();
const TTL = 12 * 60 * 60 * 1000;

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
    const { gifts: found } = await generateGifts(who, budget);
    const gifts = found.map(({ images, ...g }) => ({ ...g, image: giftImageUrl(images, g.url) }));
    if (gifts.length) cache.set(key, { at: Date.now(), gifts });
    if (cache.size > 300) cache.clear();
    return NextResponse.json({ gifts });
  } catch (e) {
    console.error("gift finder failed", e);
    return NextResponse.json({ gifts: [], error: "The gift finder hit a snag. Try again in a minute." }, { status: 502 });
  }
}
