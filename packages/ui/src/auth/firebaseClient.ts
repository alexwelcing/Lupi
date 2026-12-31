import type { FirebaseApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  GithubAuthProvider,
  getAuth,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  type Auth,
} from 'firebase/auth';
import { bindFirebaseAuth } from './firebase';
import { firebaseApp } from './firebaseApp';

export { firebaseApp };

// Keep this boundary explicit. Re-exporting the SDK namespace pulls unused
// sign-in providers and device flows into the account download.
export {
  browserLocalPersistence,
  getRedirectResult,
  onIdTokenChanged,
  setPersistence,
  signInWithCustomToken,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from 'firebase/auth';

function createFirebaseAuth(app: FirebaseApp): Auth {
  try {
    return initializeAuth(app, {
      persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence],
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    return getAuth(app);
  }
}

export const firebaseAuth = firebaseApp ? bindFirebaseAuth(createFirebaseAuth(firebaseApp)) : null;
export const googleAuthProvider = firebaseAuth ? new GoogleAuthProvider() : null;
export const githubAuthProvider = firebaseAuth ? new GithubAuthProvider() : null;

googleAuthProvider?.setCustomParameters({ prompt: 'select_account' });
githubAuthProvider?.addScope('read:user');
