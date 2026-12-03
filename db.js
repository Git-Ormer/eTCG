/* 极简 IndexedDB 封装：卡牌 / 卡背 / 套牌 / 设置 */
(function (global) {
  const NAME = 'ecards';
  const VER = 1;
  const STORES = ['cards', 'backs', 'decks', 'settings'];
  let dbp = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const s of STORES) {
          if (!db.objectStoreNames.contains(s)) {
            db.createObjectStore(s, { keyPath: s === 'settings' ? 'key' : 'id' });
          }
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbp;
  }

  function tx(store, mode, fn) {
    return open().then((db) => new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const os = t.objectStore(store);
      let out;
      try { out = fn(os); } catch (e) { reject(e); return; }
      t.oncomplete = () => resolve(out && out.result !== undefined ? out.result : out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    }));
  }

  const api = {
    all(store) {
      return tx(store, 'readonly', (os) => os.getAll());
    },
    get(store, key) {
      return tx(store, 'readonly', (os) => os.get(key));
    },
    put(store, value) {
      return tx(store, 'readwrite', (os) => { os.put(value); return value; });
    },
    del(store, key) {
      return tx(store, 'readwrite', (os) => { os.delete(key); });
    },
    clear(store) {
      return tx(store, 'readwrite', (os) => { os.clear(); });
    },
    settings() {
      return api.all('settings').then((rows) => {
        const out = {};
        for (const r of rows) out[r.key] = r.value;
        return out;
      });
    },
    setSetting(key, value) {
      return api.put('settings', { key, value });
    },
  };

  global.DB = api;
})(window);
