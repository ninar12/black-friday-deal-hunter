// Nina (the site owner) unlocks owner-only features with her private link
// (/gifts?key=...). The key lives in her browser; only its hash is here.
import crypto from "node:crypto";

const OWNER_HASH = "2a84e68b0da43a09d40919a151f5f06a30cbdc6f21a200637d45b9b89a6ebacc";
export const isOwner = (req) => {
  const k = req.headers.get("x-owner-key") || "";
  return !!k && crypto.createHash("sha256").update(k).digest("hex") === OWNER_HASH;
};
