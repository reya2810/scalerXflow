/**
 * Dukaan Dost — IndexedDB Storage for Offline Transaction Queue, Cached Snapshot, and Voice Replay Cache.
 */
(function (global) {
  'use strict';

  const DB_NAME = 'dukaan_dost_idb';
  const DB_VERSION = 1;
  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!global.indexedDB) {
        resolve(null);
        return;
      }
      const req = global.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function (ev) {
        const db = ev.target.result;
        if (!db.objectStoreNames.contains('pending_queue')) {
          db.createObjectStore('pending_queue', { keyPath: 'client_tx_id' });
        }
        if (!db.objectStoreNames.contains('snapshot')) {
          db.createObjectStore('snapshot', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('voice_history')) {
          db.createObjectStore('voice_history', { keyPath: 'id' });
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { resolve(null); };
    });
    return dbPromise;
  }

  async function putRecord(storeName, value) {
    const db = await openDb();
    if (!db) return false;
    return new Promise(function (resolve) {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value);
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { resolve(false); };
    });
  }

  async function getAll(storeName) {
    const db = await openDb();
    if (!db) return [];
    return new Promise(function (resolve) {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = function () { resolve(req.result || []); };
      req.onerror = function () { resolve([]); };
    });
  }

  async function getByKey(storeName, key) {
    const db = await openDb();
    if (!db) return null;
    return new Promise(function (resolve) {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = function () { resolve(req.result || null); };
      req.onerror = function () { resolve(null); };
    });
  }

  async function deleteByKey(storeName, key) {
    const db = await openDb();
    if (!db) return false;
    return new Promise(function (resolve) {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { resolve(false); };
    });
  }

  async function clearStore(storeName) {
    const db = await openDb();
    if (!db) return false;
    return new Promise(function (resolve) {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).clear();
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { resolve(false); };
    });
  }

  global.DukaanIDB = {
    queueTransaction: function (entry) {
      return putRecord('pending_queue', entry);
    },
    getPendingQueue: async function () {
      const list = await getAll('pending_queue');
      return list.sort(function (a, b) { return a.timestamp - b.timestamp; });
    },
    removePendingTransaction: function (clientTxId) {
      return deleteByKey('pending_queue', clientTxId);
    },
    saveSnapshot: function (data) {
      return putRecord('snapshot', { key: 'dashboard', data: data, updatedAt: Date.now() });
    },
    loadSnapshot: async function () {
      const rec = await getByKey('snapshot', 'dashboard');
      return rec ? rec.data : null;
    },
    saveVoiceEntry: async function (entry) {
      await putRecord('voice_history', entry);
      const all = await getAll('voice_history');
      if (all.length > 30) {
        all.sort(function (a, b) { return b.timestamp - a.timestamp; });
        for (let i = 30; i < all.length; i++) {
          await deleteByKey('voice_history', all[i].id);
        }
      }
      return entry;
    },
    getVoiceHistory: async function () {
      const list = await getAll('voice_history');
      return list.sort(function (a, b) { return b.timestamp - a.timestamp; });
    },
    clearVoiceCache: function () {
      return clearStore('voice_history');
    }
  };
})(window);
