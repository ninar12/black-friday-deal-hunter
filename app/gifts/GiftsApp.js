"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useGiftLists, shareUrl, readShared } from "./giftLists";

const BUDGETS = [
  { id: "any", label: "Any budget" },
  { id: "u25", label: "Under $25" },
  { id: "25-100", label: "$25–$100" },
  { id: "100-250", label: "$100–$250" },
  { id: "250", label: "$250+" },
];
const EXAMPLES = [
  "my sister who's into pilates and matcha",
  "a dad who grills every weekend",
  "a coworker, something small",
  "a teen who loves K-pop",
  "a friend who just got a puppy",
  "my boyfriend who's into vinyl and coffee",
  "a grandma who gardens",
  "a new mom who never sleeps",
  "a friend who's always cold",
  "someone who just moved into their first apartment",
  "a nurse working night shifts",
  "a brother who plays golf",
];

const money = (n, cur) => (n == null ? "" : `${cur === "AUD" ? "A$" : "$"}${Number(n).toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`);
const fmtDay = (s) => (s ? new Date(`${s}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "");

function Icon({ d }) {
  return (<svg className="caticon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d={d} /></svg>);
}

const letters = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const sameName = (a, b) => { const x = letters(a), y = letters(b); return !!x && !!y && (x.includes(y) || y.includes(x)); };

function Gift({ g, saved, onSave }) {
  const pct = g.original_price ? Math.round(((g.original_price - g.price) / g.original_price) * 100) : null;
  return (
    <article className="gift">
      <a className="gift-pic stretch" href={g.url} target="_blank" rel="noopener noreferrer" aria-label={`${g.name} at ${g.store}`}>
        <span className="gift-frame">{g.image ? <img src={g.image} alt="" loading="lazy" decoding="async" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} /> : null}</span>
        {pct ? <span className="gift-off">-{pct}%</span> : null}
      </a>
      {onSave ? (
        <button type="button" className={`heart gift-heart${saved ? " on" : ""}`} onClick={() => onSave(g)} aria-pressed={!!saved} title={saved ? "Remove from your gift list" : "Save to your gift list"}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 017-2.6A4 4 0 0119 10c0 5.6-7 10-7 10z" /></svg>
        </button>
      ) : null}
      <div className="gift-body">
        <p className="gift-store">{g.brand && !sameName(g.brand, g.store) ? <>{g.brand} <span>at {g.store}</span></> : g.store}{g.pick ? <span className="gift-pick"><i className="pick-dot"> · </i>★ Nina’s pick</span> : null}</p>
        <h3 className="gift-name">{g.name}</h3>
        {g.why ? <p className="gift-why">{g.why}</p> : null}
        <p className="gift-price"><b>{money(g.price, g.currency)}</b>{g.original_price ? <s>{money(g.original_price, g.currency)}</s> : null}</p>
        <div className="card-foot">
          <span className="go">Shop<span className="go-at"> at {g.store}</span> <span aria-hidden="true">→</span></span>
          {g.hand ? <span className="mini" title="This store blocks our price check, so this is the price Nina saw.">Price as of {fmtDay(g.checked)}</span> : <span className="mini" title="We opened the product page and found this price on it.">Price checked {fmtDay(g.checked)}</span>}
        </div>
      </div>
    </article>
  );
}

// Owner-only: add a gift to the guide by pasting its link.
function AddGift({ ownerKey, people }) {
  const [url, setUrl] = useState("");
  const [section, setSection] = useState(people[0]?.id || "");
  const [title, setTitle] = useState("");
  const [st, setSt] = useState({ status: "idle", msg: "", gift: null });
  async function add(e) {
    e.preventDefault();
    if (!url.trim() || st.status === "loading") return;
    setSt({ status: "loading", msg: "", gift: null });
    try {
      const r = await fetch("/api/gifts/add", { method: "POST", headers: { "content-type": "application/json", "x-owner-key": ownerKey }, body: JSON.stringify({ url, section: section === "new" ? "" : section, title: section === "new" ? title : "" }) });
      const j = await r.json().catch(() => ({}));
      if (j.gift) { setSt({ status: "done", msg: `Added to “${j.section}”. It shows on the site after the next deploy, in about a minute.`, gift: j.gift }); setUrl(""); }
      else setSt({ status: "error", msg: j.error || "That didn't work. Try again.", gift: null });
    } catch { setSt({ status: "error", msg: "That didn't work. Try again.", gift: null }); }
  }
  return (
    <section className="add-gift" aria-label="Add a gift">
      <h2>Add a gift <span>Only you can see this</span></h2>
      <form onSubmit={add}>
        <input type="url" required placeholder="Paste the product link" value={url} onChange={(e) => setUrl(e.target.value)} />
        <select value={section} onChange={(e) => setSection(e.target.value)} aria-label="Section">
          {people.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          <option value="new">New section…</option>
        </select>
        {section === "new" ? <input required placeholder="For the… (e.g. for the plant lover)" value={title} onChange={(e) => setTitle(e.target.value)} /> : null}
        <button type="submit" className="find" disabled={st.status === "loading"}>{st.status === "loading" ? <span className="dots">Checking the page</span> : "Add gift"}</button>
      </form>
      {st.msg ? <p className={`add-msg ${st.status}`}>{st.msg}</p> : null}
      {st.gift ? <div className="grid gift-grid add-preview"><Gift g={st.gift} /></div> : null}
    </section>
  );
}

const sum = (gifts) => gifts.reduce((n, g) => n + (Number(g.price) || 0), 0);

// "My gift lists": hearted gifts, one list per person, with a share link.
function MyLists({ L, heart, onClose }) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [note, setNote] = useState("");
  const a = L.active;
  if (!a) return null;
  async function share() {
    const url = shareUrl(a);
    try {
      if (navigator.share && /Mobi|Android|iPhone|iPad/.test(navigator.userAgent)) { await navigator.share({ title: `Gift list: ${a.name}`, url }); return; }
      await navigator.clipboard.writeText(url);
      setNote("Link copied. Anyone with it can see this list.");
    } catch { window.prompt("Copy this link", url); }
    setTimeout(() => setNote(""), 4000);
  }
  return (
    <section id="my-list" className="my-list" aria-label="My gift lists">
      <div className="ml-head">
        <h2>My gift lists</h2>
        <button type="button" className="mini" onClick={onClose}>Close</button>
      </div>
      <div className="ml-tabs" role="tablist">
        {L.lists.map((l) => (
          <button key={l.id} type="button" role="tab" aria-selected={l.id === a.id} className={`chip${l.id === a.id ? " on" : ""}`} onClick={() => { L.setActive(l.id); setRenaming(false); }}>{l.name} <span>{l.gifts.length}</span></button>
        ))}
        {adding ? (
          <form className="ml-new" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { L.add(name); setName(""); setAdding(false); } }}>
            <input autoFocus placeholder="Who's it for? (Mom, Sam…)" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} onBlur={() => { if (!name.trim()) setAdding(false); }} />
            <button type="submit" className="mini">Add</button>
          </form>
        ) : <button type="button" className="chip ml-plus" onClick={() => setAdding(true)}>+ New list</button>}
      </div>
      <div className="ml-bar">
        {renaming ? (
          <form className="ml-new" onSubmit={(e) => { e.preventDefault(); L.rename(a.id, name); setRenaming(false); setName(""); }}>
            <input autoFocus defaultValue={a.name} maxLength={60} onChange={(e) => setName(e.target.value)} />
            <button type="submit" className="mini">Save</button>
          </form>
        ) : (
          <p>{a.gifts.length ? <>{a.gifts.length} {a.gifts.length === 1 ? "gift" : "gifts"} · <b>{money(sum(a.gifts))}</b> total</> : <>Tap ♡ on any gift below to save it to “{a.name}”.</>}</p>
        )}
        <div className="ml-actions">
          {a.gifts.length ? <button type="button" className="go" onClick={share}>Share list</button> : null}
          {!renaming ? <button type="button" className="mini" onClick={() => { setName(a.name); setRenaming(true); }}>Rename</button> : null}
          <button type="button" className="mini" onClick={() => { if (!a.gifts.length || window.confirm(`Delete “${a.name}”?`)) L.remove(a.id); }}>Delete</button>
        </div>
      </div>
      {note ? <p className="ml-note">{note}</p> : null}
      {a.gifts.length ? <div className="grid gift-grid">{a.gifts.map((g) => <Gift key={g.url} g={g} saved onSave={heart} />)}</div> : null}
    </section>
  );
}

// Someone else's list, opened from a share link.
function SharedList({ list, onSave, onClose }) {
  return (
    <section className="my-list shared" aria-label="Shared gift list">
      <div className="ml-head">
        <h2>Gift list: {list.name}</h2>
        <button type="button" className="mini" onClick={onClose}>Close</button>
      </div>
      <div className="ml-bar">
        <p>{list.gifts.length} {list.gifts.length === 1 ? "gift" : "gifts"} · <b>{money(sum(list.gifts))}</b> total. Prices were checked when the list was made, so confirm at checkout.</p>
        <div className="ml-actions"><button type="button" className="go" onClick={onSave}>Save to my lists</button></div>
      </div>
      <div className="grid gift-grid">{list.gifts.map((g) => <Gift key={g.url} g={g} />)}</div>
    </section>
  );
}

// "Make it more…" box: nudges a guide ("he's more into traveling") and gets a sharper one.
function Tweak({ onTweak, left, busy, label = "Make it more specific", hint = "e.g. they’re more into traveling" }) {
  const [t, setT] = useState("");
  const go = (e) => { e.preventDefault(); if (t.trim().length >= 3 && !busy) { onTweak(t.trim()); setT(""); } };
  return (
    <form className="tweak" onSubmit={go}>
      <input value={t} onChange={(e) => setT(e.target.value)} maxLength={120} placeholder={hint} aria-label={label} />
      <button type="submit" className="mini" disabled={busy || t.trim().length < 3}>{label}</button>
      {left != null ? <span className="tweak-left">{left} {left === 1 ? "tweak" : "tweaks"} left</span> : null}
    </form>
  );
}

export default function GiftsApp({ people = [], updated }) {
  const [who, setWho] = useState("");
  const [budget, setBudget] = useState("any");
  const [state, setState] = useState({ status: "idle", gifts: [], asked: "", error: "" });
  const [examples, setExamples] = useState(EXAMPLES.slice(0, 5));
  const results = useRef(null);
  const L = useGiftLists();
  const [listOpen, setListOpen] = useState(false);
  const [shared, setShared] = useState(null);
  const heart = (g) => L.toggle(g);
  const openList = () => { setListOpen(true); setTimeout(() => document.getElementById("my-list")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50); };
  const closeShared = () => { setShared(null); const u = new URL(window.location.href); u.searchParams.delete("list"); window.history.replaceState(null, "", u.pathname + u.search + u.hash); };
  const [ownerKey, setOwnerKey] = useState("");
  const [used, setUsed] = useState(false);
  const [tweaksLeft, setTweaksLeft] = useState(3);
  const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
  useEffect(() => {
    setExamples([...EXAMPLES].sort(() => Math.random() - 0.5).slice(0, 5));
    // Nina's private link (/gifts?key=...) unlocks unlimited guides in this browser.
    const url = new URL(window.location.href);
    const k = url.searchParams.get("key");
    if (k) { store.set("bfh-owner-key", k); url.searchParams.delete("key"); window.history.replaceState(null, "", url.pathname + url.search + url.hash); }
    setOwnerKey(k || store.get("bfh-owner-key") || "");
    setUsed(store.get("bfh-gift-used") === "1");
    const tl = store.get("bfh-gift-tweaks"); if (tl != null && !Number.isNaN(Number(tl))) setTweaksLeft(Number(tl));
    const sl = url.searchParams.get("list");
    if (sl) setShared(readShared(sl));
    // Bring back the visitor's saved gift guide.
    try { const saved = JSON.parse(store.get("bfh-gift-guide") || "null"); if (saved?.gifts?.length) setState({ status: "done", gifts: saved.gifts, asked: saved.asked, base: saved.base || saved.asked, error: "" }); } catch {}
  }, []);
  const locked = used && !ownerKey;
  const canTweak = !!ownerKey || !used || tweaksLeft > 0;

  async function find(text = who, b = budget, refine = "") {
    const q = text.trim();
    if (q.length < 3 || state.status === "loading" || (refine ? !canTweak : locked)) return;
    const asked = refine ? `${q}, ${refine}` : q;
    if (!refine) setWho(q);
    const prev = state;
    setState({ status: "loading", gifts: [], asked, base: q, error: "" });
    setTimeout(() => results.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    try {
      const r = await fetch("/api/gifts", { method: "POST", headers: { "content-type": "application/json", ...(ownerKey ? { "x-owner-key": ownerKey } : {}) }, body: JSON.stringify({ who: q, budget: b, refine }) });
      const j = await r.json().catch(() => ({}));
      if (j.used) { setUsed(true); store.set("bfh-gift-used", "1"); }
      if (typeof j.refinesLeft === "number") { setTweaksLeft(j.refinesLeft); store.set("bfh-gift-tweaks", String(j.refinesLeft)); }
      if (j.gifts?.length) {
        setState({ status: "done", gifts: j.gifts, asked, base: q, error: "" });
        store.set("bfh-gift-guide", JSON.stringify({ asked, base: q, gifts: j.gifts }));
        if (!j.owner) { setUsed(true); store.set("bfh-gift-used", "1"); }
      } else if (j.used) {
        // Already used: keep showing their saved guide, with the note.
        setState(prev.gifts?.length ? { ...prev, status: "done", error: j.error } : { status: "done", gifts: [], asked, base: q, error: j.error });
      } else {
        setState({ status: "done", gifts: [], asked, base: q, error: j.error || "" });
      }
    } catch {
      setState({ status: "done", gifts: [], asked: q, error: "The gift finder hit a snag. Try again in a minute." });
    }
  }

  return (
    <>
    <nav className="topbar">
      <div className="tb-left">
        <Link href="/#deals">Deals</Link>
        <Link href="/gifts" aria-current="page">Gifts</Link>
      </div>
      <Link href="/" className="wordmark" aria-label="Black Friday Hunter home"><svg className="logo" viewBox="0 0 32 32" aria-hidden="true"><g transform="rotate(-24 16 16)"><path d="M11 6h14.5a3 3 0 0 1 3 3v14a3 3 0 0 1-3 3H11L3.5 16z" fill="#14b8a6" stroke="#0f766e" strokeWidth="1.6" strokeLinejoin="round" /><circle cx="10" cy="16" r="1.9" fill="#fff" stroke="#0f766e" strokeWidth="1.2" /><path d="M19.5 20.2s-4.3-2.6-4.3-5.3a2.2 2.2 0 0 1 4.3-.7 2.2 2.2 0 0 1 4.3.7c0 2.7-4.3 5.3-4.3 5.3z" fill="#fff" /></g></svg><b className="wm-text">BLACKFRIDAY<span>hunter</span></b></Link>
      <div className="tb-right">
        <button type="button" className="tb-wide" onClick={() => document.getElementById("who")?.focus()}>Find a gift</button>
        <button type="button" onClick={() => (listOpen ? setListOpen(false) : openList())} aria-expanded={listOpen} className="tb-list">My list{L.count ? ` (${L.count})` : ""}</button>
        <Link href="/about" className="tb-wide">About</Link>
      </div>
    </nav>
    <main className="wrap gifts-page">
      <header className="hero">
        <p className="eyebrow">Gift guide · Every price checked on the store’s own page{ownerKey ? " · Owner: unlimited guides" : ""}</p>
        <form className="search" onSubmit={(e) => { e.preventDefault(); find(); }}>
          <label htmlFor="who" className="sr-only">Who are you shopping for?</label>
          <input id="who" disabled={locked} value={who} onChange={(e) => setWho(e.target.value)} placeholder={locked ? "Your gift guide is below" : "Who are you shopping for?"} maxLength={160} autoComplete="off" />
          {who ? <button type="button" className="clear" aria-label="Clear" onClick={() => setWho("")}>×</button> : null}
        </form>
        <div className="budgets" role="radiogroup" aria-label="Budget">
          {BUDGETS.map((b) => (
            <button key={b.id} type="button" role="radio" aria-checked={budget === b.id} className={`chip${budget === b.id ? " on" : ""}`} onClick={() => { setBudget(b.id); if (state.asked) find(state.asked, b.id); }}>{b.label}</button>
          ))}
        </div>
        <div className="gift-go">
          <button type="button" className="find" disabled={locked || who.trim().length < 3 || state.status === "loading"} onClick={() => find()}>
            {state.status === "loading" ? <span className="dots">Shopping around</span> : locked ? "One guide per person for now" : "Find gifts"}
          </button>
          {state.status === "closed" && state.gifts.length ? <button type="button" className="mini reopen" onClick={() => { setState((s) => ({ ...s, status: "done" })); setTimeout(() => results.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50); }}>Show my gift guide</button> : null}
        </div>
        <div className="pills">
          {locked ? null : examples.map((x) => (<button key={x} type="button" className="pill" onClick={() => find(x)}>{x}</button>))}
        </div>
        {people.length ? (
          <nav className="for-nav" aria-label="Gift guide sections">
            {people.map((p) => (<a key={p.id} href={`#${p.id}`}><Icon d={p.icon} />{p.title.replace(/^For (the )?/, "")}</a>))}
          </nav>
        ) : null}
      </header>

      {ownerKey ? <AddGift ownerKey={ownerKey} people={people} /> : null}
      {shared ? <SharedList list={shared} onClose={closeShared} onSave={() => { L.add(shared.name, shared.gifts); closeShared(); openList(); }} /> : null}
      {listOpen ? <MyLists L={L} heart={heart} onClose={() => setListOpen(false)} /> : null}

      <section ref={results} className="gift-results" aria-live="polite">
        {state.status === "loading" ? (
          <p className="gift-status">Finding gifts for “{state.asked}” and checking each price on the store’s page. This takes about 20 seconds.</p>
        ) : null}
        {state.status === "done" ? (
          <>
            <div className="for-head">
              <button type="button" className="close-x" aria-label="Close this gift guide" title="Close" onClick={() => setState((s) => ({ ...s, status: "closed" }))}>×</button>
              <h2>Gifts for “{state.asked}”</h2>
              <p>{state.gifts.length ? `${state.gifts.length} ${state.gifts.length === 1 ? "gift" : "gifts"}, each with its product page and a checked price.` : state.error || "We couldn’t confirm a price on any product page for that one. Try describing them another way, or pick a different budget."}</p>
            </div>
            {state.gifts.length && state.error ? <p className="gift-status">{state.error}</p> : null}
            {state.gifts.length ? <div className="grid gift-grid">{state.gifts.map((g) => <Gift key={g.url} g={g} saved={L.isSaved(g.url)} onSave={heart} />)}</div> : null}
            {state.gifts.length && canTweak ? <Tweak onTweak={(t) => find(state.asked, budget, t)} left={ownerKey ? null : used ? tweaksLeft : null} busy={state.status === "loading"} /> : null}
          </>
        ) : null}
      </section>

      {people.map((p) => (
        <section key={p.id} id={p.id} className="for">
          <div className="for-head">
            <h2><Icon d={p.icon} />{p.title}</h2>
            <p>{p.blurb}</p>
            {locked ? null : <button type="button" className="mini more" onClick={() => find(p.title.replace(/^For /, ""))}>More ideas like this</button>}
          </div>
          {canTweak ? <Tweak onTweak={(t) => find(p.title.replace(/^For /, ""), budget, t)} left={ownerKey ? null : used ? tweaksLeft : null} busy={state.status === "loading"} label="Make it more" /> : null}
          <div className="grid gift-grid">{p.gifts.map((g) => <Gift key={g.url} g={g} saved={L.isSaved(g.url)} onSave={heart} />)}</div>
        </section>
      ))}
      {!people.length ? <p className="gift-status">The gift guide is being put together. Try the gift finder above.</p> : null}

      <footer className="foot">
        <p>We only list a gift when its link opens the product’s own page and the price is printed there{updated ? ` (guide checked ${fmtDay(updated)})` : ""}. Prices change fast during sales, so confirm at checkout. Some links may be affiliate links.</p>
        <Link href="/">Back to the deals</Link>
      </footer>
    </main>
    </>
  );
}
