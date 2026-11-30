import { NextResponse } from "next/server";
import { isOwner } from "@/lib/owner.mjs";
import { generateGifts, BUDGETS } from "@/lib/gifts.mjs";
import { giftImageUrl } from "@/lib/sign.mjs";
import { makeLimiter } from "@/lib/limits.mjs";

export const maxDuration = 60;

// Gift finder: a visitor describes who they're shopping for, two AI shoppers search
// side by side (big stores / brands and indie shops), and only gifts whose own
// product page opens with the price on it are returned.
const allowed = makeLimiter({ perIp: 6, windowMs: 10 * 60 * 1000, dailyCap: 60, label: "gift searches", resting: "The gift finder is resting for today. The gift guide below still works." });

// For now each visitor gets ONE generated gift guide. Nina (the owner) is unlimited:
// her private link /gifts?key=... (see lib/owner.mjs).
const USED_COOKIE = "bfh_gift_used";
const usedIps = new Set();
const ipOf = (req) => (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
const ONE_ONLY = "You’ve made your gift guide. For now everyone gets one, so it’s saved above. More are coming soon.";
// After that, a visitor can still fine-tune a guide ("he's more into traveling") a few times.
const REFINES = 3;
const REFINE_COOKIE = "bfh_gift_refines";
const refinesByIp = new Map();
const NO_MORE_TWEAKS = "You’ve used your 3 tweaks for now. Your gift guide is saved above.";

const cache = new Map();
const TTL = 12 * 60 * 60 * 1000;

export async function POST(req) {
  let who = "", budget = "any", refine = "";
  try { ({ who = "", budget = "any", refine = "" } = await req.json()); } catch {}
  who = String(who).replace(/\s+/g, " ").trim().slice(0, 160);
  refine = String(refine || "").replace(/\s+/g, " ").trim().slice(0, 120);
  budget = BUDGETS[budget] ? budget : "any";
  if (who.length < 3) return NextResponse.json({ gifts: [], error: "Tell us a little about who you're shopping for." }, { status: 400 });
  if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ gifts: [], error: "The gift finder isn't switched on yet." }, { status: 503 });
  const owner = isOwner(req);
  const used = !owner && !!(req.cookies.get(USED_COOKIE) || usedIps.has(ipOf(req)));
  const tweaks = Math.max(Number(req.cookies.get(REFINE_COOKIE)?.value) || 0, refinesByIp.get(ipOf(req)) || 0);
  if (used && !refine) return NextResponse.json({ gifts: [], error: ONE_ONLY, used: true, refinesLeft: Math.max(0, REFINES - tweaks) }, { status: 403 });
  if (used && tweaks >= REFINES) return NextResponse.json({ gifts: [], error: NO_MORE_TWEAKS, used: true, refinesLeft: 0 }, { status: 403 });
  const tweak = used && !!refine; // counts against the 3 tweaks
  if (refine) who = `${who}. More specifically: ${refine}`;
  const key = `${who.toLowerCase()}|${budget}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return markUsed(NextResponse.json({ gifts: hit.gifts, owner, refinesLeft: left(tweak, tweaks) }), req, owner, tweak, tweaks);
  const blocked = owner ? null : allowed(req);
  if (blocked) return NextResponse.json({ gifts: [], error: blocked }, { status: 429 });
  try {
    const { gifts: found } = await generateGifts(who, budget);
    const gifts = found.map(({ images, ...g }) => ({ ...g, image: giftImageUrl(images, g.url) }));
    if (gifts.length) cache.set(key, { at: Date.now(), gifts });
    if (cache.size > 300) cache.clear();
    const res = NextResponse.json({ gifts, owner, refinesLeft: gifts.length ? left(tweak, tweaks) : Math.max(0, REFINES - tweaks) });
    return gifts.length ? markUsed(res, req, owner, tweak, tweaks) : res;
  } catch (e) {
    console.error("gift finder failed", e);
    return NextResponse.json({ gifts: [], error: "The gift finder hit a snag. Try again in a minute." }, { status: 502 });
  }
}

// A guide that found gifts uses up the visitor's one try (cookie + address, best effort).
const left = (tweak, tweaks) => Math.max(0, REFINES - tweaks - (tweak ? 1 : 0));
function markUsed(res, req, owner, tweak = false, tweaks = 0) {
  if (owner) return res;
  if (tweak) {
    refinesByIp.set(ipOf(req), tweaks + 1);
    if (refinesByIp.size > 20000) refinesByIp.clear();
    res.cookies.set(REFINE_COOKIE, String(tweaks + 1), { httpOnly: true, sameSite: "lax", secure: true, path: "/", maxAge: 60 * 60 * 24 * 60 });
  }
  usedIps.add(ipOf(req));
  if (usedIps.size > 20000) usedIps.clear();
  res.cookies.set(USED_COOKIE, "1", { httpOnly: true, sameSite: "lax", secure: true, path: "/", maxAge: 60 * 60 * 24 * 60 });
  return res;
}
