/**
 * ST-TokenLens · Unified IndexedDB Storage Layer
 * Moves all persistent data (per-message prompt snapshots + UI/cat preferences)
 * out of localStorage into IndexedDB (`STTokenLensDB`), automatically migrating
 * and deleting legacy localStorage keys so TokenLens uses 0 bytes of localStorage.
 */

const DB_NAME = 'STTokenLensDB';
const DB_VERSION = 1;
const STORE_SNAPSHOTS = 'snapshots';
const STORE_PREFS = 'prefs';

const LEGACY_SNAPSHOT_KEY = 'st_tokenlens_snapshots_v1';
const LEGACY_PREF_KEYS = [
  'st_tokenlens_geom_v1',
  'st-tokenlens.cat-pose.v1',
  'st-tokenlens.img-style.v1',
  'st-tokenlens.active-slot.v1',
  'st-tokenlens.still.v1',
];

let dbPromise = null;
const prefCache = new Map();
let prefsHydrated = false;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      return reject(new Error('IndexedDB is unavailable'));
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SNAPSHOTS)) {
        db.createObjectStore(STORE_SNAPSHOTS, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_PREFS)) {
        db.createObjectStore(STORE_PREFS, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open STTokenLensDB'));
  });
  return dbPromise;
}

function txPut(storeName, record) {
  return openDB().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(record);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  })).catch(() => false);
}

function txDelete(storeName, key) {
  return openDB().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  })).catch(() => false);
}

function txClear(storeName) {
  return openDB().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).clear();
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  })).catch(() => false);
}

function txGetAll(storeName) {
  return openDB().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
    req.onerror = () => reject(req.error);
  })).catch(() => []);
}

/**
 * Hydrate all preferences from IndexedDB and migrate any legacy localStorage pref keys.
 */
export async function loadAllPrefs() {
  if (prefsHydrated) return prefCache;
  const rows = await txGetAll(STORE_PREFS);
  for (const row of rows) {
    if (row?.key !== undefined) {
      prefCache.set(row.key, row.value);
    }
  }

  // One-time migration from legacy localStorage keys
  for (const key of LEGACY_PREF_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null) {
        if (!prefCache.has(key)) {
          let val = raw;
          if (key === 'st_tokenlens_geom_v1') {
            try { val = JSON.parse(raw); } catch { /* keep raw */ }
          }
          prefCache.set(key, val);
          await txPut(STORE_PREFS, { key, value: val });
        }
        localStorage.removeItem(key);
      }
    } catch { /* ignore */ }
  }

  prefsHydrated = true;
  return prefCache;
}

export function getPref(key, fallback = null) {
  return prefCache.has(key) ? prefCache.get(key) : fallback;
}

export function setPref(key, value) {
  prefCache.set(key, value);
  void txPut(STORE_PREFS, { key, value });
}

export function removePref(key) {
  prefCache.delete(key);
  void txDelete(STORE_PREFS, key);
}

/**
 * Load all snapshots from IndexedDB (migrating and deleting legacy localStorage snapshots once).
 * @param {number} maxCount
 * @returns {Promise<Map<string, object>>}
 */
export async function loadAllSnapshots(maxCount = 80) {
  const map = new Map();
  const rows = await txGetAll(STORE_SNAPSHOTS);
  rows.sort((a, b) => (a.savedAt || 0) - (b.savedAt || 0));
  for (const row of rows) {
    if (row?.key && row.value) {
      map.set(row.key, row.value);
    }
  }

  // One-time migration from legacy localStorage snapshot blob
  try {
    const raw = localStorage.getItem(LEGACY_SNAPSHOT_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr) && arr.length) {
        const db = await openDB();
        await new Promise((resolve, reject) => {
          const tx = db.transaction(STORE_SNAPSHOTS, 'readwrite');
          const store = tx.objectStore(STORE_SNAPSHOTS);
          const now = Date.now();
          arr.forEach(([k, v], idx) => {
            if (k && v && !map.has(k)) {
              map.set(k, v);
              store.put({ key: k, value: v, savedAt: v.capturedAt || (now - (arr.length - idx) * 1000) });
            }
          });
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      }
      localStorage.removeItem(LEGACY_SNAPSHOT_KEY);
    }
  } catch { /* ignore migration errors */ }

  // Trim if over maxCount
  if (map.size > maxCount) {
    const keysToDrop = [...map.keys()].slice(0, map.size - maxCount);
    for (const k of keysToDrop) {
      map.delete(k);
      void txDelete(STORE_SNAPSHOTS, k);
    }
  }
  return map;
}

/**
 * Persist a single snapshot record into IndexedDB and trim oldest if above maxCount.
 */
export async function saveSnapshotRecord(key, value, mapRef, maxCount = 80) {
  const savedAt = value?.capturedAt || Date.now();
  await txPut(STORE_SNAPSHOTS, { key, value, savedAt });
  if (mapRef && mapRef.size > maxCount) {
    const keysToDrop = [...mapRef.keys()].slice(0, mapRef.size - maxCount);
    for (const k of keysToDrop) {
      mapRef.delete(k);
      void txDelete(STORE_SNAPSHOTS, k);
    }
  }
}

/**
 * Clear all snapshots from IndexedDB (and clean up any legacy localStorage key).
 */
export async function clearAllSnapshotRecords() {
  try { localStorage.removeItem(LEGACY_SNAPSHOT_KEY); } catch { /* ignore */ }
  await txClear(STORE_SNAPSHOTS);
}

// Expose bridge for standalone modules (e.g., catFigurine.js)
globalThis.STTokenLensStorage = {
  getPref,
  setPref,
  removePref,
  loadAllPrefs,
};
