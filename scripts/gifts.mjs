// Builds the default gift guide: data/gift-guide.json (who + ideas) -> data/gifts.json
// (confirmed gifts) + public/gifts/*.webp (product pictures with the backdrop removed).
//
// Every gift must open its own product page with the price printed on it, same as
// single-item deals. Gifts already in the guide are re-checked for free; the AI gift
// finder is only called for people with fewer than `target` gifts.
//
//   node scripts/gifts.mjs              rebuild
//   ONLY=mom-relax node scripts/gifts.mjs   one person
//   DRY_RUN=1 ...                       print only
import fs from "node:fs";
import path from "node:path";
import { cleanUrl, confirmSmart, findGiftIdeas, giftUsage, pool, UNCHECKABLE, lastText } from "../lib/gifts.mjs";
import { bestCutout } from "../lib/cutout.mjs";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const file = (f) => path.join(root, f);
const guide = JSON.parse(fs.readFileSync(file("data/gift-guide.json"), "utf8"));
const prev = fs.existsSync(file("data/gifts.json")) ? JSON.parse(fs.readFileSync(file("data/gifts.json"), "utf8")) : { people: [] };
const imgDir = file("public/gifts");
fs.mkdirSync(imgDir, { recursive: true });
const TARGET = guide.target || 6;
const MAX = TARGET + 2;
const ONLY = (process.env.ONLY || "").split(",").map((s) => s.trim()).filter(Boolean);
const DRY = !!process.env.DRY_RUN;
// Scheduled runs only re-check (free); the AI is asked when someone runs it by hand.
const canAsk = !!process.env.ANTHROPIC_API_KEY && process.env.ASK !== "0";
const today = new Date().toISOString().slice(0, 10);
const year = new Date().getFullYear();

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50);
const nameKey = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 40);
const skips = [];

async function confirmAll(cands, person) {
  const res = await pool(cands, 6, (g) => confirmSmart(g, { timeoutMs: 12000, today }));
  const ok = [];
  res.forEach((r, i) => {
    if (r?.gift) ok.push({ ...r.gift, why: r.gift.why || cands[i].why || null, seed: !!cands[i].seed, want: cands[i].want || undefined, old: cands[i].old || null });
    else skips.push({ person: person.id, name: cands[i].name || cands[i].url, url: cleanUrl(cands[i].url) || cands[i].url, why: r?.skip || "error" });
  });
  return ok;
}

let skipNames = [];
function addUnique(list, more) {
  for (const g of more) {
    if (skipNames.some((s) => String(g.name).toLowerCase().includes(s.toLowerCase()))) continue;
    if (list.length >= MAX) break;
    if (list.some((x) => x.url === g.url || nameKey(x.name) === nameKey(g.name))) continue;
    list.push(g);
  }
}

async function picture(g, person) {
  // Keep the picture we already made for this same product.
  if (g.old?.image && g.old.url === g.url && fs.existsSync(path.join(root, "public", g.old.image))) return { image: g.old.image, image_kind: g.old.image_kind };
  const r = await bestCutout(g.images || [], { referer: g.url, timeoutMs: 12000 });
  if (!r) return null;
  const name = `${person.id}-${slug(g.brand ? `${g.brand} ${g.name}` : g.name)}.webp`;
  if (!DRY) fs.writeFileSync(path.join(imgDir, name), r.buf);
  return { image: `/gifts/${name}`, image_kind: r.kind };
}

const out = { updated: today, people: [] };
for (const person of guide.people) {
  const before = prev.people.find((p) => p.id === person.id);
  if (ONLY.length && !ONLY.includes(person.id)) { if (before) out.people.push(before); continue; }
  console.log(`\n== ${person.title}`);
  const gifts = [];
  skipNames = person.skip || [];
  // Ideas whose page we can't open are dropped before checking.
  const checkable = (g) => !UNCHECKABLE.some((d) => (cleanUrl(g.url) || "").includes(d));
  // 1. Nina's own links first, then gifts already in the guide (re-checked, free).
  const seedUrls = person.items.filter((x) => /^https?:\/\//.test(x)).map((u) => ({ url: u, seed: true }));
  addUnique(gifts, await confirmAll(seedUrls, person));
  // Nina's link didn't open (store blocks our checker): find the same product at another store.
  for (const seed of seedUrls) {
    if (gifts.some((g) => g.seed) || before?.gifts?.some((g) => g.pick) || !canAsk) break;
    const words = (new URL(seed.url).pathname.split("/").filter((p) => p.includes("-")).sort((a, b) => b.length - a.length)[0] || "").replace(/-/g, " ");
    if (words.split(" ").length < 3) continue;
    let found = [];
    try { found = await findGiftIdeas(`Find this exact product on its brand's own US site or another US store (not ${new URL(seed.url).hostname.replace(/^www\./, "")}): "${words}". Search first. Return 1 to 3 product pages for it.`, { maxSearches: 3, maxTokens: 16000, fast: false }); } catch {}
    addUnique(gifts, (await confirmAll(found.filter(checkable).map((g) => ({ ...g, seed: true })), person)).slice(0, 1));
  }
  // "must: ..." ideas are Nina's requests: find the best product for each once, then keep re-checking it.
  for (const want of person.items.filter((x) => /^must:/i.test(x)).map((x) => x.replace(/^must:\s*/i, ""))) {
    const had = (before?.gifts || []).find((g) => g.want === want);
    if (had) { addUnique(gifts, await confirmAll([{ ...had, old: had, seed: true, want }], person)); if (gifts.some((g) => g.want === want)) continue; }
    if (!canAsk) continue;
    const tried = [];
    for (let attempt = 0; attempt < 2 && !gifts.some((g) => g.want === want); attempt++) {
      let found = [];
      try { found = await findGiftIdeas(`Find the best, most loved and well-reviewed ${want} you can buy in the US right now, sold on the brand's own site or a store we can check. Search first. Return your top 4 picks, best first, each with its product page.${tried.length ? ` These didn't work, pick others: ${tried.join("; ")}.` : ""}`, { maxSearches: 4, maxTokens: 16000, fast: false }); } catch {}
      tried.push(...found.map((g) => g.name));
      const ok = await confirmAll(found.filter(checkable).map((g) => ({ ...g, seed: true, want })), person);
      addUnique(gifts, ok.slice(0, 1));
    }
  }
  // "hand": Nina's picks whose store blocks our checker. Shown as she gave them (price not re-checked).
  for (const h of person.hand || []) {
    const had = (before?.gifts || []).find((g) => g.url === h.url);
    addUnique(gifts, [{ ...h, images: h.images || [], checked: h.checked || today, seed: true, hand: true, old: had || null }]);
  }
  const kept = (before?.gifts || []).filter((g) => !g.hand && !gifts.some((x) => x.url === g.url) && !/\bused\b/i.test(g.name) && !UNCHECKABLE.some((d) => g.url.includes(d))).filter((g) => !g.want).map((g) => ({ ...g, old: g, seed: !!g.pick }));
  addUnique(gifts, await confirmAll(kept, person));
  // 2. Ask the gift finder for the rest.
  const ideas = person.items.filter((x) => !/^https?:\/\//.test(x) && !/^must:/i.test(x));
  const blocked = new Set();
  for (let round = 0; round < 3 && gifts.length < TARGET && canAsk; round++) {
    const need = TARGET - gifts.length;
    const have = gifts.map((g) => g.name).join("; ");
    const avoid = [...blocked].join(", ");
    const prompt = `Gift guide for ${year}: ${person.title.replace(/^For /, "for ")} (${person.brief}).
${round === 0 && !before?.gifts?.length && ideas.length ? `Find a real product page for each of these ideas: ${ideas.join("; ")}.\nThen add ${Math.max(2, need - ideas.length + 2)} more great gifts for this person.` : `Suggest ${need + 3} more great gifts for this person.`}
${have ? `Already in the guide (don't repeat): ${have}.` : ""}
${avoid ? `Our price checker can't open these stores' pages, so pick other stores: ${avoid}.` : ""}
Search first. Return ${need + 3} to ${need + 5} gifts.`;
    let found = [];
    try { found = await findGiftIdeas(prompt, { maxSearches: 5, maxTokens: 16000, fast: false }); } catch (e) { console.log("gift finder failed:", e.message); break; }
    console.log(`finder round ${round + 1}: ${found.length} ideas`);
    if (found.length < 3) console.log("  finder said:", JSON.stringify(lastText().slice(0, 300)));
    const fresh = found.filter(checkable).filter((g) => !gifts.some((x) => nameKey(x.name) === nameKey(g.name) || x.url === cleanUrl(g.url)));
    const n0 = skips.length;
    addUnique(gifts, await confirmAll(fresh, person));
    for (const s of skips.slice(n0)) if (/blocked|timeout/.test(s.why)) try { blocked.add(new URL(s.url).hostname.replace(/^www\./, "")); } catch {}
  }
  // 3. Pictures with an empty background.
  const done = [];
  for (const g of gifts) {
    const pic = await picture(g, person);
    // Busy lifestyle photos don't fit the clean look: only plain-backdrop pictures (Nina's own picks always stay).
    if (!pic || (pic.image_kind === "photo" && !g.seed)) { skips.push({ person: person.id, name: g.name, url: g.url, why: "no clean product picture" }); continue; }
    const { images, seed, old, ...rest } = g;
    done.push({ ...rest, ...pic, seed });
  }
  // Nina's own picks first, then clean cut-outs before plain photos.
  const rank = (g) => (g.seed ? 0 : 1) * 10 + ({ cut: 0, plain: 1, photo: 2 }[g.image_kind] ?? 3);
  done.sort((a, b) => rank(a) - rank(b));
  for (const g of done) console.log(`  ✓ ${g.store}: ${g.name} $${g.price}${g.original_price ? ` (was $${g.original_price})` : ""} [${g.image_kind}]`);
  out.people.push({ id: person.id, title: person.title, blurb: person.blurb, icon: person.icon, gifts: done.map(({ seed, ...g }) => ({ ...g, pick: seed || undefined })) });
}

console.log("\nSkipped:");
for (const s of skips) console.log(`  ✗ [${s.person}] ${s.name} -> ${s.why} ${s.url || ""}`);
console.log(`\nAPI use: ${giftUsage.calls} calls, ${giftUsage.searches} searches, ${giftUsage.input} in / ${giftUsage.output} out tokens`);
const total = out.people.reduce((n, p) => n + p.gifts.length, 0);
console.log(`Gift guide: ${total} confirmed gifts for ${out.people.length} people`);

if (!DRY) {
  // Never wipe a working guide with an empty one (e.g. every page blocked on a bad day).
  if (total === 0 && prev.people?.length) { console.log("Nothing confirmed; keeping the old guide."); process.exit(0); }
  fs.writeFileSync(file("data/gifts.json"), JSON.stringify(out, null, 2) + "\n");
  const used = new Set(out.people.flatMap((p) => p.gifts.map((g) => path.basename(g.image))));
  for (const f of fs.readdirSync(imgDir)) if (f.endsWith(".webp") && !used.has(f)) fs.unlinkSync(path.join(imgDir, f));
}
