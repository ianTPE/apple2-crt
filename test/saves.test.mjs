import { test } from "node:test";
import assert from "node:assert/strict";
import { diskKey, createSaveStore } from "../saves.js";

// Requests succeed in a microtask; the transaction completes after its
// request, or aborts when `failWrites` and the request is a write.
function mockIndexedDB({ failWrites = false } = {}) {
  const data = new Map();
  const makeReq = (fn, tx) => {
    const req = { result: undefined, onsuccess: null, onerror: null, onupgradeneeded: null };
    queueMicrotask(() => {
      try { req.result = fn(req); req.onsuccess?.(); queueMicrotask(() => tx?.oncomplete?.()); }
      catch (e) { req.error = e; req.onerror?.(); queueMicrotask(() => tx?.onabort?.()); }
    });
    return req;
  };
  return {
    open() {
      const db = {
        objectStoreNames: { contains: () => true },
        createObjectStore: () => {},
        transaction: () => {
          const tx = { oncomplete: null, onerror: null, onabort: null };
          const write = (f) => () => { if (failWrites) throw new Error("QuotaExceededError"); return f(); };
          tx.objectStore = () => ({
            get: (k) => makeReq(() => data.get(k), tx),
            put: (v, k) => makeReq(write(() => { data.set(k, v); }), tx),
            delete: (k) => makeReq(write(() => { data.delete(k); }), tx),
          });
          return tx;
        },
      };
      return makeReq((req) => { req.result = db; req.onupgradeneeded?.(); return db; });
    },
  };
}

test("diskKey hashes name, length and content consistently", () => {
  const a = new Uint8Array([1, 2, 3, 4]);
  const b = new Uint8Array([1, 2, 3, 5]);
  assert.equal(diskKey("Zork.WOZ", a), diskKey("zork.woz", new Uint8Array(a)));
  assert.notEqual(diskKey("zork.woz", a), diskKey("zork.woz", b));
  assert.notEqual(diskKey("a.woz", a), diskKey("b.woz", a));
});

test("createSaveStore persists, reads and removes saved WOZ bytes", async () => {
  const store = createSaveStore(mockIndexedDB());
  const key = diskKey("zork.woz", new Uint8Array([10, 20, 30]));
  assert.equal(await store.get(key), null);
  assert.equal(await store.put(key, { name: "zork.woz", bytes: new Uint8Array([0x57, 0x4f, 0x5a, 0x32]) }), true);
  const got = await store.get(key);
  assert.equal(got.name, "zork.woz");
  assert.deepEqual([...got.bytes], [0x57, 0x4f, 0x5a, 0x32]);
  await store.remove(key);
  assert.equal(await store.get(key), null);
});

test("createSaveStore degrades cleanly without IndexedDB", async () => {
  const store = createSaveStore(null);
  assert.equal(await store.put("k", { name: "x", bytes: new Uint8Array([1]) }), false);
  assert.equal(await store.get("k"), null);
});

test("createSaveStore says a save failed when the transaction aborts (storage full)", async () => {
  const store = createSaveStore(mockIndexedDB({ failWrites: true }));
  assert.equal(await store.put("k", { name: "x", bytes: new Uint8Array([1]) }), false);
  assert.equal(await store.get("k"), null);
});
