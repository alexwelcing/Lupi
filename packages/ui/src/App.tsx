import { lazy } from 'react';
import { isBillionAtomsRoute, isEmojiRoute } from './viewer/viewerRoutes';

/** Choose the page before downloading its renderer. The web entry also uses
 * this loader to prefetch the exact same module on viewer intent. */
export function loadApp() {
  if (isEmojiRoute()) return import('./EmojiPlayground');
  if (isBillionAtomsRoute()) return import('./BillionAtomsPage');
  // Only asset export embeds the release SHA. Keeping its dynamic import
  // here lets browsers reuse the viewer when only that identity changes.
  return import('./ViewerApp').then(viewer => {
    viewer.bindAssetExport(() => import('./mcp/exportAsset'));
    return viewer;
  });
}

export default lazy(loadApp);
