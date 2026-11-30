// Signs picture links handed out by the gift finder, so /api/gift-image only
// ever fetches pictures we chose (it can't be used as an open proxy).
import crypto from "node:crypto";

const secret = () => process.env.GIFT_IMAGE_SECRET || crypto.createHash("sha256").update(`gift-image:${process.env.ANTHROPIC_API_KEY || "dev"}`).digest("hex");
const b64 = (s) => Buffer.from(s).toString("base64url");
export const sign = (s) => crypto.createHmac("sha256", secret()).update(s).digest("base64url").slice(0, 22);

// One link for a gift's pictures: the image route tries them in order.
export function giftImageUrl(images, referer) {
  const payload = b64(JSON.stringify({ i: images.slice(0, 3), r: referer }));
  return `/api/gift-image?p=${payload}&s=${sign(payload)}`;
}
export function readGiftImage(p, s) {
  if (!p || !s || sign(p) !== s) return null;
  try { const v = JSON.parse(Buffer.from(p, "base64url").toString()); return Array.isArray(v.i) ? v : null; } catch { return null; }
}
