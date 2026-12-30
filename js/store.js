// Everything the app remembers lives in this phone's own browser storage.
// The name is its own, because a phone that has both Tsuzuki and this one keeps
// them on the same address, and two apps must not share one database.
const DB = 'tsuzuki-deepseek', STORES = ['chats', 'prompts', 'notes', 'settings'];
let dbp;
const open = () => (dbp ||= new Promise((ok, no) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => STORES.forEach((s) => r.result.createObjectStore(s));
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
}));
async function run(store, mode, fn) {
  const db = await open();
  return new Promise((ok, no) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => ok(req?.result);
    tx.onerror = tx.onabort = () => no(tx.error);
  });
}
export const get = (s, k) => run(s, 'readonly', (o) => o.get(k));
export const all = (s) => run(s, 'readonly', (o) => o.getAll());
// JSON round trip: takes a snapshot, so later edits can't change what is being saved.
export const put = (s, k, v) => { const copy = JSON.parse(JSON.stringify(v)); return run(s, 'readwrite', (o) => o.put(copy, k)); };
export const del = (s, k) => run(s, 'readwrite', (o) => o.delete(k));
/** Empties the app. Downloaded models and voices are not in here, so they stay. */
export const wipe = async () => { for (const s of STORES) await run(s, 'readwrite', (o) => o.clear()); };

export async function askToKeep() {
  try { return (await navigator.storage.persisted()) || (await navigator.storage.persist()); } catch { return false; }
}

/** A backup never holds a key of either service. The marker stays "tsuzuki", so a backup file moves between this app and Tsuzuki. */
export async function exportAll() {
  return { app: 'tsuzuki', version: 1, saved: new Date().toISOString(), chats: await all('chats'), prompts: await all('prompts'), notes: await all('notes') };
}
export async function importAll(data) {
  if (data?.app !== 'tsuzuki' || !Array.isArray(data.chats) || !Array.isArray(data.prompts)) throw new Error('That is not a Tsuzuki backup file.');
  const okChat = (c) => typeof c?.id === 'string' && Array.isArray(c.parts) && c.parts.length &&
    c.parts.every((p) => Array.isArray(p.messages) && Array.isArray(p.carry) && Array.isArray(p.quotes)) && ['phone', 'cloud'].includes(c.kind);
  // A chat from Tsuzuki carries no service of its own; it is an OpenRouter chat, and stays one.
  const chats = data.chats.filter(okChat).map((c) => (c.kind === 'cloud' && c.provider === 'deepseek' ? { ...c, provider: 'deepseek' } : { ...c, provider: undefined }));
  const prompts = data.prompts.filter((p) => typeof p?.id === 'string' && typeof p.text === 'string');
  for (const c of chats) await put('chats', c.id, c);
  // A note may go to a model service only when the file says so in so many words.
  const notes = (Array.isArray(data.notes) ? data.notes : []).filter((n) => typeof n?.id === 'string' && typeof n.text === 'string' && ['me', 'topic'].includes(n.layer))
    .map((n) => ({ ...n, topic: String(n.topic || ''), cloudOk: n.cloudOk === true && n.from !== 'phone' }));
  for (const p of prompts) await put('prompts', p.id, p);
  for (const n of notes) await put('notes', n.id, n);
  return { chats: chats.length, prompts: prompts.length, notes: notes.length };
}
