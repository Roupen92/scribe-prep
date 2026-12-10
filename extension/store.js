// Patients live in chrome.storage.session: held in memory only, never written to disk, and gone when
// Chrome closes (Roupen 2026-12-09: "I don't want any information to be saved on the device").
const S = chrome.storage.session;

async function map() { return (await S.get("patients")).patients || {}; }

export async function all() { return Object.values(await map()); }
export async function put(p) { const m = await map(); m[p.code] = p; await S.set({ patients: m }); }
export async function del(code) { const m = await map(); delete m[code]; await S.set({ patients: m }); }

// Versions before 2026-12-09 kept patients on disk (IndexedDB) and the open patient in storage.local.
export async function wipeDisk() {
  await new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase("scribe-prep");
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => {};        // finishes by itself once nothing holds the database open
  });
  await chrome.storage.local.clear();
}
