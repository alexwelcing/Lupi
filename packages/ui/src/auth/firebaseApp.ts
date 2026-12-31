import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { firebaseConfigured, firebaseOptions } from './firebase';

export const firebaseApp: FirebaseApp | null = firebaseConfigured
  ? getApps().length > 0
    ? getApp()
    : initializeApp(firebaseOptions)
  : null;
