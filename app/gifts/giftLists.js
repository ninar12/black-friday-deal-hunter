// Visitors' saved gift lists, kept in their browser (no sign-up), plus share links.
// A share link carries the list itself in the URL (?list=...), so nothing is stored on the server.
import { useEffect, useState } from "react";

const KEY = "bfh-gift-lists";
const FIELDS = ["name", "store", "url", "price", "original_price", "image", "brand", "checked", "hand", "currency"];
const slim = (g) => Object.fromEntries(FIELDS.map((f) => [f, g[f] ?? null]));
const newId = () => Math.random().toString(36).slice(2, 9);

function read() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || "null");
    if (s && Array.isArray(s.lists) && s.lists.length) return s;
  } catch {}
  const id = newId();
  return { lists: [{ id, name: "My list", gifts: [] }], active: id };
}
function write(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} }

// Base64url of UTF-8 JSON, so names with emoji or accents survive.
function encode(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  let bin = ""; bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function decode(str) {
  const bin = atob(str.replace(/-/g, "+").replace(/_/g, "/"));
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
}

export function shareUrl(list) {
  const packed = [list.name, list.gifts.map((g) => FIELDS.map((f) => g[f] ?? null))];
  return `${window.location.origin}/gifts?list=${encode(packed)}`;
}
export function readShared(param) {
  try {
    const [name, rows] = decode(param);
    const gifts = (rows || []).map((r) => Object.fromEntries(FIELDS.map((f, i) => [f, r[i] ?? null])))
      .filter((g) => typeof g.url === "string" && /^https:\/\//.test(g.url) && g.name)
      .map((g) => ({ ...g, image: typeof g.image === "string" && /^(\/|https:\/\/)/.test(g.image) ? g.image : null }));
    return gifts.length ? { name: String(name || "A gift list").slice(0, 60), gifts } : null;
  } catch { return null; }
}

export function useGiftLists() {
  const [s, setS] = useState({ lists: [], active: "" });
  useEffect(() => { setS(read()); }, []);
  const save = (fn) => setS((cur) => { const next = fn(cur.lists.length ? cur : read()); write(next); return next; });
  const active = s.lists.find((l) => l.id === s.active) || s.lists[0];
  const saved = new Set(s.lists.flatMap((l) => l.gifts.map((g) => g.url)));
  return {
    lists: s.lists,
    active,
    count: s.lists.reduce((n, l) => n + l.gifts.length, 0),
    isSaved: (url) => saved.has(url),
    // Heart: saves to the list you're on; tapping a saved gift takes it off every list.
    toggle: (g) => save((cur) => {
      const on = cur.lists.some((l) => l.gifts.some((x) => x.url === g.url));
      const act = cur.lists.find((l) => l.id === cur.active) || cur.lists[0];
      return { ...cur, active: act.id, lists: cur.lists.map((l) => on ? { ...l, gifts: l.gifts.filter((x) => x.url !== g.url) } : l.id === act.id ? { ...l, gifts: [...l.gifts, slim(g)] } : l) };
    }),
    setActive: (id) => save((cur) => ({ ...cur, active: id })),
    add: (name, gifts = []) => save((cur) => {
      const id = newId();
      const lists = cur.lists.length === 1 && !cur.lists[0].gifts.length && cur.lists[0].name === "My list" ? [] : cur.lists;
      return { lists: [...lists, { id, name: name.trim().slice(0, 60) || "My list", gifts: gifts.map(slim) }], active: id };
    }),
    rename: (id, name) => save((cur) => ({ ...cur, lists: cur.lists.map((l) => (l.id === id ? { ...l, name: name.trim().slice(0, 60) || l.name } : l)) })),
    remove: (id) => save((cur) => {
      const lists = cur.lists.filter((l) => l.id !== id);
      if (!lists.length) { const nid = newId(); return { lists: [{ id: nid, name: "My list", gifts: [] }], active: nid }; }
      return { lists, active: cur.active === id ? lists[0].id : cur.active };
    }),
  };
}
