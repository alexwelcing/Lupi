import type { FirebaseOptions } from 'firebase/app';
import type { Auth } from 'firebase/auth';

export const firebaseOptions: FirebaseOptions = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
};

export const firebaseConfigured = Boolean(
  firebaseOptions.apiKey && firebaseOptions.authDomain && firebaseOptions.projectId && firebaseOptions.appId,
);

// Search providers can check a live session synchronously without loading
// Firebase just to list available sources.
export let firebaseAuth: Auth | null = null;
export function bindFirebaseAuth(auth: Auth) {
  firebaseAuth = auth;
  return auth;
}
