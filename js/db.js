/* IndexedDB wrapper: profile, documents, calculation state, history */
const DB = (() => {
  const NAME = 'normativka', VER = 1;
  let db = null;

  function open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open(NAME, VER);
      r.onupgradeneeded = e => {
        const d = e.target.result;
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
      };
      r.onsuccess = e => { db = e.target.result; res(db); };
      r.onerror = () => rej(r.error);
    });
  }

  async function tx(mode, fn) {
    if (!db) await open();
    return new Promise((res, rej) => {
      const t = db.transaction('kv', mode);
      const store = t.objectStore('kv');
      const out = fn(store);
      t.oncomplete = () => res(out && out.result !== undefined ? out.result : out);
      t.onerror = () => rej(t.error);
    });
  }

  return {
    get: async k => {
      if (!db) await open();
      return new Promise((res, rej) => {
        const r = db.transaction('kv', 'readonly').objectStore('kv').get(k);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
    },
    set: async (k, v) => {
      if (!db) await open();
      return new Promise((res, rej) => {
        const r = db.transaction('kv', 'readwrite').objectStore('kv').put(v, k);
        r.onsuccess = () => res();
        r.onerror = () => rej(r.error);
      });
    },
    del: async k => {
      if (!db) await open();
      return new Promise((res, rej) => {
        const r = db.transaction('kv', 'readwrite').objectStore('kv').delete(k);
        r.onsuccess = () => res();
        r.onerror = () => rej(r.error);
      });
    },
    updateOrg: async org => {
      if (!db) await open();
      return new Promise((res, rej) => {
        const t = db.transaction('kv', 'readwrite');
        const store = t.objectStore('kv');
        let updated;
        const r = store.get('organizations');
        r.onsuccess = () => {
          updated = r.result || [];
          const index = updated.findIndex(o => o.id === org.id);
          if (index >= 0) updated[index] = org;
          else updated.push(org);
          store.put(updated, 'organizations');
        };
        t.oncomplete = () => res(updated);
        t.onerror = () => rej(t.error);
      });
    },
    reorderOrgs: async orderedIds => {
      if (!db) await open();
      return new Promise((res, rej) => {
        const t = db.transaction('kv', 'readwrite');
        const store = t.objectStore('kv');
        let updated = [];
        const r = store.get('organizations');
        r.onsuccess = () => {
          const current = r.result || [];
          const positions = new Map(orderedIds.map((id, index) => [id, index]));
          updated = current.map(org => ({ ...org, order: positions.has(org.id) ? positions.get(org.id) : Number.MAX_SAFE_INTEGER }));
          updated.sort((a, b) => a.order - b.order || String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
          updated.forEach((org, index) => { org.order = index; });
          store.put(updated, 'organizations');
        };
        t.oncomplete = () => res(updated);
        t.onerror = () => rej(t.error);
      });
    },
    addHistory: async record => {
      if (!db) await open();
      return new Promise((res, rej) => {
        const t = db.transaction('kv', 'readwrite');
        const store = t.objectStore('kv');
        let updated;
        const r = store.get('history');
        r.onsuccess = () => {
          updated = r.result || [];
          if (!updated.some(h => h.id === record.id)) updated.unshift(record);
          store.put(updated, 'history');
        };
        t.oncomplete = () => res(updated);
        t.onerror = () => rej(t.error);
      });
    },
    deleteOrg: async id => {
      if (!db) await open();
      return new Promise((res, rej) => {
        const t = db.transaction('kv', 'readwrite');
        const store = t.objectStore('kv');
        let organizations = [];
        let history = [];
        store.get('organizations').onsuccess = e => {
          organizations = (e.target.result || []).filter(org => org.id !== id);
          store.put(organizations, 'organizations');
        };
        store.get('history').onsuccess = e => {
          history = (e.target.result || []).filter(record => record.orgId !== id);
          store.put(history, 'history');
        };
        t.oncomplete = () => res({ organizations, history });
        t.onerror = () => rej(t.error);
      });
    }
  };
})();
