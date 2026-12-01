// services/careRouteDb.js
export const DATABASE_NAME = 'CareRoute';
export const DATABASE_VERSION = 1;

export const STORES = {
  PATIENTS: 'patients',
  PENDING_SYNC: 'pending_sync',
  CHAT_MESSAGES: 'chat_messages',
  CONVERSATIONS: 'conversations',
  AI_CHAT_HISTORY: 'ai_chat_history',
  SESSION_PROFILES: 'session_profiles',
  APP_CACHE: 'app_cache'
};

const LEGACY_DB_NAME = 'careroute-patient-records';
let migrationPromise = null;

export const dispatchSyncUpdated = () => {
  window.dispatchEvent(new CustomEvent('patient-records-updated'));
  window.dispatchEvent(new CustomEvent('careroute-sync-updated'));
};

export const createHexId = () => {
  const bytes = new Uint8Array(12);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
};

export const createOperationId = (prefix = 'op') => `${prefix}_${createHexId()}`;

export const decodeSession = (token) => {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(window.atob(payload));
    return claims?.id ? { id: String(claims.id), role: claims.role } : null;
  } catch (error) {
    return null;
  }
};

export const currentSession = (token) => {
  let activeToken = token;
  if (!activeToken) {
    try {
      activeToken = window.localStorage.getItem('careroute_token');
    } catch (error) {
      activeToken = null;
    }
  }
  return activeToken ? decodeSession(activeToken) : null;
};

export const networkUnavailable = (error) =>
  !navigator.onLine ||
  error instanceof TypeError ||
  error?.name === 'AbortError' ||
  error?.name === 'TimeoutError';

function initStores(database) {
  if (!database.objectStoreNames.contains(STORES.PATIENTS)) {
    database.createObjectStore(STORES.PATIENTS, { keyPath: 'id' });
  }
  if (!database.objectStoreNames.contains(STORES.PENDING_SYNC)) {
    const syncStore = database.createObjectStore(STORES.PENDING_SYNC, { keyPath: 'id' });
    syncStore.createIndex('by_entityType', 'entityType', { unique: false });
    syncStore.createIndex('by_status', 'status', { unique: false });
  }
  if (!database.objectStoreNames.contains(STORES.CHAT_MESSAGES)) {
    const chatStore = database.createObjectStore(STORES.CHAT_MESSAGES, { keyPath: 'id' });
    chatStore.createIndex('by_conversation', 'conversationId', { unique: false });
  }
  if (!database.objectStoreNames.contains(STORES.CONVERSATIONS)) {
    database.createObjectStore(STORES.CONVERSATIONS, { keyPath: 'conversationId' });
  }
  if (!database.objectStoreNames.contains(STORES.AI_CHAT_HISTORY)) {
    database.createObjectStore(STORES.AI_CHAT_HISTORY, { keyPath: 'id' });
  }
  if (!database.objectStoreNames.contains(STORES.SESSION_PROFILES)) {
    database.createObjectStore(STORES.SESSION_PROFILES, { keyPath: 'id' });
  }
  if (!database.objectStoreNames.contains(STORES.APP_CACHE)) {
    database.createObjectStore(STORES.APP_CACHE, { keyPath: 'key' });
  }
}

const openRawDatabase = () =>
  new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB is not supported by this browser.'));
      return;
    }
    const request = window.indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      initStores(request.result);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open CareRoute offline database.'));
  });

async function migrateLegacyDatabaseIfPresent() {
  try {
    if (!window.indexedDB?.databases) return;
    const dbs = await window.indexedDB.databases();
    if (!dbs.some(db => db.name === LEGACY_DB_NAME)) return;

    const targetDb = await openRawDatabase();
    const migratedFlag = await new Promise((resolve) => {
      const tx = targetDb.transaction(STORES.APP_CACHE, 'readonly');
      const req = tx.objectStore(STORES.APP_CACHE).get('legacy_migrated_v1');
      req.onsuccess = () => resolve(Boolean(req.result?.value));
      req.onerror = () => resolve(false);
    });
    if (migratedFlag) {
      targetDb.close();
      return;
    }

    const legacyDb = await new Promise((resolve) => {
      const req = window.indexedDB.open(LEGACY_DB_NAME, 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
    if (!legacyDb) {
      targetDb.close();
      return;
    }

    const readAll = (db, storeName) =>
      new Promise((resolve) => {
        if (!db.objectStoreNames.contains(storeName)) return resolve([]);
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => resolve([]);
      });

    const [legacyPatients, legacyMutations] = await Promise.all([
      readAll(legacyDb, 'patients'),
      readAll(legacyDb, 'mutations')
    ]);
    legacyDb.close();

    await new Promise((resolve) => {
      const tx = targetDb.transaction([STORES.PATIENTS, STORES.PENDING_SYNC, STORES.APP_CACHE], 'readwrite');
      const patientsStore = tx.objectStore(STORES.PATIENTS);
      const pendingStore = tx.objectStore(STORES.PENDING_SYNC);
      legacyPatients.forEach(item => patientsStore.put(item));
      legacyMutations.forEach(item =>
        pendingStore.put({
          ...item,
          operationId: item.operationId || createOperationId('op'),
          entityType: item.entityType || 'patient',
          status: item.failed ? 'failed' : 'pending'
        })
      );
      tx.objectStore(STORES.APP_CACHE).put({
        key: 'legacy_migrated_v1',
        value: true,
        migratedAt: Date.now()
      });
      tx.oncomplete = resolve;
      tx.onerror = resolve;
    });
    targetDb.close();
  } catch (err) {
    console.warn('Legacy offline store migration skipped:', err.message);
  }
}

export const openDatabase = async () => {
  if (!migrationPromise) {
    migrationPromise = migrateLegacyDatabaseIfPresent();
  }
  await migrationPromise;
  return openRawDatabase();
};

export const withStore = async (storeName, mode, action) => {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, mode);
    const store = transaction.objectStore(storeName);
    let request;

    try {
      request = action(store);
    } catch (error) {
      database.close();
      reject(error);
      return;
    }

    transaction.oncomplete = () => {
      database.close();
      resolve(request?.result);
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error || new Error('CareRoute offline database operation failed.'));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error || new Error('CareRoute offline database operation was cancelled.'));
    };
  });
};

export const withStores = async (storeNames, action) => {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeNames, 'readwrite');
    const stores = Object.fromEntries(storeNames.map(name => [name, transaction.objectStore(name)]));
    try {
      action(stores);
    } catch (error) {
      database.close();
      reject(error);
      return;
    }
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error || new Error('CareRoute offline database operation failed.'));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error || new Error('CareRoute offline database operation was cancelled.'));
    };
  });
};