import { lazy } from 'react';
import { isBillionAtomsRoute, isEmojiRoute } from './viewer/viewerRoutes';

/** Choose the page before downloading its renderer. The web entry also uses
 * this loader to prefetch the exact same module on viewer intent. */
export function loadApp() {
  if (isEmojiRoute()) return import('./EmojiPlayground');
  if (isBillionAtomsRoute()) return import('./BillionAtomsPage');
  return import('./ViewerApp');
}

export default lazy(loadApp);
