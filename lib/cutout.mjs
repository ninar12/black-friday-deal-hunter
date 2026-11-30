// Product photos on an empty background. Most product shots sit on a plain
// white or light-grey backdrop; we flood-fill that backdrop in from the edges
// and make it transparent, so the gift floats on the page.
//
// cutout(buffer) returns { kind, buf, type }:
//   kind "cut"   - backdrop removed, transparent WebP
//   kind "plain" - already on plain white (or removing the backdrop would eat
//                  the product): resized original, blended into a white tile
//   kind "photo" - busy lifestyle photo, no clean backdrop
import sharp from "sharp";

const TOL = 30;     // how close to the backdrop colour a pixel must be to go
const SOFT = 64;    // edge pixels between TOL and SOFT get partly see-through

export async function cutout(input, { size = 720 } = {}) {
  const img = sharp(input, { failOn: "none" }).rotate().resize(size, size, { fit: "inside", withoutEnlargement: true }).ensureAlpha();
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  const w = info.width, h = info.height, n = w * h;
  const px = (i) => i * 4;

  // Edge pixels tell us the backdrop.
  const edge = [];
  for (let x = 0; x < w; x++) edge.push(x, (h - 1) * w + x);
  for (let y = 1; y < h - 1; y++) edge.push(y * w, y * w + w - 1);

  // Already transparent around the edges: nothing to do.
  const clearEdge = edge.filter((i) => data[px(i) + 3] < 16).length;
  if (clearEdge > edge.length * 0.6) return { kind: "cut", buf: await trimmed(data, w, h), type: "image/webp" };

  const med = (c) => { const v = edge.map((i) => data[px(i) + c]).sort((a, b) => a - b); return v[v.length >> 1]; };
  const bg = [med(0), med(1), med(2)];
  const dist = (i) => { const o = px(i); return Math.max(Math.abs(data[o] - bg[0]), Math.abs(data[o + 1] - bg[1]), Math.abs(data[o + 2] - bg[2])); };
  const onBg = edge.filter((i) => dist(i) <= TOL).length / edge.length;
  if (onBg < 0.8) return { kind: "photo", buf: await plainCopy(input, size), type: "image/webp" };

  // Already on white: show it as is (blended into a white tile). Cutting white away
  // would also eat white products, like a white robe.
  if (bg.every((c) => c >= 248)) return { kind: "plain", buf: await plainCopy(input, size), type: "image/webp" };

  // Flood fill the backdrop from every edge pixel.
  const gone = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0, tail = 0;
  for (const i of edge) if (!gone[i] && dist(i) <= TOL) { gone[i] = 1; queue[tail++] = i; }
  while (head < tail) {
    const i = queue[head++], x = i % w, y = (i / w) | 0;
    const next = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
    for (const j of next) if (j >= 0 && !gone[j] && dist(j) <= TOL) { gone[j] = 1; queue[tail++] = j; }
  }
  const share = tail / n;
  // Almost everything matched the backdrop: the product is the same colour as it.
  if (share > 0.9 || share < 0.04) return { kind: "plain", buf: await plainCopy(input, size), type: "image/webp" };

  for (let i = 0; i < n; i++) {
    if (gone[i]) { data[px(i) + 3] = 0; continue; }
    const x = i % w, y = (i / w) | 0;
    const touches = (x > 0 && gone[i - 1]) || (x < w - 1 && gone[i + 1]) || (y > 0 && gone[i - w]) || (y < h - 1 && gone[i + w]);
    if (touches) {
      const d = dist(i);
      if (d < SOFT) data[px(i) + 3] = Math.min(data[px(i) + 3], Math.round(255 * (d - TOL) / (SOFT - TOL)) + 40);
    }
  }
  return { kind: "cut", buf: await trimmed(data, w, h), type: "image/webp" };
}

async function trimmed(data, w, h) {
  const raw = sharp(Buffer.from(data.buffer, data.byteOffset, data.length), { raw: { width: w, height: h, channels: 4 } });
  const png = await raw.png().toBuffer();
  let out = sharp(png);
  try { out = sharp(await sharp(png).trim({ threshold: 1 }).toBuffer()); } catch {}
  return out.webp({ quality: 86, alphaQuality: 90 }).toBuffer();
}
const plainCopy = (input, size) => sharp(input, { failOn: "none" }).rotate().resize(size, size, { fit: "inside", withoutEnlargement: true }).webp({ quality: 84 }).toBuffer();

// Downloads an image (max 8 MB).
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
export async function fetchImage(url, { timeoutMs = 8000, referer } = {}) {
  try {
    const res = await fetch(url, { headers: { "user-agent": UA, accept: "image/avif,image/webp,image/*,*/*;q=0.8", ...(referer ? { referer } : {}) }, redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok || !/^image\//i.test(res.headers.get("content-type") || "")) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > 1000 && buf.length < 8_000_000 ? buf : null;
  } catch { return null; }
}

// Tries each picture in turn and returns the first clean cut-out, else the best fallback.
export async function bestCutout(urls, opts = {}) {
  let fallback = null;
  for (const u of urls.slice(0, 4)) {
    const buf = await fetchImage(u, opts);
    if (!buf) continue;
    let r;
    try { r = await cutout(buf); } catch { continue; }
    if (r.kind === "cut" || r.kind === "plain") return { ...r, src: u };
    if (!fallback) fallback = { ...r, src: u };
  }
  return fallback;
}
