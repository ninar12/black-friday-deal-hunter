// Tries the live gift finder from the command line and shows why ideas were skipped.
//   node scripts/try-gifts.mjs "a dad who grills every weekend" [budget]
import { generateGifts, lastText } from "../lib/gifts.mjs";

const who = process.argv[2] || "a dad who grills every weekend";
const t = Date.now();
const r = await generateGifts(who, process.argv[3] || "any");
console.log(`${who}: ${r.gifts.length} gifts from ${r.ideas.length} ideas in ${((Date.now() - t) / 1000).toFixed(1)}s (per shopper: ${JSON.stringify(r.raw)})`);
for (const g of r.gifts) console.log(`  ✓ ${g.store}: ${g.name} $${g.price} (${g.images.length} pictures)`);
for (const s of r.skips) console.log(`  ✗ ${s.name} -> ${s.why} ${s.url}`);
console.log("last shopper said:", lastText().slice(0, 800));
