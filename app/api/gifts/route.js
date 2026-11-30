import { NextResponse } from "next/server";
import crypto from "node:crypto";
import { generateGifts, BUDGETS } from "@/lib/gifts.mjs";
import { giftImageUrl } from "@/lib/sign.mjs";
import { makeLimiter } from "@/lib/limits.mjs";

export const maxDuration = 60;

// Gift finder: a visitor describes who they're shopping for, two AI shoppers search
// side by side (big stores / brands and indie shops), and only gifts whose own
// product page opens with the price on it are returned.
const allowed = makeLimiter({ perIp: 6, windowMs: 10 * 60 * 1000, dailyCap: 60, label: "gift searches", resting: "The gift finder is resting for today. The gift guide below still works." });

// For now each visitor gets ONE generated gift guide. Nina (the owner) is unlimited:
// her private link /gifts?key=... saves the key in her browser, and only its hash lives here.
const OWNER_HASH = "2a84e68b0da43a09d40919a151f5f06a30cbdc6f21a200637d45b9b89a6ebacc";
const isOwner = (req) => {
  const k = req.headers.get("x-owner-key") || "";
  return !!k && crypto.createHash("sha256").update(k).digest("hex") === OWNER_HASH;
};
const USED_COOKIE = "bfh_gift_used";
const usedIps = new Set();
const ipOf = (req) => (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
const ONE_ONLY = "You’ve made your gift guide. For now everyone gets one, so it’s saved above. More are coming soon.";

const cache = new Map();
const TTL = 12 * 60 * 60 * 1000;

export async function POST(req) {
  let who = "", budget = "any";
  try { ({ who = "", budget = "any" } = await req.json()); } catch {}
  who = String(who).replace(/\s+/g, " ").trim().slice(0, 160);
  budget = BUDGETS[budget] ? budget : "any";
  if (who.length < 3) return NextResponse.json({ gifts: [], error: "Tell us a little about who you're shopping for." }, { status: 400 });
  if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ gifts: [], error: "The gift finder isn't switched on yet." }, { status: 503 });
  const owner = isOwner(req);
  if (!owner && (req.cookies.get(USED_COOKIE) || usedIps.has(ipOf(req)))) {
    return NextResponse.json({ gifts: [], error: ONE_ONLY, used: true }, { status: 403 });
  }
  const key = `${who.toLowerCase()}|${budget}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return markUsed(NextResponse.json({ gifts: hit.gifts, owner }), req, owner);
  const blocked = owner ? null : allowed(req);
  if (blocked) return NextResponse.json({ gifts: [], error: blocked }, { status: 429 });
  try {
    const { gifts: found } = await generateGifts(who, budget);
    const gifts = found.map(({ images, ...g }) => ({ ...g, image: giftImageUrl(images, g.url) }));
    if (gifts.length) cache.set(key, { at: Date.now(), gifts });
    if (cache.size > 300) cache.clear();
    const res = NextResponse.json({ gifts, owner });
    return gifts.length ? markUsed(res, req, owner) : res;
  } catch (e) {
    console.error("gift finder failed", e);
    return NextResponse.json({ gifts: [], error: "The gift finder hit a snag. Try again in a minute." }, { status: 502 });
  }
}

// A guide that found gifts uses up the visitor's one try (cookie + address, best effort).
function markUsed(res, req, owner) {
  if (owner) return res;
  usedIps.add(ipOf(req));
  if (usedIps.size > 20000) usedIps.clear();
  res.cookies.set(USED_COOKIE, "1", { httpOnly: true, sameSite: "lax", secure: true, path: "/", maxAge: 60 * 60 * 24 * 60 });
  return res;
}
