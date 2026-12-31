import type { FirebaseOptions } from 'firebase/app';
import type { Auth } from 'firebase/auth';

const env = import.meta.env;

export const firebaseOptions: FirebaseOptions = {
  apiKey: env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
  projectId: env.VITE_FIREBASE_PROJECT_ID as string | undefined,
  appId: env.VITE_FIREBASE_APP_ID as string | undefined,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined,
  measurementId: env.VITE_FIREBASE_MEASUREMENT_ID as string | undefined,
};

const requiredFirebaseEnv = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_APP_ID',
] as const;

const firebaseMissingKeys = requiredFirebaseEnv.filter((key) => !env[key]);
export const firebaseConfigured = firebaseMissingKeys.length === 0;

// Search providers can check a live session synchronously without loading
// Firebase just to list available sources.
export let firebaseAuth: Auth | null = null;
export function bindFirebaseAuth(auth: Auth) {
  firebaseAuth = auth;
  return auth;
}
