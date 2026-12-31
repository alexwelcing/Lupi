/**
 * Import this module dynamically only for a database operation. Account
 * recovery and ordinary molecule viewing do not need the Firestore client.
 * The module cache shares one instance across saved views and the library.
 */
import type { FirebaseApp } from 'firebase/app';
import { getFirestore, initializeFirestore, type Firestore } from 'firebase/firestore';
import { firebaseApp } from './firebaseClient';

export {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';

function createFirestore(app: FirebaseApp): Firestore {
  try {
    return initializeFirestore(app, { experimentalAutoDetectLongPolling: true });
  } catch {
    return getFirestore(app);
  }
}

if (!firebaseApp) throw new Error('Firebase database is not configured.');
export const firebaseDb = createFirestore(firebaseApp);
