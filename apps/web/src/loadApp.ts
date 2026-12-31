import { loadApp as loadViewer } from '@atlas/ui/App';

// Search and file selection can hydrate Home without the viewer's design
// system. Load it alongside the renderer before mounting any advanced tools.
export async function loadApp() {
  const [viewer] = await Promise.all([loadViewer(), import('./styles/global.css')]);
  return viewer;
}
