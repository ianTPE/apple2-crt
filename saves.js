// Saved disk images in the browser (IndexedDB), keyed by the original disk's
// name, size and CRC-32 so re-inserting the same file finds its saved copy.
// Degrades cleanly to no-op when IndexedDB is unavailable.

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function diskKey(name, bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  const hex = ((c ^ 0xffffffff) >>> 0).toString(16).padStart(8, "0");
  return `${String(name || "disk").toLowerCase()}:${bytes.length}:${hex}`;
}

export const BLANK_SAVE_KEY = "blank-save-disk";

const DB_NAME = "apple2-crt-saves";
const STORE = "disks";

export function createSaveStore(idb = globalThis.indexedDB) {
  let dbPromise = null;
  function open() {
    if (!idb) return Promise.resolve(null);
    if (!dbPromise) {
      dbPromise = new Promise((resolve) => {
        try {
          const req = idb.open(DB_NAME, 1);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch { resolve(null); }
      });
    }
    return dbPromise;
  }
  async function run(mode, fn) {
    const db = await open();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => resolve(null);
      } catch { resolve(null); }
    });
  }
  return {
    async get(key) {
      const rec = await run("readonly", (s) => s.get(key));
      if (!rec?.bytes) return null;
      return { ...rec, bytes: rec.bytes instanceof Uint8Array ? rec.bytes : new Uint8Array(rec.bytes) };
    },
    async put(key, { name, bytes }) {
      await run("readwrite", (s) => s.put({ name, bytes: new Uint8Array(bytes), updatedAt: Date.now() }, key));
    },
    async remove(key) {
      await run("readwrite", (s) => s.delete(key));
    },
  };
}
