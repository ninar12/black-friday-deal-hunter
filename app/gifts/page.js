import fs from "node:fs";
import path from "node:path";
import GiftsApp from "./GiftsApp";

export const dynamic = "force-static";
export const metadata = {
  title: "Gift guide · Black Friday Hunter",
  description: "Gift ideas by who you're shopping for, plus a gift finder. Every price is checked on the store's own product page.",
};

function guide() {
  try { return JSON.parse(fs.readFileSync(path.join(process.cwd(), "data/gifts.json"), "utf8")); } catch { return { people: [] }; }
}

export default function Gifts() {
  const g = guide();
  return <GiftsApp people={g.people.map((p) => ({ ...p, gifts: (p.gifts || []).filter((x) => x.image_kind !== "photo" || x.pick) })).filter((p) => p.gifts.length)} updated={g.updated} />;
}
