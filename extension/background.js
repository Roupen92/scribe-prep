import { extractIdentity, mergeIdentity, deidentify, restore, emptyIdentity } from "./deid.js";
import { decide, newCode } from "./patients.js";
import * as store from "./store.js";

export const KEEP_DAYS = 14;
const DAY = 86400000;
const session = chrome.storage.session;      // memory only: nothing about patients is written to disk

store.wipeDisk().catch(() => notice("Old saved captures could not be deleted. Remove and re-add the extension to clear them."));

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

// Old patients are deleted every hour, whether or not the panel is ever opened again.
chrome.alarms.create("purge", { periodInMinutes: 60, delayInMinutes: 1 });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === "purge") purgeOld().then(changed); });
chrome.runtime.onStartup.addListener(() => { purgeOld().then(changed); });

// ---------------------------------------------------------------- capture
async function startCapture() {
  if (!(await chrome.offscreen.hasDocument())) {
    await chrome.offscreen.createDocument({ url: "offscreen.html", reasons: ["CLIPBOARD", "WORKERS"],
      justification: "Read copied chart text and screenshots, and read screenshots' text on this computer" });
  }
  await session.set({ capturing: true });
}

async function stopCapture() {
  if (await chrome.offscreen.hasDocument()) await chrome.offscreen.closeDocument();
  await session.set({ capturing: false, reading: 0 });
}

// One capture at a time, in order, so two quick copies never race for the same patient record.
let queue = Promise.resolve();
const enqueue = (fn) => (queue = queue.then(fn).catch(async () => {
  await notice("That capture could not be kept (too large for memory). Delete old patients and copy it again.");
  changed();
}));

async function addCapture({ kind, text }) {
  if (!text || !text.trim()) {
    if (kind === "image") await notice("No text found in that screenshot.");
    return;
  }
  await purgeOld();                          // an expired patient must not come back to life
  const patients = await store.all();
  const { current = "" } = await session.get("current");
  const clipId = extractIdentity(text);
  const d = decide(patients, current, clipId);
  let p = patients.find((x) => x.code === d.code);
  if (d.action === "new") {
    p = { code: newCode(new Set(patients.map((x) => x.code))), identity: emptyIdentity(), items: [], createdAt: Date.now() };
    if (d.reason) await notice(`New patient ${p.code} started (${d.reason}).`);
  } else if (d.action === "switch") {
    await notice(`Back to ${p.code} (${d.reason || "matches an earlier patient"}).`);
  }
  p.identity = mergeIdentity(p.identity, clipId);
  // Only cleaned text is kept. Earlier captures are cleaned again, so a name learned now leaves them too.
  p.items = p.items.map((i) => ({ ...i, text: deidentify(i.text, p.identity).text }));
  p.items.push({ id: crypto.randomUUID(), kind, text: deidentify(text, p.identity).text, identity: clipId, at: Date.now() });
  p.updatedAt = Date.now();
  await store.put(p);
  await session.set({ current: p.code });
  changed();
}

async function notice(text) { await session.set({ notice: text }); }
function changed() { chrome.runtime.sendMessage({ type: "changed" }).catch(() => {}); }

// ---------------------------------------------------------------- view
const sourceOf = (p) => p.items.map((i) => i.text.trim()).join("\n\n");
const nameOf = (id) => {
  const n = id.names[0];
  return n ? [n.first, n.middle, n.last].filter(Boolean).join(" ") : "";
};

async function purgeOld() {
  const cutoff = Date.now() - KEEP_DAYS * DAY;
  for (const p of await store.all()) if ((p.updatedAt || p.createdAt) < cutoff) await store.del(p.code);
}

async function state() {
  await purgeOld();
  const patients = (await store.all()).sort((a, b) => b.updatedAt - a.updatedAt);
  const { current = "" } = await session.get("current");
  const { capturing = false, notice: note = "", reading = 0 } = await session.get(["capturing", "notice", "reading"]);
  const p = patients.find((x) => x.code === current);
  let detail = null;
  if (p) {
    const id = p.identity;
    const out = deidentify(sourceOf(p), id, { code: p.code });
    detail = {
      code: p.code, name: nameOf(id), dob: id.dob, text: out.text, counts: out.counts,
      found: [
        ...id.names.map((n) => ({ kind: "Name", value: [n.first, n.middle, n.last].filter(Boolean).join(" ") })),
        ...(id.dob ? [{ kind: "Date of birth", value: id.dob }] : []),
        ...id.phn.map((v) => ({ kind: "PHN", value: v })), ...id.mrn.map((v) => ({ kind: "MRN", value: v })),
        ...id.phones.map((v) => ({ kind: "Phone", value: v })), ...id.emails.map((v) => ({ kind: "Email", value: v })),
        ...id.addresses.map((v) => ({ kind: "Address", value: v })),
        ...id.extra.map((v) => ({ kind: "Hidden by you", value: v, removable: true })),
        ...id.ignored.map((v) => ({ kind: "Kept by you", value: v, removable: true })),
      ],
      items: p.items.map((i, n) => ({ id: i.id, kind: i.kind, n: n + 1, preview: deidentify(i.text, id).text.slice(0, 140) })),
    };
  }
  return {
    capturing, notice: note, reading, keepDays: KEEP_DAYS, current: detail,
    patients: patients.map((x) => ({ code: x.code, name: nameOf(x.identity), count: x.items.length, updatedAt: x.updatedAt })),
  };
}

async function update(code, fn) {
  const p = (await store.all()).find((x) => x.code === code);
  if (!p) return;
  fn(p);
  await store.put(p);
  changed();
}

// ---------------------------------------------------------------- messages
const handlers = {
  "get-state": () => state(),
  start: async () => { await startCapture(); changed(); },
  stop: async () => { await stopCapture(); changed(); },
  "new-patient": async () => { await session.set({ current: "" }); await notice(""); changed(); },
  "select-patient": async ({ code }) => { await session.set({ current: code }); await notice(""); changed(); },
  "delete-patient": async ({ code }) => {
    await store.del(code);
    const { current } = await session.get("current");
    if (current === code) await session.set({ current: "" });
    changed();
  },
  // Identifiers are rebuilt from the captures that are left, so a removed capture's IDs are forgotten.
  "delete-item": ({ code, id }) => update(code, (p) => {
    p.items = p.items.filter((i) => i.id !== id);
    const { extra, ignored } = p.identity;
    p.identity = p.items.reduce((acc, i) => mergeIdentity(acc, i.identity || emptyIdentity()), emptyIdentity());
    Object.assign(p.identity, { extra, ignored });
  }),
  "hide-text": ({ code, text }) => update(code, (p) => {
    const t = text.trim();
    if (!t) return;
    p.identity.ignored = p.identity.ignored.filter((x) => x.toLowerCase() !== t.toLowerCase());
    p.identity.extra = [...new Set([...p.identity.extra, t])];
  }),
  "keep-text": ({ code, texts }) => update(code, (p) => {
    for (const text of texts) {
      p.identity.extra = p.identity.extra.filter((x) => x !== text);
      if (!p.identity.ignored.includes(text)) p.identity.ignored.push(text);
    }
  }),
  "unkeep-text": ({ code, text }) => update(code, (p) => { p.identity.ignored = p.identity.ignored.filter((x) => x !== text); }),
  "unhide-text": ({ code, text }) => update(code, (p) => { p.identity.extra = p.identity.extra.filter((x) => x !== text); }),
  restore: async ({ code, note }) => {
    const p = (await store.all()).find((x) => x.code === code);
    return p ? restore(note, p.identity) : note;
  },
  // Our own copy must not come back in as a capture.
  "ignore-next": async ({ text }) => {
    if (await chrome.offscreen.hasDocument()) await chrome.runtime.sendMessage({ target: "offscreen", type: "ignore", text });
  },
  // From the offscreen page.
  "clip-reading": async ({ delta }) => {
    const { reading = 0 } = await session.get("reading");
    await session.set({ reading: Math.max(0, reading + delta) });
    changed();
  },
  // Capture state is checked when the clip's turn in the queue comes, so nothing lands after Stop.
  clip: (msg) => {
    enqueue(async () => { if ((await session.get("capturing")).capturing) await addCapture(msg); });
  },
};

const FROM_OFFSCREEN = new Set(["clip", "clip-reading"]);

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.target === "offscreen" || !handlers[msg.type] || sender.id !== chrome.runtime.id) return false;
  // Only our clipboard reader may add captures, and only while capture is on.
  if (FROM_OFFSCREEN.has(msg.type)) {
    if (sender.url !== chrome.runtime.getURL("offscreen.html")) return false;
    handlers[msg.type](msg);
    return false;
  }
  Promise.resolve(handlers[msg.type](msg)).then(reply, (e) => reply({ error: String(e?.message || e) }));
  return true;
});

// Test hook: lets the browser tests add a capture without touching the real clipboard.
globalThis.__scribePrepTest = {
  add: (kind, text) => enqueue(() => addCapture({ kind, text })),
  clip: (text) => { handlers.clip({ kind: "text", text }); return queue; },
  age: async (days) => { for (const p of await store.all()) { p.updatedAt = Date.now() - days * DAY; await store.put(p); } },
  alarm: (name) => { if (name === "purge") return purgeOld().then(changed); },
};
