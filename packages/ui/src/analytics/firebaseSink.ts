/**
 * Optional Firebase Analytics sink.
 *
 * The default deployment deliberately does not load the Google Analytics
 * client: no consent banner, no Firebase Analytics data. A deploy can opt in
 * only after there is a valid consent/legal basis by setting:
 *
 *   VITE_FIREBASE_ANALYTICS_ENABLED=true
 *   VITE_FIREBASE_ANALYTICS_CONSENT=granted
 */
import { firebaseConfigured } from '../auth/firebase';
import type { AnalyticsEvent, AnalyticsProps } from './events';

type FirebaseAnalytics = import('firebase/analytics').Analytics;

let analyticsPromise: Promise<FirebaseAnalytics | null> | null = null;

function firebaseAnalyticsAllowed(): boolean {
  // Only name the flags this sink consumes. Dynamic environment lookups
  // embed unrelated build metadata in the shared analytics bundle.
  const enabled = import.meta.env.VITE_FIREBASE_ANALYTICS_ENABLED?.trim().toLowerCase();
  return firebaseConfigured &&
    !!import.meta.env.VITE_FIREBASE_MEASUREMENT_ID?.trim() &&
    (enabled === '1' || enabled === 'true' || enabled === 'yes' || enabled === 'on') &&
    import.meta.env.VITE_FIREBASE_ANALYTICS_CONSENT?.trim().toLowerCase() === 'granted';
}

async function getFirebaseAnalytics(): Promise<FirebaseAnalytics | null> {
  if (!firebaseAnalyticsAllowed()) return null;
  if (!analyticsPromise) {
    analyticsPromise = Promise.all([import('firebase/analytics'), import('../auth/firebaseApp')])
      .then(async ([mod, { firebaseApp: app }]) => {
        if (!app || !(await mod.isSupported())) return null;
        const analytics = mod.initializeAnalytics(app, {
          config: { send_page_view: false },
        });
        mod.setConsent({
          analytics_storage: 'granted',
          ad_storage: 'denied',
          ad_user_data: 'denied',
          ad_personalization: 'denied',
        });
        mod.setAnalyticsCollectionEnabled(analytics, true);
        return analytics;
      })
      .catch(() => null);
  }
  return analyticsPromise;
}

function firebaseEventName(event: AnalyticsEvent): string {
  return `lupi_${event}`;
}

function firebaseParams(props: AnalyticsProps): Record<string, string | number | boolean | null> {
  const params: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined) continue;
    params[key.slice(0, 40)] = typeof value === 'string' ? value.slice(0, 100) : value;
  }
  return params;
}

export function trackFirebaseAnalytics(event: AnalyticsEvent, props: AnalyticsProps): void {
  if (!firebaseAnalyticsAllowed()) return;
  void getFirebaseAnalytics().then((analytics) => {
    if (!analytics) return;
    void import('firebase/analytics')
      .then((mod) => mod.logEvent(analytics, firebaseEventName(event), firebaseParams(props)))
      .catch(() => undefined);
  });
}
