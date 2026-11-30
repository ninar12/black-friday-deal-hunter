import { NextResponse } from "next/server";
import { isOwner } from "@/lib/owner.mjs";
import { cleanUrl, confirmSmart } from "@/lib/gifts.mjs";
import { bestCutout } from "@/lib/cutout.mjs";
import { canCommit, commitFiles, readFile } from "@/lib/github.mjs";

export const maxDuration = 60;

// Owner-only: paste a product link, pick a section (or name a new one). The page and
// price are checked, the picture's backdrop removed, and the gift is committed to the
// guide on main, so it shows after the next deploy (about a minute).
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50);
const GIFT_ICON = "M4 10h16v10H4zM3 7h18v3H3zM12 7v13M12 7c-2-4-6-3-5 0M12 7c2-4 6-3 5 0";

export async function POST(req) {
  if (!isOwner(req)) return NextResponse.json({ error: "Only the site owner can add gifts." }, { status: 403 });
  if (!canCommit()) return NextResponse.json({ error: "Adding gifts needs GITHUB_TOKEN set in Vercel (see README)." }, { status: 503 });
  let url = "", section = "", title = "";
  try { ({ url = "", section = "", title = "" } = await req.json()); } catch {}
  url = cleanUrl(String(url).trim());
  title = String(title).replace(/\s+/g, " ").trim().slice(0, 80);
  if (!url) return NextResponse.json({ error: "That doesn't look like a product link." }, { status: 400 });
  if (!section && !title) return NextResponse.json({ error: "Pick a section or name a new one." }, { status: 400 });

  const r = await confirmSmart({ url, name: "", seed: true }, { timeoutMs: 10000 });
  if (!r?.gift) return NextResponse.json({ error: `Couldn't add it: ${r?.skip || "the page didn't open"}. Only gifts with a price we can see on the page go in the guide.` }, { status: 422 });
  const pic = await bestCutout(r.gift.images || [], { referer: r.gift.url, timeoutMs: 10000 });
  if (!pic) return NextResponse.json({ error: "Found the product and price, but couldn't get its picture." }, { status: 422 });

  const id = section || slug(title.replace(/^for (the )?/i, ""));
  const imgPath = `public/gifts/${id}-${slug(`${r.gift.brand || ""} ${r.gift.name}`)}.webp`;
  const { images, ...rest } = r.gift;
  const gift = { ...rest, image: imgPath.replace(/^public/, ""), image_kind: pic.kind, pick: true };
  let sectionTitle = title;

  try {
    await commitFiles(`Add gift: ${gift.name}`, async (sha) => {
      const gifts = JSON.parse(await readFile("data/gifts.json", sha));
      const guide = JSON.parse(await readFile("data/gift-guide.json", sha));
      let person = guide.people.find((p) => p.id === id);
      if (!person) {
        person = { id, title: title.match(/^for /i) ? title : `For ${title}`, blurb: "", icon: GIFT_ICON, brief: title, items: [] };
        guide.people.push(person);
      }
      sectionTitle = person.title;
      if (!person.items.some((x) => cleanUrl(x) === gift.url)) person.items.unshift(gift.url);
      let out = gifts.people.find((p) => p.id === id);
      if (!out) { out = { id, title: person.title, blurb: person.blurb, icon: person.icon, gifts: [] }; gifts.people.push(out); }
      out.gifts = [gift, ...out.gifts.filter((g) => g.url !== gift.url)];
      return [
        { path: "data/gifts.json", text: JSON.stringify(gifts, null, 2) + "\n" },
        { path: "data/gift-guide.json", text: JSON.stringify(guide, null, 2) + "\n" },
        { path: imgPath, buffer: pic.buf },
      ];
    });
  } catch (e) {
    console.error("add gift failed", e);
    return NextResponse.json({ error: "Checked the gift, but saving it to the site failed. Try again in a minute." }, { status: 502 });
  }
  return NextResponse.json({ gift: { ...gift, image: `data:${pic.type};base64,${pic.buf.toString("base64")}` }, section: sectionTitle });
}
