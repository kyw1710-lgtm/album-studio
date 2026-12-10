// 녹음·커버처럼 큰 데이터는 IndexedDB에 저장한다 (localStorage는 용량이 작음)
const DB_NAME = 'album-studio';
let dbp = null;

function open() {
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('audio')) d.createObjectStore('audio');
        if (!d.objectStoreNames.contains('files')) d.createObjectStore('files');
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  return dbp;
}

async function run(store, mode, fn) {
  const d = await open();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => res(req ? req.result : undefined);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}

export const db = {
  get: (store, key) => run(store, 'readonly', s => s.get(key)),
  put: (store, key, val) => run(store, 'readwrite', s => s.put(val, key)),
  del: (store, key) => run(store, 'readwrite', s => s.delete(key)),
  keys: store => run(store, 'readonly', s => s.getAllKeys()),
};

export async function requestPersist() {
  try { if (navigator.storage?.persist) await navigator.storage.persist(); } catch { /* 무시 */ }
}

// 어떤 곡에서도 안 쓰는 녹음 파일 지우기 (앱 시작할 때)
export async function cleanupAudio(usedIds) {
  try {
    const keys = await db.keys('audio');
    for (const k of keys) {
      const id = String(k).split(':')[1];
      if (id && !usedIds.has(id)) await db.del('audio', k);
    }
  } catch { /* 무시 */ }
}
