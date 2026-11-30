import { readGiftImage } from "@/lib/sign.mjs";
import { bestCutout } from "@/lib/cutout.mjs";

export const maxDuration = 30;

// A gift's product picture with its plain backdrop made transparent.
// Only links signed by the gift finder are accepted; results are cached at the edge.
export async function GET(req) {
  const { searchParams } = new URL(req.url);
  const v = readGiftImage(searchParams.get("p"), searchParams.get("s"));
  if (!v) return new Response("Not found", { status: 404 });
  const r = await bestCutout(v.i.filter((u) => /^https:\/\//.test(u)), { referer: v.r, timeoutMs: 7000 }).catch(() => null);
  if (!r) return new Response("No picture", { status: 404, headers: { "cache-control": "public, max-age=3600" } });
  return new Response(r.buf, {
    headers: {
      "content-type": r.type,
      "cache-control": "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400",
      "x-picture": r.kind,
    },
  });
}
