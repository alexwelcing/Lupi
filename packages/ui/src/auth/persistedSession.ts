import { firebaseOptions } from './firebase';

// Firebase browser persistence keys are hints only. Never deserialize user
// records here. Firebase itself restores and validates a session.
const userKey = `firebase:authUser:${firebaseOptions.apiKey}:[DEFAULT]`;
const redirectKey = `firebase:pendingRedirect:${firebaseOptions.apiKey}:[DEFAULT]`;
const dbName = 'firebaseLocalStorageDb';
const storeName = 'firebaseLocalStorage';

async function mayHaveSession(): Promise<boolean> {
  if (/(?:^|;\s*)lupi_viewer_auth=1(?:;|$)/.test(document.cookie)
    || userKey in localStorage || userKey in sessionStorage || redirectKey in sessionStorage) return true;

  // IndexedDB can outlive the 30-day cookie. Older builds created the DB
  // even for guests. Count the key only when the database already exists.
  if (!window.indexedDB) return false;
  if (!indexedDB.databases) return true;
  const databases = await indexedDB.databases();
  if (!databases.some(db => db.name === dbName)) return false;
  return new Promise<boolean>((resolve, reject) => {
    const open = indexedDB.open(dbName);
    open.onupgradeneeded = () => open.transaction?.abort(); // Deleted since enumeration.
    open.onerror = open.onblocked = () => reject();
    open.onsuccess = () => {
      const db = open.result;
      try {
        const count = db.transaction(storeName).objectStore(storeName).count(userKey);
        count.onsuccess = () => resolve(count.result > 0);
        count.onerror = () => reject();
      } catch (error) {
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}

export function watchForSession(restore: () => void) {
  let active = true;
  function onStorage(event: StorageEvent) {
    if (event.key === userKey && event.newValue) restore();
  }
  window.addEventListener('storage', onStorage);
  // Inconclusive or blocked storage falls back to the SDK.
  void mayHaveSession().catch(() => true).then(found => {
    if (found && active) restore();
  });
  return () => {
    active = false;
    window.removeEventListener('storage', onStorage);
  };
}
