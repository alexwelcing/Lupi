/**
 * landingIntent.ts — what the landing page may ask of its host: warm the
 * viewer chunks when opening a molecule. Browsing, hovering and turning
 * the ink hero stay in 2D. Default: a no-op (inside the viewer).
 *
 * Contract file: additive edits only.
 */
import { createContext } from 'react';

export const LandingIntentContext = createContext<{ prefetchViewer(galleryId?: string): void }>({
  prefetchViewer() {},
});
